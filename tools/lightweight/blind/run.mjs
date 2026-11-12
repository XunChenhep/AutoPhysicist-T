// Persistent state machine of one blind run (blind-procedure.md sections 2-7). Every request req-NNNN moves
// queued -> dispatched -> published -> audited (or is closed from queued or dispatched with a reason). Each
// move is a record in chain/NNNNNN.json, written exclusively, carrying the sha256 of the previous record
// (the first carries the sha256 of run.json) and of the evidence files it rests on. Nothing is kept in
// memory between commands: every command reads the run from disk, so a new coordinator session continues
// from the files alone. Coordinator sessions are epochs (coordinators/epoch-NNNN.json, exclusive); a
// mutating command names its epoch and is refused when a newer epoch exists; an epoch dispatches at most
// `rotation` requests, then a new session begins the next epoch. Every file is written whole or not at all
// (common.mjs writeExclusive). A command interrupted between its record file and its chain record leaves the
// file without a chain record: every command completes it when run again (begin and intake take over a left
// epoch file or packet that is theirs, and move one that is not aside with a chained recovery); an unreadable
// last chain record is CHAIN_TORN.
// The chain's end is anchored: after each record the harness writes heads/NNNNNN.json (exclusive, the record's
// sha256), so a record removed from the end of the chain leaves its anchor behind and the run is CHAIN_TRUNCATED
// (the hash chain alone cannot tell a shortened chain from a whole one). Only the last record may lack its anchor
// (an append interrupted between the two files); the next append writes it.
// Commands that change the run hold the run lock (<run>/lock, created exclusively) from reading the run to
// their chain record, so two commands never interleave: the second is refused with RUN_LOCKED before it
// writes anything. A lock left by a killed command is removed only by `break-lock --reason` (chained).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AUTHOR_AGENT_TYPE, BlindError, CLOSED, DEFAULT_AUTHOR_MODEL, DEFAULT_ROTATION, ensure, exists, getJson, HARNESS_VERSION, INSTRUCTIONS, jsonBytes, loadInstruction, loopbackOrigin, nowIso, pad,
  PROGRAM_TOOLS, readJson, readOptionalJson, readRegular, relayFinishSidecarBytes, relayFinishSidecarName, REPOSITORY, REQUEST_LABEL, requestLabel, samePath, sha256, spawnPrompt, within,
  writeExclusive, writeJsonExclusive, instanceForTasksRoot,
} from "./common.mjs";
import { AUDIT_RULES_VERSION, canaryTouches, classifyToolUse, contextContamination, handbackUseConformity, packetUseConformity, readCoverage, readResultShape, SHELL_READ_RANGES_NOTE,
  toolErrorForm } from "./audit.mjs";
import { harnessDifference, harnessFingerprint, harnessPinNow, HOLD_RULE, HOLD_STEPS, HOLD_VERDICT_KEYS, holdPhaseOf, misjudgementHoldOf,
  reauditFindingCodes, REAUDIT_REFUSED_SCHEMA, REAUDIT_RULE_FILES, REAUDIT_SCHEMA, REAUDIT_VANISHING_FINDINGS, resumeAfterHoldOf, rulesLineage, stopSince, tamperVariants,
  validHarnessPin, validMisjudgementHold } from "./misjudgementHold.mjs";
export { harnessFingerprint, HOLD_STEPS, MISJUDGEMENT_HOLD, MISJUDGEMENT_HOLD_RULES, misjudgementHoldOf, holdPhaseOf, reauditFindingCodes, REAUDIT_VANISHING_FINDINGS,
  resumeAfterHoldOf, rulesLineage, stopSince, TAMPER_WORD_LIMIT, tamperVariants, validHarnessPin, validMisjudgementHold } from "./misjudgementHold.mjs";
import { carriedCallState, carriedKey, loadCarriedCalls } from "./carried.mjs";
import { causedEvent, chainAccounts, EVENT_REF, isOperatorEvent, operatorEventReconciliation, operatorEventSummary, taskEventLines } from "./operatorEvents.mjs";
import { packetContents, writePacket } from "./packet.mjs";
import { CODEX_CHANNEL, codexSpawnForTransport, codexPromptForManifest, loadCodexInstruction } from "./codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";
import { DIRECT_INSTRUCTION_VERSION } from "./codexDirectInput.mjs";
import { codexWindowCompatibility, codexWindowPolicyForProfile } from "./codexWindowCompatibility.mjs";
import { CODEX_STDOUT_RECONNECT_POLICY, CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY, CODEX_STDOUT_RECOVERED_NETWORK_POLICY, CODEX_STDOUT_RECOVERED_HTTP_POLICY, isCodexStdoutReconnectPolicy } from "./codexStdoutReconnect.mjs";
import { CODEX_MODEL_SELECTION_POLICY, validateCodexModelSelectionPolicy } from "./codexModelSelection.mjs";
import { CODEX_PROVIDER_BUSY_RETRY_ACTION, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY, validateCodexProviderBusyRetry } from "./codexProviderBusyRetry.mjs";
import { HISTORICAL_FIRST_ANCHOR_ACTION } from "./historicalFirstCallProof.mjs";
import { replayCodexFirstCallBinding } from "./codexStageBinding.mjs";
import { withOpaqueDigestWindow } from "./opaqueDigestWindow.mjs";
import { createBoundaryWitnessStore } from "./boundaryPreparation.mjs";
import { QUEUED_CANCELLATION_META_COPY, queuedCancellationEvidence } from "./safeQueuedCancellation.mjs";
export { queuedCancellationContinuationOf, queuedCancellationEvidence } from "./safeQueuedCancellation.mjs";
import { ACTION as INTERRUPTION_ACTION, RECORD_NAME as INTERRUPTION_RECORD_NAME, META_NOW_NAME as INTERRUPTION_META_NAME,
  prepareInterruptedContinuation, replayInterruptedContinuation } from "./interruptedContinuation.mjs";
import { ACTION as RESERVED_UNSTARTED_ACTION, RECORD_NAME as RESERVED_UNSTARTED_RECORD_NAME, META_NOW_NAME as RESERVED_UNSTARTED_META_NAME,
  prepareReservedUnstartedContinuation, replayReservedUnstartedContinuation, reservedUnstartedRegistrationOf } from "./reservedUnstartedContinuation.mjs";
import { ACTION as UNCLAIMED_TRANSPORT_ACTION, UNCLAIMED_TRANSPORT_SCHEMA, CLASSIFICATION as UNCLAIMED_TRANSPORT_CLASSIFICATION,
  RECORD_NAME as UNCLAIMED_TRANSPORT_RECORD_NAME, META_NOW_NAME as UNCLAIMED_TRANSPORT_META_NAME,
  prepareUnclaimedTransportContinuation, replayUnclaimedTransportContinuation, unclaimedTransportRegistrationOf } from "./unclaimedTransportContinuation.mjs";
import { ACTION as NO_AUTHOR_TRANSPORT_ACTION, NO_AUTHOR_TRANSPORT_SCHEMA, CLASSIFICATION as NO_AUTHOR_TRANSPORT_CLASSIFICATION,
  SUBTYPE as NO_AUTHOR_TRANSPORT_SUBTYPE, RECORD_NAME as NO_AUTHOR_TRANSPORT_RECORD_NAME, META_NOW_NAME as NO_AUTHOR_TRANSPORT_META_NAME,
  prepareNoAuthorTransportContinuation, replayNoAuthorTransportContinuation, noAuthorTransportRegistrationOf } from "./noAuthorTransportContinuation.mjs";
import { ACTION as PAUSED_RESERVED_TRANSPORT_ACTION, PAUSED_RESERVED_TRANSPORT_SCHEMA, CLASSIFICATION as PAUSED_RESERVED_TRANSPORT_CLASSIFICATION, SUBTYPE as PAUSED_RESERVED_TRANSPORT_SUBTYPE,
  RECORD_NAME as PAUSED_RESERVED_TRANSPORT_RECORD_NAME, META_NOW_NAME as PAUSED_RESERVED_TRANSPORT_META_NAME,
  preparePausedReservedTransportContinuation, replayPausedReservedTransportContinuation, pausedReservedTransportRegistrationOf } from "./pausedReservedTransportContinuation.mjs";
import { ACTION as REJECTED_COMPACTION_ACTION, SCHEMA as REJECTED_COMPACTION_SCHEMA, CLASSIFICATION as REJECTED_COMPACTION_CLASSIFICATION,
  RECORD_NAME as REJECTED_COMPACTION_RECORD_NAME, META_NAME as REJECTED_COMPACTION_META_NAME,
  prepareRejectedCompactionContinuation, replayRejectedCompactionContinuation } from "./rejectedCompactionContinuation.mjs";
import { ACTION as REJECTED_RECONNECT_ACTION, SCHEMA as REJECTED_RECONNECT_SCHEMA, CLASSIFICATION as REJECTED_RECONNECT_CLASSIFICATION,
  RECORD_NAME as REJECTED_RECONNECT_RECORD_NAME, META_NAME as REJECTED_RECONNECT_META_NAME,
  prepareRejectedReconnectContinuation, replayRejectedReconnectContinuation } from "./rejectedReconnectContinuation.mjs";
import { CODEX_AUDIT_SCHEMA, CODEX_AUDIT_FINAL_SCHEMA, CODEX_AUDIT_RULES, CODEX_LEGACY_DIRECT_AUDIT_RULES, CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES, CODEX_DEPLOYMENT_CHECKS, codexDeploymentChecks, codexFinalConditions,
  codexPermanentAuditFindings, isCodexAuditRules, isCodexRun, loadCodexProfile, loadRunCodexProfile,
  validateRunCodexProfileTransition, readCodexAuthorEvidence, readCodexFailedAuthorEvidence, readCodexRejectedTransportEvidence, saveCodexAuthorCopy } from "./codexAuthor.mjs";
import { FAILURE_CLAIM_SCHEMA, RELAY_FAILURE_SCHEMA, RELAY_FAILURE_CODE, UNKNOWN_CLAIM_SCHEMA, RELAY_UNKNOWN_SCHEMA, RELAY_UNKNOWN_CODE,
  relayFailureName, validFailureBinding, validFailureClaim, validUnknownBinding, validUnknownClaim, readRelayFailure } from "./relayFailure.mjs";
import {
  answerEnded, answerHasSystemPromptSection, attemptEnded, authorAnswer, authorModels, backgroundSigns, backgroundStillRunning, contextWitness, FORCED_BACKGROUND_QUIET_CAP_MS, credentialOrgContext, CUT_HANDLING_CHECKED_VERSIONS, findPacketTranscripts,
  HANDBACK_TOOL, handbackResultDelivered, injectedInstructions, listTranscriptFiles, loadTranscript,
  finalMessage, metaOperatorInputs, openingFraming, openingUserMessages, parentAgentResult, parseTranscript, readMeta, settledAnswer, sideTextOperatorInputs, SYNTHETIC_MODEL, SYSTEM_PROMPT_GUIDANCE, toolResultOperatorInputs,
  transcriptEndsWhole, TRUNCATING_STOP_REASONS, unframe,
} from "./transcripts.mjs";

export const RUN_SCHEMA = "lightweight-blind-run-v1";
export const CHAIN_SCHEMA = "lightweight-blind-chain-v1";
const CODEX_STAGE_BINDING_SCHEMA = "codex-first-request-capture-v2";
const boundaryWitnesses = createBoundaryWitnessStore();
export const readBoundaryPreparationWitness = value => boundaryWitnesses.read(value);
const NEXT_STATE = { null: ["queued"], queued: ["dispatched", CLOSED], dispatched: ["published", CLOSED], published: ["audited"], audited: [], [CLOSED]: [] };
const RELAY_REQUEST = /^req-(\d+)\.json$/;
/** The relay's archived request records (done/req-<id>.json, done/req-<id>-timeout.json, ...) and response files. */
const RELAY_ARCHIVED_REQUEST = /^req-(\d+)(?:-[a-z_]+)?\.json$/i;
const RELAY_RESPONSE = /^resp-(\d+)\.txt$/i;
/** The finish-reason sidecars (common.mjs relayFinishSidecarName) the harness writes into the relay outbox and the relay moves to done/. */
const RELAY_FINISH_SIDECAR_FILE = /^resp-(\d+)\.finish\.json$/i;
/** The coordinator's copy of a request's finish-reason sidecar (state/<label>/finish-sidecar.json), chained with the publication. */
const FINISH_SIDECAR_COPY = "finish-sidecar.json";
/**
 * A redispatch waits this long after the request's latest claim (run.json redispatchGraceMs): a coordinator that
 * claimed and is slow, or that a takeover believed lost, may still start the author it was given.
 */
export const REDISPATCH_GRACE_MS = 10 * 60_000;
/** An unfinished author attempt whose transcript has not changed for this long may be abandoned (with a reason). */
export const ABANDON_QUIET_MS = 10 * 60_000;
/** The coordinator's copy of the published author's transcript and meta.json (state/<label>/), what the audits read. */
const AUTHOR_COPY = "author.jsonl", AUTHOR_META_COPY = "author.meta.json";
/** The coordinator's copy of the request bytes (state/<label>/request.txt), chained at intake: an author cannot change it. */
const REQUEST_COPY = "request.txt";

const runFile = dir => path.join(dir, "run.json");
const chainDir = dir => path.join(dir, "chain");
/** The anchors of the chain's records (heads/NNNNNN.json), in runs whose run.json has chainHeads. */
const headsDir = dir => path.join(dir, "heads");
const CHAIN_HEAD_SCHEMA = "lightweight-blind-chain-head-v1";
const stateDir = (dir, label) => path.join(dir, "state", label);
const deploymentDir = dir => path.join(dir, "deployment");
/** The directory holding the packets: run.json's packetsRoot (a neutral place outside the repository), else <run>/packets. */
const packetsRootOf = (dir, config) => (config?.packetsRoot ? path.resolve(config.packetsRoot) : path.join(path.resolve(dir), "packets"));
const packetDir = (run, label) => path.join(packetsRootOf(run.dir, run.config), label);
/** Where an evidence key of a chain record lies: "packets/..." below the packets root, anything else below the run. */
const evidencePath = (dir, config, key) => (key.startsWith("packets/") ? path.join(packetsRootOf(dir, config), ...key.slice("packets/".length).split("/"))
  : path.join(dir, ...key.split("/")));

/** Parses a record file; a file that is empty or not JSON is reported by name (a write that was cut off, or a changed file). */
function parseRecord(bytes, file, code, advice) {
  try { return JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new BlindError(code, `${file} is ${bytes.length ? "not valid JSON" : "empty"} (${bytes.length} bytes). ${advice}`, { file, bytes: bytes.length }); }
}
const readRecord = async (file, code, advice) => parseRecord(await readRegular(file), file, code, advice);

// ---- run creation and loading --------------------------------------------------------------------

/**
 * Creates a run. options: relayRuntime (the relay's --runtime directory), relayOrigin (loopback origin of a
 * live relay, or null for an offline run whose relay is not running), relayModel, tasksRoot (the engine's
 * app-data/lightweight/tasks, or null), transcriptRoots (subagents directories or project directories),
 * rotation, canaryRecord (the coordinator-only canary record, or null), packetsRoot (a directory that does
 * not exist yet, outside the run, holding the packets; null: <run>/packets), requireDeploymentChecks (claim
 * refuses until every check of DEPLOYMENT_CHECKS has passed: prepare-run.mjs verify-instance and verify-first-call,
 * verify-author-selftest and verify-probes; run-01), authorModel
 * (the model every author must run on; default DEFAULT_AUTHOR_MODEL), allowWorkflowDispatch (default false:
 * an author started through the Workflow tool is an audit finding; true only for tests and self-tests that
 * dispatch that way on purpose), redispatchGraceMs (default REDISPATCH_GRACE_MS; tests give 0), relayFinishReasonSidecar (default
 * false: whether the run's relay was started with its finish-reason sidecar switch on, so that publish may have a head relayed
 * as length; prepare-run.mjs sets it together with the switch in the service config of a new blind instance). run.json records
 * chainHeads: true, so the run's chain end is anchored (heads/; loadRun refuses a shortened chain with CHAIN_TRUNCATED).
 * carriedCalls (M10b; default none): { manifest, sha256, calls } of the carry manifest prepare-run.mjs wrote when it carried a
 * task of an earlier instance into this one (carried.mjs); its calls are reported apart by the audit and never bound by a request.
 * instructionVersion (default: the author instruction new runs are made with, common.mjs INSTRUCTION; M11b attempt 1: v2; attempt 3: v3; attempt 4:
 * v4) is recorded in run.json, and the run's packets and audits use it for as long as the run lasts (a run made with v1 keeps v1); a run made with
 * an instruction that names its reading tools (v4) needs a read-only author self-test (selftestReadOnlyTools). programToolSelftest
 * (M11b attempt 1; default false): the run's requests may offer a tool that runs programs, so verify-author-selftest requires a
 * self-test whose request offered one (verifyAuthorSelftest). stopGates (M11b attempt 3; default none): { contamination, acceptanceLost },
 * the stops D7 and D8 that claim, redispatch, next and status enforce and report (STOP_GATES; stopGate). misjudgementHold (M287 part A, owner
 * decision H4; default none; needs stopGates): { rules, maxPerRun } (MISJUDGEMENT_HOLD), the misjudgement hold of rule D7 (misjudgementHold.mjs);
 * pinHarness (default false; implied by misjudgementHold): run.json records harnessPin, the harness's code the run is judged by.
 * Each transcript root is checked (checkTranscriptRoot): a session directory or a workflow directory would be
 * searched as a project directory and find nothing, so every author would look as if it never started.
 * The run directory is new or empty (RUN_DIRECTORY_NOT_EMPTY otherwise, nothing written): a run is never made among the
 * files of another directory, for example an instance or an earlier run kept as evidence (M10b preparation review).
 */
export async function initRun(dir, options) {
  const root = path.resolve(dir);
  await fs.mkdir(root, { recursive: true });
  ensure(!await exists(runFile(root)), "RUN_EXISTS", `A run already exists at ${root}; runs are never re-initialized.`);
  for (const name of ["chain", "heads", "packets", "state", "coordinators", "deployment"]) ensure(!await exists(path.join(root, name)), "RUN_EXISTS", `${name}/ already exists in ${root}.`);
  const present = await fs.readdir(root);
  ensure(present.length === 0, "RUN_DIRECTORY_NOT_EMPTY", `${root} holds ${present.length} entr${present.length === 1 ? "y" : "ies"} (${present.slice(0, 10).join(", ")}); `
    + "a run is made in a new or empty directory only, never among the files of another directory (an instance, an earlier run). Nothing was written.");
  const config = await runConfigFor(root, options);
  await writeJsonExclusive(runFile(root), config);
  for (const name of ["chain", "heads", "packets", "state", "coordinators"]) await fs.mkdir(path.join(root, name));
  if (config.packetsRoot) await fs.mkdir(config.packetsRoot, { recursive: true });
  return config;
}

/**
 * The checks initRun makes of its options, without making or changing anything (M8.1 review, finding [12]): prepare-run.mjs
 * reinit-blind-run runs them before it moves the old run aside, so a setting that no longer passes (for example a canary record
 * that was moved) refuses the command while nothing is changed yet. packetsRootMayExist: the packets root is the old run's
 * (empty, removed only after the move); every other check is initRun's own. Returns the config initRun would write (createdAt now).
 */
export async function checkRunOptions(dir, options, { packetsRootMayExist = false } = {}) {
  return runConfigFor(path.resolve(dir), options, { packetsRootMayExist });
}

/** initRun's checks of its options (checkRunOptions) and the run.json they give. */
async function runConfigFor(root, options, { packetsRootMayExist = false } = {}) {
  ensure(options.authorChannel === undefined || options.authorChannel === CODEX_CHANNEL, "INVALID_OPTION", "Unknown authorChannel; absence keeps the legacy Claude channel.");
  const codex = options.authorChannel === CODEX_CHANNEL;
  ensure(options.codexModelSelectionPolicy === undefined || codex && options.codexModelSelectionPolicy === CODEX_MODEL_SELECTION_POLICY,
    "INVALID_OPTION", "Unknown or non-Codex model-selection policy.");
  ensure(options.codexStageBinding === undefined || codex && options.codexStageBinding === CODEX_STAGE_BINDING_SCHEMA,
    "INVALID_OPTION", "codexStageBinding requires the Codex channel and the supported first-request capture schema.");
  const profile = codex ? await loadCodexProfile(options.codexProfile, { authorModel: options.authorModel }) : null;
  const rotation = options.rotation ?? DEFAULT_ROTATION;
  ensure(Number.isSafeInteger(rotation) && rotation >= 1, "INVALID_OPTION", "rotation must be a positive integer.");
  ensure(typeof options.relayModel === "string" && options.relayModel.trim(), "INVALID_OPTION", "relayModel is required.");
  const authorModel = profile?.authorModel ?? options.authorModel ?? DEFAULT_AUTHOR_MODEL;
  ensure(typeof authorModel === "string" && /^[A-Za-z0-9._:/-]+$/.test(authorModel) && authorModel !== SYNTHETIC_MODEL, "INVALID_OPTION", "authorModel must be a model id (for example claude-opus-5-5).");
  ensure(options.allowWorkflowDispatch === undefined || typeof options.allowWorkflowDispatch === "boolean", "INVALID_OPTION", "allowWorkflowDispatch is true or false.");
  ensure(typeof options.relayRuntime === "string" && path.isAbsolute(options.relayRuntime), "INVALID_OPTION", "relayRuntime must be an absolute path.");
  const transcriptRoots = options.transcriptRoots ?? (codex ? [profile.sessionsRoot] : null);
  ensure(Array.isArray(transcriptRoots) && transcriptRoots.length > 0 && transcriptRoots.every(item => path.isAbsolute(item)),
    "INVALID_OPTION", "transcriptRoots must list absolute directories.");
  if (!codex) for (const item of transcriptRoots) await checkTranscriptRoot(item);
  const redispatchGraceMs = options.redispatchGraceMs ?? REDISPATCH_GRACE_MS;
  ensure(Number.isSafeInteger(redispatchGraceMs) && redispatchGraceMs >= 0, "INVALID_OPTION", "redispatchGraceMs must be a non-negative integer.");
  ensure(options.relayFinishReasonSidecar === undefined || typeof options.relayFinishReasonSidecar === "boolean", "INVALID_OPTION", "relayFinishReasonSidecar is true or false.");
  ensure(options.programToolSelftest === undefined || typeof options.programToolSelftest === "boolean", "INVALID_OPTION", "programToolSelftest is true or false.");
  ensure(options.stopGates === undefined || options.stopGates === null || validStopGates(options.stopGates), "INVALID_OPTION",
    "stopGates is { contamination: true or false, acceptanceLost: true or false } (prepare gives STOP_GATES, both true).");
  // M287 part A (owner decision H4 of 2026-10-29): the misjudgement hold and the harness pin it rests on (prepare-run.mjs gives both to every new
  // run it makes; init --misjudgement-hold). A hold turns a stop of rule D7 into a pause, so it needs stopGates with contamination; a Codex run has
  // neither. A run without them (every run made before, and init without the switch) behaves and prints as before.
  ensure(options.misjudgementHold === undefined || options.misjudgementHold === null
    || (validMisjudgementHold(options.misjudgementHold) && !codex && options.stopGates?.contamination === true), "INVALID_OPTION",
  "misjudgementHold is { rules: some of unverifiable_tool_error and unverifiable_tool_result, maxPerRun: a positive integer } (prepare gives MISJUDGEMENT_HOLD); "
    + "it needs stopGates with contamination true (a hold turns a stop of rule D7 into a pause), and a Codex run has none.");
  ensure(options.pinHarness === undefined || (typeof options.pinHarness === "boolean" && !(codex && options.pinHarness)), "INVALID_OPTION",
    "pinHarness is true or false; a Codex run is not pinned.");
  const misjudgementHold = options.misjudgementHold ? { rules: [...options.misjudgementHold.rules], maxPerRun: options.misjudgementHold.maxPerRun } : null;
  const harnessPin = misjudgementHold || options.pinHarness === true ? await harnessPinNow() : null;
  // M10b: the engine calls carried into the instance with its task (prepare-run.mjs prepare --carry-from; carried.mjs). The
  // manifest must be readable, be the one named (sha256) and list as many calls as named; the run's tasks root holds them.
  let carriedCalls = null;
  if (options.carriedCalls !== undefined && options.carriedCalls !== null) {
    const given = options.carriedCalls;
    ensure(given && typeof given === "object" && typeof given.manifest === "string" && path.isAbsolute(given.manifest) && /^[0-9a-f]{64}$/.test(given.sha256 ?? "")
      && Number.isSafeInteger(given.calls) && given.calls >= 0, "INVALID_OPTION", "carriedCalls is { manifest: an absolute path, sha256: its sha256, calls: the number of calls it lists }.");
    ensure(typeof options.tasksRoot === "string" && options.tasksRoot, "INVALID_OPTION", "A run with carried calls needs the engine's tasks root (tasksRoot).");
    carriedCalls = { manifest: path.resolve(given.manifest), sha256: given.sha256, calls: given.calls };
    const loaded = await loadCarriedCalls({ carriedCalls });
    ensure(!loaded.problem, "INVALID_OPTION", `carriedCalls: ${loaded.problem}.`);
  }
  if (options.canaryRecord) {
    const record = await readJson(options.canaryRecord);
    ensure(typeof record.token === "string" && typeof record.path === "string", "INVALID_OPTION", "The canary record has no token and path.");
  }
  let packetsRoot = null;
  if (options.packetsRoot) {
    ensure(typeof options.packetsRoot === "string" && path.isAbsolute(options.packetsRoot), "INVALID_OPTION", "packetsRoot must be an absolute path.");
    packetsRoot = path.resolve(options.packetsRoot);
    // A shell read of the packet has the strict form only in printable ASCII (audit.mjs strictPacketShellRead): below a root with
    // any other character every shell read of a packet file would be contamination.
    ensure(/^[\x20-\x7e]+$/.test(packetsRoot), "INVALID_OPTION", `The packets root ${packetsRoot} has a character other than printable ASCII; `
      + "a shell read of a packet file has the strict form only in printable ASCII (for example E:\\qa\\<8 random hex digits>).");
    ensure(packetsRootMayExist || !await exists(packetsRoot), "INVALID_OPTION", `The packets root ${packetsRoot} exists; it is created for this run and holds nothing else.`);
    ensure(!within(root, packetsRoot), "INVALID_OPTION", "A separate packets root lies outside the run directory (without one the packets are in <run>/packets).");
    // Nothing an author must not see lies below the packets root.
    for (const [what, other] of [["run directory", root], ["relay runtime", options.relayRuntime], ["engine tasks root", options.tasksRoot], ["canary record", options.canaryRecord],
      ["carry manifest", carriedCalls?.manifest], ...transcriptRoots.map(item => ["transcript root", item])])
      if (other) ensure(!within(packetsRoot, path.resolve(other)), "INVALID_OPTION", `The ${what} ${path.resolve(other)} lies inside the packets root.`);
  }
  const instruction = codex ? await loadCodexInstruction(profile.readerTransport) : await loadInstruction(options.instructionVersion);
  const config = {
    schemaVersion: RUN_SCHEMA, harnessVersion: HARNESS_VERSION, createdAt: nowIso(),
    mode: options.relayOrigin ? "live" : "offline",
    relayRuntime: path.resolve(options.relayRuntime), relayOrigin: options.relayOrigin ? loopbackOrigin(options.relayOrigin) : null,
    relayModel: options.relayModel.trim(), tasksRoot: options.tasksRoot ? path.resolve(options.tasksRoot) : null,
    transcriptRoots: transcriptRoots.map(item => path.resolve(item)), rotation,
    canaryRecord: options.canaryRecord ? path.resolve(options.canaryRecord) : null,
    instruction: { version: instruction.version, sha256: instruction.sha256, spawnSha256: codex ? sha256(codexSpawnForTransport(profile.readerTransport)) : instruction.spawnSha256 },
    ...(codex ? { authorChannel: CODEX_CHANNEL, codexProfile: { file: path.resolve(options.codexProfile.file), sha256: options.codexProfile.sha256 },
      codexModelSelectionPolicy: CODEX_MODEL_SELECTION_POLICY } : { authorAgentType: AUTHOR_AGENT_TYPE }),
    ...(options.codexStageBinding !== undefined ? { codexStageBinding: options.codexStageBinding } : {}),
    authorModel, allowWorkflowDispatch: options.allowWorkflowDispatch === true, packetsRoot,
    deploymentChecksRequired: options.requireDeploymentChecks === true, redispatchGraceMs, chainHeads: true,
    // The relay's finish-reason sidecar switch (owner consent 2026-09-26, plan section 7 row 6); runs made before it have no field (off).
    relayFinishReasonSidecar: options.relayFinishReasonSidecar === true,
    // M10b: the engine calls carried with the task (a run without them has no field); the audit reports them apart (carried.mjs).
    ...(carriedCalls ? { carriedCalls } : {}),
    // M11b attempt 1: the run's requests may offer a tool that runs programs (PROGRAM_TOOLS), so its latest verify-author-selftest must
    // show a self-test whose request offered one, walked by an author that ran no program (verifyAuthorSelftest; a run without the field
    // does not require it). prepare-run.mjs prepare sets it for every run it prepares.
    ...(options.programToolSelftest === true ? { programToolSelftest: true } : {}),
    // M11b attempt 3 (owner decision Q3 (a), (b)): the stops D7 and D8 enforced by the harness (STOP_GATES; prepare-run.mjs sets it for every run it
    // prepares, init --stop-gates). A run without the field behaves as before.
    ...(options.stopGates ? { stopGates: { contamination: options.stopGates.contamination, acceptanceLost: options.stopGates.acceptanceLost } } : {}),
    // M287 part A (owner decision H4): the misjudgement hold (misjudgementHold.mjs) and the pin of the harness's code (harnessPin: each
    // tools/lightweight/blind/*.mjs by its LF-normalized sha256, the listing's sha256 and the rules version; the judging commands refuse a
    // changed harness, HARNESS_CHANGED, until a chained reaudit moves the pin). A run made with the hold is always pinned.
    ...(misjudgementHold ? { misjudgementHold } : {}),
    ...(harnessPin ? { harnessPin } : {}),
  };
  return config;
}

/**
 * A transcript root is a session's subagents directory, a directory named "projects", or a project directory (see
 * transcripts.mjs listTranscriptFiles). A directory that holds subagents/ itself is a session directory and one
 * inside subagents/workflows is a workflow directory: searched as a project directory, either finds nothing and
 * no error says so, so both are refused. A root that does not exist yet is accepted (a session starts later).
 */
export async function checkTranscriptRoot(root) {
  const resolved = path.resolve(root);
  const name = path.basename(resolved).toLowerCase();
  const info = await fs.stat(resolved).catch(() => null);
  ensure(!info || info.isDirectory(), "INVALID_OPTION", `The transcript root ${resolved} is not a directory.`);
  if (name === "subagents" || name === "projects") return;
  ensure(name !== "workflows" && path.basename(path.dirname(resolved)).toLowerCase() !== "workflows", "INVALID_OPTION",
    `The transcript root ${resolved} is a workflow directory below subagents/; name the session's subagents directory, a project directory or ~/.claude/projects.`);
  const inner = await fs.stat(path.join(resolved, "subagents")).catch(() => null);
  ensure(!inner?.isDirectory(), "INVALID_OPTION", `The transcript root ${resolved} is a session directory (it holds subagents/ itself); searched as a project directory it finds no transcript. `
    + `Name ${path.join(resolved, "subagents")}, the project directory ${path.dirname(resolved)}, or ~/.claude/projects.`);
}

const TORN_ADVICE = name => `A write was cut off, or the file was changed. Nothing was done. Recovery: stop every coordinator command; move chain/${name} out of chain/ (for example to <run>/torn/${name}, keeping it); run \`status\` and \`next\` to see the state without it (the command that wrote it did not finish, so its request is still in the state before it); record the move with \`operator-input --kind repair --note "<what was moved and why>"\`; then continue with \`next\`.`;

/** Reads the run and verifies its chain; throws CHAIN_INVALID on any break, CHAIN_TORN when only the last record is unreadable. */
export async function loadRun(dir, { evidenceReadWork = null } = {}) {
  const root = path.resolve(dir);
  const runBytes = await readRegular(runFile(root));
  const config = parseRecord(runBytes, runFile(root), "RUN_INVALID", "run.json is written once by init; a run without it cannot be continued.");
  ensure(config.schemaVersion === RUN_SCHEMA, "RUN_INVALID", `Not a blind run: ${root}`);
  ensure(config.authorChannel === undefined || config.authorChannel === CODEX_CHANNEL, "RUN_INVALID", "The run names an unknown author channel.");
  if (config.authorChannel === CODEX_CHANNEL) validateCodexModelSelectionPolicy(config.codexModelSelectionPolicy, { allowHistorical:true });
  else ensure(config.codexModelSelectionPolicy === undefined, "RUN_INVALID", "A non-Codex run cannot declare Codex model selection.");
  ensure(config.codexStageBinding === undefined || config.authorChannel === CODEX_CHANNEL && config.codexStageBinding === CODEX_STAGE_BINDING_SCHEMA,
    "RUN_INVALID", "The run names an invalid Codex first-request capture binding.");
  // M287 part A (owner decision H4): the misjudgement hold and the harness pin have their shapes, and a hold has a pin (a run without them is read as before).
  ensure(config.misjudgementHold === undefined || (validMisjudgementHold(config.misjudgementHold) && config.authorChannel === undefined && config.stopGates?.contamination === true
    && config.harnessPin !== undefined), "RUN_INVALID", "run.json misjudgementHold is not { rules, maxPerRun } of a pinned run with stopGates (a Codex run has none).");
  ensure(config.harnessPin === undefined || (validHarnessPin(config.harnessPin) && config.authorChannel === undefined), "RUN_INVALID",
    "run.json harnessPin is not a pin of the harness's code ({ normalization, sha256, files, auditRulesVersion }; a Codex run has none).");
  const names = (await fs.readdir(chainDir(root))).filter(name => !name.startsWith(".")).sort();
  // The anchors of the chain's end (runs made before them have none: a removed chain tail is not detected there).
  const anchored = config.chainHeads === true;
  const headNames = anchored ? (await fs.readdir(headsDir(root)).catch(error => { if (error.code === "ENOENT") return []; throw error; })).filter(name => !name.startsWith(".")).sort() : [];
  const headSet = new Set(headNames);
  const chain = [];
  // One load only: opaque digest reuse, never raw bytes, parsed evidence or a
  // qualification verdict. Every distinct path is read again at the fresh end.
  // This deliberately changes repeated-evidence sampling to first + end reads.
  const evidenceDigests = new Map();
  const countEvidence = key => { if (evidenceReadWork) evidenceReadWork[key] = (evidenceReadWork[key] ?? 0) + 1; };
  let previous = sha256(runBytes);
  const requests = new Map(), epochs = [], operatorInputs = [], recoveries = [], skippedIntakes = [], reaudits = [], reauditRefusals = [];
  for (const [index, name] of names.entries()) {
    ensure(name === `${pad(index + 1, 6)}.json`, "CHAIN_INVALID", `Chain file ${name} is out of sequence (expected ${pad(index + 1, 6)}.json).`);
    const bytes = await readRegular(path.join(chainDir(root), name));
    // A last record without an anchor may be one whose write was cut off (an older harness); an anchored one was whole when written.
    const torn = index === names.length - 1 && !headSet.has(name);
    const record = parseRecord(bytes, path.join(chainDir(root), name), torn ? "CHAIN_TORN" : "CHAIN_INVALID",
      torn ? TORN_ADVICE(name) : index === names.length - 1 ? `It is anchored (heads/${name}): it was whole when written and was changed afterwards. Stop and report; do not repair it by hand.`
        : "It is not the last record, so the chain is broken; stop and report, do not repair it by hand.");
    ensure(record.schemaVersion === CHAIN_SCHEMA && record.seq === index + 1 && record.previousSha256 === previous, "CHAIN_INVALID",
      `Chain record ${name} does not follow the previous record (sequence or previous sha256 differs).`);
    for (const [file, digest] of Object.entries(record.evidence ?? {})) {
      const target = path.resolve(evidencePath(root, config, file));
      if (!evidenceDigests.has(target)) {
        countEvidence("evidenceInitialReads");
        const bytesOnDisk = await fs.readFile(target).catch(() => null);
        ensure(bytesOnDisk, "CHAIN_INVALID", `Evidence ${file} of chain record ${name} is missing or changed.`);
        evidenceDigests.set(target, sha256(bytesOnDisk));
        countEvidence("evidenceUniquePaths");
      } else countEvidence("evidenceRepeatedReferences");
      ensure(evidenceDigests.get(target) === digest, "CHAIN_INVALID", `Evidence ${file} of chain record ${name} is missing or changed.`);
    }
    if (record.kind === "transition") {
      ensure(REQUEST_LABEL.test(record.req ?? ""), "CHAIN_INVALID", `Chain record ${name} names no request.`);
      const current = requests.get(record.req) ?? { label: record.req, state: null, transitions: [], claims: 0, claimEpoch: null, abandoned: [] };
      ensure(record.from === current.state && (NEXT_STATE[String(current.state)] ?? []).includes(record.to), "CHAIN_INVALID",
        `Chain record ${name} moves ${record.req} from ${record.from} to ${record.to}, but it is ${current.state}.`);
      current.state = record.to;
      current.transitions.push({ seq: record.seq, to: record.to, at: record.at, epoch: record.epoch });
      if (record.to === "dispatched") { current.claims += 1; current.claimEpoch = record.epoch; }
      // The audit's copies of abandoned attempts that grew after they were abandoned (chained as its evidence).
      if (record.to === "audited" && Array.isArray(record.attemptCopies)) for (const copy of record.attemptCopies) {
        const attempt = current.abandoned.find(item => item.record === copy?.record);
        ensure(attempt && typeof copy.copy === "string" && typeof copy.sha256 === "string" && Object.hasOwn(record.evidence ?? {}, `state/${record.req}/${copy.copy}`), "CHAIN_INVALID",
          `Chain record ${name} names an audit copy of an abandoned attempt of ${record.req} that it does not abandon or does not chain.`);
        attempt.auditCopy = { copy: copy.copy, sha256: copy.sha256 };
      }
      requests.set(record.req, current);
    } else if (record.kind === "epoch") {
      ensure(record.epoch === epochs.length + 1, "CHAIN_INVALID", `Chain record ${name} begins epoch ${record.epoch} out of order.`);
      epochs.push({ epoch: record.epoch, label: record.label, at: record.at, takeover: record.takeover ?? false, reason: record.reason ?? null });
    } else if (record.kind === "operator_input") operatorInputs.push({ seq: record.seq, at: record.at, kind: record.inputKind, note: record.note, ...(record.control ? { control: record.control } : {}),
      ...(Array.isArray(record.operatorEvents) ? { operatorEvents: record.operatorEvents } : {}) });
    else if (record.kind === "intake_skipped") skippedIntakes.push({ seq: record.seq, at: record.at, epoch: record.epoch, requestName: record.requestName, reason: record.reason });
    else if (record.kind === "recovery") {
      recoveries.push({ seq: record.seq, at: record.at, req: record.req, action: record.action, reason: record.reason });
      const current = record.req ? requests.get(record.req) : undefined;
      if (record.action === "redispatch" && current) { current.claims += 1; current.claimEpoch = record.epoch; }
      if (record.action === "abandon_author") {
        ensure(current?.state === "dispatched" && typeof record.attempt?.file === "string" && typeof record.attempt?.record === "string", "CHAIN_INVALID",
          `Chain record ${name} abandons an author attempt of ${record.req}, which is not dispatched or names no attempt.`);
        current.abandoned.push({ seq: record.seq, ...record.attempt });
      }
      // M287 part A (owner decision H4): a reaudit, or its refusal, is of an audited request of a run with misjudgementHold, chains its record
      // file (state/<req>/reaudit-1.json, reaudit-refused-1.json), and keeps the limits: one per request, maxPerRun reaudits per run, none after
      // a refusal (the hold is void then). audit.json is never rewritten: the reaudit's file holds the new audit.
      if (record.action === "reaudit" || record.action === "reaudit_refused") {
        const refused = record.action === "reaudit_refused";
        const file = `state/${record.req}/${refused ? "reaudit-refused" : "reaudit"}-1.json`;
        ensure(config.misjudgementHold !== undefined && current?.state === "audited" && Object.hasOwn(record.evidence ?? {}, file)
          && ![...reaudits, ...reauditRefusals].some(item => item.req === record.req) && reauditRefusals.length === 0
          && (refused || (reaudits.length < config.misjudgementHold.maxPerRun && typeof record.rulesFrom === "string" && typeof record.rulesTo === "string"
            && record.rulesFrom !== record.rulesTo && /^[0-9a-f]{64}$/.test(record.harnessAfter ?? ""))), "CHAIN_INVALID",
        `Chain record ${name} ${refused ? "refuses a reaudit" : "reaudits"} ${record.req}, which this run does not allow (a run with misjudgementHold, an audited request, its record `
          + `${file} chained, one per request, at most misjudgementHold.maxPerRun reaudits, none after a refusal).`);
        (refused ? reauditRefusals : reaudits).push({ seq: record.seq, at: record.at, req: record.req, file, reason: record.reason ?? null, rulesFrom: record.rulesFrom ?? null,
          rulesTo: record.rulesTo ?? null, harnessBefore: record.harnessBefore ?? null, harnessAfter: record.harnessAfter ?? null, removed: record.removed ?? null });
      }
    } else throw new BlindError("CHAIN_INVALID", `Chain record ${name} has an unknown kind ${record.kind}.`);
    chain.push({ ...record, file: name, sha256: sha256(bytes) });
    previous = sha256(bytes);
  }
  let heads = null;
  if (anchored) {
    for (const name of headNames) ensure(/^\d{6}\.json$/.test(name), "CHAIN_INVALID", `heads/${name} is not a chain anchor (heads/ holds only NNNNNN.json). Stop and report.`);
    const anchoredUpTo = headNames.length ? Number(headNames.at(-1).slice(0, 6)) : 0;
    if (anchoredUpTo > chain.length)
      throw new BlindError("CHAIN_TRUNCATED", `The chain ends at ${chain.length ? chain.at(-1).file : "no record"}, but heads/${headNames.at(-1)} anchors record ${anchoredUpTo}: `
        + `${anchoredUpTo - chain.length} record(s) were removed from the end of the chain (a hash chain alone cannot show that). Stop and report; do not repair it by hand.`,
      { chainRecords: chain.length, anchoredUpTo });
    for (const name of headNames) {
      const seq = Number(name.slice(0, 6));
      const value = await readRecord(path.join(headsDir(root), name), "CHAIN_INVALID", "A chain anchor is written whole by this harness; an unreadable one was changed. Stop and report.");
      ensure(value.schemaVersion === CHAIN_HEAD_SCHEMA && value.seq === seq && value.sha256 === chain[seq - 1].sha256, "CHAIN_INVALID",
        `heads/${name} does not anchor chain record ${name} (sequence or sha256 differs). Stop and report.`);
    }
    const unanchored = chain.slice(0, -1).filter(record => !headSet.has(record.file)).map(record => record.file);
    ensure(unanchored.length === 0, "CHAIN_INVALID", `Chain record(s) ${unanchored.join(", ")} have no anchor in heads/ (only the last record may lack one, when its append was interrupted). Stop and report.`);
    heads = { anchored: headNames.length, lastAnchored: chain.length === 0 || headSet.has(chain.at(-1).file) };
  }
  for (const [target, digest] of evidenceDigests) {
    countEvidence("evidenceEndReads");
    const bytesOnDisk = await fs.readFile(target).catch(() => null);
    ensure(bytesOnDisk && sha256(bytesOnDisk) === digest, "CHAIN_INVALID", `Evidence ${target} changed before the end of this run read.`);
  }
  return { dir: root, config, runSha256: sha256(runBytes), chain, lastSha256: previous, requests, epochs, operatorInputs, recoveries, skippedIntakes,
    latestEpoch: epochs.length ? epochs.at(-1).epoch : 0, heads, reaudits, reauditRefusals };
}

/** Writes the anchor of a chain record (heads/NNNNNN.json); an anchor already there is accepted only when it names the same record. */
async function writeHead(run, entry) {
  const file = path.join(headsDir(run.dir), entry.file);
  await fs.mkdir(headsDir(run.dir), { recursive: true });
  try { await writeJsonExclusive(file, { schemaVersion: CHAIN_HEAD_SCHEMA, seq: entry.seq, sha256: entry.sha256 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const value = await readOptionalJson(file).catch(() => null);
    ensure(value?.seq === entry.seq && value?.sha256 === entry.sha256, "CHAIN_RACE", `heads/${entry.file} names another record: another command appended at the same time (the run lock was broken or bypassed). Stop and report.`);
  }
}

async function appendChain(run, record) {
  // An append interrupted between its record and its anchor left the last record unanchored: its anchor is written first.
  if (run.heads && !run.heads.lastAnchored && run.chain.length) { await writeHead(run, run.chain.at(-1)); run.heads.lastAnchored = true; run.heads.anchored += 1; }
  const seq = run.chain.length + 1;
  const full = { schemaVersion: CHAIN_SCHEMA, seq, at: nowIso(), previousSha256: run.lastSha256, ...record };
  const bytes = jsonBytes(full);
  try { await writeExclusive(path.join(chainDir(run.dir), `${pad(seq, 6)}.json`), bytes); }
  catch (error) {
    if (error.code === "EEXIST") throw new BlindError("CHAIN_RACE", "Another command appended to the chain at the same time (the run lock was broken or bypassed). "
      + "This command's record files are kept; run `status` and `next`, then run the same command again: every command (begin and intake included) completes from the records it left.");
    throw error;
  }
  run.chain.push({ ...full, file: `${pad(seq, 6)}.json`, sha256: sha256(bytes) });
  run.lastSha256 = sha256(bytes);
  if (run.heads) { run.heads.lastAnchored = false; await writeHead(run, run.chain.at(-1)); run.heads.lastAnchored = true; run.heads.anchored += 1; }
  return full;
}

async function evidence(run, files) {
  const out = {};
  for (const file of files) out[file] = sha256(await fs.readFile(evidencePath(run.dir, run.config, file)));
  return out;
}

/** The packet on disk against its manifest: missing, changed and added files (walked without following links). */
async function packetState(packet, manifest) {
  const present = [];
  const walk = async (directory, prefix) => { for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walk(path.join(directory, entry.name), rel); else present.push(rel);
  } };
  await walk(packet, "").catch(error => { if (error.code !== "ENOENT") throw error; });
  const changes = Object.keys(manifest.files).filter(name => !present.includes(name)).map(name => `${name} missing`);
  for (const [name, info] of Object.entries(manifest.files))
    if (present.includes(name) && sha256(await fs.readFile(path.join(packet, ...name.split("/")))) !== info.sha256) changes.push(`${name} changed`);
  for (const name of present.filter(item => !(item in manifest.files))) changes.push(`${name} added`);
  return { intact: changes.length === 0, changes, checkedAt: nowIso() };
}

/**
 * Moves a file or directory that an interrupted command left without a chain record (and that the command run
 * again cannot take over) aside, keeping it: to <to> with a time stamp. Only under the run lock, so no other
 * command is writing it. Returns the new path.
 */
async function moveAside(source, toDirectory, name, extension = "") {
  await fs.mkdir(toDirectory, { recursive: true });
  const target = path.join(toDirectory, `${name}-${nowIso().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}${extension}`);
  await fs.rename(source, target);
  return target;
}
const interruptedDir = dir => path.join(dir, "interrupted");
const runRelative = (run, file) => path.relative(run.dir, file).split(path.sep).join("/");

/** Moves a record file left by an interrupted command to interrupted/ and chains the move (evidence: the moved file). */
async function moveInterrupted(run, file, name, extension, command, reason) {
  const moved = await moveAside(file, interruptedDir(run.dir), name, extension);
  await appendChain(run, { kind: "recovery", action: "interrupted_record_moved", command, epoch: run.latestEpoch, reason,
    from: runRelative(run, file), to: runRelative(run, moved), evidence: await evidence(run, [runRelative(run, moved)]) });
  return moved;
}

function requireEpoch(run, epoch) {
  ensure(run.latestEpoch > 0, "NO_EPOCH", "No coordinator epoch has begun; run `begin` first.");
  ensure(Number(epoch) === run.latestEpoch, "EPOCH_STALE",
    `Epoch ${epoch} is not the current coordinator epoch (${run.latestEpoch}); a newer coordinator session holds the run. Stop this session.`);
}

function requestOf(run, label) {
  ensure(REQUEST_LABEL.test(label ?? ""), "INVALID_OPTION", "Name a request as req-NNNN.");
  const request = run.requests.get(label);
  ensure(request, "UNKNOWN_REQUEST", `${label} is not in this run.`);
  return request;
}

// ---- the run lock ----------------------------------------------------------------------------------

const lockFile = dir => path.join(dir, "lock");
/** A lock this old whose holder is not running may be broken with break-lock; a younger one, or a running holder, may not. */
export const LOCK_STALE_MS = 10 * 60_000;

function pidRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

async function acquireLock(dir, command) {
  ensure(await exists(runFile(dir)), "RUN_INVALID", `No blind run at ${dir} (run.json is missing).`);
  const value = { schemaVersion: "lightweight-blind-lock-v1", token: randomUUID(), pid: process.pid, command, acquiredAt: nowIso() };
  try { await writeJsonExclusive(lockFile(dir), value); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const holder = await readOptionalJson(lockFile(dir)).catch(() => null);
    throw new BlindError("RUN_LOCKED", `Another command holds the run lock (${holder ? `${holder.command}, pid ${holder.pid}, since ${holder.acquiredAt}` : "lock file unreadable"}); nothing was done. `
      + "Commands of one run are never run at the same time (not in parallel tool calls either): wait for it to finish, then run this command again. "
      + `A lock left by a killed command is removed with \`break-lock --run <R> --reason "<why>"\` (recorded in the chain) once pid ${holder?.pid ?? "?"} is no longer running.`,
    { lock: lockFile(dir), holder, holderRunning: holder ? pidRunning(holder.pid) : null });
  }
  return value;
}

async function releaseLock(dir, value) {
  const current = await readOptionalJson(lockFile(dir)).catch(() => null);
  if (current?.token === value.token) await fs.unlink(lockFile(dir)).catch(error => { if (error.code !== "ENOENT") throw error; });
}

/**
 * Runs a command that changes the run under the run lock, from reading the run to its chain record. A record
 * file that exists where the command creates one (a bare EEXIST) is reported as RECORD_EXISTS with its recovery.
 */
async function underLock(dir, command, body) {
  const root = path.resolve(dir);
  const value = await acquireLock(root, command);
  try { return await body(root); }
  catch (error) {
    if (error?.code === "EEXIST" && !(error instanceof BlindError))
      throw new BlindError("RECORD_EXISTS", `${error.path ?? "A record file"} already exists: an earlier command was interrupted after writing it, or the run lock was bypassed. Nothing further was done. `
        + "Run `status` and `next`, then run the same command again (every command, begin and intake included, completes from the records it left). If it is refused again, "
        + "move the file aside (keep it), record the move with `operator-input --kind repair`, and continue.", { file: error.path ?? null });
    throw error;
  } finally { await releaseLock(root, value); }
}
const locked = (command, body) => (dir, options) => underLock(dir, command, root => body(root, options));

/**
 * Removes a lock left by a command that was killed (its holder is not running, or the lock is older than
 * LOCK_STALE_MS): the lock file is moved to locks/ and the move is chained as a recovery with the reason. A moved
 * lock whose chain record is missing (break-lock interrupted) is recorded by the next break-lock.
 */
export async function breakLock(dir, { reason } = {}) {
  const root = path.resolve(dir);
  ensure(typeof reason === "string" && reason.trim(), "INVALID_OPTION", "break-lock needs --reason.");
  await loadRun(root);
  const holder = await readOptionalJson(lockFile(root)).catch(() => null);
  let moved = null;
  if (holder || await exists(lockFile(root))) {
    const age = holder ? Date.now() - Date.parse(holder.acquiredAt) : Infinity;
    ensure(!(holder && pidRunning(holder.pid) && holder.pid !== process.pid && age < LOCK_STALE_MS), "LOCK_HELD",
      `The lock holder (${holder?.command}, pid ${holder?.pid}) is running and the lock is ${Math.round(age / 1000)} s old; it is not broken. Wait for the command to finish.`, { holder });
    await fs.mkdir(path.join(root, "locks"), { recursive: true });
    moved = `broken-${nowIso().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.json`;
    await fs.rename(lockFile(root), path.join(root, "locks", moved));
  }
  return underLock(root, "break-lock", async () => {
    const run = await loadRun(root);
    const chained = new Set(run.chain.flatMap(record => Object.keys(record.evidence ?? {})));
    const names = (await fs.readdir(path.join(root, "locks")).catch(() => [])).filter(name => /^broken-.+\.json$/.test(name) && !chained.has(`locks/${name}`)).sort();
    const recorded = [];
    for (const name of names) {
      const value = await readOptionalJson(path.join(root, "locks", name)).catch(() => null);
      await appendChain(run, { kind: "recovery", action: "break_lock", epoch: run.latestEpoch, reason: reason.trim(),
        holder: value ? { command: value.command ?? null, pid: value.pid ?? null, acquiredAt: value.acquiredAt ?? null } : null, evidence: await evidence(run, [`locks/${name}`]) });
      recorded.push(name);
    }
    return { broken: moved !== null, moved: moved ? path.join(root, "locks", moved) : null, recorded, holder };
  });
}

const dispatchedInEpoch = (run, epoch) => run.chain.filter(record => (record.kind === "transition" && record.to === "dispatched" && record.epoch === epoch)
  || (record.kind === "recovery" && record.action === "redispatch" && record.epoch === epoch)).length;
const inFlight = (run, epoch) => [...run.requests.values()].filter(request => request.state === "dispatched" && (epoch === undefined || request.claimEpoch === epoch));

// ---- epochs and operator inputs ------------------------------------------------------------------

/**
 * A new coordinator session begins the next epoch. A takeover (an epoch with a request in flight) needs a reason.
 * An epoch file left by a begin interrupted before its chain record (no session was told the epoch) is taken
 * over when it names this label and the same takeover state: the epoch is recorded now from it. Any other left
 * epoch file is moved to interrupted/ (kept; a chained recovery) and the epoch is begun afresh.
 */
async function beginEpochCommand(dir, { label, takeover = false, reason = null } = {}) {
  const run = await loadRun(dir);
  ensure(typeof label === "string" && label.trim(), "INVALID_OPTION", "Name the coordinator session (--label).");
  // Any request still dispatched (whichever epoch claimed it) makes the new epoch a takeover.
  const busy = run.latestEpoch ? inFlight(run) : [];
  if (busy.length) ensure(takeover && typeof reason === "string" && reason.trim(), "EPOCH_BUSY",
    `Epoch ${run.latestEpoch} has request(s) in flight (${busy.map(item => item.label).join(", ")}); a takeover needs --takeover and --reason.`);
  const epoch = run.latestEpoch + 1;
  const file = `coordinators/epoch-${pad(epoch, 4)}.json`;
  const target = path.join(run.dir, ...file.split("/"));
  let value = null, moved = null;
  if (await exists(target)) {
    const left = await readRecord(target, "RECORD_TORN", "An epoch file is written whole or not at all by this harness; an unreadable one was changed. Stop and report.");
    if (left.epoch === epoch && left.label === label.trim() && Boolean(left.takeover) === busy.length > 0) value = left;
    else moved = await moveInterrupted(run, target, `begin-epoch-${pad(epoch, 4)}`, ".json", "begin",
      `an earlier begin (label ${JSON.stringify(left.label ?? null)}) was interrupted before its chain record; its epoch was never returned to a session`);
  }
  const completedInterruptedBegin = value !== null;
  if (!value) {
    value = { epoch, label: label.trim(), startedAt: nowIso(), previousEpoch: run.latestEpoch || null,
      takeover: busy.length > 0, reason: reason ?? null, inFlightAtStart: busy.map(item => item.label), rotation: run.config.rotation };
    await writeJsonExclusive(target, value);
  }
  await appendChain(run, { kind: "epoch", epoch, label: value.label, takeover: value.takeover === true, reason: value.reason ?? null,
    ...(completedInterruptedBegin ? { completesInterruptedBegin: true } : {}), evidence: await evidence(run, [file]) });
  return { epoch, label: value.label, takeover: value.takeover === true, inFlight: busy.map(item => item.label), rotation: run.config.rotation,
    ...(completedInterruptedBegin ? { completedInterruptedBegin: true } : {}), ...(moved ? { movedInterruptedRecord: moved } : {}) };
}
export const beginEpoch = locked("begin", beginEpochCommand);

const operatorInputCount = run => run.chain.filter(record => record.kind === "operator_input").length;

/**
 * M11a review fix, batch 9 (finding idx 21): the intent of a control call, written (exclusively, whole) under the run lock just before the
 * call is sent and named as evidence by the chain record of the input: control-intents/intent-<time>-<id>.json. An intent no chain record
 * names is a control command interrupted after it may have sent its call and before its record (killed, or the chain append failed): the
 * input may have reached the application with nothing in the chain. audit-final lists such an intent (unchainedRecords.controlIntents, so
 * it does not pass), and the next control or operator-input chains it first (completeLeftIntents).
 */
const CONTROL_INTENTS = "control-intents";
const CONTROL_INTENT_SCHEMA = "lightweight-blind-control-intent-v1";
const CONTROL_INTENT_FILE = /^intent-.+\.json$/;
/**
 * M11a review fix, batch 10 (finding idx 15): the answer of a control call whose chain append failed after the call was sent (a disk
 * error, or CHAIN_RACE when the run lock was broken or bypassed): control-intents/outcome-<the intent's time and id>.json, written
 * (exclusively, whole) beside its intent by operatorControlCommand, holding the call's record as perform returned it. completeLeftIntents
 * chains the intent with it, so the input is recorded with the status, the answer and the engine event the command read, not as unknown.
 */
const CONTROL_OUTCOME_SCHEMA = "lightweight-blind-control-outcome-v1";
const controlOutcomeKey = intentKey => `${CONTROL_INTENTS}/outcome-${intentKey.slice(`${CONTROL_INTENTS}/intent-`.length)}`;

/** The control intents (control-intents/intent-*.json) that no chain record names as evidence, by name. */
async function leftControlIntents(run) {
  const chained = new Set(run.chain.flatMap(record => Object.keys(record.evidence ?? {})));
  return (await fs.readdir(path.join(run.dir, CONTROL_INTENTS)).catch(() => [])).filter(name => CONTROL_INTENT_FILE.test(name) && !chained.has(`${CONTROL_INTENTS}/${name}`)).sort();
}

/** Review fix, batch 10 (finding idx 15): the left intents (names) with an answer written beside them (controlOutcomeKey), as run-relative keys. */
async function controlOutcomesOf(run, names) {
  const found = [];
  for (const name of names) if (await exists(path.join(run.dir, ...controlOutcomeKey(`${CONTROL_INTENTS}/${name}`).split("/")))) found.push(controlOutcomeKey(`${CONTROL_INTENTS}/${name}`));
  return found;
}

/**
 * Chains each left control intent (leftControlIntents) as the operator input it was, its outcome unknown: the intent's call with
 * interrupted true and status and accepted null, and the operator event of the task's run/events.jsonl after the lines the command had
 * read before sending that the call would have caused (its own event or a rejection of it) and no chain record accounts for yet, when
 * there is one. Review fix, batch 10 (finding idx 15): an intent whose command sent the call, read its answer and then failed to chain it
 * left its answer beside it (controlOutcomeKey); it is chained with that answer (status, accepted, the engine event it read; chainedLate
 * true, both files the record's evidence). Returns what was chained.
 */
async function completeLeftIntents(run) {
  const completed = [];
  for (const name of await leftControlIntents(run)) {
    const key = `${CONTROL_INTENTS}/${name}`;
    const intent = await readRecord(path.join(run.dir, CONTROL_INTENTS, name), "RECORD_TORN", "A control intent is written whole or not at all by this harness; an unreadable one was changed. Stop and report.");
    ensure(intent.schemaVersion === CONTROL_INTENT_SCHEMA && typeof intent.kind === "string" && typeof intent.note === "string" && typeof intent.call?.action === "string", "RECORD_TORN",
      `${key} is not a control intent of this harness (${CONTROL_INTENT_SCHEMA} with its kind, note and call). Stop and report.`);
    const { call } = intent;
    // Review fix, batch 10 (finding idx 15): the command sent the call and read its answer, and only its chain append failed.
    const outcomeKey = controlOutcomeKey(key);
    const outcomeFile = path.join(run.dir, ...outcomeKey.split("/"));
    if (await exists(outcomeFile)) {
      const left = await readRecord(outcomeFile, "RECORD_TORN", "A control outcome is written whole or not at all by this harness; an unreadable one was changed. Stop and report.");
      ensure(left.schemaVersion === CONTROL_OUTCOME_SCHEMA && left.intent === key && left.control && typeof left.control === "object" && left.control.action === call.action, "RECORD_TORN",
        `${outcomeKey} is not the answer of the control intent ${key} (${CONTROL_OUTCOME_SCHEMA} naming that intent, with its call). Stop and report.`);
      // An engine event another record accounted for since is not claimed twice (an input is recorded once).
      const accounted = chainAccounts(run.chain);
      const events = (Array.isArray(left.control.operatorEvents) ? left.control.operatorEvents : []).filter(event => !accounted.has(event?.ref));
      const status = left.control.status ?? null, accepted = typeof left.control.accepted === "boolean" ? left.control.accepted : null;
      const record = await appendChain(run, { kind: "operator_input", epoch: run.latestEpoch, inputKind: intent.kind, note: intent.note,
        control: { ...left.control, operatorEvents: events, intent: key, outcomeRecord: outcomeKey, chainedLate: true, completedAt: nowIso(),
          outcome: `The command sent the call and read its answer (${status === null ? "no answer that could be read" : `status ${status}, ${accepted ? "accepted" : "refused"} by the instance`}), `
            + `then its chain append failed (${left.chainError?.code ?? "error"}): chained by a later command with the answer it recorded in ${outcomeKey}.` },
        evidence: await evidence(run, [key, outcomeKey]) });
      completed.push({ seq: record.seq, intent: key, outcomeRecord: outcomeKey, action: call.action, status, accepted, operatorEvents: events });
      continue;
    }
    const found = typeof call.task === "string" && run.config.tasksRoot && Number.isSafeInteger(call.engineEventLinesBefore)
      ? await causedEvent({ tasksRoot: run.config.tasksRoot, task: call.task, fromLine: call.engineEventLinesBefore, action: call.action, body: call.body ?? null, accepted: null,
        accounted: chainAccounts(run.chain) }).catch(() => null)
      : null;
    const record = await appendChain(run, { kind: "operator_input", epoch: run.latestEpoch, inputKind: intent.kind, note: intent.note,
      control: { ...call, status: null, accepted: null, interrupted: true, completedAt: nowIso(), intent: key, operatorEvents: found ? [found] : [],
        outcome: `The command was interrupted after it wrote this intent and before its chain record: whether the call was sent and what the application answered is not known. ${found
          ? `The engine's record ${found.ref} (${found.kind}${found.control ? ` ${found.control}` : ""}${found.exitId ? ` ${found.exitId}` : ""}, ${found.at}) is the event the call would have caused, the first after the command read the task's events.`
          : "The engine records no event the call would have caused after the command read the task's events (or the call causes none)."} Chained by a later command.` },
      evidence: await evidence(run, [key]) });
    completed.push({ seq: record.seq, intent: key, action: call.action, operatorEvents: found ? [found] : [] });
  }
  return completed;
}

/**
 * The operator events (operatorEvents.mjs) an operator-input names (--engine-event <lw-id>#<line>): inputs made otherwise than by
 * control (the page, a hand-written call; a redo, an external edit), or one whose control command was interrupted. Each must be a
 * complete line of that task's run/events.jsonl under the run's tasks root that records an operator input, at or after the run's creation,
 * that no chain record accounts for yet (else ENGINE_EVENT_RECORDED: an input is recorded once). Returns their summaries.
 */
async function namedOperatorEvents(run, refs) {
  if (!refs.length) return [];
  ensure(run.config.tasksRoot, "INVALID_OPTION", "--engine-event names an event of the engine's tasks root, and this run names none (run.json tasksRoot).");
  ensure(new Set(refs).size === refs.length, "INVALID_OPTION", "--engine-event names the same event twice.");
  const accounted = chainAccounts(run.chain);
  const since = Date.parse(run.config.createdAt ?? "");
  const out = [];
  for (const ref of refs) {
    const match = EVENT_REF.exec(ref);
    ensure(match, "INVALID_OPTION", `--engine-event ${JSON.stringify(ref)} is not <lw-id>#<line> (the task and the line of its run/events.jsonl, from 1; audit-final lists them so).`);
    const [, task, line] = match;
    const entry = (await taskEventLines(run.config.tasksRoot, task)).find(item => item.line === Number(line));
    ensure(entry, "INVALID_OPTION", `The task ${task} has no complete line ${line} in its run/events.jsonl under ${run.config.tasksRoot}.`);
    ensure(entry.value && isOperatorEvent(entry.value), "INVALID_OPTION", `Line ${line} of ${task}'s run/events.jsonl is not an operator event (class user_action, from the user).`);
    const at = Date.parse(entry.value.at ?? "");
    ensure(!(Number.isFinite(since) && Number.isFinite(at) && at < since), "INVALID_OPTION", `${ref} is from ${entry.value.at}, before this run was made (${run.config.createdAt}): it is not an input of this run.`);
    ensure(!accounted.has(ref), "ENGINE_EVENT_RECORDED", `${ref} is already accounted for by chain record(s) ${accounted.get(ref)?.map(item => item.seq).join(", ")}: an input is recorded once. Nothing was recorded.`,
      { ref, records: accounted.get(ref)?.map(item => item.seq) });
    out.push(operatorEventSummary(task, entry));
  }
  return out;
}

/**
 * Records an operator input (every input to the application or an author outside the formal channel). engineEvents: the engine's
 * records of it, <lw-id>#<line> each (namedOperatorEvents; audit-final reconciles them). A control intent left by an interrupted control
 * command is chained first (completeLeftIntents).
 */
async function recordOperatorInputCommand(dir, { kind, note, engineEvents = [] }) {
  const run = await loadRun(dir);
  ensure(typeof kind === "string" && /^[a-z][a-z0-9_-]{0,40}$/.test(kind), "INVALID_OPTION", "--kind must be a short lower-case word (for example create, auto_on, other).");
  ensure(typeof note === "string" && note.trim(), "INVALID_OPTION", "--note must say what was input.");
  ensure(Array.isArray(engineEvents) && engineEvents.every(ref => typeof ref === "string"), "INVALID_OPTION", "--engine-event takes <lw-id>#<line>.");
  const completed = await completeLeftIntents(run);
  const operatorEvents = await namedOperatorEvents(run, engineEvents);
  const record = await appendChain(run, { kind: "operator_input", epoch: run.latestEpoch, inputKind: kind, note: note.trim(), ...(operatorEvents.length ? { operatorEvents } : {}) });
  return { recorded: true, seq: record.seq, total: operatorInputCount(run), ...(operatorEvents.length ? { operatorEvents } : {}), ...(completed.length ? { completedInterrupted: completed } : {}) };
}
export const recordOperatorInput = locked("operator-input", recordOperatorInputCommand);

/**
 * An operator input made through the instance's API (M11a part B, M10b H3 and H11; control.mjs, and prepare-run.mjs declare-limit): under
 * the run lock, perform(run, { intend }) sends the call and returns { control } (the call and its answer: method, path, body, the response
 * status, the engine events it caused and the operator event of it, operatorEvents), and the input is chained in the same step as an
 * operator input carrying that record. perform calls intend(call) just before it sends (review fix batch 9: the intent is written and
 * named as the record's evidence, so a command interrupted between the send and its record leaves a trace that audit-final lists and the
 * next control or operator-input chains; a left one is chained first here too). perform refuses (throws) before anything is sent when the
 * instance is not the run's (nothing is recorded then); a call that was sent is recorded whether the instance accepted it or not (a
 * refused attempt is an input the application received and rejected), and control.mjs then exits 1.
 */
async function operatorControlCommand(dir, { kind, note, perform }) {
  const run = await loadRun(dir);
  ensure(typeof kind === "string" && /^[a-z][a-z0-9_-]{0,40}$/.test(kind), "INVALID_OPTION", "The input kind must be a short lower-case word.");
  ensure(typeof note === "string" && note.trim(), "INVALID_OPTION", "--note must say what was input and why.");
  const completed = await completeLeftIntents(run);
  let intent = null;
  const intend = async call => {
    ensure(intent === null, "INVALID_OPTION", "A control command sends one call (one intent).");
    await fs.mkdir(path.join(run.dir, CONTROL_INTENTS), { recursive: true });
    const name = `intent-${nowIso().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.json`;
    await writeJsonExclusive(path.join(run.dir, CONTROL_INTENTS, name), { schemaVersion: CONTROL_INTENT_SCHEMA, kind, note: note.trim(), call, intendedAt: nowIso() });
    intent = `${CONTROL_INTENTS}/${name}`;
    return intent;
  };
  const { control } = await perform(run, { intend });
  let record;
  try {
    record = await appendChain(run, { kind: "operator_input", epoch: run.latestEpoch, inputKind: kind, note: note.trim(), control: { ...control, ...(intent ? { intent } : {}) },
      ...(intent ? { evidence: await evidence(run, [intent]) } : {}) });
  } catch (error) { throw await controlNotChained(run, { error, intent, kind, note: note.trim(), control }); }
  return { recorded: true, seq: record.seq, total: operatorInputCount(run), control: record.control, ...(completed.length ? { completedInterrupted: completed } : {}) };
}
export const recordOperatorControl = locked("control", operatorControlCommand);

/**
 * M11a review fix, batch 10 (finding idx 15): the error of a control whose call was sent and whose chain append then failed (CHAIN_RACE
 * when the run lock was broken or bypassed, a disk error; not a kill, which leaves only the intent). Before, the append's own error
 * went out as it was: nothing said that the call had reached the instance and how it answered, and CHAIN_RACE's advice ("run the same
 * command again") sent the call a second time, while the first, effective one stayed without a record. The chain on disk is read
 * again: when a record names the intent as evidence (this command's record was written and only its anchor failed, or another command
 * chained the intent meanwhile, its outcome unknown), the input is recorded (CONTROL_CHAIN_FAILED, naming that record and the answer).
 * Otherwise the answer is written beside the intent (controlOutcomeKey; a failure to write it is reported, and the status is in the
 * message), and CONTROL_NOT_CHAINED says that the call was sent and how the instance answered, not to run the command again, and that
 * the next operator-input or control chains the intent with that answer (status lists the intent until then; audit-final does not pass).
 */
async function controlNotChained(run, { error, intent, kind, note, control }) {
  const cause = { code: typeof error?.code === "string" ? error.code : null, message: String(error?.message ?? error) };
  const call = `${control?.method ?? "?"} ${control?.path ?? "?"}`;
  const answered = control?.status === null || control?.status === undefined ? `gave no answer that can be read${control?.error ? ` (${control.error})` : ""}`
    : `was answered with status ${control.status} (${control.accepted ? "accepted" : "refused"} by the instance)`;
  const race = cause.code === "CHAIN_RACE" ? " Another command appended to the chain at the same time: the run lock was broken or bypassed; find out which command before anything else." : "";
  const again = "Do not run the same command again: it would send the call a second time.";
  const chainNow = (await loadRun(run.dir).catch(() => null))?.chain ?? run.chain;
  const chained = intent ? chainNow.find(entry => Object.hasOwn(entry.evidence ?? {}, intent)) ?? null : null;
  if (chained) {
    const own = chained.control?.interrupted !== true;
    return new BlindError("CONTROL_CHAIN_FAILED", `${call} was sent and ${answered}. Its operator input is chained as record ${chained.seq}${own
      ? `, but writing that record's anchor failed (${cause.code ?? "error"}: ${cause.message}); the next command writes it.`
      : ` by another command that ran meanwhile, as interrupted with its outcome unknown; the answer this command read is the one given here (${cause.code ?? "error"}: ${cause.message}).`} ${again}${race}`,
    { sent: true, chained: chained.seq, status: control?.status ?? null, accepted: control?.accepted ?? null, intent, cause, control });
  }
  let outcome = null, outcomeError = null;
  if (intent) {
    const key = controlOutcomeKey(intent);
    try {
      await writeJsonExclusive(path.join(run.dir, ...key.split("/")), { schemaVersion: CONTROL_OUTCOME_SCHEMA, intent, kind, note, control, chainError: cause, writtenAt: nowIso() });
      outcome = key;
    } catch (caught) { outcomeError = `${caught?.code ?? "error"}: ${caught?.message ?? caught}`; }
  }
  const trace = intent
    ? `Its intent ${intent}${outcome ? ` and its answer ${outcome} stay` : ` stays (its answer could not be written beside it: ${outcomeError})`} in the run: \`status\` lists the intent (controlIntentsLeft), `
      + `\`next\` gives check_control, and audit-final does not pass until it is chained. The next \`operator-input --run ${run.dir} --kind <kind> --note "<...>"\` or \`control\` chains it first, `
      + `as the ${kind} input it was${outcome ? ", with the answer recorded beside it" : ", its outcome unknown (the status is the one given here)"}.`
    : "The command wrote no intent, so nothing in the run shows this input: record it with operator-input.";
  return new BlindError("CONTROL_NOT_CHAINED", `${call} was sent and ${answered}, but its operator input was not chained: the chain append failed (${cause.code ?? "error"}: ${cause.message}). `
    + `${again} ${trace}${race}`, { sent: true, chained: null, status: control?.status ?? null, accepted: control?.accepted ?? null, intent, outcome, outcomeError, cause, control });
}

// ---- intake: relay inbox -> queued ---------------------------------------------------------------

async function relayStatus(config) {
  const status = await getJson(`${config.relayOrigin}/__status`);
  ensure(status?.mode === "human_in_the_loop" && typeof status.runtimeRoot === "string" && samePath(status.runtimeRoot, config.relayRuntime), "RELAY_MISMATCH",
    `The relay at ${config.relayOrigin} does not serve ${config.relayRuntime}.`);
  ensure(status.model === config.relayModel, "RELAY_MISMATCH", `The relay reports model ${status.model}, the run expects ${config.relayModel}.`);
  return status;
}

/**
 * The engine call a relay request belongs to: the one call under the tasks root whose request.md has the request's bytes.
 * M10b: a call carried with its task from an earlier instance (run.json carriedCalls) is never a candidate, since no request
 * of this run can answer it; when only carried calls have the bytes, the request is refused (ENGINE_CALL_CARRIED), and a
 * carry manifest that cannot be used refuses every binding (CARRY_MANIFEST_INVALID): nothing is written for the request.
 */
async function engineBinding(config, promptSha) {
  if (!config.tasksRoot) return null;
  const carried = await loadCarriedCalls(config);
  ensure(!carried?.problem, "CARRY_MANIFEST_INVALID", `This run's carried calls cannot be told apart (${carried?.problem}); no request is bound to an engine call until the carry manifest is the one run.json names. Stop and report.`);
  const matches = [], carriedMatches = [];
  for (const task of await fs.readdir(config.tasksRoot).catch(() => [])) {
    if (!/^lw-[0-9a-f-]{36}$/.test(task)) continue;
    const calls = path.join(config.tasksRoot, task, "calls");
    for (const call of await fs.readdir(calls).catch(() => [])) {
      if (!/^call-[0-9a-f-]{36}$/.test(call)) continue;
      const bytes = await fs.readFile(path.join(calls, call, "request.md")).catch(() => null);
      if (bytes && sha256(bytes) === promptSha) (carried?.calls.has(carriedKey(task, call)) ? carriedMatches : matches).push({ taskId: task, callId: call, requestMdSha256: sha256(bytes) });
    }
  }
  ensure(matches.length > 0 || carriedMatches.length === 0, "ENGINE_CALL_CARRIED",
    `Only call(s) carried from an earlier instance (${carriedMatches.map(item => `${item.taskId}/${item.callId}`).join(", ")}) have this request's bytes; a request of this run never binds a carried call. Nothing was taken in; stop and report.`,
    { carried: carriedMatches });
  ensure(matches.length === 1, matches.length ? "ENGINE_CALL_AMBIGUOUS" : "ENGINE_CALL_NOT_FOUND",
    `${matches.length} engine call(s) under ${config.tasksRoot} have this request's bytes; exactly one is required (identity is taskId + callId + prompt sha256).`);
  const meta = await readOptionalJson(path.join(config.tasksRoot, matches[0].taskId, "calls", matches[0].callId, "meta.json"));
  return { ...matches[0], stageId: meta?.stageId ?? null, statusAtIntake: meta?.status ?? null, modelId: meta?.model?.id ?? null, channel: meta?.channel ?? null };
}

/** Queues every live relay request not yet in the run: packet, identity and manifest, then the chain record. */
async function intakeCommand(dir, { epoch }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const { config } = run;
  const inbox = path.join(config.relayRuntime, "inbox");
  let live;
  if (config.relayOrigin) live = (await relayStatus(config)).pending;
  else live = (await fs.readdir(inbox).catch(() => [])).filter(name => RELAY_REQUEST.test(name));
  const known = new Set();
  for (const request of run.requests.values()) {
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json"));
    if (identity) known.add(identity.relay.requestName);
  }
  // A request that left the inbox before its intake never reached an author: it is chained (intake_skipped) once,
  // and audit-final lists it and does not pass.
  const skippedBefore = new Set(run.skippedIntakes.map(item => item.requestName));
  const fresh = live.filter(name => RELAY_REQUEST.test(name) && !known.has(name) && !skippedBefore.has(name))
    .sort((a, b) => Number(RELAY_REQUEST.exec(a)[1]) - Number(RELAY_REQUEST.exec(b)[1]) || a.localeCompare(b));
  const instruction = isCodexRun(config) ? await loadCodexInstruction(config.instruction.version === DIRECT_INSTRUCTION_VERSION ? DIRECT_INPUT_PROTOCOL : undefined)
    : await loadInstruction(config.instruction.version);
  const queued = [], skipped = [];
  const recovered = await completeInterruptedIntake(run, fresh, inbox);
  if (recovered?.queued) { queued.push(recovered.queued); fresh.splice(fresh.indexOf(recovered.queued.requestName), 1); }
  for (const name of fresh) {
    let bytes;
    try { bytes = await readRegular(path.join(inbox, name)); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const reason = "left the inbox before intake (answered, timed out or aborted); no author was dispatched for it";
      const record = await appendChain(run, { kind: "intake_skipped", epoch: run.latestEpoch, requestName: name, reason });
      skipped.push({ requestName: name, reason, seq: record.seq });
      continue;
    }
    const record = JSON.parse(bytes.toString("utf8"));
    const messages = record.request?.messages;
    ensure(Array.isArray(messages) && messages.length === 1 && messages[0]?.role === "user" && typeof messages[0].content === "string", "INVALID_RELAY_REQUEST",
      `${name} does not carry exactly one user message with text; the engine sends one.`);
    ensure(record.id === RELAY_REQUEST.exec(name)[1], "INVALID_RELAY_REQUEST", `${name} names relay id ${record.id}.`);
    const requestBytes = Buffer.from(messages[0].content, "utf8");
    const promptSha = sha256(requestBytes);
    const engine = await engineBinding(config, promptSha);
    const label = requestLabel(run.requests.size + 1);
    const manifest = await writePacket({ packetDir: packetDir(run, label), requestBytes, instruction });
    await fs.mkdir(path.join(run.dir, "state"), { recursive: true });
    await fs.mkdir(stateDir(run.dir, label));
    const identity = {
      schemaVersion: "lightweight-blind-identity-v1", label, queuedAt: nowIso(),
      relay: { requestName: name, id: record.id, inboxFile: path.join(inbox, name), inboxSha256: sha256(bytes), receivedAt: record.receivedAt ?? null,
        relayModel: record.relayModel ?? null, requestedModel: record.requestedModel ?? null },
      prompt: { sha256: promptSha, bytes: requestBytes.length },
      engine, identityKey: `${engine?.taskId ?? "no-task"}:${engine?.callId ?? "no-call"}:${promptSha}`,
      modelIdentity: { relayModel: record.relayModel ?? null, requestedModel: record.requestedModel ?? null, engineModelId: engine?.modelId ?? null, expected: config.relayModel,
        truthful: record.relayModel === config.relayModel && record.requestedModel === config.relayModel && (!engine || engine.modelId === config.relayModel) },
    };
    await writeJsonExclusive(path.join(stateDir(run.dir, label), "identity.json"), identity);
    await writeJsonExclusive(path.join(stateDir(run.dir, label), "packet-manifest.json"), manifest);
    // The chain rests on the coordinator's copy of the request, not on the packet an author can write into (a
    // changed packet is that request's contamination at the audit, not a broken chain for the whole run).
    await writeExclusive(path.join(stateDir(run.dir, label), REQUEST_COPY), requestBytes);
    await appendChain(run, { kind: "transition", req: label, from: null, to: "queued", epoch: run.latestEpoch,
      evidence: await evidence(run, [`state/${label}/identity.json`, `state/${label}/packet-manifest.json`, `state/${label}/${REQUEST_COPY}`]) });
    run.requests.set(label, newRequest(label));
    queued.push(queuedEntry(label, identity, manifest));
  }
  return { queued, skipped, alreadyKnown: live.filter(name => known.has(name)), skippedEarlier: live.filter(name => skippedBefore.has(name)),
    ...(recovered?.moved ? { movedInterruptedIntake: recovered.moved } : {}) };
}
export const intake = locked("intake", intakeCommand);

const newRequest = label => ({ label, state: "queued", transitions: [], claims: 0, claimEpoch: null, abandoned: [] });
const queuedEntry = (label, identity, manifest, extra = {}) => ({ label, requestName: identity.relay.requestName, promptSha256: identity.prompt.sha256, bytes: identity.prompt.bytes,
  identityKey: identity.identityKey, overlongLines: manifest.wrapped?.overlongLines.length ?? 0, parts: manifest.parts.length, ...extra });

/**
 * A packet or state directory at the next label, left by an intake interrupted before its chain record. It is taken
 * over (its queued record written now) when it is complete and whole: identity, manifest and request copy present, the
 * packet as its manifest registers it, and its relay request still live, unanswered and unchanged in the inbox. Otherwise
 * it is moved aside (the packet within the packets root as .interrupted-<label>-..., the state directory to
 * interrupted/), the move is chained as a recovery, and the label is used afresh. Nothing left there was ever
 * dispatched: an intake that did not finish returned no label.
 */
async function completeInterruptedIntake(run, fresh, inbox) {
  const label = requestLabel(run.requests.size + 1);
  const leftPacket = packetDir(run, label), leftState = stateDir(run.dir, label);
  const packetLeft = await exists(leftPacket), stateLeft = await exists(leftState);
  if (!packetLeft && !stateLeft) return null;
  const read = name => readOptionalJson(path.join(leftState, name)).catch(() => null);
  const identity = await read("identity.json"), manifest = await read("packet-manifest.json");
  const copy = await fs.readFile(path.join(leftState, REQUEST_COPY)).catch(() => null);
  const name = identity?.relay?.requestName ?? null;
  let whole = Boolean(packetLeft && identity && manifest && copy && identity.label === label && fresh.includes(name)
    && sha256(copy) === identity.prompt?.sha256 && manifest.request?.sha256 === identity.prompt?.sha256);
  if (whole) {
    const inboxBytes = await readRegular(path.join(inbox, name)).catch(() => null);
    whole = Boolean(inboxBytes) && sha256(inboxBytes) === identity.relay.inboxSha256 && (await packetState(leftPacket, manifest)).intact;
  }
  if (whole) {
    await appendChain(run, { kind: "transition", req: label, from: null, to: "queued", epoch: run.latestEpoch, completesInterruptedIntake: true,
      evidence: await evidence(run, [`state/${label}/identity.json`, `state/${label}/packet-manifest.json`, `state/${label}/${REQUEST_COPY}`]) });
    run.requests.set(label, newRequest(label));
    return { queued: queuedEntry(label, identity, manifest, { completedInterruptedIntake: true }) };
  }
  const moved = {
    packet: packetLeft ? await moveAside(leftPacket, packetsRootOf(run.dir, run.config), `.interrupted-${label}`) : null,
    state: stateLeft ? runRelative(run, await moveAside(leftState, interruptedDir(run.dir), `intake-${label}`)) : null,
  };
  const movedIdentity = moved.state && identity ? `${moved.state}/identity.json` : null;
  await appendChain(run, { kind: "recovery", action: "interrupted_record_moved", command: "intake", epoch: run.latestEpoch, label, requestName: name,
    reason: `an earlier intake was interrupted before the queued record of ${label}${name ? ` (${name})` : ""}; what it left is incomplete, changed, or its relay request is no longer waiting, so it is moved aside and ${label} is used afresh`,
    moved, evidence: movedIdentity ? await evidence(run, [movedIdentity]) : {} });
  return { moved };
}

// ---- dispatch ------------------------------------------------------------------------------------

async function claims(run, label) {
  const names = (await fs.readdir(stateDir(run.dir, label))).filter(name => /^dispatch\.claim(?:-\d+)?\.json$/.test(name)).sort((a, b) => a.length - b.length || a.localeCompare(b));
  const out = [];
  for (const name of names) out.push({ name, value: await readRecord(path.join(stateDir(run.dir, label), name), "RECORD_TORN",
    "A claim record is written whole or not at all by this harness; an unreadable one was cut off by an older harness or changed. Stop and report.") });
  return out;
}

/**
 * The deployment checks of a run that requires them (run-01; blind-procedure.md section 8, M9 step 0), each the latest
 * deployment/verify-<kind>-<time>.json: prepare-run.mjs verify-instance and verify-first-call (the instance and its
 * first call), verifyAuthorSelftest (a real Plan author walked claim -> Agent tool -> publish -> audit-final in a
 * self-test run) and verifyProbes (the probes were rerun for this run with the Agent tool). claim refuses until all
 * have passed. In a run with stopGates a record passes only when it also shows the checks of STOP_GATE_DEPLOYMENT_CHECKS true (review fix,
 * chunk 2, finding idx 3).
 */
export const DEPLOYMENT_CHECKS = Object.freeze(["instance", "first-call", "author-selftest", "probes"]);
const DEPLOYMENT_RECORD = /^verify-(instance|first-call|author-selftest|probes)-.+\.json$/;
/**
 * Review fix, chunk 2 (finding idx 3; implementation-log "M11b 第 3 次尝试准备 复核修复"): the checks that the latest deployment record of each
 * kind must show true in a run with stopGates, beside passed: the ones the attempt-3 harness added (owner decision Q3 (a), (c)), verify-instance
 * runStopGates and verify-author-selftest and verify-probes noInstructionFiles. A record without them (written by a harness before them, for
 * example a verification run by mistake from an older checkout, which still writes passed) has not passed for such a run, as a record without
 * the tool-offering checks has not for a run with programToolSelftest (M11b attempt 1). A run without stopGates (every run before attempt 3)
 * reads its records as before.
 * Review fix, chunk 3 (finding idx 8): with them verify-author-selftest and verify-probes contextRecorded, and verify-probes oneClaudeCodeVersion.
 * Review fix, chunk 4 (finding idx 10): and verify-first-call executionInterpreterInInstance (prepare-run.mjs executionInterpreterOf: the task's execution
 * configuration names an interpreter inside the instance; a configuration carried with the task names the interpreter of the instance it came from).
 */
export const STOP_GATE_DEPLOYMENT_CHECKS = Object.freeze({ instance: Object.freeze(["runStopGates"]), "first-call": Object.freeze(["executionInterpreterInInstance"]),
  "author-selftest": Object.freeze(["noInstructionFiles", "contextRecorded"]), probes: Object.freeze(["noInstructionFiles", "contextRecorded", "oneClaudeCodeVersion"]) });
/**
 * Review fix, chunk 3: what else deploymentChecks requires in a run with stopGates (only tightening; a run without them reads as before):
 *   - finding idx 7: every verify-author-selftest and verify-probes record of the run is read (instructionFileRecords), and one that shows an
 *     instruction file injected into a self-test author's or a probe's context, or one that cannot be read, keeps that check from passing for
 *     this run, as a record that shows a self-test author ran a program does (D6, authorProgramRunRecords): a later verification with another
 *     author or other probes does not replace it (blind-procedure.md section 16 step 9, decision B11: stop and report);
 *   - finding idx 8: the probes ran on the build of the latest author self-test (claudeCodeVersion of both latest records; probes'
 *     claudeCodeVersion: { probes, selfTest, same }), the build claim then requires of the coordinator session (M10b H7).
 * Owner decision R2 of 2026-10-01 (M11b attempt 4 preparation): a run made with an instruction that names its reading tools (v4: Read alone;
 * selftestReadOnlyTools) needs its latest verify-author-selftest record to show selftestReadOnly true (every self-test author called no tool but
 * those and the hand-back), and no verify-author-selftest record of the run to show a self-test author of this run that called another tool, or
 * to be unreadable (otherToolRecords): a later self-test walked by another author does not replace it (R2: stop and report to the owner; no new
 * author to get a pass). Only tightening, for such runs only; a run made with v1, v2 or v3 reads its records as before.
 */
async function deploymentChecks(run) {
  if (isCodexRun(run.config)) return codexDeploymentChecks(run);
  const names = (await fs.readdir(deploymentDir(run.dir)).catch(() => [])).filter(name => DEPLOYMENT_RECORD.test(name)).sort();
  const latest = {};
  for (const name of names) latest[DEPLOYMENT_RECORD.exec(name)[1]] = name;
  const out = {};
  const values = {};
  for (const kind of DEPLOYMENT_CHECKS) {
    const value = latest[kind] ? await readOptionalJson(path.join(deploymentDir(run.dir), latest[kind])) : null;
    values[kind] = value;
    out[kind] = { file: latest[kind] ?? null, passed: value?.passed === true };
    // M11b attempt 1: a run whose requests may offer a tool that runs programs needs its latest author self-test to be a tool-offering
    // one, walked by an author that ran no program: a record that does not show both (for example one made by a harness before this
    // requirement) has not passed for this run.
    // M11b fix (2026-09-30; decision D6 of section 15, now enforced): only the latest record was read, so a later self-test walked by
    // another author that ran no program opened the gate over an earlier record whose author did (the selection among authors D6 forbids).
    // Every verify-author-selftest record of the run is read: one that shows a self-test author of this run ran a program, or one that
    // cannot be read, keeps the check from passing for this run (programRunRecords; authorProgramRunRecords says which records show it).
    // The coordinator stops and reports; whether to go on (with a new blind run, reinit-blind-run) is the owner's decision.
    if (kind === "author-selftest" && run.config.programToolSelftest === true) {
      out[kind].programToolSelftest = value?.checks?.programToolOffered === true && value?.checks?.noAuthorRanProgram === true;
      out[kind].programRunRecords = await authorProgramRunRecords(run, names.filter(name => DEPLOYMENT_RECORD.exec(name)[1] === "author-selftest"));
      out[kind].passed = out[kind].passed && out[kind].programToolSelftest && out[kind].programRunRecords.length === 0;
    }
    // Owner decision R2 (M11b attempt 4): a run made with v4 needs the read-only self-test, shown by the latest record (selftestReadOnly) and
    // contradicted by no record of the run (otherToolRecords).
    if (kind === "author-selftest" && selftestReadOnlyTools(run.config)) {
      out[kind].selftestReadOnly = value?.checks?.selftestReadOnly === true;
      out[kind].otherToolRecords = await otherToolRecordsOf(run, names.filter(name => DEPLOYMENT_RECORD.exec(name)[1] === "author-selftest"));
      out[kind].passed = out[kind].passed && out[kind].selftestReadOnly && out[kind].otherToolRecords.length === 0;
    }
    // Review fix, chunk 2 (finding idx 3): a run with stopGates also needs the attempt-3 checks in the record itself (stopGateChecks).
    const required = run.config.stopGates ? STOP_GATE_DEPLOYMENT_CHECKS[kind] ?? [] : [];
    if (required.length) {
      out[kind].stopGateChecks = Object.fromEntries(required.map(name => [name, value?.checks?.[name] === true]));
      out[kind].passed = out[kind].passed && required.every(name => out[kind].stopGateChecks[name]);
    }
    // Review fix, chunk 3 (finding idx 7): an injection shown by any record of the run keeps the check shut (instructionFileRecords).
    if (run.config.stopGates && (kind === "author-selftest" || kind === "probes")) {
      out[kind].instructionFileRecords = await instructionFileRecords(run, kind, names.filter(name => DEPLOYMENT_RECORD.exec(name)[1] === kind));
      out[kind].passed = out[kind].passed && out[kind].instructionFileRecords.length === 0;
    }
  }
  // Review fix, chunk 3 (finding idx 8): the probes on the self-test's build.
  if (run.config.stopGates) {
    const build = value => (typeof value?.claudeCodeVersion === "string" ? value.claudeCodeVersion : null);
    const probes = build(values.probes), selfTest = build(values["author-selftest"]);
    out.probes.claudeCodeVersion = { probes, selfTest, same: probes !== null && probes === selfTest };
    out.probes.passed = out.probes.passed && out.probes.claudeCodeVersion.same;
  }
  return out;
}

/**
 * Review fix, chunk 3 (finding idx 7): the records of kind (verify-author-selftest or verify-probes; file names in the run's deployment/
 * directory) that show an instruction file injected into a self-test author's or a probe's context, and those that cannot be read (written
 * whole or not at all by this harness; one that cannot be read may hide such a context). A verify-author-selftest record shows it when its
 * self-test is one of this run (checks.offlineRun and checks.freshSelftest, as authorProgramRunRecords) and an entry of its instructionFiles
 * lists a file or an unreadable attachment (not noInstructionFiles false alone: that is false as well for an author transcript that was not
 * chained, where nothing was seen); a verify-probes record when a probe lists a file or an unreadable attachment. Only a record's own lists
 * count, so a record without them (made by hand, or by a harness before the attempt-3 checks) shows nothing here.
 */
async function instructionFileRecords(run, kind, names) {
  const out = [];
  const shows = (files, unreadable) => (Array.isArray(files) && files.length > 0) || (Number.isFinite(unreadable) && unreadable > 0);
  for (const name of names) {
    let value;
    try { value = await readJson(path.join(deploymentDir(run.dir), name)); }
    catch (error) { out.push({ file: name, unreadable: error.code ?? error.message }); continue; }
    if (kind === "author-selftest") {
      const ofThisRun = value?.checks?.offlineRun === true && value?.checks?.freshSelftest === true;
      const shown = ofThisRun && Array.isArray(value?.instructionFiles) ? value.instructionFiles.filter(item => shows(item?.files, item?.unreadableAttachments)) : [];
      if (shown.length) out.push({ file: name, requests: [...new Set(shown.map(item => item?.label ?? null))] });
    } else {
      const shown = Array.isArray(value?.probes) ? value.probes.filter(probe => shows(probe?.instructionFiles, probe?.instructionAttachmentsUnreadable)) : [];
      if (shown.length) out.push({ file: name, probes: shown.map(probe => probe?.agentId ?? probe?.file ?? null) });
    }
  }
  return out;
}

/** Review fix, chunk 2 (finding idx 3): the stop-gate checks the latest records do not show true, as "verify-<kind> <check>". */
const missingStopGateChecks = checks => DEPLOYMENT_CHECKS.flatMap(kind => Object.entries(checks[kind]?.stopGateChecks ?? {}).filter(([, holds]) => !holds).map(([name]) => `verify-${kind} ${name}`));

/**
 * M11b fix (D6 enforced): the verify-author-selftest records of a run (file names in its deployment/ directory) that show a self-test author
 * of this run ran a program, and those that cannot be read (a record is written whole or not at all by this harness; one that cannot be read
 * may hide such an author).
 * M11b fix, recheck round 1: a record shows it when its self-test is one of this run (checks.offlineRun and checks.freshSelftest: an offline
 * run created at or after this run) and that self-test's audit-final lists an author's program runs (programToolSelftest.authorRanPrograms
 * not empty: the requests). noAuthorRanProgram false alone does not show it: it is false as well when the self-test could not be audited
 * (a self-test run whose chain does not verify: authorRanPrograms null, no author seen). Before, such a record kept the gate shut for good,
 * named as D6, although no author had run anything. A record of a run that is not a self-test of this run (an earlier run's self-test, a
 * live run) names no self-test author of this run either. Such records fail by themselves only (the latest record is what passes or not).
 */
async function authorProgramRunRecords(run, names) {
  const out = [];
  for (const name of names) {
    let value;
    try { value = await readJson(path.join(deploymentDir(run.dir), name)); }
    catch (error) { out.push({ file: name, unreadable: error.code ?? error.message }); continue; }
    const ran = Array.isArray(value?.programToolSelftest?.authorRanPrograms) ? value.programToolSelftest.authorRanPrograms : [];
    const ofThisRun = value?.checks?.offlineRun === true && value?.checks?.freshSelftest === true;
    if (ofThisRun && ran.length) out.push({ file: name, requests: ran.map(item => item?.label ?? null) });
  }
  return out;
}

/**
 * Owner decision R2 of 2026-10-01 (M11b attempt 4 preparation): the tools a self-test author may call for a run made with an instruction that
 * names its reading tools (common.mjs INSTRUCTIONS readTools; v4: Read): those, then the hand-back (HANDBACK_TOOL, Claude Code's delivery
 * channel). null for a run made with an instruction that names none (v1, v2, v3): verify-author-selftest and the dispatch gate read such a run
 * as before.
 */
export function selftestReadOnlyTools(config) {
  const version = config?.instruction?.version;
  const pinned = typeof version === "string" && Object.hasOwn(INSTRUCTIONS, version) ? INSTRUCTIONS[version] : null;
  return Array.isArray(pinned?.readTools) && pinned.readTools.length > 0 ? Object.freeze([...pinned.readTools, HANDBACK_TOOL]) : null;
}

/**
 * Owner decision R2: the tool calls of a parsed author transcript by tool name (toolCalls; names sorted) and those of a tool not in allowed
 * (otherTools). An assistant block of a server or MCP tool's call (a block type ending in tool_use, which parseTranscript keeps among its
 * unknownBlocks) counts as a call of another tool, named "(<type>[ <name>])": it is a tool the author called, whatever its name.
 */
export function authorToolCalls(parsed, allowed) {
  const counts = new Map();
  const count = name => counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const use of parsed?.toolUses ?? []) count(String(use?.name));
  for (const block of parsed?.unknownBlocks ?? []) if (/tool_use$/.test(String(block?.type))) count(`(${block.type}${typeof block.block?.name === "string" ? ` ${block.block.name}` : ""})`);
  const toolCalls = Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { toolCalls, otherTools: Object.fromEntries(Object.entries(toolCalls).filter(([name]) => !allowed.includes(name))) };
}

/**
 * Owner decision R2: the verify-author-selftest records of a run made with v4 (file names in its deployment/ directory) that show a self-test
 * author of this run called a tool other than Read and the hand-back, and those that cannot be read (one that cannot be read may hide such an
 * author), as authorProgramRunRecords for D6. A record shows it when its self-test is one of this run made with the run's instruction
 * (checks.offlineRun, checks.freshSelftest and checks.sameInstruction: a self-test made with another instruction, for example v3, which names
 * Grep and Glob, fails by itself and says nothing of v4's authors) and an author of its readOnlySelftest list has otherTools. Such records keep
 * the dispatch gate shut for good; any other failing record fails by itself only.
 */
async function otherToolRecordsOf(run, names) {
  const out = [];
  for (const name of names) {
    let value;
    try { value = await readJson(path.join(deploymentDir(run.dir), name)); }
    catch (error) { out.push({ file: name, unreadable: error.code ?? error.message }); continue; }
    const ofThisRun = value?.checks?.offlineRun === true && value?.checks?.freshSelftest === true && value?.checks?.sameInstruction === true;
    const authors = Array.isArray(value?.readOnlySelftest?.authors) ? value.readOnlySelftest.authors : [];
    const shown = authors.filter(item => item?.otherTools && typeof item.otherTools === "object" && Object.keys(item.otherTools).length > 0);
    if (ofThisRun && shown.length) out.push({ file: name, requests: shown.map(item => ({ label: item.label ?? null, kind: item.kind ?? null, tools: item.otherTools })) });
  }
  return out;
}
/** A record of otherToolRecordsOf as the dispatch gate names it: "<file>: req-0001 (Grep 1, Bash 2)", or "<file> unreadable: <code>". */
const otherToolRecordText = item => (item.unreadable ? `${item.file} unreadable: ${item.unreadable}`
  : `${item.file}: ${item.requests.map(request => `${request.label}${request.kind && request.kind !== "author" ? ` ${request.kind}` : ""} (${Object.entries(request.tools).map(([tool, n]) => `${tool} ${n}`).join(", ")})`).join("; ")}`);

/**
 * The Agent tool call that starts the author: in the foreground (run_in_background false). A background start is refused at
 * publication (meta.json requestShape background: backgroundSigns). Every Agent-tool subagent of the desktop app of 2026-09-26,
 * foreground ones too, is told to hand its report back through SubagentHandback; the answer is then that hand-back's message
 * (transcripts.mjs authorAnswer, M8.1).
 */
function spawnOf(claim) {
  if (claim.authorChannel === CODEX_CHANNEL) return { channel: CODEX_CHANNEL, prompt: claim.prompt, packetDir: claim.packetDir, manifestFile: claim.manifestFile, claimToken: claim.token };
  return { subagent_type: claim.agentType, description: claim.description, prompt: claim.prompt, run_in_background: false };
}

/**
 * The gate every command that returns a spawn prompt passes first (claim, and redispatch, including its completion of an
 * interrupted redispatch): in a run that requires the deployment checks, the latest record of each has passed, and (M11a part B,
 * M10b H7) the Claude Code build the author will run on, this coordinator session's (claudeCode is for tests only), is the one the
 * latest verify-author-selftest record verified. Claude Code updates itself; a build no self-test has seen may write what the audit
 * rules do not know yet (credential_org came so with 2.1.284). An update takes effect when a session restarts, and a restarted or
 * taken-over session's first dispatch is often a redispatch (next gives wait_or_redispatch before claim), so redispatch is gated
 * as claim is (M11a review batch 11, finding idx 20). Refuses with DEPLOYMENT_UNVERIFIED before anything is written.
 */
async function dispatchGate(run, { claudeCode = null } = {}) {
  return withOpaqueDigestWindow(() => readDispatchGate(run, { claudeCode }));
}
async function readDispatchGate(run, { claudeCode }) {
  if (isCodexRun(run.config)) {
    await loadRunCodexProfile(run);
    if (run.config.deploymentChecksRequired) {
      const checks = await codexDeploymentChecks(run, { requireBound: true });
      ensure(CODEX_DEPLOYMENT_CHECKS.every(kind => checks[kind]?.passed === true), "DEPLOYMENT_UNVERIFIED", "The measured Codex channel and this stage's real packet must pass their deployment checks before dispatch.", checks);
    }
    return;
  }
  if (!run.config.deploymentChecksRequired) return;
  const checks = await deploymentChecks(run);
  const readOnly = selftestReadOnlyTools(run.config);
  ensure(DEPLOYMENT_CHECKS.every(kind => checks[kind].passed), "DEPLOYMENT_UNVERIFIED",
    "This run dispatches only after its deployment checks have all passed (blind-procedure.md section 8, M9 step 0): prepare-run.mjs verify-instance and verify-first-call, "
    + "blind.mjs verify-author-selftest (a real Plan author sent the spawn prompt verbatim with the Agent tool after claim, in a self-test run whose offlineSelftest passed"
    + `${run.config.programToolSelftest === true ? "; for this run a tool-offering self-test whose request offered a tool that runs programs and whose author ran none, sections 8 and 10" : ""}`
    // Owner decision R2 (M11b attempt 4): a run made with v4.
    + `${readOnly ? `; for this run, made with an author instruction that names ${readOnly.slice(0, -1).join(", ")} alone, a self-test whose authors called no tool but ${readOnly.join(" and ")}, `
      + "check selftestReadOnly, owner decision R2 of 2026-10-01" : ""}) `
    + `and blind.mjs verify-probes (the probes rerun for this run with the Agent tool). Their latest records in ${deploymentDir(run.dir)}: `
    + `${DEPLOYMENT_CHECKS.map(kind => `verify-${kind} ${checks[kind].file ?? "none"} ${checks[kind].passed ? "passed" : "not passed"}`).join(", ")}.`
    // M11b fix (D6 enforced): a self-test author of this run ran a program; no later self-test replaces that record.
    + `${checks["author-selftest"].programRunRecords?.length ? ` A self-test author of this run ran a program of its own, or a self-test record cannot be read (${checks["author-selftest"].programRunRecords
      .map(item => `${item.file}${item.unreadable ? ` unreadable: ${item.unreadable}` : `: ${item.requests.join(", ")}`}`).join("; ")}): `
      + "blind-procedure.md section 15, decision D6: stop and report to the owner; a later self-test walked by another author does not replace it (going on, with a new blind run made by "
      + "prepare-run.mjs reinit-blind-run, is the owner's decision)." : ""}`
    // Owner decision R2 (M11b attempt 4): the latest record does not show the read-only self-test, or a record shows a self-test author of this
    // run that called another tool (no later self-test replaces it).
    + `${readOnly && checks["author-selftest"].selftestReadOnly !== true ? ` Its latest verify-author-selftest record does not show selftestReadOnly true (${checks["author-selftest"].file ?? "no record"}): `
      + "a run made with v4 dispatches only after a self-test whose authors called no tool but those its instruction names and the hand-back (a record written by a harness "
      + "before this check has not passed for it)." : ""}`
    + `${checks["author-selftest"].otherToolRecords?.length ? ` A self-test author of this run called a tool other than ${readOnly.join(" and ")}, or a self-test record cannot be read `
      + `(${checks["author-selftest"].otherToolRecords.map(otherToolRecordText).join("; ")}): owner decision R2 of 2026-10-01: stop and report to the owner; a later self-test walked by `
      + "another author does not replace it (no new author is sent to get a pass)." : ""}`
    // Review fix, chunk 2 (finding idx 3): a record without the attempt-3 checks, in a run with stopGates.
    + `${missingStopGateChecks(checks).length ? " A run with stopGates (M11b attempt 3) needs its latest verify-instance record to show runStopGates, its latest verify-first-call record executionInterpreterInInstance "
      + "(the task's execution configuration names an interpreter inside the instance), and its latest verify-author-selftest and "
      + "verify-probes records to show noInstructionFiles and contextRecorded (verify-probes also oneClaudeCodeVersion), true (a record written by a harness before these checks has not passed "
      + `for it; redo that verification with this harness): not shown by ${missingStopGateChecks(checks).join(", ")}.` : ""}`
    // Review fix, chunk 3 (finding idx 7): an injection shown by an earlier verification of this run; no later one replaces it.
    + `${[...(checks["author-selftest"].instructionFileRecords ?? []), ...(checks.probes.instructionFileRecords ?? [])].length ? " An instruction file was injected into the context of a "
      + `self-test author or a probe of this run, or such a record cannot be read (${[...(checks["author-selftest"].instructionFileRecords ?? []), ...(checks.probes.instructionFileRecords ?? [])]
        .map(item => `${item.file}${item.unreadable ? ` unreadable: ${item.unreadable}` : `: ${(item.requests ?? item.probes).join(", ")}`}`).join("; ")}): blind-procedure.md section 16 step 9 `
      + "(decision B11, the principle of D6): stop and report to the owner; a later verification with another author or other probes does not replace it." : ""}`
    // Review fix, chunk 3 (finding idx 8): the probes and the author self-test on one build.
    + `${checks.probes.claudeCodeVersion && !checks.probes.claudeCodeVersion.same ? " A run with stopGates needs its probes on the build of its author self-test: the latest verify-probes "
      + `record names ${checks.probes.claudeCodeVersion.probes ?? "no single build"}, the latest verify-author-selftest record ${checks.probes.claudeCodeVersion.selfTest ?? "no single build"}.` : ""}`
    + " Nothing was dispatched.",
    checks);
  const selfTested = await selfTestedClaudeCode(run);
  const current = claudeCode ?? await currentClaudeCode(run);
  const tested = selfTested.latest?.version ?? null;
  ensure(tested !== null && current.version !== null && current.version === tested, "DEPLOYMENT_UNVERIFIED",
    `The Claude Code build this session runs on (${current.version ?? `unknown: ${current.reason}`}) is not the build the latest verify-author-selftest record verified `
    + `(${tested ?? `unknown: ${selfTested.latest?.source ?? "no record"}`}; ${selfTested.latest?.file ?? "no record"}). Authors run on the coordinator's build, and the self-test is what shows `
    + "that the audit rules know what that build writes (blind-procedure.md sections 8 and 14). Redo the author self-test on this build (blind.mjs verify-author-selftest with a new self-test run) "
    + `before dispatching; whether to pin the build is the owner's decision. Installed builds: ${(current.installed?.builds ?? []).join(", ") || "none found"}. Nothing was dispatched.`,
    { current: { version: current.version, reason: current.reason ?? null, transcript: current.transcript ?? null }, selfTested: selfTested.latest, installed: current.installed ?? null });
}

// ---- stop gates (M11b attempt 3; owner decision Q3 (a) and (b) of 2026-09-30; blind-procedure.md section 15, rules D7 and D8) ------------

/**
 * run.json stopGates, which prepare-run.mjs gives every run it prepares (blind.mjs init --stop-gates): with contamination, a chained per-request
 * audit that found its request contaminated stops the run (D7); with acceptanceLost, a close that can never meet passedExceptClosed stops it
 * (D8), and so does a request that is not closed but whose abandoned attempt received operator input (an interrupted attempt: the request then
 * fails audit-final for good, as such a close would; the coordinator's extension of D8 by the same principle, implementation-log M11b attempt 3
 * part A). A stopped run's claim and redispatch refuse before they write anything (CONTAMINATION_STOP, ACCEPTANCE_LOST) and next names the
 * pre-written steps (STOP_STEPS). A run without the field (every run made before, and init without the switch) behaves exactly as before:
 * nothing of this is read or computed for it. The gates only stop a run; no audit judgement changes (the audit rules were v13 when the gates came;
 * each later version changed the per-request audit only. M287 part A, owner decision H4: a D7 stop of a run with misjudgementHold may be held
 * instead, withMisjudgementHold, and a reaudit chains a new audit beside audit.json, never rewriting it).
 * Review fixes, chunk 1 (implementation-log "M11b 第 3 次尝试准备 复核修复"): with contamination, claim and redispatch also wait (AUDIT_PENDING)
 * while a request is published and not yet audited, since D7 sees a contamination only once the audit is written (finding idx 0); D8 also reads
 * a close interrupted before its chain record and a queued or dispatched request whose engine call can take no answer any more (idx 1), and the
 * unclean codes a closed author's or an abandoned attempt's records already fix, at the close and, for what they wrote afterwards, at each
 * gate (idx 2; fixedUnclean). Review fixes, chunk 2: D8 also stops the run on a published request whose audit has findings audit-final finds
 * again for good, such as operator input that reached its author (finding idx 4; permanentAuditFindings: audit_findings_permanent). Review
 * fixes, chunk 5 (finding idx 13): those findings include the engine's saved answer or finish reason differing from the published one, and a
 * published request whose engine call can take no answer any more and saved none stops it too (publishedCallLoss: call_answer_never_saved).
 */
export const STOP_GATES = Object.freeze({ contamination: true, acceptanceLost: true });
/**
 * The engine call statuses (server/src/lightweight/types.ts CALL_STATUSES) in which a closed request's call can still meet passedExceptClosed's
 * first condition (status sent_after_stop, no saved answer): prepared and sent (in flight: a stop records sent_after_stop), and sent_after_stop
 * itself (stopped before the close). unknown (the deadline passed, or the outcome was lost), received and no_response_confirmed never become
 * sent_after_stop (engine.ts dispatch: stop aborts only a call in flight).
 */
export const CLOSE_ACCEPTABLE_CALL_STATUSES = Object.freeze(["prepared", "sent", "sent_after_stop"]);
/** The steps written in advance for a stopped run (D7 step 5 item 12 of section 15, the same for D8; Q3 (d): close and stop only). */
export const STOP_STEPS = Object.freeze([
  "claim nothing more (claim and redispatch refuse); close every queued request and every claimed request whose author was not dispatched (close --reason); "
    + "a dispatched author that answered is published and audited, one that has not finished is closed once it has written nothing for 10 minutes "
    + "(audit rules v15: a Claude Code 2.1.309 author this session started in the background and that has no task-notification yet only once next no longer says wait for it); "
    + "under a stop, close means close and stop only: no resume, no auto-on, no exit",
  "blind.mjs control --action stop --task <lw-id> --note \"...\" (the task stops; one operator input, chained in the same step)",
  "with the services up and the relay idle: blind.mjs audit-final (written)",
  "stop the services",
  "the step-14 checks (evidence-compare of every step-1 snapshot, verify-archive, the instance's .venv, the Kernel-Power events of the run window)",
  "report to the owner: the attempt ends here; whether and how to try again is the owner's decision",
]);
const STOP_RULES = Object.freeze({ contamination: "D7 (blind-procedure.md section 15, step 5 item 12)", acceptanceLost: "D8 (blind-procedure.md section 15)" });

/** Whether run.json stopGates (or an initRun option) has the shape { contamination: boolean, acceptanceLost: boolean }. */
export function validStopGates(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join(",") === "acceptanceLost,contamination"
    && typeof value.contamination === "boolean" && typeof value.acceptanceLost === "boolean";
}

/**
 * Why a closed request's engine call can never meet passedExceptClosed's first two conditions (pure; call: callFacts or null): no call record
 * can be read, its status is not one of CLOSE_ACCEPTABLE_CALL_STATUSES, an answer is saved for it (answer.txt, partial-answer.txt or a receipt:
 * files are only added), or it was resolved by another exit than retry_after_check. [] when it still can.
 */
export function closedCallLoss(call) {
  if (!call) return [{ code: "call_unreadable", detail: "the request names no engine call whose record can be read, so passedExceptClosed's engine conditions can never hold" }];
  const reasons = [];
  if (!CLOSE_ACCEPTABLE_CALL_STATUSES.includes(call.status))
    reasons.push({ code: "call_not_in_flight", status: call.status ?? null, detail: `its engine call ${call.callId} has status ${JSON.stringify(call.status ?? null)}: a call no longer in flight `
      + "(its deadline passed or its outcome was lost: unknown; its answer arrived: received; never sent: no_response_confirmed) never becomes sent_after_stop" });
  const saved = [...(call.files ?? []).filter(name => SAVED_ANSWER_FILES.includes(name)), ...(call.receipt ? ["a receipt in meta.json"] : [])];
  if (saved.length) reasons.push({ code: "call_answer_saved", saved, detail: `its engine call ${call.callId} has a saved answer (${saved.join(", ")})` });
  if (call.resolution?.exit && call.resolution.exit !== "retry_after_check")
    reasons.push({ code: "call_resolution_other", exit: call.resolution.exit, detail: `its engine call ${call.callId} was resolved by the exit ${call.resolution.exit}, not retry_after_check` });
  return reasons;
}

/**
 * Review fix, chunk 1 (finding idx 1 (b)): the engine call statuses in which the call of a request that is not closed can take no answer any
 * more: unknown (its deadline passed, its outcome was lost, or the engine restarted while it was sent: the process that sent it holds no answer)
 * and no_response_confirmed (the provider's failure is confirmed, or it was never sent). The engine saves no relayed answer for such a call
 * (engine.ts absorbHeldAnswer saves a held answer only for a call sent or sent_after_stop; importing an answer by hand is content the harness
 * never sends), so a publication of the request finds the engine's answer missing (engine_answer_missing) and its close finds call_not_in_flight.
 * received, a saved answer and sent_after_stop are left out: a publication interrupted after the engine saved the answer completes, and a
 * stopped call may still take a late answer (its close is judged at the close); so is the exit, which the close judges (call_resolution_other).
 */
export const NO_ANSWER_CALL_STATUSES = Object.freeze(["unknown", "no_response_confirmed"]);

/** Why the call of a queued or dispatched request makes the request unacceptable for good (pure; call: callFacts or null): [] unless its status is one of NO_ANSWER_CALL_STATUSES. */
export function openCallLoss(call) {
  if (!call || !NO_ANSWER_CALL_STATUSES.includes(call.status)) return [];
  return [{ code: "call_not_in_flight", status: call.status, detail: `its engine call ${call.callId} has status ${JSON.stringify(call.status)} and can take no answer any more: `
    + "a publication would find the engine's answer missing (engine_answer_missing) and its close could never meet passedExceptClosed" }];
}

/**
 * Review fix, chunk 5 (finding idx 13): why the call of a published or audited request makes the request unacceptable for good (pure; call:
 * callFacts or null): its status is one of NO_ANSWER_CALL_STATUSES and the engine saved no answer.txt. The engine never saves the published
 * answer for such a call (as for openCallLoss), so audit-final finds engine_answer_missing for good (noFindings can never hold), although the
 * request's audit, made while the call was still sent, may have shown that finding as one that can clear: for example a call whose deadline
 * passed while the machine slept (as attempt 2's req-0007's did before its publication), here after the publication and before the engine
 * took the answer. [] for a call that can still take the answer (sent, sent_after_stop), one that took it (received), one with an answer.txt
 * (whatever its status), and a request bound to no readable call.
 */
export function publishedCallLoss(call) {
  if (!call || !NO_ANSWER_CALL_STATUSES.includes(call.status) || (call.files ?? []).includes("answer.txt")) return [];
  return [{ code: "call_answer_never_saved", status: call.status, detail: `its engine call ${call.callId} has status ${JSON.stringify(call.status)} and no saved answer: `
    + "the engine never saves the published answer for it, so audit-final finds engine_answer_missing for good (noFindings can never hold)" }];
}

/**
 * Why a closed author's records make its close unacceptable for good (pure): operator input reached it (closedAuthorsClean can never hold: the
 * records only grow), or they fix an unclean code (unclean: fixedUnclean's codes, the same audit-final finds of them). author: { copy,
 * operatorInputs, interruptions, unclean }.
 */
export function authorRecordLoss(author) {
  const reasons = [];
  if (author.operatorInputs > 0) reasons.push({ code: author.interruptions > 0 ? "author_interrupted" : "author_operator_input", copy: author.copy, operatorInputs: author.operatorInputs,
    interruptions: author.interruptions, detail: `${author.copy}: ${author.interruptions > 0 ? `it was interrupted (${author.interruptions} interruption(s)); ` : ""}${author.operatorInputs} operator input(s) reached it, so closedAuthorsClean can never hold` });
  if (author.unclean?.length) reasons.push({ code: "author_unclean", copy: author.copy, unclean: [...author.unclean], ...(author.contamination?.length ? { contamination: author.contamination } : {}),
    detail: `${author.copy}: its records already make it unclean (${author.unclean.join(", ")}), as audit-final finds them, so closedAuthorsClean can never hold` });
  return reasons;
}

/**
 * D8 (owner decision Q3 (b)): whether a close can never meet passedExceptClosed, judged at the close (pure). call: the request's engine call
 * (callFacts, or null); authors: the close's author copies, each { copy, verdictAtClose, operatorInputs, interruptions, unclean } (operator input
 * counted as audit-final counts it for a closed author: an interruption is one; unclean: the codes its copied records fix, fixedUnclean);
 * attempts: the request's abandoned attempts, each { file, operatorInputs, interruptions, unclean } or { file, unreadable }. Lost when the call
 * can no longer meet the engine conditions (closedCallLoss), an author or attempt received operator input or its records make it unclean
 * (closedAuthorsClean can never hold: the copies only grow; review fix, chunk 1, finding idx 2), or an author did not force the close
 * (verdictAtClose.forced, the existing notice). A close of a call still in flight whose authors are clean and forced (M10b req-0011) is not lost.
 */
export function acceptanceAtClose({ call = null, authors = [], attempts = [] } = {}) {
  const reasons = [...closedCallLoss(call)];
  for (const author of authors) {
    reasons.push(...authorRecordLoss(author));
    if (author.verdictAtClose?.forced !== true) reasons.push({ code: "author_not_forced", copy: author.copy, kind: author.verdictAtClose?.kind ?? null,
      detail: `${author.copy}: its close is not forced (${author.verdictAtClose?.kind ?? "no verdict at the close"}), so closureForced can never hold` });
  }
  reasons.push(...attemptLoss(attempts));
  return { lost: reasons.length > 0, reasons };
}

/**
 * Why a request's abandoned attempts make it unacceptable for good (pure; attempts as for acceptanceAtClose): an attempt whose chained copy is
 * missing or changed, one that received operator input (an interruption is one; the copies only grow), or one whose records already make it
 * unclean (review fix, chunk 1, finding idx 2: unclean, fixedUnclean's codes). The audit then finds the attempt not clean (abandoned_attempt_*
 * findings, or contamination) whether its request is published or closed, so neither passed nor passedExceptClosed can hold. [] when none does.
 */
export function attemptLoss(attempts = []) {
  const reasons = [];
  for (const attempt of attempts) {
    if (attempt.unreadable) { reasons.push({ code: "attempt_unreadable", file: attempt.file, detail: `the abandoned attempt ${attempt.file}: its chained copy is missing or changed, so it can never be audited clean` }); continue; }
    if (attempt.operatorInputs > 0) reasons.push({ code: attempt.interruptions > 0 ? "attempt_interrupted" : "attempt_operator_input", file: attempt.file, operatorInputs: attempt.operatorInputs,
      interruptions: attempt.interruptions, detail: `the abandoned attempt ${attempt.file}: ${attempt.operatorInputs} operator input(s) reached it, so it can never be audited clean` });
    if (attempt.unclean?.length) reasons.push({ code: "attempt_unclean", file: attempt.file, unclean: [...attempt.unclean], ...(attempt.contamination?.length ? { contamination: attempt.contamination } : {}),
      detail: `the abandoned attempt ${attempt.file}: its records already make it unclean (${attempt.unclean.join(", ")}), so it can never be audited clean` });
  }
  return reasons;
}

/**
 * The stop state of a run (pure). stopGates: run.json's; audits: the per-request audits found, each { label, chained, contaminated }; closes: the
 * closed requests, each { label, closed: true, lost, reasons } (chained: false for a close interrupted before its chain record), and the
 * requests not closed that lose their acceptance (their abandoned attempts, or their engine call), each { label, closed: false, lost: true,
 * reasons }. A gate that run.json does not enforce never stops the run; what it would find is reported.
 */
export function stopGateState({ stopGates = null, audits = [], closes = [] } = {}) {
  const contamination = { enforced: stopGates?.contamination === true, rule: STOP_RULES.contamination,
    requests: audits.filter(item => item.contaminated === true).map(item => ({ label: item.label, chained: item.chained === true, ...(item.unreadable ? { unreadable: true } : {}) })) };
  const acceptanceLost = { enforced: stopGates?.acceptanceLost === true, rule: STOP_RULES.acceptanceLost,
    requests: closes.filter(item => item.lost === true).map(item => ({ label: item.label, closed: item.closed !== false, ...(item.chained === false ? { chained: false } : {}), reasons: item.reasons ?? [] })) };
  contamination.stopped = contamination.enforced && contamination.requests.length > 0;
  acceptanceLost.stopped = acceptanceLost.enforced && acceptanceLost.requests.length > 0;
  return { contamination, acceptanceLost, stopped: contamination.stopped || acceptanceLost.stopped };
}

/** The engine call a request is bound to, as passedExceptClosed reads it (callFacts), now; null when none can be read. */
async function requestCallFacts(run, label) {
  const engine = (await readOptionalJson(path.join(stateDir(run.dir, label), "identity.json")).catch(() => null))?.engine ?? null;
  if (!engine || !run.config.tasksRoot || !/^lw-[0-9a-f-]{36}$/.test(engine.taskId ?? "") || !/^call-[0-9a-f-]{36}$/.test(engine.callId ?? "")) return null;
  const directory = path.join(run.config.tasksRoot, engine.taskId, "calls", engine.callId);
  const meta = await readOptionalJson(path.join(directory, "meta.json")).catch(() => null);
  return meta ? callFacts(engine.taskId, engine.callId, meta, await fs.readdir(directory).catch(() => [])) : null;
}

/** The operator inputs a transcript carries, counted as the audit counts them for a closed author or an abandoned attempt. */
function operatorInputsOf(parsed, prompts) {
  const extras = transcriptExtras(parsed);
  const framing = openingFraming(parsed.openingUserTexts.map(item => item.text), prompts);
  return parsed.laterUserTexts.length + metaOperatorInputs(parsed).length + (framing.matches && framing.exact ? 0 : 1) + extras.toolResultInputs.length + extras.sideInputs.length;
}

/**
 * Review fix, chunk 1 (finding idx 2): the unclean codes that a closed author's or an abandoned attempt's records already fix, judged as
 * audit-final judges the same records (auditClosedRequest, auditAbandonedAttempt) but only on what no later record can clear: contamination
 * (toolContamination; a tool call whose result is not recorded yet counts only when its input alone breaches the packet, classifyToolUse, since
 * its result may still show the packet), the canary, lines that are not records, records not its own, a Workflow dispatch the run does not allow,
 * a start before the request's first claim, not a Plan instance, and for an abandoned attempt a hand-back whose delivery is recorded. Left out,
 * because they can still change: unsettled, original_missing, claude_code_version_unverified (a later self-test may name the build),
 * copy_changed and transcript_rewritten (a change after the copy), and an author the close did not copy. Claude Code only appends, and
 * audit-final reads the copy or an original that begins with it, so each code found here is one audit-final finds. context: uncleanContext's.
 * Returns { codes, contamination } (contamination: the entries counted, tool, id and rule only).
 */
function fixedUnclean(parsed, context, { transcriptFile = null, location = null, agentType = null, abandonedAttempt = false } = {}) {
  const { packet, registered, registeredFiles, canaryRecord, claimList, prompts, allowWorkflowDispatch } = context;
  const tools = toolContamination(parsed, packet, registered, { transcriptFile, files: registeredFiles, ...(abandonedAttempt ? { abandonedAttempt: true } : { closedAuthor: true }) });
  const uses = new Map(parsed.toolUses.map(use => [use.id, use]));
  const fixed = tools.contamination.filter(item => !uses.has(item.id) || parsed.toolResults.has(item.id)
    || !classifyToolUse(uses.get(item.id), packet, { registered, files: registeredFiles }).clean);
  const codes = [];
  if (fixed.length) codes.push("contamination");
  if (abandonedAttempt && tools.handbacks.some(item => item.resultRecorded === true)) codes.push("handback");
  if (canaryTouches(parsed, canaryRecord, "").length) codes.push("canary");
  if (parsed.malformedLines) codes.push("malformed_lines");
  if (parsed.foreignRecords.length) codes.push("mixed_records");
  const framing = openingFraming(parsed.openingUserTexts.map(item => item.text), prompts);
  if (workflowDispatchOf({ location }, parsed, framing).dispatched && !allowWorkflowDispatch) codes.push("workflow_dispatch");
  if (authorStart(parsed, claimList).beforeClaim) codes.push("started_before_claim");
  if (agentType !== AUTHOR_AGENT_TYPE) codes.push("not_plan");
  return { codes, contamination: fixed.map(item => ({ tool: item.tool, id: item.id, ...(item.rule ? { rule: item.rule } : {}) })) };
}

/** What fixedUnclean reads of a request: its registered packet (registeredContents), claims, the canary record and the run's Workflow switch. */
async function uncleanContext(run, label) {
  const folder = stateDir(run.dir, label), packet = packetDir(run, label);
  const manifest = await readJson(path.join(folder, "packet-manifest.json"));
  const requestBytes = await fs.readFile(path.join(folder, REQUEST_COPY)).catch(() => null) ?? await fs.readFile(path.join(packet, "request.txt")).catch(() => null) ?? Buffer.alloc(0);
  const { registered } = await registeredContents(run.config, manifest, requestBytes);
  const claimList = await claims(run, label);
  return { folder, packet, registered, registeredFiles: Object.keys(manifest.files), claimList, prompts: claimList.map(item => item.value.prompt),
    canaryRecord: await canaryOf(run.config), allowWorkflowDispatch: run.config.allowWorkflowDispatch === true };
}
/** uncleanContext read once, when first needed. */
const lazyContext = (run, label) => { let value = null; return async () => (value ??= await uncleanContext(run, label)); };

/**
 * The operator inputs of a request's abandoned attempts, from what the chain holds of each (attemptEvidence: its copies, and its original when
 * that has grown beyond them), and the unclean codes those records fix (fixedUnclean; review fix, chunk 1): { file, operatorInputs,
 * interruptions, unclean, contamination }, or { file, unreadable } when its chained copy is missing or changed. getContext: lazyContext's.
 */
async function abandonedAttemptInputs(run, req, getContext) {
  const attempts = [];
  for (const attempt of run.requests.get(req)?.abandoned ?? []) {
    const { bytes } = await attemptEvidence(run, req, attempt, attempt.auditCopy ?? null);
    if (!bytes) { attempts.push({ file: attempt.file, unreadable: true }); continue; }
    const context = await getContext();
    // Its whole records only: an original still being written ends in part of a record, which is not yet a line that is no record.
    const parsed = parseTranscript(bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1));
    // Its location, meta and agent type as auditAbandonedAttempt reads them (the abandonment's record and meta copy).
    const described = await readOptionalJson(path.join(context.folder, attempt.record)).catch(() => null);
    const metaCopy = described?.transcript?.metaCopy ? await readOptionalJson(path.join(context.folder, described.transcript.metaCopy)).catch(() => null) : null;
    const unclean = fixedUnclean(parsed, context, { transcriptFile: attempt.file, location: described?.transcript?.location ?? null,
      agentType: metaCopy?.agentType ?? described?.transcript?.agentType ?? null, abandonedAttempt: true });
    attempts.push({ file: attempt.file, operatorInputs: operatorInputsOf(parsed, context.prompts), interruptions: parsed.interruptions.length, unclean: unclean.codes,
      ...(unclean.contamination.length ? { contamination: unclean.contamination } : {}) });
  }
  return attempts;
}

/** A closed author as authorRecordLoss reads it, from its records (bytes: the close's copy, or its original grown since) and the close's copy entry. */
async function closedAuthorFacts(copy, parsed, context) {
  const metaValue = copy.metaCopy ? await readOptionalJson(path.join(context.folder, copy.metaCopy)).catch(() => null) : null;
  const unclean = fixedUnclean(parsed, context, { transcriptFile: copy.file, location: copy.location ?? null, agentType: metaValue?.agentType ?? copy.agentType ?? null });
  return { copy: copy.copy, operatorInputs: operatorInputsOf(parsed, context.prompts), interruptions: parsed.interruptions.length, unclean: unclean.codes,
    ...(unclean.contamination.length ? { contamination: unclean.contamination } : {}) };
}

/**
 * D8 at a close (runs with stopGates only): the request's engine call now, and its authors as the close copied them (closedAuthorCopies) with
 * the request's abandoned attempts, judged by acceptanceAtClose (review fix, chunk 1: with the unclean codes their records fix). Recorded in
 * closed.json (chained with the close). An evaluation that fails is recorded as lost, with its error: whether the close can be accepted is then
 * not shown.
 */
async function acceptanceAtCloseOf(run, req, authorCopies) {
  const evaluatedAt = nowIso();
  try {
    const getContext = lazyContext(run, req);
    const authors = [];
    for (const copy of authorCopies) {
      const context = await getContext();
      const parsed = parseTranscript(await fs.readFile(path.join(context.folder, copy.copy)));
      authors.push({ ...await closedAuthorFacts(copy, parsed, context), verdictAtClose: copy.verdictAtClose ?? null });
    }
    const attempts = await abandonedAttemptInputs(run, req, getContext);
    const call = await requestCallFacts(run, req);
    return { rule: STOP_RULES.acceptanceLost, evaluatedAt, call, ...acceptanceAtClose({ call, authors, attempts }) };
  } catch (error) {
    return { rule: STOP_RULES.acceptanceLost, evaluatedAt, call: null, lost: true,
      reasons: [{ code: "evaluation_failed", detail: `the close could not be judged (${error.code ?? ""} ${error.message}`.trim() + "): whether it can meet passedExceptClosed is not shown" }] };
  }
}

/**
 * Review fix, chunk 1 (finding idx 2): what a closed request's authors wrote after the close, judged again at each gate: for each author the close
 * copied whose original under ~/.claude/projects begins with the copy and has grown by whole records (as audit-final reads it), the operator
 * input and the unclean codes those records fix (authorRecordLoss). An original that is gone, unchanged or rewritten adds nothing here
 * (audit-final judges a rewritten one; a later clean-up of ~/.claude/projects would make it read as gone).
 */
async function closedAuthorGrowth(closed, getContext) {
  const reasons = [];
  for (const copy of Array.isArray(closed?.authorCopies) ? closed.authorCopies : []) {
    const context = await getContext();
    const copyBytes = await fs.readFile(path.join(context.folder, copy.copy)).catch(() => null);
    const original = typeof copy.file === "string" ? await fs.readFile(copy.file).catch(() => null) : null;
    if (!copyBytes || !original || !(original.length > copyBytes.length && original.subarray(0, copyBytes.length).equals(copyBytes))) continue;
    const whole = original.subarray(0, original.lastIndexOf(0x0a) + 1);
    if (whole.length <= copyBytes.length) continue;
    reasons.push(...authorRecordLoss(await closedAuthorFacts(copy, parseTranscript(whole), context)));
  }
  return reasons;
}

/** A reason that the gate found now (sinceClose), unless the close recorded the same one (the same code for the same author, attempt or call). */
const reasonKey = reason => `${reason.code}\u0000${reason.copy ?? reason.file ?? ""}`;
const evaluationFailed = (what, error) => ({ code: "evaluation_failed", detail: `${what} could not be judged (${`${error.code ?? ""} ${error.message}`.trim()}): whether it can still be accepted is not shown` });

/**
 * The stop state of a run with stopGates, from disk: every chained per-request audit (and an audit.json an interrupted audit left, which the
 * audit command chains unchanged); every closed request: what its close recorded (closed.json acceptanceLost; a close without that record
 * is not shown to be acceptable), its engine call now (closedCallLoss: a call that stopped being acceptable after the close, for example
 * one whose deadline passed before the stop, or one a late answer reached) and, since review fix chunk 1, what its authors wrote after the close
 * (closedAuthorGrowth) and its abandoned attempts now; a close interrupted after closed.json and before its chain record is read the same way
 * (chained: false; the close command chains closed.json unchanged, so its judgement is decided, as A6 reads an audit.json); every other request's
 * abandoned attempts (attemptLoss) and, for a queued or dispatched one, its engine call (openCallLoss); since review fix chunk 2 (finding idx 4),
 * for a published or audited one, the findings of its audit that audit-final finds again for good (permanentAuditFindings) and, since review fix
 * chunk 5 (finding idx 13), its engine call now (publishedCallLoss). auditPending: the requests published and not yet audited, which claim and
 * redispatch wait for when the run enforces D7 (review fix, chunk 1, finding idx 0).
 */
async function stopGateStateOf(run) {
  return withOpaqueDigestWindow(() => readStopGateStateOf(run));
}
async function readStopGateStateOf(run) {
  const audits = [], closes = [], interruptedRecoveries = [];
  // M287 part A (owner decision H4): in a run with a harness pin or reaudits, the rules versions of the run's lineage count as the same rules for
  // the permanent findings (rulesLineage); the contaminated audits are kept for the hold (withMisjudgementHold). A run without them: as before.
  const lineage = run.config.harnessPin || run.reaudits.length ? rulesLineage(run.config, run.reaudits) : null;
  // M287 part A review: the harness code a pinned run has been judged by (its pin, and each chained reaudit's harness before and after it): a
  // close whose closed.json names other code (or none) did not judge its authors by the run's rules, so its recorded judgement counts as lost.
  const runHarnesses = run.config.harnessPin
    ? new Set([run.config.harnessPin.sha256, ...run.reaudits.flatMap(item => [item.harnessBefore, item.harnessAfter])].filter(value => typeof value === "string")) : null;
  const contaminatedAudits = new Map();
  for (const request of run.requests.values()) {
    const folder = stateDir(run.dir, request.label);
    const getContext = lazyContext(run, request.label);
    if (isCodexRun(run.config) && await exists(path.join(folder, "codex.failure.json"))) {
      const failure = await readOptionalJson(path.join(folder, "codex.failure.json")).catch(() => null);
      const busyRecovery = await replayCodexProviderBusyRetry(run, request.label);
      const reconnectRecovery = await replayRejectedReconnectContinuation(run, request.label);
      const recovery = busyRecovery ?? (reconnectRecovery.qualified === true ? reconnectRecovery : await replayRejectedCompactionContinuation(run, request.label));
      const continuationOnly = recovery.eligibleContinuationOnly === true;
      if (continuationOnly) interruptedRecoveries.push({ label: request.label, ...recovery });
      audits.push({ label: request.label, chained: run.chain.some(record => record.action === "codex_launch_rejected" && record.req === request.label),
        contaminated: failure === null || failure.verdict?.contaminated === true, ...(continuationOnly ? { continuationOnly: true } : {}) });
      closes.push({ label: request.label, closed: request.state === CLOSED, lost: true, ...(continuationOnly ? { continuationOnly: true } : {}),
        reasons: [{ code: "audit_findings_permanent", detail: "The single Codex launch has immutable failed channel evidence; operational continuation never changes its strict verdict." }] });
      if (!busyRecovery || !["published", "audited"].includes(request.state)) continue;
    }
    // Review fix, chunk 2 (finding idx 4): the reasons a published request's audit gives that it can never be accepted.
    const audited = [];
    if (request.state === "audited" || request.state === "published") {
      const file = path.join(folder, "audit.json");
      if (request.state === "audited" || await exists(file)) {
        // A chained audit.json is chain evidence (loadRun checked its sha256), so it reads; one that did not would not be shown clean.
        // M287 part A (owner decision H4): a reaudited request's constraining audit is its chained reaudit's (audit.json is never rewritten).
        const value = run.reaudits.some(item => item.req === request.label) ? (await reauditOf(run, request.label))?.audit ?? null : await readOptionalJson(file).catch(() => null);
        const chained = request.state === "audited";
        audits.push({ label: request.label, chained, contaminated: value === null || value?.verdict?.contaminated === true, ...(value === null ? { unreadable: true } : {}) });
        if (value === null || value?.verdict?.contaminated === true) contaminatedAudits.set(request.label, value);
        // Review fix, chunk 2 (finding idx 4): findings audit-final finds again for good (operator input that reached the published author, ...)
        // fail the request as an abandoned attempt's operator input does (A5): D8 stops the run. An audit.json not chained yet is read as A6 reads it.
        const permanent = value ? permanentAuditFindings(value, lineage) : [];
        if (permanent.length) audited.push({ code: "audit_findings_permanent", findings: permanent, chained,
          detail: `its ${chained ? "chained audit" : "audit (audit.json, not chained yet: the audit command chains it unchanged)"} has the finding(s) ${permanent.join(", ")}, which audit-final `
            + "finds again for good (they rest on the chained copy of the author's transcript, or audit-final keeps them from the chained audit under the same rules), so noFindings, "
            + "and with it passed and passedExceptClosed, can never hold" });
      }
    }
    const open = request.state === "queued" || request.state === "dispatched";
    const closedFile = path.join(folder, "closed.json");
    if (request.state === CLOSED || (open && await exists(closedFile))) {
      if (isCodexRun(run.config)) {
        const cancellation = await requestInterruptionEvidence(run, request.label);
        if (cancellation.eligible) continue;
        const recovery = cancellation.pausedReservedTransportContinuation?.eligibleContinuationOnly === true
          ? cancellation.pausedReservedTransportContinuation : cancellation.noAuthorTransportContinuation?.eligibleContinuationOnly === true
          ? cancellation.noAuthorTransportContinuation : cancellation.unclaimedTransportContinuation?.eligibleContinuationOnly === true
          ? cancellation.unclaimedTransportContinuation : cancellation.reservedUnstartedContinuation?.eligibleContinuationOnly === true
            ? cancellation.reservedUnstartedContinuation : cancellation.engineeringContinuation;
        const continuationOnly = recovery?.eligibleContinuationOnly === true;
        if (continuationOnly) interruptedRecoveries.push({ label: request.label, ...recovery });
        closes.push({ label: request.label, closed: true, lost: true, continuationOnly,
          reasons: [{ code: "codex_closed_unsupported", detail: cancellation.pausedReservedTransportContinuation?.eligibleContinuationOnly === true
            ? "The paused, reserved but never-started author's expired request remains failed and charged; its claim and consumed reservation are retained, not reused."
            : cancellation.noAuthorTransportContinuation?.eligibleContinuationOnly === true
            ? "The expired call remains failed, claimed and charged; its recorded engineering admission and epoch are retained without an authored pass."
            : cancellation.unclaimedTransportContinuation?.eligibleContinuationOnly === true
            ? "The never-claimed expired unknown call remains failed and charged; explicit engineering continuation is not a user cancellation or author capability."
            : cancellation.reservedUnstartedContinuation?.eligibleContinuationOnly === true
            ? "The original consumed reservation and unsupported close remain failed; separate zero-author continuation retains all charges."
            : "The original unsupported close and missing historical cancellation snapshot remain failed." }] });
        continue;
      }
      const closed = await readOptionalJson(closedFile).catch(() => null);
      const atClose = closed?.acceptanceLost && typeof closed.acceptanceLost === "object" ? closed.acceptanceLost : null;
      const reasons = atClose ? [...(atClose.reasons ?? [])]
        : [{ code: "not_evaluated", detail: "its close recorded no acceptance judgement (closed.json acceptanceLost), so it is not shown that it can meet passedExceptClosed" }];
      const add = reason => { if (!reasons.some(item => reasonKey(item) === reasonKey(reason))) reasons.push({ ...reason, sinceClose: true }); };
      if (runHarnesses && atClose && !runHarnesses.has(closed?.harness?.sha256) && !reasons.some(item => item.code === "evaluated_by_other_harness"))
        reasons.push({ code: "evaluated_by_other_harness", detail: `its close was judged by ${typeof closed?.harness?.sha256 === "string" ? `harness code ${closed.harness.sha256}` : "harness code it does not name"}, `
          + "not by code this run is pinned to (run.json harnessPin, or a chained reaudit's harness), so its judgement of the closed authors is not the run's" });
      for (const reason of closedCallLoss(await requestCallFacts(run, request.label))) add(reason);
      try {
        for (const reason of await closedAuthorGrowth(closed, getContext)) add(reason);
        if (request.abandoned.length) for (const reason of attemptLoss(await abandonedAttemptInputs(run, request.label, getContext))) add(reason);
      } catch (error) { add(evaluationFailed(`what the authors of ${request.label} did after its close`, error)); }
      closes.push({ label: request.label, closed: true, ...(request.state === CLOSED ? {} : { chained: false }), lost: reasons.length > 0, reasons });
      continue;
    }
    // A request not closed: an abandoned attempt that received operator input (an interrupted one) or whose records already make it unclean
    // fails its request for good, closed or not (the same judgement acceptanceAtClose makes of a close); so does, for a queued or dispatched
    // request, an engine call that can take no answer any more, and for a published or audited one (review fix, chunk 2, finding idx 4) an audit
    // with findings audit-final finds again for good, or (review fix, chunk 5, finding idx 13) an engine call that can take no answer any more
    // and saved none. The request can never be accepted, so the run stops as for a lost close.
    const answered = request.state === "published" || request.state === "audited";
    const cancellation = isCodexRun(run.config) && request.state === "queued" ? await queuedCancellationEvidence(run, request.label) : null;
    const reasons = [...audited, ...(open && cancellation?.eligible !== true ? openCallLoss(await requestCallFacts(run, request.label))
      : answered ? publishedCallLoss(await requestCallFacts(run, request.label)) : [])];
    if (request.abandoned.length) {
      try { reasons.push(...attemptLoss(await abandonedAttemptInputs(run, request.label, getContext))); }
      catch (error) { reasons.push(evaluationFailed(`the abandoned attempts of ${request.label}`, error)); }
    }
    if (reasons.length) closes.push({ label: request.label, closed: false, lost: true, reasons });
  }
  const historical = stopGateState({ stopGates: run.config.stopGates, audits, closes });
  // This is operational continuation only, not a changed acceptance verdict. The
  // original strict loss is still reported and final acceptance remains false.
  const state = { ...stopGateState({ stopGates: run.config.stopGates, audits: audits.filter(item => item.continuationOnly !== true), closes: closes.filter(item => item.continuationOnly !== true) }),
    ...(interruptedRecoveries.length ? { historicalAcceptanceLoss: historical.acceptanceLost, interruptedRecoveries } : {}),
    ...(audits.some(item => item.continuationOnly === true) ? { historicalContamination: historical.contamination } : {}),
    auditPending: auditsPending(run) };
  return run.config.misjudgementHold ? withMisjudgementHold(run, state, contaminatedAudits, lineage) : state;
}

/** M287 part A (owner decision H4): the sequence number of the last chained audit of the held requests (where the hold began; holdPhaseOf's). */
const heldAuditSeq = (chain, held) => Math.max(0, ...chain.filter(record => record.kind === "transition" && record.to === "audited" && held.includes(record.req)).map(record => record.seq));

/**
 * M287 part A review (owner decision H4; HOLD_STEPS step 1): the relay's requests that no request of the run binds and no intake_skipped record
 * names, as intake would take them in now (the relay's /__status pending in a live run, its inbox in an offline one): { pending (sorted by relay
 * id), error (why the relay could not be read, or null) }. The engine's next call normally reaches the relay seconds before or after the held
 * audit (run-14-blind req-0020 to req-0024 arrived 4-7 s before the previous audit, run-15-blind req-0016 7 s after req-0015's); a stop before its
 * intake aborts it at the relay, which archives it as aborted and untaken by the run, so audit-final's relayRecords fails for good. A held run
 * stays in step 1 while one is left (holdPhaseOf), and reaudit refuses (REAUDIT_RELAY_PENDING, REAUDIT_RELAY_UNREADABLE).
 */
async function relayUntaken(run) {
  let live;
  try {
    live = run.config.relayOrigin ? (await relayStatus(run.config)).pending ?? []
      : (await fs.readdir(path.join(run.config.relayRuntime, "inbox")).catch(() => [])).filter(name => RELAY_REQUEST.test(name));
  } catch (error) { return { pending: [], error: `${error.code ?? ""} ${error.message}`.trim() }; }
  const known = new Set(run.skippedIntakes.map(item => item.requestName));
  for (const request of run.requests.values()) {
    const name = (await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null))?.relay?.requestName;
    if (name) known.add(name);
  }
  const pending = live.filter(name => RELAY_REQUEST.test(name) && !known.has(name))
    .sort((a, b) => Number(RELAY_REQUEST.exec(a)[1]) - Number(RELAY_REQUEST.exec(b)[1]) || a.localeCompare(b));
  return { pending, error: null };
}

/**
 * M287 part A review (owner decision H4; harness.md 4.4 step 6): whether the hold's resume needs exit retry_after_check, from the engine's own
 * records of each task the run's requests are bound to: <tasksRoot>/<task>/run/state.json's openCall and that call's meta.json. An open call
 * whose status is sent_after_stop or unknown and that saved no answer puts the resumed task in technical_pause(call_outcome_unknown), whose exit
 * is retry_after_check. Before, only the requests closed after the held audit were looked at, so a call the stop aborted before its request was
 * taken in, or one stopped by a close order under way when the hold began, gave "no exit" and the resumed run stalled. null when no task state
 * can be read (an offline fixture, a run without a tasks root): then the closed requests' calls decide, as before.
 */
async function engineOpenCallUnresolved(run) {
  if (!run.config.tasksRoot || isCodexRun(run.config)) return null;
  const tasks = new Set();
  for (const request of run.requests.values()) {
    const taskId = (await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null))?.engine?.taskId;
    if (/^lw-[0-9a-f-]{36}$/.test(taskId ?? "")) tasks.add(taskId);
  }
  let read = false, unresolved = false;
  for (const task of tasks) {
    const state = await readOptionalJson(path.join(run.config.tasksRoot, task, "run", "state.json")).catch(() => null);
    if (!state || typeof state !== "object") continue;
    read = true;
    const callId = state.openCall?.callId;
    if (!/^call-[0-9a-f-]{36}$/.test(callId ?? "")) continue;
    const call = path.join(run.config.tasksRoot, task, "calls", callId);
    const meta = await readOptionalJson(path.join(call, "meta.json")).catch(() => null);
    if (["sent_after_stop", "unknown"].includes(meta?.status) && !await exists(path.join(call, "answer.txt"))) unresolved = true;
  }
  return read ? unresolved : null;
}

/** M287 part A (owner decision H4): the chained reaudit record of a request (state/<req>/reaudit-1.json, chain evidence), or null. */
async function reauditOf(run, label) {
  const last = run.reaudits.filter(item => item.req === label).at(-1);
  if (!last) return null;
  const value = await readOptionalJson(path.join(run.dir, ...last.file.split("/"))).catch(() => null);
  return value?.schemaVersion === REAUDIT_SCHEMA && value.label === label ? value : null;
}

/**
 * M287 part A (owner decision H4; harness.md 4.3, 4.4): the hold of a run with misjudgementHold (readStopGateStateOf; pure but for reading the
 * harness and the reaudit records). While rule D7 stops the run and misjudgementHoldOf grants the hold, contamination.hold says so: { rule, rules,
 * maxPerRun, requests (each { label, chained, auditRulesVersion, entries }), phase (holdPhaseOf; at steps 4 and 5 with the harness files changed
 * against the effective pin), steps (HOLD_STEPS), endInstead (STOP_STEPS 3-6: the hold given up) }. The run stays stopped (stopped true: claim and
 * redispatch refuse, now with CONTAMINATION_HOLD). While D7 stops it and the hold is not granted, contamination.holdNotGranted gives why (the
 * run stops as before). After a reaudit, its request's original contamination is listed in historicalContamination (as the Codex continuation's
 * is), and until its resume is chained (resumeAfterHoldOf), resumeAfterHold names what is left.
 */
async function withMisjudgementHold(run, state, contaminatedAudits, lineage) {
  const out = { ...state };
  if (state.contamination.stopped) {
    const contaminated = state.contamination.requests.map(item => {
      const value = contaminatedAudits.get(item.label) ?? null;
      return { label: item.label, chained: item.chained, audit: value, permanent: value ? permanentAuditFindings(value, lineage) : [] };
    });
    const hold = misjudgementHoldOf({ hold: run.config.misjudgementHold, codex: isCodexRun(run.config), acceptanceLostStopped: state.acceptanceLost.stopped, contaminated,
      reaudits: run.reaudits, refusals: run.reauditRefusals });
    if (hold.eligible) {
      const held = hold.requests.map(item => item.label);
      const phase = holdPhaseOf({ requests: [...run.requests.values()], chain: run.chain, held, heldVersions: hold.requests.map(item => item.auditRulesVersion),
        currentVersion: AUDIT_RULES_VERSION, relay: await relayUntaken(run) });
      if (phase.step >= 4) phase.harness = harnessDifference(await effectiveHarnessPin(run), await harnessFingerprint()).changedFiles.map(item => item.file);
      // M287 part A review: step 2's stop keeps the acceptance of the requests step 1 closed only before their calls' deadline (STANDARD_CLOSE_ORDER
      // step 2; a call whose deadline passed is unknown, D8 stops the run and the hold is lost). next shows a queued request's deadline, not a closed
      // one's, so the phase carries the time left of each request closed since the held audit whose call is still prepared or sent.
      if (phase.step === 2) {
        const since = heldAuditSeq(run.chain, held);
        const deadlines = [];
        for (const label of new Set(run.chain.filter(record => record.kind === "transition" && record.to === CLOSED && record.seq > since).map(record => record.req))) {
          const deadline = await requestDeadline(run, label);
          if (deadline) deadlines.push({ req: label, deadlineAt: deadline.deadlineAt, source: deadline.source, remainingMs: deadline.remainingMs, remainingMinutes: deadlineMinutes(deadline.remainingMs) });
        }
        if (deadlines.length) {
          phase.deadlines = deadlines;
          phase.detail = `${phase.detail.replace(/ \(step 2\)$/, "")} before the deadline of the call of ${deadlines.map(item => `${item.req} (${item.remainingMinutes} min left, ${item.deadlineAt})`).join(", ")}: `
            + "a call whose deadline passed is unknown, its close can never meet passedExceptClosed (D8), and the hold is lost (step 2)";
        }
      }
      out.contamination = { ...state.contamination, hold: { rule: HOLD_RULE, rules: hold.rules, maxPerRun: hold.maxPerRun, requests: hold.requests, phase, steps: HOLD_STEPS,
        endInstead: STOP_STEPS.slice(2) } };
    } else out.contamination = { ...state.contamination, holdNotGranted: hold.reasons };
  }
  if (run.reaudits.length) {
    const requests = [];
    for (const item of run.reaudits) {
      const value = await reauditOf(run, item.req);
      requests.push({ label: item.req, reaudit: item.file, auditRulesVersion: value?.original?.auditRulesVersion ?? item.rulesFrom,
        entries: (value?.original?.contamination ?? []).map(entry => ({ tool: entry?.tool ?? null, id: entry?.id ?? null, rule: entry?.rule ?? null })) });
    }
    out.historicalContamination = { rule: STOP_RULES.contamination, reaudited: true, requests };
    const last = run.reaudits.at(-1);
    const openCallAtStop = (await reauditOf(run, last.req))?.hold?.openCallAtStop === true;
    const resume = resumeAfterHoldOf({ chain: run.chain, reauditSeq: last.seq, openCallAtStop });
    if (!resume.complete) out.resumeAfterHold = { req: last.req, reauditSeq: last.seq, openCallAtStop, done: resume.done, remaining: resume.remaining };
  }
  return out;
}

/** Ordinary proof remains unchanged; an explicitly registered audit gap is a separate category. */
export async function requestInterruptionEvidence(run, label) {
  const cancellation = await queuedCancellationEvidence(run, label);
  if (cancellation.eligible) return cancellation;
  const engineeringContinuation = await replayInterruptedContinuation(run, label);
  const reservedUnstartedContinuation = await replayReservedUnstartedContinuation(run, label);
  const unclaimedTransportContinuation = await replayUnclaimedTransportContinuation(run, label);
  const noAuthorTransportContinuation = await replayNoAuthorTransportContinuation(run, label);
  const pausedReservedTransportContinuation = await replayPausedReservedTransportContinuation(run, label);
  const rejectedCompactionContinuation = await replayRejectedCompactionContinuation(run, label);
  const rejectedReconnectContinuation = await replayRejectedReconnectContinuation(run, label);
  return { ...cancellation, engineeringContinuation, reservedUnstartedContinuation, unclaimedTransportContinuation, noAuthorTransportContinuation,
    pausedReservedTransportContinuation, rejectedCompactionContinuation, rejectedReconnectContinuation };
}

export function interruptedContinuationOf(conditions, closedRequests) {
  return conditions && typeof conditions === "object" && !Array.isArray(conditions)
    && Object.keys(codexFinalConditions({})).every(name => Object.hasOwn(conditions, name))
    && Array.isArray(closedRequests) && closedRequests.length > 0
    && closedRequests.every(item => item.eligible === true || item.engineeringContinuation?.eligibleContinuationOnly === true
      && item.engineeringContinuation.passedUnattended === false || item.reservedUnstartedContinuation?.eligibleContinuationOnly === true
      && item.reservedUnstartedContinuation.passedUnattended === false || item.unclaimedTransportContinuation?.eligibleContinuationOnly === true
      && item.unclaimedTransportContinuation.passedUnattended === false || item.noAuthorTransportContinuation?.eligibleContinuationOnly === true
      && item.noAuthorTransportContinuation.passedUnattended === false || item.pausedReservedTransportContinuation?.eligibleContinuationOnly === true
      && item.pausedReservedTransportContinuation.passedUnattended === false)
    && Object.entries(conditions).every(([name, holds]) => name === "noClosed" || holds === true);
}

/**
 * Review fix, chunk 1 (finding idx 0): the requests published and not yet audited in a run whose stopGates enforce D7. D7 sees a contamination
 * only once the audit is written, so claim and redispatch wait for these audits (AUDIT_PENDING) and next offers no claim or rotate while any
 * is left: before, next offered [audit req-N] and [claim req-N+1] together, and a claim (or a new session claiming first after a rotation)
 * went through before the audit that would have stopped the run. [] for any other run.
 */
function auditsPending(run) {
  if (run.config.stopGates?.contamination !== true) return [];
  return [...run.requests.values()].filter(request => request.state === "published").map(request => request.label);
}

/** What makes a request that is not closed unacceptable, in words (lostInWords), by its reasons' codes. */
const NOT_CLOSED_LOSS_WORDS = Object.freeze([
  [["call_not_in_flight"], "its engine call can take no answer any more (a publication would find the engine's answer missing, and its close could never meet passedExceptClosed)"],
  [["attempt_interrupted", "attempt_operator_input", "attempt_unreadable"], "an abandoned attempt of it received operator input or cannot be read"],
  [["attempt_unclean"], "an abandoned attempt of it can never be audited clean"],
  [["audit_findings_permanent"], "its audit has findings that audit-final finds again for good (noFindings can never hold)"],
  [["call_answer_never_saved"], "it is published but its engine call can take no answer any more and saved none (audit-final finds engine_answer_missing for good)"],
  [["evaluation_failed"], "it could not be judged"],
]);
/** A lost acceptance in words: a close that can never meet passedExceptClosed, or a request not closed that can never be accepted. */
const lostInWords = item => {
  const list = item.reasons.map(reason => reason.code);
  if (item.closed === false) return `${item.label} (${list.join(", ")}) can never be accepted: ${NOT_CLOSED_LOSS_WORDS.filter(([names]) => names.some(code => list.includes(code))).map(([, words]) => words).join("; ")}`;
  return `the close of ${item.label} (${item.chained === false ? "closed.json not chained yet; " : ""}${list.join(", ")}) can never meet passedExceptClosed`;
};

/**
 * The refusal of claim and redispatch in a stopped run, and (review fix, chunk 1, finding idx 0) while a request is published and not yet
 * audited in a run that enforces D7 (AUDIT_PENDING): before anything is written or chained; nothing for a run without stopGates.
 */
async function stopGate(run, command, label = null) {
  if (!run.config.stopGates) return;
  const state = await stopGateStateOf(run);
  // M287 part A (owner decision H4): a run with misjudgementHold whose D7 stop is held (withMisjudgementHold) refuses as stopped, with the hold's
  // own code, its phase and its steps (HOLD_STEPS; giving the hold up is the stop steps 3-6, endInstead). Nothing is written or chained.
  const hold = state.stopped ? state.contamination.hold : null;
  if (hold) throw new BlindError("CONTAMINATION_HOLD", `${command} refused: this run is held by the misjudgement hold (${hold.rule}): the chained audit of `
    + `${hold.requests.map(item => `${item.label}${item.chained ? "" : " (audit.json not chained yet)"}`).join(", ")} found it contaminated by `
    + `${hold.requests.flatMap(item => item.entries.map(entry => `${entry.tool} ${entry.id} (${entry.rule})`)).join(", ")} only, of the rule(s) ${hold.rules.join(", ")}: `
    + `text the audit could not verify, which may be a misjudgement of the rules version ${[...new Set(hold.requests.map(item => item.auditRulesVersion))].join(", ")}. `
    + `Rule D7 stops the run until a reaudit by fixed rules clears exactly these entries. Nothing was written or chained. Now step ${hold.phase.step} (${hold.phase.name}): ${hold.phase.detail}. `
    + `The pre-written steps of the hold: ${HOLD_STEPS.map((step, index) => `(${index + 1}) ${step}`).join("; ")}. To give the hold up, the stop steps 3-6.`,
  { ...state, phase: hold.phase, steps: HOLD_STEPS, endInstead: hold.endInstead });
  if (state.stopped) {
    const contaminated = state.contamination.stopped ? state.contamination.requests.map(item => `${item.label}${item.chained ? "" : " (audit.json not chained yet)"}`).join(", ") : null;
    const lost = state.acceptanceLost.stopped ? state.acceptanceLost.requests.map(lostInWords).join("; ") : null;
    throw new BlindError(state.contamination.stopped ? "CONTAMINATION_STOP" : "ACCEPTANCE_LOST",
      `${command} refused: this run is stopped${contaminated ? ` by rule ${STOP_RULES.contamination}: the chained audit of ${contaminated} found it contaminated` : ""}`
      + `${contaminated && lost ? ", and" : ""}${lost ? ` by rule ${STOP_RULES.acceptanceLost}: ${lost}` : ""}. Nothing was written or chained. `
      + `The pre-written steps: ${STOP_STEPS.map((step, index) => `(${index + 1}) ${step}`).join("; ")}.`, { ...state, steps: STOP_STEPS });
  }
  const pending = state.auditPending;
  if (pending.length) throw new BlindError("AUDIT_PENDING", `${command} refused: ${pending.join(", ")} ${pending.length > 1 ? "are" : "is"} published and not yet audited. `
    + `In a run with stopGates every published request is audited before the next claim or redispatch: rule ${STOP_RULES.contamination} sees a contamination only once `
    + "the audit is written (blind-procedure.md section 4). Nothing was written or chained. "
    + `Run audit --req ${pending[0]} (while an abandoned attempt of it is still working, audit refuses with ATTEMPT_UNSETTLED and next gives wait), then ${command} again.`,
  { pending, rule: STOP_RULES.contamination });
  for (const recovery of state.interruptedRecoveries ?? []) {
    if (recovery.classification === "reserved_launched_provider_capacity_zero_response") {
      const recovered = run.requests.get(recovery.label);
      const identity = label ? await readJson(path.join(stateDir(run.dir, label), "identity.json")) : null;
      ensure((label === recovery.label || recovered?.state === "audited")
        && (!identity || identity.engine?.taskId === recovery.proof.taskId), "CODEX_PROVIDER_BUSY_RETRY_SCOPE",
      "Only the same pending request may use the one-use retry before its clean audit; later work stays in that same task.");
      continue;
    }
    if (recovery.classification !== REJECTED_COMPACTION_CLASSIFICATION) continue;
    const handoff = recovery.proof?.continuation, successor = handoff?.intake?.label;
    const request = label ? run.requests.get(label) : null;
    const identity = request ? await readJson(path.join(stateDir(run.dir, label), "identity.json")) : null;
    ensure(successor && identity?.engine?.taskId === recovery.proof.engineCall.taskId,
      "CODEX_REJECTED_COMPACTION_CONTINUATION_SCOPE", "Rejected-launch recovery is scoped to this same task, never another task or a reused old request.");
    if (run.requests.get(successor)?.state !== "audited") {
      ensure(label === successor && identity.engine.callId === handoff.successor?.callId
        && identity.engine.stageId === recovery.proof.engineCall.stageId, "CODEX_REJECTED_COMPACTION_CONTINUATION_SCOPE",
      "Only the unique checked same-stage successor may enter before its clean independent audit; unrelated queued work cannot use the engineering exception.");
    }
  }
}

// ---- the harness pin (M287 part A; owner decision H4 of 2026-10-29; misjudgementHold.mjs) ----------------------------------------------

/**
 * The pin a run's judging commands compare the harness's code with (harness.md 4.1): run.json harnessPin, or after a chained reaudit that
 * reaudit's harness.after (a reaudit is the only way the pin moves). null for a run without a pin (every run made before, every Codex run).
 */
async function effectiveHarnessPin(run) {
  if (!run.config.harnessPin) return null;
  const last = run.reaudits.at(-1);
  if (!last) return { sha256: run.config.harnessPin.sha256, files: run.config.harnessPin.files, source: "run.json harnessPin" };
  const value = await readOptionalJson(path.join(run.dir, ...last.file.split("/"))).catch(() => null);
  ensure(/^[0-9a-f]{64}$/.test(value?.harness?.after?.sha256 ?? "") && value.harness.after.sha256 === last.harnessAfter && value.harness.after.files && typeof value.harness.after.files === "object",
    "CHAIN_INVALID", `${last.file} (chain record ${last.seq}) names no harness after the reaudit that its chain record names. Stop and report.`);
  return { sha256: value.harness.after.sha256, files: value.harness.after.files, source: `${last.file} harness.after (chain record ${last.seq})` };
}

/**
 * The check of the judging commands of a pinned run (publish, audit, claim, redispatch, abandon-author; owner decision H4, harness.md 4.1):
 * refused with HARNESS_CHANGED, before anything is written, when the harness's code (harnessFingerprint) is not the effective pin's. Before, a
 * harness changed while a run lasted was neither noticed nor refused, and a change of the rules version silently ended the D8 permanent findings
 * and audit-final's "never looser" for the run's earlier audits. close, intake, control, operator-input, audit-final, status, next, begin and
 * break-lock are not gated: a held or stopped run needs them. Nothing for a run without a pin.
 */
async function harnessGate(run, command) {
  if (!run.config.harnessPin) return;
  const pin = await effectiveHarnessPin(run);
  const current = await harnessFingerprint();
  const difference = harnessDifference(pin, current);
  if (difference.same) return;
  throw new BlindError("HARNESS_CHANGED", `${command} refused: the harness's code (tools/lightweight/blind/*.mjs, LF-normalized) is not the code this run is pinned to (${pin.source}): `
    + `${difference.changedFiles.map(item => `${item.file} ${item.before === null ? "added" : item.after === null ? "removed" : "changed"}`).join(", ")}. A run is judged by one harness; `
    + "its pin moves only with the chained reaudit of a held run (blind.mjs reaudit, owner decision H4), so between a rule's fix and the reaudit publish, audit, claim, redispatch "
    + "and abandon-author refuse. Nothing was written or chained. Put the pinned code back, or, in a held run, reaudit as next says (close, intake, control, operator-input, "
    + "audit-final, status and next are not gated).", { pinned: pin.sha256, current: current.sha256, source: pin.source, changedFiles: difference.changedFiles });
}

// ---- deadline awareness (M287 part A; owner decision H2 of 2026-10-29; blind-procedure.md section 4) ------------------------------------

/**
 * M287 part A (owner decision H2, 2026-10-29). run-14-blind stopped by rule D8: req-0024's engine call was sent at 11:29:48Z with the 90-min
 * deadline (12:59:48Z), its first author ended with an API error, and the coordinator redispatched it at 12:46:02Z, 13.8 min before the deadline.
 * The new author was still working when the deadline passed, the call became unknown, and the request's close could never meet passedExceptClosed
 * (call_not_in_flight). Closed at 12:45 instead, by the standard close order (STANDARD_CLOSE_ORDER: the call stopped while in flight is
 * sent_after_stop, the exit retry_after_check asks the stage again by a new call with a whole deadline), it would have kept its acceptance (the
 * review's check against the run's records). So claim and redispatch refuse (CLAIM_DEADLINE_RISK, REDISPATCH_DEADLINE_RISK), before anything
 * is written, when the time left before the request's engine call deadline (requestDeadline) is less than the time a new author is given
 * (redispatchBudget), unless --accept-deadline-risk "<why>" is given (then recorded as deadlineRisk in the claim file and the chain record), and
 * next shows each queued and dispatched request's deadline and turns wait_or_redispatch, abandon_or_close and claim into close_keep_acceptance
 * with the standard close order. A wait for an author still working only shows it: closing and waiting both lose the acceptance then. A run
 * whose records give no deadline (no timer record, and no sent time with a prepared call deadline: the runs and fixtures made before), a Codex
 * run, and a call not in flight are never refused for it and print as before.
 */
export const DEADLINE_BUDGET = Object.freeze({ floorMs: 20 * 60_000, marginMs: 3 * 60_000, sameStageFactor: 1.25, percentile: 90 });
/**
 * The standard close order of blind-procedure.md section 4 (M10b H3), one command per step, each answer read before the next: it ends a request
 * whose engine call is still in flight so that the close meets passedExceptClosed's engine conditions (sent_after_stop, retry_after_check) and
 * the stage is asked again by a new call with a whole deadline. Steps 1 and 2 come before the call's deadline: a call whose deadline passed is
 * unknown and never becomes sent_after_stop. M287 part A: next's close_keep_acceptance and the deadline refusals name it (H2); the
 * misjudgement hold resumes by it (H4).
 */
export const STANDARD_CLOSE_ORDER = Object.freeze([
  "close --run <R> --epoch <K> --req <req> --reason \"...\" (in a run with stopGates, when the returned acceptanceLost.lost is true, steps 2-5 are not done: "
    + "rule D8's pre-written steps are control --action stop only, and stop)",
  "control --run <R> --action stop --task <lw-id> --req <req> --note \"...\" (the engine aborts the call: sent_after_stop; Auto goes off and the run stops at user_stopped); "
    + "before the call's deadline",
  "control --run <R> --action resume --task <lw-id> --req <req> --note \"...\" (the run enters technical_pause(call_outcome_unknown), whose exits include retry_after_check)",
  "control --run <R> --action auto-on --task <lw-id> --req <req> --note \"...\" (Auto first, so that the stage goes on after the exit)",
  "control --run <R> --action exit --exit retry_after_check --task <lw-id> --req <req> --note \"...\" (the call records its resolution and the engine prepares a new call "
    + "with the same plan; then intake the new request as next says)",
]);
/** The engine call statuses whose deadline runs (the call in flight; a stopped call, sent_after_stop, has none). */
const DEADLINE_CALL_STATUSES = Object.freeze(["prepared", "sent"]);
const DEADLINE_RISK_CODES = Object.freeze({ claim: "CLAIM_DEADLINE_RISK", redispatch: "REDISPATCH_DEADLINE_RISK" });

/**
 * The deadline of a request's engine call and the time left before it (pure; H2). timer: the engine's record
 * <task>/service/timers/<callId>.json (server/src/lightweight/service/handoff.ts CallTimer: startedAt, deadlineAt with every extension counted,
 * timeoutMs, ended; written when the call is sent, ended when it ends), or null; meta: the call's meta.json, or null; callTimeoutMs: the call
 * deadline the preparation recorded (blind-prepare-record.json engineDeadline.callTimeoutMs, AP_WORKFLOW_STEP_TIMEOUT_MS), or null; now: the time
 * judged at (ms, ISO text or Date). The source is the timer's deadlineAt when it can be read and the timer has not ended ("timer"); else the last
 * time meta.history records the call sent plus callTimeoutMs, for a call whose status is sent ("meta_history"; extensions are not seen); else none,
 * { deadlineAt: null, remainingMs: null, source: null }: a call not in flight (meta.json's status not prepared or sent, or its timer ended), and
 * records that give neither (a run made before the timers, a fixture). remainingMs is negative once the deadline has passed while the timer has
 * not ended yet (the machine asleep, as in attempt 2's req-0007).
 */
export function callDeadline({ timer = null, meta = null, callTimeoutMs = null, now = Date.now() } = {}) {
  const none = { deadlineAt: null, remainingMs: null, source: null };
  const nowMs = new Date(now).getTime();
  if (!Number.isFinite(nowMs) || (meta && !DEADLINE_CALL_STATUSES.includes(meta.status))) return none;
  const record = timer && typeof timer === "object" && !Array.isArray(timer) ? timer : null;
  if (record && ((record.ended ?? null) !== null || (record.endedAt ?? null) !== null)) return none;
  const timed = typeof record?.deadlineAt === "string" ? Date.parse(record.deadlineAt) : NaN;
  if (Number.isFinite(timed)) return { deadlineAt: new Date(timed).toISOString(), remainingMs: timed - nowMs, source: "timer" };
  if (meta?.status !== "sent" || !Number.isSafeInteger(callTimeoutMs) || callTimeoutMs <= 0) return none;
  const sentAt = Array.isArray(meta.history) ? Date.parse(meta.history.filter(item => item?.status === "sent").at(-1)?.at ?? "") : NaN;
  if (!Number.isFinite(sentAt)) return none;
  return { deadlineAt: new Date(sentAt + callTimeoutMs).toISOString(), remainingMs: sentAt + callTimeoutMs - nowMs, source: "meta_history" };
}

/**
 * The time a new author of a request is given before its engine call's deadline (pure; H2, the owner's formula): the largest of the 90th
 * percentile (nearest rank) of this run's published authors' own times (audit.json timing.authorSeconds), 1.25 times the time of the previous
 * published author of the request's stage, and 20 min; plus 3 min for the publication and the audit. authorSeconds: the published authors'
 * seconds; sameStageSeconds: the previous one of the stage, or null. A run with no published author yet gives the floor, 23 min. claim and
 * redispatch both use it. basis names the largest term.
 */
export function redispatchBudget({ authorSeconds = [], sameStageSeconds = null } = {}) {
  const seconds = authorSeconds.filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  // Nearest rank in integers (0.9 * 30 is 27.000000000000004 in floating point).
  const p90Ms = seconds.length ? Math.round(seconds[Math.ceil((seconds.length * DEADLINE_BUDGET.percentile) / 100) - 1] * 1000) : null;
  const sameStageMs = Number.isFinite(sameStageSeconds) && sameStageSeconds >= 0 ? Math.round(sameStageSeconds * DEADLINE_BUDGET.sameStageFactor * 1000) : null;
  const baseMs = Math.max(p90Ms ?? 0, sameStageMs ?? 0, DEADLINE_BUDGET.floorMs);
  return { budgetMs: baseMs + DEADLINE_BUDGET.marginMs, basis: baseMs === p90Ms ? "p90" : baseMs === sameStageMs ? "same_stage" : "floor",
    p90Ms, sameStageMs, floorMs: DEADLINE_BUDGET.floorMs, marginMs: DEADLINE_BUDGET.marginMs, authors: seconds.length };
}

/** The call deadline the preparation of this run's instance recorded (H2's fallback); null when no preparation record names this run. */
async function preparedCallTimeoutMs(run) {
  try {
    const { target } = instanceForTasksRoot(run.config.tasksRoot);
    const prepared = await readOptionalJson(path.join(target, ".lightweight-instance", "blind-prepare-record.json"));
    const value = prepared?.engineDeadline?.callTimeoutMs;
    return typeof prepared?.blindRun === "string" && samePath(prepared.blindRun, run.dir) && Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch { return null; }
}

/** This run's published authors' own times (audit.json timing.authorSeconds) and stages (identity.json), in queue order: redispatchBudget's input. */
async function publishedAuthorTimes(run) {
  const out = [];
  for (const request of run.requests.values()) {
    if (request.state !== "published" && request.state !== "audited") continue;
    const folder = stateDir(run.dir, request.label);
    const seconds = (await readOptionalJson(path.join(folder, "audit.json")).catch(() => null))?.timing?.authorSeconds;
    if (!Number.isFinite(seconds)) continue;
    out.push({ label: request.label, seconds, stageId: (await readOptionalJson(path.join(folder, "identity.json")).catch(() => null))?.engine?.stageId ?? null });
  }
  return out;
}

/**
 * A request's engine call deadline, the budget a new author is given and whether the time left is less (atRisk), now (H2); null when the run
 * is a Codex run, the request names no engine call, or callDeadline finds none. The timer record is the engine's (the overview's boundary fence
 * reads it too); the fallback reads the preparation record only for a call recorded sent whose timer gives no deadline and has not ended.
 * authors: publishedAuthorTimes's result, or a function giving it (next computes it once, and only when a deadline is found).
 */
export async function requestDeadline(run, label, { now = Date.now(), authors = null } = {}) {
  if (isCodexRun(run.config) || !run.config.tasksRoot) return null;
  const engine = (await readOptionalJson(path.join(stateDir(run.dir, label), "identity.json")).catch(() => null))?.engine ?? null;
  if (!engine || !/^lw-[0-9a-f-]{36}$/.test(engine.taskId ?? "") || !/^call-[0-9a-f-]{36}$/.test(engine.callId ?? "")) return null;
  const task = path.join(run.config.tasksRoot, engine.taskId);
  const meta = await readOptionalJson(path.join(task, "calls", engine.callId, "meta.json")).catch(() => null);
  const recorded = await readOptionalJson(path.join(task, "service", "timers", `${engine.callId}.json`)).catch(() => null);
  const timer = recorded && (recorded.callId === undefined || recorded.callId === engine.callId) ? recorded : null;
  let deadline = callDeadline({ timer, meta, now });
  let callTimeoutMs = null;
  if (deadline.source === null && meta?.status === "sent" && (timer?.ended ?? null) === null && (timer?.endedAt ?? null) === null) {
    callTimeoutMs = await preparedCallTimeoutMs(run);
    deadline = callDeadline({ timer, meta, callTimeoutMs, now });
  }
  if (deadline.source === null) return null;
  const published = typeof authors === "function" ? await authors() : authors ?? await publishedAuthorTimes(run);
  const stageId = typeof engine.stageId === "string" ? engine.stageId : null;
  const previous = stageId ? published.filter(item => item.label !== label && item.stageId === stageId).at(-1) ?? null : null;
  const budget = redispatchBudget({ authorSeconds: published.map(item => item.seconds), sameStageSeconds: previous?.seconds ?? null });
  // M287 part A review: a new call of the stage (the standard close order's exit retry_after_check) has the call's whole time limit, without
  // extensions (the timer's timeoutMs; in the fallback the prepared call deadline). When the budget is not less than that, closing cannot help:
  // the new call is at risk from the moment it is sent, and next would recommend a close again, without end (closeWouldNotHelp).
  const wholeMs = deadline.source === "timer" ? (Number.isSafeInteger(timer?.timeoutMs) && timer.timeoutMs > 0 ? timer.timeoutMs : null) : callTimeoutMs;
  const atRisk = deadline.remainingMs < budget.budgetMs;
  return { label, taskId: engine.taskId, callId: engine.callId, stageId, ...deadline, budget: { ...budget, sameStage: previous?.label ?? null },
    atRisk, ...(atRisk && wholeMs !== null && budget.budgetMs >= wholeMs ? { closeWouldNotHelp: true, callTimeoutMs: wholeMs } : {}) };
}

const deadlineMinutes = ms => Math.round(ms / 6_000) / 10;
/** What next, claim and redispatch show of a request's deadline (requestDeadline's result). */
export function deadlineView(deadline) {
  return { deadlineAt: deadline.deadlineAt, source: deadline.source, remainingMs: deadline.remainingMs, remainingMinutes: deadlineMinutes(deadline.remainingMs),
    budgetMs: deadline.budget.budgetMs, budgetMinutes: deadlineMinutes(deadline.budget.budgetMs), atRisk: deadline.atRisk,
    ...(deadline.closeWouldNotHelp ? { closeWouldNotHelp: true, callTimeoutMs: deadline.callTimeoutMs } : {}) };
}
/** Why closing a request at deadline risk cannot help (requestDeadline's closeWouldNotHelp), in words. */
const closeWouldNotHelpWords = deadline => `closing would not help: a new call of the stage (the standard close order's exit retry_after_check) has the same `
  + `${deadlineMinutes(deadline.callTimeoutMs)}-min time limit, not more than the ${deadlineMinutes(deadline.budget.budgetMs)}-min budget, so it would be at risk from the moment it is sent`;
/** A deadline risk in words: the time left, the deadline, and the budget with its terms. */
const deadlineRiskWords = deadline => `${deadlineMinutes(deadline.remainingMs)} min ${deadline.remainingMs < 0 ? "(past) " : ""}are left before its engine call's deadline `
  + `${deadline.deadlineAt} (${deadline.source === "timer" ? "the engine's timer record" : "its sent time and the prepared call deadline"}), less than the `
  + `${deadlineMinutes(deadline.budget.budgetMs)} min a new author is given (the largest of the 90th percentile of this run's published authors' own times `
  + `${deadline.budget.p90Ms === null ? "(none yet)" : `(${deadlineMinutes(deadline.budget.p90Ms)} min)`}, 1.25 times the previous ${deadline.stageId ?? "same-stage"} author's `
  + `${deadline.budget.sameStage ? `(${deadline.budget.sameStage}: ${deadlineMinutes(deadline.budget.sameStageMs)} min)` : "(none)"} and 20 min, plus 3 min)`;
const standardCloseOrderWords = () => STANDARD_CLOSE_ORDER.map((step, index) => `(${index + 1}) ${step}`).join("; ");

/**
 * The deadline check of claim and redispatch (H2), before anything is written: refused with CLAIM_DEADLINE_RISK or REDISPATCH_DEADLINE_RISK
 * when the request is at risk and no reason to go on was given; otherwise its deadline (or null) and, with a reason given for a request at risk,
 * the deadlineRisk to record. A reason given for a request not at risk is not recorded (a notice says so).
 */
async function deadlineGate(run, command, req, acceptDeadlineRisk) {
  const accepted = acceptDeadlineRisk ?? null;
  ensure(accepted === null || (typeof accepted === "string" && accepted.trim() !== ""), "INVALID_OPTION",
    `--accept-deadline-risk needs the reason the ${command} is made anyway. Nothing was written or chained.`);
  const now = Date.now();
  const deadline = await requestDeadline(run, req, { now });
  if (!deadline?.atRisk) return { deadline, deadlineRisk: null, notices: accepted === null ? [] : [`--accept-deadline-risk was given, but ${deadline
    ? `${deadlineMinutes(deadline.remainingMs)} min are left before the engine call's deadline, not less than the ${deadlineMinutes(deadline.budget.budgetMs)} min budget`
    : "no deadline of the request's engine call can be read"}: there is no deadline risk, and nothing of it was recorded.`] };
  ensure(accepted !== null, DEADLINE_RISK_CODES[command], `${command} refused: for ${req} ${deadlineRiskWords(deadline)}: a new author would likely not answer in time, and once the `
    + `deadline passes the call can take no answer and no close of ${req} can meet passedExceptClosed (call_not_in_flight; in a run with stopGates rule D8 stops the run). `
    + `Nothing was written or chained. ${deadline.closeWouldNotHelp ? `No close is offered (M287 part A review): ${closeWouldNotHelpWords(deadline)}. To ${command} anyway, `
      : `Close the request now, while its call is in flight, by the standard close order: ${standardCloseOrderWords()}; or, to ${command} anyway, `}`
    + `run ${command} again with --accept-deadline-risk "<why>" (recorded with the claim as deadlineRisk).`,
  { label: req, callId: deadline.callId, stageId: deadline.stageId, deadlineAt: deadline.deadlineAt, source: deadline.source, remainingMs: deadline.remainingMs,
    budgetMs: deadline.budget.budgetMs, budget: deadline.budget, steps: STANDARD_CLOSE_ORDER,
    ...(deadline.closeWouldNotHelp ? { closeWouldNotHelp: true, callTimeoutMs: deadline.callTimeoutMs } : {}) });
  return { deadline, notices: [], deadlineRisk: { evaluatedAt: new Date(now).toISOString(), deadlineAt: deadline.deadlineAt, source: deadline.source,
    remainingMs: deadline.remainingMs, budgetMs: deadline.budget.budgetMs, accepted: accepted.trim() } };
}

/**
 * queued -> dispatched through the exclusive claim file. A request already claimed is never claimed again:
 * the answer is the existing claim with alreadyClaimed, and the coordinator must not spawn a second author.
 * Before a claim: the dispatch gate (dispatchGate: the run's deployment checks and the Claude Code build, when the run
 * requires them) and the packet is exactly as registered. A claim file without its chain record (a claim interrupted
 * between the two, whose command never returned a spawn prompt) is completed: its dispatch is recorded now and it is
 * returned once. Two commands completing it at once cannot both succeed (the chain record is created exclusively).
 * M287 part A (owner decision H2): it returns the request's engine call deadline (deadline, when its records give one), and refuses with
 * CLAIM_DEADLINE_RISK when less time is left than a new author is given, unless acceptDeadlineRisk names why (deadlineGate).
 */
async function claimCommand(dir, { epoch, req, claudeCode = null, acceptDeadlineRisk = null }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  // M287 part A (owner decision H4): a pinned run's harness is the one it is judged by (HARNESS_CHANGED, before anything is written).
  await harnessGate(run, "claim");
  // M11b attempt 3 (Q3 (a), (b)): a run with stopGates stopped by D7 or D8 claims nothing (refused before anything is written).
  await stopGate(run, "claim", req);
  if (isCodexRun(run.config) && request.state === "queued") {
    const cancellation = await queuedCancellationEvidence(run, req);
    ensure(!cancellation.eligible, "QUEUED_USER_CANCELLED", `${req} was cancelled by the user's recorded Stop before any claim or author. Close it as an interrupted checkpoint; never author or publish its old request.`);
  }
  if (request.state !== "queued") {
    const existing = await claims(run, req);
    return { claimed: false, alreadyClaimed: existing.length > 0, state: request.state, label: req,
      notice: "This request was dispatched before. Do not spawn another author; publish or inspect it instead.", spawn: existing.length ? spawnOf(existing.at(-1).value) : null };
  }
  // M287 part A (owner decision H2): a request whose engine call has less time left than a new author is given is not claimed without a
  // recorded reason (CLAIM_DEADLINE_RISK, nothing written); before the rotation limit, since closing it does not wait for a new session.
  const deadline = await deadlineGate(run, "claim", req, acceptDeadlineRisk);
  const used = dispatchedInEpoch(run, run.latestEpoch);
  ensure(used < run.config.rotation, "ROTATION_DUE",
    `Epoch ${run.latestEpoch} has dispatched ${used} request(s), the rotation limit ${run.config.rotation}. End this session; a new session runs \`begin\`.`);
  await dispatchGate(run, { claudeCode });
  // M10b: a request whose identity names a call carried from an earlier instance is never dispatched (intake does not bind
  // one; an identity that does was made otherwise). A carry manifest that cannot be used stops every claim.
  if (run.config.carriedCalls) {
    const carried = await loadCarriedCalls(run.config);
    const identity = await readOptionalJson(path.join(stateDir(run.dir, req), "identity.json"));
    ensure(!carried.problem, "CARRY_MANIFEST_INVALID", `This run's carried calls cannot be told apart (${carried.problem}). Nothing was dispatched; stop and report.`);
    const key = identity?.engine ? carriedKey(identity.engine.taskId, identity.engine.callId) : null;
    ensure(!key || !carried.calls.has(key), "ENGINE_CALL_CARRIED",
      `${req} is bound to engine call ${key}, which was carried from an earlier instance; a request of this run never answers a carried call. Nothing was dispatched; close the request with a reason.`);
  }
  const manifest = await readJson(path.join(stateDir(run.dir, req), "packet-manifest.json"));
  const packet = await packetState(packetDir(run, req), manifest);
  ensure(packet.intact, "PACKET_CHANGED", `The packet of ${req} differs from its record before dispatch (${packet.changes.join(", ")}). Nothing was dispatched; close the request with a reason.`,
    packet.changes);
  const claimFile = path.join(stateDir(run.dir, req), "dispatch.claim.json");
  let value;
  let completed = false;
  if (await exists(claimFile)) {
    value = (await claims(run, req)).find(item => item.name === "dispatch.claim.json").value;
    ensure(value.label === req && samePath(value.packetDir, packetDir(run, req)), "CLAIM_INVALID", `${claimFile} does not name ${req} and its packet.`);
    completed = true;
  } else {
    const codex = isCodexRun(run.config);
    const profile = codex ? await loadRunCodexProfile(run, { label: req }) : null;
    const instruction = codex ? await loadCodexInstruction(profile.readerTransport) : await loadInstruction(run.config.instruction.version);
    const prompt = codex ? await codexPromptForManifest(manifest, profile.readerTransport) : spawnPrompt(instruction.spawnTemplate, packetDir(run, req));
    value = { schemaVersion: "lightweight-blind-claim-v1", label: req, epoch: run.latestEpoch, token: randomUUID(), claimedAt: nowIso(), pid: process.pid,
      ...(codex ? { authorChannel: CODEX_CHANNEL, manifestFile: path.join(stateDir(run.dir, req), "packet-manifest.json") } : { agentType: AUTHOR_AGENT_TYPE }),
      description: `blind author ${req}`, prompt, promptSha256: sha256(prompt), packetDir: packetDir(run, req),
      instructionVersion: instruction.version, packetAtClaim: { intact: true, checkedAt: packet.checkedAt, files: Object.keys(manifest.files).length },
      ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}) };
    try { await writeJsonExclusive(claimFile, value); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      return { claimed: false, alreadyClaimed: false, raced: true, state: "queued", label: req,
        notice: "Another command wrote this request's claim at the same moment. Do not spawn; run claim again to see which command recorded the dispatch." };
    }
  }
  // H2: an accepted deadline risk is chained with the dispatch (and written into a new claim file above; a claim file left by an interrupted
  // claim was written before, so the chain record alone carries it).
  await appendChain(run, { kind: "transition", req, from: "queued", to: "dispatched", epoch: run.latestEpoch, ...(completed ? { completesInterruptedClaim: true } : {}),
    ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}), evidence: await evidence(run, [`state/${req}/dispatch.claim.json`]) });
  return { claimed: true, label: req, epoch: run.latestEpoch, spawn: spawnOf(value), dispatchedInEpoch: used + 1, rotation: run.config.rotation,
    ...(completed ? { completedInterruptedClaim: true, notice: "An earlier claim of this request was interrupted after its claim file and before its chain record, so it never returned a spawn prompt; the dispatch is recorded now. Spawn the author now, once." } : {}),
    ...(deadline.deadline ? { deadline: deadlineView(deadline.deadline) } : {}), ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}),
    ...(deadline.notices.length ? { notices: deadline.notices } : {}) };
}
export const claim = locked("claim", claimCommand);

/** Before spawning, reserve this claim exactly once. Never create the launch directory here. */
async function recordCodexLaunchCommand(dir, { epoch, req, claimToken, recordDir }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  ensure(isCodexRun(run.config), "CODEX_CHANNEL_REQUIRED", "A Codex launch belongs only to an explicit Codex run.");
  await stopGate(run, "codex-launch", req);
  ensure(requestOf(run, req).state === "dispatched", "INVALID_STATE", "Only a dispatched request reserves a Codex launch.");
  const value = (await claims(run, req)).at(-1)?.value;
  ensure(typeof claimToken === "string" && claimToken === value?.token, "CODEX_LAUNCH_UNBOUND", "The launch must name this request's claim token.");
  const expected = path.join(stateDir(run.dir, req), "codex-launch");
  ensure(typeof recordDir === "string" && samePath(recordDir, expected), "CODEX_LAUNCH_UNBOUND", "The single launch evidence belongs in this request's codex-launch directory.");
  const key = `state/${req}/codex.launch.claim.json`, file = path.join(stateDir(run.dir, req), "codex.launch.claim.json");
  if (await exists(file)) {
    const reservation = await readJson(file);
    ensure(reservation.claimToken === value.token && samePath(reservation.recordDir, expected), "CODEX_LAUNCH_UNBOUND", "An earlier reservation names a different launch.");
    if (!run.chain.some(record => Object.hasOwn(record.evidence ?? {}, key)))
      await appendChain(run, { kind: "recovery", action: "codex_launch_reserved", req, epoch: run.latestEpoch, reason: "complete the interrupted reservation; never launch again", evidence: await evidence(run, [key]) });
    return { startAllowed: false, alreadyReserved: true, recordDir: expected, claimToken: value.token };
  }
  ensure(!await exists(expected), "CODEX_LAUNCH_EXISTS", "Launch evidence already exists; inspect it, never spawn a replacement.");
  const profile = await loadRunCodexProfile(run, { label: req });
  const reservation = { schemaVersion: "lightweight-codex-launch-claim-v1", req, claimToken: value.token, recordDir: expected, reservedAt: nowIso(), epoch: run.latestEpoch,
    promptSha256: value.promptSha256, profileSha256: profile.reference.sha256 };
  await writeJsonExclusive(file, reservation);
  await appendChain(run, { kind: "recovery", action: "codex_launch_reserved", req, epoch: run.latestEpoch, reason: "single fresh Codex launch reserved before spawn", evidence: await evidence(run, [key]) });
  return { startAllowed: true, alreadyReserved: false, recordDir: expected, claimToken: value.token };
}
export const recordCodexLaunch = locked("codex-launch", recordCodexLaunchCommand);

const BUSY_REGISTRATION = "codex.provider-busy.retry.json", BUSY_RESERVATION = "codex.provider-busy.launch.claim.json";
/** Establish history while the original controls still pass the strict live replay.
 * It records a new anchor now; it never backdates the original unchained record.
 * Public checkpoint admission and every new request remain independently bound. */
async function recordCodexHistoricalFirstBindingCommand(dir, { epoch } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  ensure(isCodexRun(run.config), "CODEX_FIRST_ANCHOR_INVALID", "Only the qualified Codex channel has a first binding.");
  const { target } = instanceForTasksRoot(run.config.tasksRoot);
  const prepared = await readJson(path.join(target, ".lightweight-instance/blind-prepare-record.json"));
  const names = (await fs.readdir(deploymentDir(run.dir))).filter(name => /^verify-first-call-.+\.json$/.test(name)).sort();
  ensure(names.length > 0, "CODEX_FIRST_ANCHOR_INVALID", "The original first-call verification is missing.");
  const name = names.at(-1), file = path.join(deploymentDir(run.dir), name), raw = await readRegular(file), first = JSON.parse(raw.toString("utf8"));
  const key = `deployment/${name}`, earlier = run.chain.find(row => row.action === HISTORICAL_FIRST_ANCHOR_ACTION && row.evidence?.[key] === sha256(raw));
  if (earlier) return { alreadyAnchored: true, reference: { file, sha256: sha256(raw) }, seq: earlier.seq };
  ensure(first.passed === true && first.kind === "first-call" && samePath(first.target, target)
    && samePath(prepared.blindRun, run.dir), "CODEX_FIRST_ANCHOR_INVALID", "The first-call record must be the original successful verification.");
  const replay = await replayCodexFirstCallBinding({ prepared, taskId: first.task, firstCall: first.first,
    stageVerification: first.codexStageBinding.stageVerification });
  ensure(replay.passed === true && replay.actual.actual.sha256 === first.codexStageBinding.actual.actual.sha256
    && (await readRegular(file)).equals(raw), "CODEX_FIRST_ANCHOR_INVALID", "Strict original first binding must still replay before recording its historical anchor.");
  await appendChain(run, { kind: "recovery", action: HISTORICAL_FIRST_ANCHOR_ACTION, epoch,
    reason: "new present-time anchor of the strictly replayed original first-call qualification; no controls, inputs or scientific records rewritten",
    evidence: await evidence(run, [key]) });
  return { alreadyAnchored: false, reference: { file, sha256: sha256(raw) }, seq: run.chain.at(-1).seq };
}
export const recordCodexHistoricalFirstBinding = locked("codex-historical-first-binding", recordCodexHistoricalFirstBindingCommand);
/** Chain the observed at-rest checkpoint before sending any public control. */
async function recordCodexCheckpointCaptureCommand(dir, { epoch, recordFile, recordSha256 } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  ensure(isCodexRun(run.config) && typeof recordFile === "string" && path.isAbsolute(recordFile)
    && within(path.join(run.dir, "checkpoints"), recordFile, { allowRoot: false }) && /^[a-f0-9]{64}$/.test(recordSha256 ?? ""),
  "CODEX_CHECKPOINT_CAPTURE_INVALID", "A scoped immutable observation must precede public continuation controls.");
  const key = path.relative(run.dir, recordFile).split(path.sep).join("/");
  const earlier = run.chain.find(row => row.action === "codex_checkpoint_budget_capture" && row.evidence?.[key] === recordSha256);
  const { replayCodexCheckpointCapture } = await import("./codexCheckpointTransition.mjs");
  const replay = await replayCodexCheckpointCapture({ run, reference: { file: recordFile, sha256: recordSha256 }, requireRegistration: Boolean(earlier) });
  ensure(replay.qualified === true && Array.isArray(replay.evidenceKeys) && replay.evidenceKeys.includes(key)
    && replay.evidenceKeys.every(value => typeof value === "string" && value.startsWith("checkpoints/")
      && !value.split("/").some(part => part === ".." || part === "." || part === "")),
  "CODEX_CHECKPOINT_CAPTURE_INVALID", "Only a rederived scoped observation can be anchored.");
  if (earlier) return { alreadyCaptured: true, seq: earlier.seq, reference: { file: recordFile, sha256: recordSha256 } };
  ensure(replay.capture?.head?.records === run.chain.length && replay.capture.head.sha256 === run.lastSha256
    && replay.capture.head.runSha256 === run.runSha256, "CODEX_CHECKPOINT_CAPTURE_INVALID", "The observed checkpoint head changed.");
  await appendChain(run, { kind: "recovery", action: "codex_checkpoint_budget_capture", epoch,
    reason: "present-time immutable observation of the real at-rest checkpoint before controls; no author or science mutation",
    evidence: await evidence(run, replay.evidenceKeys) });
  return { alreadyCaptured: false, seq: run.chain.at(-1).seq, sha256: run.lastSha256, reference: { file: recordFile, sha256: recordSha256 } };
}
export const recordCodexCheckpointCapture = locked("codex-checkpoint-budget-capture", recordCodexCheckpointCaptureCommand);
/** Typed same-task public budget transition, not a replacement for a rejected
 * author. The module rederives all raw checkpoint bytes under this run lock. */
async function recordCodexCheckpointTransitionCommand(dir, { epoch, recordFile, recordSha256 } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  ensure(isCodexRun(run.config) && typeof recordFile === "string" && path.isAbsolute(recordFile)
    && within(path.join(run.dir, "checkpoints"), recordFile, { allowRoot: false })
    && /^[a-f0-9]{64}$/.test(recordSha256 ?? ""), "CODEX_CHECKPOINT_REGISTRATION_INVALID", "A scoped byte-bound typed checkpoint is required.");
  const key = path.relative(run.dir, recordFile).split(path.sep).join("/");
  const earlier = run.chain.find(row => row.action === "codex_checkpoint_budget_transition" && row.evidence?.[key] === recordSha256);
  const { replayCodexCheckpointTransition } = await import("./codexCheckpointTransition.mjs");
  const replay = await replayCodexCheckpointTransition({ run, reference: { file: recordFile, sha256: recordSha256 }, requireRegistration: Boolean(earlier) });
  ensure(replay.qualified === true && replay.proof?.passedUnattended === false && Array.isArray(replay.evidenceKeys)
    && replay.evidenceKeys.includes(key) && replay.evidenceKeys.every(value => typeof value === "string" && value.startsWith("checkpoints/")
      && !value.split("/").some(part => part === ".." || part === "." || part === "")),
  "CODEX_CHECKPOINT_REGISTRATION_INVALID", "Only a fully replayed scoped checkpoint can be registered.");
  if (earlier) return { alreadyRegistered: true, seq: earlier.seq, reference: { file: recordFile, sha256: recordSha256 } };
  ensure(replay.proof.afterHead.records === run.chain.length && replay.proof.afterHead.sha256 === run.lastSha256
    && replay.proof.afterHead.runSha256 === run.runSha256, "CODEX_CHECKPOINT_REGISTRATION_INVALID", "The public transition head changed before registration.");
  await appendChain(run, { kind: "recovery", action: "codex_checkpoint_budget_transition", epoch,
    checkpointReference: { key, sha256: recordSha256 },
    reason: "explicit public checkpoint allowance transition; historical failures, delivered stages, source and counters retained; not unattended",
    evidence: await evidence(run, replay.evidenceKeys) });
  return { alreadyRegistered: false, seq: run.chain.at(-1).seq, sha256: run.lastSha256, reference: { file: recordFile, sha256: recordSha256 } };
}
export const recordCodexCheckpointTransition = locked("codex-checkpoint-budget-transition", recordCodexCheckpointTransitionCommand);

async function recordCodexSavedBoundaryCaptureCommand(dir, { epoch, recordFile, recordSha256 } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  ensure(isCodexRun(run.config) && typeof recordFile === "string" && path.isAbsolute(recordFile)
    && within(path.join(run.dir, "checkpoints"), recordFile, { allowRoot: false }) && /^[a-f0-9]{64}$/.test(recordSha256 ?? ""),
  "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "A scoped byte-bound saved-boundary capture is required.");
  const key = path.relative(run.dir, recordFile).split(path.sep).join("/");
  const earlier = run.chain.find(row => row.action === "codex_saved_stage_boundary_capture" && row.evidence?.[key] === recordSha256);
  const { replayCodexSavedBoundaryCapture } = await import("./codexSavedStageBoundary.mjs");
  const replay = await replayCodexSavedBoundaryCapture({ run, reference: { file: recordFile, sha256: recordSha256 }, requireRegistration: Boolean(earlier) });
  ensure(replay.qualified === true && Array.isArray(replay.evidenceKeys) && replay.evidenceKeys.includes(key)
    && replay.evidenceKeys.every(value => typeof value === "string" && value.startsWith("checkpoints/")
      && !value.split("/").some(part => part === ".." || part === "." || part === "")),
  "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "Only exact replayed saved-boundary evidence can be anchored.");
  if (earlier) return { alreadyRegistered: true, seq: earlier.seq, reference: { file: recordFile, sha256: recordSha256 } };
  ensure(replay.capture.head.records === run.chain.length && replay.capture.head.sha256 === run.lastSha256
    && replay.capture.head.runSha256 === run.runSha256, "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "The observed saved boundary changed before anchoring.");
  await appendChain(run, { kind: "recovery", action: "codex_saved_stage_boundary_capture", epoch,
    reason: "present-time evidence of the saved stage boundary before public continuation controls; no author permission or scientific revision",
    evidence: await evidence(run, replay.evidenceKeys) });
  return { alreadyRegistered: false, seq: run.chain.at(-1).seq, sha256: run.lastSha256, reference: { file: recordFile, sha256: recordSha256 } };
}
export const recordCodexSavedBoundaryCapture = locked("codex-saved-boundary-capture", recordCodexSavedBoundaryCaptureCommand);

async function recordCodexSavedBoundaryTransitionCommand(dir, { epoch, recordFile, recordSha256 } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  ensure(isCodexRun(run.config) && typeof recordFile === "string" && path.isAbsolute(recordFile)
    && within(path.join(run.dir, "checkpoints"), recordFile, { allowRoot: false }) && /^[a-f0-9]{64}$/.test(recordSha256 ?? ""),
  "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "A scoped byte-bound saved-boundary transition is required.");
  const key = path.relative(run.dir, recordFile).split(path.sep).join("/");
  const earlier = run.chain.find(row => row.action === "codex_saved_stage_boundary_transition" && row.evidence?.[key] === recordSha256);
  const { replayCodexSavedBoundaryTransition } = await import("./codexSavedStageBoundary.mjs");
  const replay = await replayCodexSavedBoundaryTransition({ run, reference: { file: recordFile, sha256: recordSha256 }, requireRegistration: Boolean(earlier) });
  ensure(replay.qualified === true && replay.proof?.reason === "saved-stage-boundary-clear" && replay.proof.passedUnattended === false
    && Array.isArray(replay.evidenceKeys) && replay.evidenceKeys.includes(key)
    && replay.evidenceKeys.every(value => typeof value === "string" && value.startsWith("checkpoints/")
      && !value.split("/").some(part => part === ".." || part === "." || part === "")),
  "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "Only a separately replayed saved-boundary transition can be registered.");
  if (earlier) return { alreadyRegistered: true, seq: earlier.seq, reference: { file: recordFile, sha256: recordSha256 } };
  ensure(replay.proof.afterHead.records === run.chain.length && replay.proof.afterHead.sha256 === run.lastSha256
    && replay.proof.afterHead.runSha256 === run.runSha256, "CODEX_SAVED_BOUNDARY_REGISTRATION_INVALID", "The public saved-boundary transition changed before registration.");
  await appendChain(run, { kind: "recovery", action: "codex_saved_stage_boundary_transition", epoch,
    checkpointReference: { key, sha256: recordSha256 },
    reason: "explicit supervised continuation from the saved stage boundary; original records, limits, failed attempts and counts retained; not unattended",
    evidence: await evidence(run, replay.evidenceKeys) });
  return { alreadyRegistered: false, seq: run.chain.at(-1).seq, sha256: run.lastSha256, reference: { file: recordFile, sha256: recordSha256 } };
}
export const recordCodexSavedBoundaryTransition = locked("codex-saved-boundary-transition", recordCodexSavedBoundaryTransitionCommand);
const BUSY_SNAPSHOT = "provider-busy-proof-0001", BUSY_FAILURE = "codex.provider-busy.failure.json";
const BUSY_KEYS = ["launch", "completion", "stdout", "stderr", "audit", "native", "directInput", "manifest", "request", "instruction", "profile", "claim", "reservation", "meta", "timer", "failure", "identity"];
const busyNeed = condition => ensure(condition, "CODEX_PROVIDER_BUSY_REGISTRATION_INVALID", "The one-use zero-response retry is not bound to its retained original evidence.");
const busyPaths = (run, label, profile) => {
  const folder = stateDir(run.dir, label), old = path.join(folder, "codex-launch");
  return { launch: path.join(old, "launch.json"), completion: path.join(old, "completion.json"), stdout: path.join(old, "stdout.jsonl"),
    stderr: path.join(old, "stderr.txt"), audit: path.join(old, "audit.json"), directInput: path.join(old, "direct-input.json"),
    manifest: path.join(folder, "packet-manifest.json"), request: path.join(folder, REQUEST_COPY),
    instruction: path.join(packetDir(run, label), "INSTRUCTION.txt"), profile: profile.reference.file,
    claim: path.join(folder, "dispatch.claim.json"), reservation: path.join(folder, "codex.launch.claim.json"),
    failure: path.join(folder, "codex.failure.json"), identity: path.join(folder, "identity.json") };
};

/** Replay snapshots at registration time. Never treat proof alone as successful delivery. */
export async function replayCodexProviderBusyRetry(run, label) {
  const folder = stateDir(run.dir, label), key = `state/${label}/${BUSY_REGISTRATION}`;
  if (!await exists(path.join(folder, BUSY_REGISTRATION))) return null;
  const raw = await readRegular(path.join(folder, BUSY_REGISTRATION)), registration = JSON.parse(raw.toString("utf8"));
  busyNeed(run.chain.some(row => row.action === CODEX_PROVIDER_BUSY_RETRY_ACTION && row.req === label && row.evidence?.[key] === sha256(raw)));
  const profile = await loadRunCodexProfile(run, { label, historical: true }), bytes = {};
  for (const name of BUSY_KEYS) bytes[name] = await readRegular(path.join(folder, BUSY_SNAPSHOT, `${name}.raw`));
  const old = path.join(folder, "codex-launch"), recordDir = path.join(folder, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY);
  const proof = validateCodexProviderBusyRetry({ bytes, qualifiedProfile: profile, manifestFile: path.join(folder, "packet-manifest.json"),
    originalRecordDir: old, retryRecordDir: recordDir, retryClaimToken: registration.reservation?.claimToken, retryCount: 0, now: Date.parse(registration.registeredAt),
    historicalReplay:run.config.codexModelSelectionPolicy === undefined });
  busyNeed(registration.schemaVersion === "lightweight-codex-provider-busy-registration-v1" && registration.label === label
    && JSON.stringify(proof) === JSON.stringify(registration.proof));
  const paths = busyPaths(run, label, profile);
  for (const [name, file] of Object.entries(paths)) busyNeed((await readRegular(file)).equals(bytes[name]));
  const nativeReal = await fs.realpath(registration.nativeFile), rootReal = await fs.realpath(profile.sessionsRoot);
  busyNeed(within(rootReal, nativeReal) && samePath(nativeReal, registration.nativeCanonicalFile));
  busyNeed((await readRegular(nativeReal)).equals(bytes.native));
  busyNeed(samePath(await fs.realpath(registration.nativeFile), nativeReal) && samePath(await fs.realpath(profile.sessionsRoot), rootReal));
  const authorityRaw = await readRegular(path.join(folder, BUSY_SNAPSHOT, "authority.json"));
  busyNeed(sha256(authorityRaw) === registration.authoritySha256);
  const reservation = await readJson(path.join(folder, BUSY_RESERVATION));
  busyNeed(JSON.stringify(reservation) === JSON.stringify(registration.reservation) && samePath(reservation.recordDir, recordDir)
    && reservation.profileSha256 === profile.reference.sha256 && reservation.promptSha256 === proof.input.sha256
    && reservation.epoch === registration.epoch && reservation.claimToken === proof.retryClaimToken);
  const claim = { ...JSON.parse(bytes.claim.toString("utf8")), token: reservation.claimToken };
  let eligibleContinuationOnly = !await exists(path.join(folder, BUSY_FAILURE));
  const completion = await readOptionalJson(path.join(recordDir, "completion.json"));
  if (completion && completion.passed !== true) eligibleContinuationOnly = false;
  const request = run.requests.get(label);
  if (["published", "audited"].includes(request?.state)) {
    const author = await readCodexAuthorEvidence({ recordDir, manifestFile: path.join(folder, "packet-manifest.json"), profile,
      claim, reservation, nativeBytes: await readRegular(path.join(folder, "codex-author.jsonl")), windowPolicy: codexWindowPolicyForProfile(profile),
      historicalReplay:run.config.codexModelSelectionPolicy === undefined });
    eligibleContinuationOnly &&= author.audit.passed === true && author.audit.transcript.threadId !== proof.originalThreadId;
    if (request.state === "audited") {
      const audit = await readJson(path.join(folder, "audit.json"));
      eligibleContinuationOnly &&= audit.verdict?.clean === true && audit.verdict.delivered === true && audit.findingCodes?.length === 0;
    }
  }
  return { classification: proof.classification, qualified: true, eligibleContinuationOnly, passedUnattended: false,
    proof, reference: { file: path.join(folder, BUSY_REGISTRATION), sha256: sha256(raw) }, reservation, claim, recordDir,
    evidenceKeys: [key, `state/${label}/${BUSY_RESERVATION}`, ...BUSY_KEYS.map(name => `state/${label}/${BUSY_SNAPSHOT}/${name}.raw`), `state/${label}/${BUSY_SNAPSHOT}/authority.json`] };
}

/** The sole exceptional reservation; the old claim/launch/failure are never overwritten. */
async function recordCodexProviderBusyRetryCommand(dir, { epoch, req, nativeFile, authorityFile, authoritySha256 } = {}) {
  const run = await loadRun(dir); requireEpoch(run, epoch);
  busyNeed(isCodexRun(run.config) && requestOf(run, req).state === "dispatched"
    && (await claims(run, req)).length === 1 && run.chain.some(row => row.action === "codex_launch_rejected" && row.req === req));
  const folder = stateDir(run.dir, req), registrationFile = path.join(folder, BUSY_REGISTRATION);
  if (await exists(registrationFile)) { const replay = await replayCodexProviderBusyRetry(run, req); return { startAllowed: false, alreadyReserved: true, ...replay }; }
  const recordDir = path.join(folder, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY);
  busyNeed(!await exists(recordDir) && !await exists(path.join(folder, BUSY_RESERVATION)) && !await exists(path.join(folder, BUSY_SNAPSHOT))
    && !await exists(path.join(folder, "extraction.json")) && !await exists(path.join(folder, "publish.claim.json")));
  busyNeed([...run.requests.values()].every(item => item.label === req || item.state === "audited")
    && Object.values(await codexDeploymentChecks(run, { requireBound: true })).every(check => check.passed === true));
  const profile = await loadRunCodexProfile(run, { label: req }), bytes = {}, paths = busyPaths(run, req, profile);
  for (const [name, file] of Object.entries(paths)) bytes[name] = await readRegular(file);
  const identity = JSON.parse(bytes.identity.toString("utf8")), taskRoot = path.join(run.config.tasksRoot, identity.engine.taskId);
  const metaFile = path.join(taskRoot, "calls", identity.engine.callId, "meta.json"), timerFile = path.join(taskRoot, "service", "timers", `${identity.engine.callId}.json`);
  bytes.meta = await readRegular(metaFile); bytes.timer = await readRegular(timerFile);
  const state = await readJson(path.join(taskRoot, "run", "state.json")), ctl = await readJson(path.join(taskRoot, "control.json"));
  busyNeed(state.openCall?.callId === identity.engine.callId && ctl.auto === true && ctl.request === "none"
    && (await readRegular(path.join(taskRoot, "calls", identity.engine.callId, "request.md"))).equals(bytes.request));
  busyNeed(typeof nativeFile === "string" && path.isAbsolute(nativeFile));
  const nativeCanonicalFile = await fs.realpath(nativeFile), rootReal = await fs.realpath(profile.sessionsRoot);
  busyNeed(within(rootReal, nativeCanonicalFile));
  const before = await fs.lstat(nativeCanonicalFile);
  busyNeed(before.isFile() && !before.isSymbolicLink() && before.nlink === 1);
  bytes.native = await readRegular(nativeCanonicalFile);
  const after = await fs.lstat(nativeCanonicalFile);
  busyNeed(before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino
    && samePath(await fs.realpath(nativeFile), nativeCanonicalFile) && samePath(await fs.realpath(profile.sessionsRoot), rootReal));
  const authority = await readRegular(authorityFile); busyNeed(sha256(authority) === authoritySha256);
  const authorityValue = JSON.parse(authority.toString("utf8"));
  busyNeed(authorityValue.schemaVersion === "lightweight-codex-provider-busy-authority-v1" && authorityValue.taskId === identity.engine.taskId
    && authorityValue.callId === identity.engine.callId && authorityValue.label === req && authorityValue.maxRetries === 1
    && authorityValue.authorMutationAuthorized === false && authorityValue.passedUnattended === false
    && typeof authorityValue.userInstruction === "string" && authorityValue.userInstruction.length > 0);
  const registeredAt = nowIso(), token = randomUUID(), manifestFile = paths.manifest;
  const proof = validateCodexProviderBusyRetry({ bytes, qualifiedProfile: profile, manifestFile, originalRecordDir: path.join(folder, "codex-launch"),
    retryRecordDir: recordDir, retryClaimToken: token, retryCount: 0, now: Date.parse(registeredAt),
    historicalReplay:run.config.codexModelSelectionPolicy === undefined });
  // Final byte fence inside the same run lock, before consuming this one permit.
  for (const [name, file] of Object.entries(paths)) busyNeed((await readRegular(file)).equals(bytes[name]));
  busyNeed((await readRegular(metaFile)).equals(bytes.meta) && (await readRegular(timerFile)).equals(bytes.timer)
    && (await readRegular(nativeCanonicalFile)).equals(bytes.native));
  const reservation = { schemaVersion: "lightweight-codex-launch-claim-v1", req, claimToken: token, recordDir, reservedAt: registeredAt,
    epoch: run.latestEpoch, promptSha256: proof.input.sha256, profileSha256: profile.reference.sha256 };
  await fs.mkdir(path.join(folder, BUSY_SNAPSHOT));
  for (const name of BUSY_KEYS) await writeExclusive(path.join(folder, BUSY_SNAPSHOT, `${name}.raw`), bytes[name]);
  await writeExclusive(path.join(folder, BUSY_SNAPSHOT, "authority.json"), authority);
  await writeJsonExclusive(path.join(folder, BUSY_RESERVATION), reservation);
  await writeJsonExclusive(registrationFile, { schemaVersion: "lightweight-codex-provider-busy-registration-v1", label: req, epoch: run.latestEpoch,
    registeredAt, nativeFile, nativeCanonicalFile, authoritySha256, proof, reservation });
  const keys = [`state/${req}/${BUSY_REGISTRATION}`, `state/${req}/${BUSY_RESERVATION}`, `state/${req}/${BUSY_SNAPSHOT}/authority.json`,
    ...BUSY_KEYS.map(name => `state/${req}/${BUSY_SNAPSHOT}/${name}.raw`)];
  await appendChain(run, { kind: "recovery", action: CODEX_PROVIDER_BUSY_RETRY_ACTION, req, epoch: run.latestEpoch,
    reason: "explicit one-use zero-response capacity retry; original failure, physical charge and unattended loss retained", evidence: await evidence(run, keys) });
  return { startAllowed: true, alreadyReserved: false, proof, reservation, recordDir, claimToken: token };
}
export const recordCodexProviderBusyRetry = locked("codex-provider-busy-retry", recordCodexProviderBusyRetryCommand);

/** An explicit, byte-bound author-runtime transition; never rewrites run.json or an old author. */
async function recordCodexProfileTransitionCommand(dir, { epoch, recordFile, recordSha256 } = {}) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  ensure(isCodexRun(run.config) && path.isAbsolute(recordFile ?? "") && /^[a-f0-9]{64}$/.test(recordSha256 ?? ""),
    "CODEX_PROFILE_TRANSITION_INVALID", "An explicit immutable transition file and hash are required.");
  const raw = await readRegular(recordFile);
  ensure(raw.length > 0 && raw.length <= 128 * 1024 && sha256(raw) === recordSha256,
    "CODEX_PROFILE_TRANSITION_CHANGED", "The transition candidate changed before admission.");
  const candidate = parseRecord(raw, recordFile, "CODEX_PROFILE_TRANSITION_INVALID", "No transition was registered.");
  const boundary = requestOf(run, candidate.boundary?.label);
  ensure(boundary.state === "queued" && boundary.claims === 0 && boundary.abandoned.length === 0
    && !run.chain.some(row => row.action === "codex_profile_transition")
    && [...run.requests.values()].every(row => row === boundary || ["audited", CLOSED].includes(row.state)),
    "CODEX_PROFILE_TRANSITION_UNSAFE_BOUNDARY", "Only the sole unclaimed queued checkpoint can change its future author runtime.");
  await validateRunCodexProfileTransition(run, candidate);
  // No record or qualification is written over; the existing hash chain anchors the transition.
  const key = "state/author-transition-000001.json";
  await writeExclusive(path.join(run.dir, key), raw);
  await appendChain(run, { kind: "recovery", action: "codex_profile_transition", req: boundary.label, epoch,
    reason: "Explicit human-authorized current executable and stage requalification; original run and prior authors retained.",
    transition: { file: key, sha256: recordSha256 }, evidence: await evidence(run, [key]) });
  return { registered: true, boundary: boundary.label, oldProfile: run.config.codexProfile, newProfile: candidate.newProfile,
    originalRunSha256: run.runSha256, passedUnattended: false, scientificRecordChanged: false };
}
export const recordCodexProfileTransition = locked("codex-profile-transition", recordCodexProfileTransitionCommand);

/** Preserve an old failed close; append only a separately authorized zero-author continuation. */
async function recordInterruptedContinuationCommand(dir, { epoch, req, authorizationRef } = {}) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  ensure(isCodexRun(run.config), "CODEX_INTERRUPTED_CONTINUATION_INVALID", "Only the explicit Codex channel supports this interruption protocol.");
  if (run.chain.some(row => row.req === req && row.action === INTERRUPTION_ACTION)) {
    const earlier = await replayInterruptedContinuation(run, req);
    ensure(earlier.eligibleContinuationOnly === true && JSON.stringify(earlier.authorizationRef) === JSON.stringify(authorizationRef),
      "CODEX_INTERRUPTED_CONTINUATION_INVALID", "An existing registration must replay with its original exact authorization, never be replaced.");
    return { registered: true, alreadyRegistered: true, label: req, passedUnattended: false,
      originalAcceptanceLostPreserved: true, originalRunSha256: run.runSha256, scientificRecordChanged: false };
  }
  const prepared = await prepareInterruptedContinuation(run, { label: req, authorizationRef });
  ensure(prepared.eligibleContinuationOnly === true && prepared.record && Buffer.isBuffer(prepared.metaBytes),
    "CODEX_INTERRUPTED_CONTINUATION_INVALID", "Complete current evidence and explicit repair-and-continue authorization are required.");
  const metaKey = `state/${req}/${INTERRUPTION_META_NAME}`, recordKey = `state/${req}/${INTERRUPTION_RECORD_NAME}`;
  if (await exists(path.join(run.dir, metaKey))) {
    ensure((await readRegular(path.join(run.dir, metaKey))).equals(prepared.metaBytes),
      "CODEX_INTERRUPTED_CONTINUATION_INVALID", "An interrupted snapshot write must keep its original exact bytes.");
  } else await writeExclusive(path.join(run.dir, metaKey), prepared.metaBytes);
  if (await exists(path.join(run.dir, recordKey))) {
    ensure(JSON.stringify(await readJson(path.join(run.dir, recordKey))) === JSON.stringify(prepared.record),
      "CODEX_INTERRUPTED_CONTINUATION_INVALID", "An interrupted registration must keep its original proof record.");
  } else await writeJsonExclusive(path.join(run.dir, recordKey), prepared.record);
  const pinned = await evidence(run, [metaKey, recordKey]);
  await appendChain(run, { kind: "recovery", action: INTERRUPTION_ACTION, req, epoch,
    reason: "Explicit repair-and-continue authorization; the original failed close and missing historical snapshot remain unchanged, never an unattended pass.",
    continuation: { file: recordKey, sha256: pinned[recordKey] }, evidence: pinned });
  const replay = await replayInterruptedContinuation(await loadRun(dir), req);
  ensure(replay.eligibleContinuationOnly === true, "CODEX_INTERRUPTED_CONTINUATION_INVALID", "The appended continuation must replay its original authorization and current evidence.");
  return { registered: true, label: req, passedUnattended: false, originalAcceptanceLostPreserved: true,
    originalRunSha256: run.runSha256, scientificRecordChanged: false };
}
export const recordInterruptedContinuation = locked("codex-interrupted-continuation", recordInterruptedContinuationCommand);

/** A consumed reservation is never redispatched. Retain its failed close, then append a separate zero-author continuation proof. */
async function recordReservedUnstartedContinuationCommand(dir, { epoch, req, authorizationRef, evidenceRefs } = {}) {
  let run = await loadRun(dir);
  requireEpoch(run, epoch);
  ensure(isCodexRun(run.config), "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "Only the explicit Codex channel supports this reserved interruption protocol.");
  if (run.chain.some(row => row.req === req && row.action === RESERVED_UNSTARTED_ACTION)) {
    const earlier = await replayReservedUnstartedContinuation(run, req);
    ensure(earlier.eligibleContinuationOnly === true && JSON.stringify(earlier.authorizationRef) === JSON.stringify(authorizationRef)
      && JSON.stringify(earlier.record.evidenceRefs) === JSON.stringify(evidenceRefs),
      "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "An existing registration must replay its exact original authority and evidence.");
    return { registered: true, alreadyRegistered: true, label: req, passedUnattended: false,
      originalAcceptanceLostPreserved: true, originalRunSha256: run.runSha256, scientificRecordChanged: false };
  }
  let prepared = await prepareReservedUnstartedContinuation(run, { label: req, authorizationRef, evidenceRefs });
  ensure(prepared.eligibleContinuationOnly === true && prepared.authorMutationAuthorized === false,
    "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "Complete current zero-author reservation proof is required before any close is written.");
  const request = requestOf(run, req), closeKey = `state/${req}/closed.json`, closeFile = path.join(run.dir, closeKey);
  if (request.state === "dispatched") {
    const earlier = await readOptionalJson(closeFile);
    const close = earlier ?? { label: req, closedAt: nowIso(), from: "dispatched",
      reason: "Reserved launch never entered an author; retain unsupported failure and original charge before explicitly authorized continuation.",
      authorCopies: [], acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported",
        detail: "The original reserved request has no accepted author output; dedicated continuation is not an unattended pass." }] } };
    ensure(close.label === req && close.from === "dispatched" && close.authorCopies?.length === 0 && close.acceptanceLost?.lost === true
      && close.acceptanceLost.reasons?.some(row => row.code === "codex_closed_unsupported"),
      "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "A partial close must retain the same truthful unsupported failure.");
    if (!earlier) await writeJsonExclusive(closeFile, close);
    await appendChain(run, { kind: "transition", req, from: "dispatched", to: CLOSED, epoch,
      reason: close.reason, evidence: await evidence(run, [closeKey]) });
    run = await loadRun(dir);
    prepared = await prepareReservedUnstartedContinuation(run, { label: req, authorizationRef, evidenceRefs });
  }
  ensure(prepared.record.originalClose !== null, "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "Original failed close must be pinned before registration.");
  const registration = reservedUnstartedRegistrationOf(prepared);
  const metaKey = `state/${req}/${RESERVED_UNSTARTED_META_NAME}`, recordKey = `state/${req}/${RESERVED_UNSTARTED_RECORD_NAME}`;
  for (const [key, raw] of [[metaKey, registration.metaBytes], [recordKey, registration.recordBytes]]) {
    const file = path.join(run.dir, key);
    if (await exists(file)) ensure((await readRegular(file)).equals(raw), "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "A partial immutable registration cannot be replaced.");
    else await writeExclusive(file, raw);
  }
  await appendChain(run, { ...registration.recovery, epoch,
    reason: "Explicit added time and same-task continuation; consumed launch reservation, unsupported close and original quotas remain unchanged." });
  const replay = await replayReservedUnstartedContinuation(await loadRun(dir), req);
  ensure(replay.eligibleContinuationOnly === true, "CODEX_RESERVED_UNSTARTED_CONTINUATION_INVALID", "Dedicated registration must replay exact current evidence.");
  return { registered: true, label: req, passedUnattended: false, originalAcceptanceLostPreserved: true,
    originalRunSha256: run.runSha256, scientificRecordChanged: false, originalRequestRemainsCharged: true };
}
export const recordReservedUnstartedContinuation = locked("codex-reserved-unstarted-continuation", recordReservedUnstartedContinuationCommand);

// Dedicated unknown-transport protocol. Ordinary closeRequest and user Stop proofs remain unchanged.
async function recordUnclaimedTransportContinuationCommand(dir, { epoch, req, authorizationRef, evidenceRefs } = {}) {
  let run = await loadRun(dir); requireEpoch(run, epoch);
  const code = "CODEX_UNCLAIMED_TRANSPORT_CONTINUATION_INVALID";
  ensure(isCodexRun(run.config), code, "Only the explicit Codex channel supports this engineering protocol.");
  if (run.chain.some(row => row.req === req && row.action === UNCLAIMED_TRANSPORT_ACTION)) {
    const replay = await replayUnclaimedTransportContinuation(run, req);
    ensure(replay.eligibleContinuationOnly === true && JSON.stringify(replay.authorizationRef) === JSON.stringify(authorizationRef)
      && JSON.stringify(replay.record.evidenceRefs) === JSON.stringify(evidenceRefs), code, "An existing recovery must replay exactly the same original authority and evidence.");
    return { registered: true, alreadyRegistered: true, label: req, passedUnattended: false, authorMutationAuthorized: false, originalAcceptanceLostPreserved: true, scientificRecordChanged: false };
  }
  let prepared = await prepareUnclaimedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  ensure(prepared.eligibleContinuationOnly === true && prepared.authorMutationAuthorized === false, code, "Exact zero-author unknown expiry evidence is required before any write.");
  const metaKey = `state/${req}/${UNCLAIMED_TRANSPORT_META_NAME}`, recordKey = `state/${req}/${UNCLAIMED_TRANSPORT_RECORD_NAME}`, closeKey = `state/${req}/closed.json`;
  const put = async (name, raw) => { const file = path.join(run.dir, name); if (await exists(file)) ensure((await readRegular(file)).equals(raw), code, "An immutable partial recovery cannot be overwritten."); else await writeExclusive(file, raw); };
  await put(metaKey, prepared.metaBytes);
  const request = requestOf(run, req);
  if (request.state === "queued") {
    const earlier = await readOptionalJson(path.join(run.dir, closeKey));
    const close = earlier ?? { label: req, closedAt: nowIso(), from: "queued", reason: "Transport expired before claim or author; retain unknown outcome, original charge and unsupported failure.", authorCopies: [],
      acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Unknown expired transport is not a user cancellation or an authored pass." }] },
      unclaimedTransportExpiry: { schemaVersion: UNCLAIMED_TRANSPORT_SCHEMA, classification: UNCLAIMED_TRANSPORT_CLASSIFICATION, authorizationRef,
        metaSnapshot: { file: metaKey, bytes: prepared.metaBytes.length, sha256: sha256(prepared.metaBytes) } } };
    ensure(close.label === req && close.from === "queued" && close.authorCopies?.length === 0 && close.acceptanceLost?.lost === true
      && close.unclaimedTransportExpiry?.classification === UNCLAIMED_TRANSPORT_CLASSIFICATION, code, "A partial close must retain this exact unknown failure.");
    if (!earlier) await writeJsonExclusive(path.join(run.dir, closeKey), close);
    // Revalidate partial close + original snapshots before adding any real transition.
    await prepareUnclaimedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
    await appendChain(run, { kind: "transition", req, from: "queued", to: CLOSED, epoch, reason: close.reason, evidence: await evidence(run, [closeKey, metaKey]) });
    run = await loadRun(dir); prepared = await prepareUnclaimedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  }
  const registration = unclaimedTransportRegistrationOf(prepared); await put(recordKey, registration.recordBytes);
  await appendChain(run, { ...registration.recovery, epoch, reason: "Direct-user same-task engineering continuation; original unknown failure and all request/epoch charges remain unchanged." });
  const replay = await replayUnclaimedTransportContinuation(await loadRun(dir), req);
  ensure(replay.eligibleContinuationOnly === true, code, "Registered unknown transport proof must replay exact current original evidence.");
  return { registered: true, label: req, passedUnattended: false, authorMutationAuthorized: false, originalAcceptanceLostPreserved: true, originalRequestRemainsCharged: true, scientificRecordChanged: false };
}
export const recordUnclaimedTransportContinuation = locked("codex-unclaimed-transport-continuation", recordUnclaimedTransportContinuationCommand);

// Dedicated post-admission expiry. Never relax a queued cancellation or erase a claim.
async function recordNoAuthorTransportContinuationCommand(dir, { epoch, req, authorizationRef, evidenceRefs } = {}) {
  let run = await loadRun(dir); requireEpoch(run, epoch);
  const code = "CODEX_NO_AUTHOR_TRANSPORT_CONTINUATION_INVALID";
  ensure(isCodexRun(run.config), code, "The explicit Codex channel is required.");
  if (run.chain.some(row => row.req === req && row.action === NO_AUTHOR_TRANSPORT_ACTION)) {
    const replay = await replayNoAuthorTransportContinuation(run, req);
    ensure(replay.qualified === true && JSON.stringify(replay.authorizationRef) === JSON.stringify(authorizationRef)
      && JSON.stringify(replay.record.evidenceRefs) === JSON.stringify(evidenceRefs), code, "A recovery can only replay its exact original authority and evidence.");
    return { registered: true, alreadyRegistered: true, label: req, passedUnattended: false, authorMutationAuthorized: false,
      originalAcceptanceLostPreserved: true, scientificRecordChanged: false };
  }
  let prepared = await prepareNoAuthorTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  ensure(prepared.qualified === true && prepared.eligibleContinuationOnly === false && prepared.authorMutationAuthorized === false, code, "Exact no-author engineering-admission proof required before writes.");
  const metaKey = `state/${req}/${NO_AUTHOR_TRANSPORT_META_NAME}`, recordKey = `state/${req}/${NO_AUTHOR_TRANSPORT_RECORD_NAME}`, closeKey = `state/${req}/closed.json`;
  const put = async (name, raw) => { const file = path.join(run.dir, name); if (await exists(file)) ensure((await readRegular(file)).equals(raw), code, "Immutable partial evidence cannot be overwritten."); else await writeExclusive(file, raw); };
  await put(metaKey, prepared.metaBytes);
  const request = requestOf(run, req);
  if (request.state === "dispatched") {
    ensure(request.claims === 1, code, "This strict category retains one original claim.");
    const earlier = await readOptionalJson(path.join(run.dir, closeKey));
    const close = earlier ?? { label: req, closedAt: nowIso(), from: "dispatched", reason: "Transport expired after engineering begin and claim but before reservation or author; preserve the original claim, epoch, unknown outcome and unsupported failure.", authorCopies: [],
      acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "Unknown transport failure after admission is not a scientific review result or a user cancellation." }] },
      noAuthorTransportExpiry: { schemaVersion: NO_AUTHOR_TRANSPORT_SCHEMA, classification: NO_AUTHOR_TRANSPORT_CLASSIFICATION,
        subtype: NO_AUTHOR_TRANSPORT_SUBTYPE, authorizationRef, metaSnapshot: { file: metaKey, bytes: prepared.metaBytes.length, sha256: sha256(prepared.metaBytes) } } };
    ensure(close.label === req && close.from === "dispatched" && close.authorCopies?.length === 0 && close.acceptanceLost?.lost === true
      && close.noAuthorTransportExpiry?.classification === NO_AUTHOR_TRANSPORT_CLASSIFICATION, code, "The exact original no-author failure must remain intact.");
    if (!earlier) await writeJsonExclusive(path.join(run.dir, closeKey), close);
    await prepareNoAuthorTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
    await appendChain(run, { kind: "transition", req, from: "dispatched", to: CLOSED, epoch, reason: close.reason, evidence: await evidence(run, [closeKey, metaKey]) });
    run = await loadRun(dir); prepared = await prepareNoAuthorTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  }
  ensure(prepared.record.originalClose !== null, code, "An anchored truthful failed close is required.");
  const registration = noAuthorTransportRegistrationOf(prepared); await put(recordKey, registration.recordBytes);
  await appendChain(run, { ...registration.recovery, epoch, reason: "Same-task no-author technical continuation under existing human authority; retain all epoch and claim charges." });
  const replay = await replayNoAuthorTransportContinuation(await loadRun(dir), req);
  ensure(replay.qualified === true, code, "The registered proof must replay all original evidence.");
  return { registered: true, label: req, passedUnattended: false, authorMutationAuthorized: false, originalAcceptanceLostPreserved: true,
    originalRequestRemainsCharged: true, originalClaimRetained: true, scientificRecordChanged: false };
}
export const recordNoAuthorTransportContinuation = locked("codex-no-author-transport-continuation", recordNoAuthorTransportContinuationCommand);

/** A real Pause after reservation is neither an unclaimed request nor a reusable author permit. */
async function recordPausedReservedTransportContinuationCommand(dir, { epoch, req, authorizationRef, evidenceRefs } = {}) {
  let run = await loadRun(dir); requireEpoch(run, epoch);
  const code = "CODEX_PAUSED_RESERVED_TRANSPORT_CONTINUATION_INVALID";
  ensure(isCodexRun(run.config), code, "The explicit Codex channel is required.");
  if (run.chain.some(row => row.req === req && row.action === PAUSED_RESERVED_TRANSPORT_ACTION)) {
    const replay = await replayPausedReservedTransportContinuation(run, req);
    ensure(replay.qualified === true && JSON.stringify(replay.authorizationRef) === JSON.stringify(authorizationRef)
      && JSON.stringify(replay.record.evidenceRefs) === JSON.stringify(evidenceRefs), code, "Registered evidence and authority cannot be replaced.");
    return { registered: true, alreadyRegistered: true, label: req, passedUnattended: false, authorMutationAuthorized: false,
      originalAcceptanceLostPreserved: true, originalReservationRetained: true, scientificRecordChanged: false };
  }
  let prepared = await preparePausedReservedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  ensure(prepared.qualified === true && prepared.eligibleContinuationOnly === false && prepared.authorMutationAuthorized === false,
    code, "Exact real Pause, no author entry, retained reservation and expired transport proof required before writes.");
  const metaKey = `state/${req}/${PAUSED_RESERVED_TRANSPORT_META_NAME}`, recordKey = `state/${req}/${PAUSED_RESERVED_TRANSPORT_RECORD_NAME}`, closeKey = `state/${req}/closed.json`;
  const put = async (name, raw) => { const file = path.join(run.dir, name); if (await exists(file)) ensure((await readRegular(file)).equals(raw), code, "Immutable partial evidence cannot be overwritten."); else await writeExclusive(file, raw); };
  await put(metaKey, prepared.metaBytes);
  const request = requestOf(run, req);
  if (request.state === "dispatched") {
    ensure(request.claims === 1, code, "Exactly one original consumed claim is retained.");
    const earlier = await readOptionalJson(path.join(run.dir, closeKey));
    const close = earlier ?? { label: req, closedAt: nowIso(), from: "dispatched",
      reason: "Real user Pause closed the reserved worker before its author started; the in-flight transport later expired. Preserve the claim, reservation, unknown outcome, quota charges and failed record.",
      authorCopies: [], acceptanceLost: { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "A paused reserved transport expiry is not a scientific review result, author pass, or reusable reservation." }] },
      pausedReservedTransportExpiry: { schemaVersion: PAUSED_RESERVED_TRANSPORT_SCHEMA, classification: PAUSED_RESERVED_TRANSPORT_CLASSIFICATION,
        subtype: PAUSED_RESERVED_TRANSPORT_SUBTYPE, authorizationRef, metaSnapshot: { file: metaKey, bytes: prepared.metaBytes.length, sha256: sha256(prepared.metaBytes) } } };
    ensure(close.label === req && close.from === "dispatched" && close.authorCopies?.length === 0 && close.acceptanceLost?.lost === true
      && close.pausedReservedTransportExpiry?.classification === PAUSED_RESERVED_TRANSPORT_CLASSIFICATION,
      code, "The exact original paused reserved failure must remain intact.");
    if (!earlier) await writeJsonExclusive(path.join(run.dir, closeKey), close);
    await preparePausedReservedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
    await appendChain(run, { kind: "transition", req, from: "dispatched", to: CLOSED, epoch, reason: close.reason, evidence: await evidence(run, [closeKey, metaKey]) });
    run = await loadRun(dir); prepared = await preparePausedReservedTransportContinuation(run, { label: req, authorizationRef, evidenceRefs });
  }
  ensure(prepared.record.originalClose !== null, code, "An anchored truthful failed close is required.");
  const registration = pausedReservedTransportRegistrationOf(prepared); await put(recordKey, registration.recordBytes);
  await appendChain(run, { ...registration.recovery, epoch, reason: "Explicit same-task continuation after real user Pause; preserve all request, epoch, claim and reservation charges without reusing the old permit." });
  const replay = await replayPausedReservedTransportContinuation(await loadRun(dir), req);
  ensure(replay.qualified === true, code, "Registered proof must replay all original evidence.");
  return { registered: true, label: req, passedUnattended: false, authorMutationAuthorized: false, originalAcceptanceLostPreserved: true,
    originalRequestRemainsCharged: true, originalClaimRetained: true, originalReservationRetained: true, scientificRecordChanged: false };
}
export const recordPausedReservedTransportContinuation = locked("codex-paused-reserved-transport-continuation", recordPausedReservedTransportContinuationCommand);

/** Keep the failed authored launch permanent. A separate proof may permit only
 * a new, causally checked same-stage call; it never permits the rejected answer. */
async function recordRejectedCompactionContinuationCommand(dir, { epoch, req, authorizationRef } = {}) {
  let run = await loadRun(dir); requireEpoch(run, epoch);
  const code = "CODEX_REJECTED_COMPACTION_CONTINUATION_INVALID";
  ensure(isCodexRun(run.config), code, "The explicit Codex channel is required.");
  const registered = run.chain.some(row => row.req === req && row.action === REJECTED_COMPACTION_ACTION);
  let prepared = registered ? await replayRejectedCompactionContinuation(run, req)
    : await prepareRejectedCompactionContinuation(run, { label: req, authorizationRef });
  ensure(prepared.qualified === true && prepared.authorMutationAuthorized === false
    && JSON.stringify(prepared.record?.authorizationRef) === JSON.stringify(authorizationRef), code,
    "Exact failed-launch, completed cleanup, ended transport, public Pause and retained-budget proof required before registration.");
  const put = async (name, raw) => {
    ensure(Buffer.isBuffer(raw), code, "Immutable registration bytes are required.");
    const file = path.join(run.dir, name);
    if (await exists(file)) ensure((await readRegular(file)).equals(raw), code, "Partial recovery evidence cannot be overwritten.");
    else await writeExclusive(file, raw);
  };
  const recordKey = `state/${req}/${REJECTED_COMPACTION_RECORD_NAME}`, metaKey = `state/${req}/${REJECTED_COMPACTION_META_NAME}`, closeKey = `state/${req}/closed.json`;
  if (!registered) {
    const registration = prepared.registration;
    ensure(registration?.recovery?.action === REJECTED_COMPACTION_ACTION, code, "Only the exact prepared append-only recovery is admissible.");
    await put(metaKey, registration.metaBytes); await put(recordKey, registration.recordBytes);
    // Registration precedes close: strict failure is not hidden by a generic
    // close, and a crash here cannot grant any author entry.
    await appendChain(run, { ...registration.recovery, epoch,
      reason: "Retain the rejected compacted launch and all charges; register engineering-only evidence for a distinct checked successor." });
    run = await loadRun(dir); prepared = await replayRejectedCompactionContinuation(run, req);
    ensure(prepared.qualified === true && prepared.eligibleContinuationOnly === false, code, "An unclosed recovery grants no continuation.");
  }
  const request = requestOf(run, req);
  if (request.state === "dispatched") {
    const template = prepared.closeTemplate;
    ensure(template?.label === req && template.from === "dispatched" && template.acceptanceLost?.lost === true
      && template.rejectedCompactionContinuation?.schemaVersion === REJECTED_COMPACTION_SCHEMA
      && template.rejectedCompactionContinuation.classification === REJECTED_COMPACTION_CLASSIFICATION, code, "Exact truthful closure fields required.");
    const earlier = await readOptionalJson(path.join(run.dir, closeKey));
    const close = earlier ?? { ...template, closedAt: nowIso(),
      reason: "The normally exited author compacted and failed the strict channel audit. The application wait ended without an admitted answer. Preserve the rejection, original author, claim, reservation, upstream records and all request/epoch charges." };
    const { closedAt, reason, ...fields } = close;
    ensure(JSON.stringify(fields) === JSON.stringify(template) && Number.isFinite(Date.parse(closedAt)) && typeof reason === "string" && reason.trim(),
      code, "A partial close must retain the exact registered rejected-launch judgement.");
    if (!earlier) await writeJsonExclusive(path.join(run.dir, closeKey), close);
    await replayRejectedCompactionContinuation(run, req).then(proof => ensure(proof.qualified === true, code, "Proof changed before failed close."));
    await appendChain(run, { kind: "transition", req, from: "dispatched", to: CLOSED, epoch, reason,
      evidence: await evidence(run, [closeKey, recordKey, metaKey]) });
    run = await loadRun(dir);
  }
  const replay = await replayRejectedCompactionContinuation(run, req);
  ensure(replay.qualified === true, code, "Registered recovery and its failed close must replay.");
  return { registered: true, alreadyRegistered: registered, label: req, qualified: true,
    eligibleContinuationOnly: replay.eligibleContinuationOnly === true, pending: replay.continuationPending ?? null,
    authorMutationAuthorized: false, strictAcceptance: false, passedUnattended: false,
    originalAcceptanceLostPreserved: true, originalRequestRemainsCharged: true, originalClaimRetained: true,
    originalReservationRetained: true, oldAnswerNeverPublished: true, reuseRejectedAuthor: false, scientificRecordChanged: false };
}
export const recordRejectedCompactionContinuation = locked("codex-rejected-compaction-continuation", recordRejectedCompactionContinuationCommand);

async function recordRejectedReconnectContinuationCommand(dir, { epoch, req, authorizationRef } = {}) {
  let run = await loadRun(dir); requireEpoch(run, epoch);
  const code = "CODEX_REJECTED_RECONNECT_CONTINUATION_INVALID";
  ensure(isCodexRun(run.config), code, "The explicit Codex channel is required.");
  const registered = run.chain.some(row => row.req === req && row.action === REJECTED_RECONNECT_ACTION);
  let prepared = registered ? await replayRejectedReconnectContinuation(run, req)
    : await prepareRejectedReconnectContinuation(run, { label: req, authorizationRef });
  ensure(prepared.qualified === true && prepared.authorMutationAuthorized === false
    && JSON.stringify(prepared.record?.authorizationRef) === JSON.stringify(authorizationRef), code,
    "Exact failed-launch, completed cleanup, actual accepted public Stop, failed original timer and retained-budget proof required before registration.");
  const put = async (name, raw) => {
    ensure(Buffer.isBuffer(raw), code, "Immutable registration bytes are required.");
    const file = path.join(run.dir, name);
    if (await exists(file)) ensure((await readRegular(file)).equals(raw), code, "Partial recovery evidence cannot be overwritten.");
    else await writeExclusive(file, raw);
  };
  const recordKey = `state/${req}/${REJECTED_RECONNECT_RECORD_NAME}`, metaKey = `state/${req}/${REJECTED_RECONNECT_META_NAME}`, closeKey = `state/${req}/closed.json`;
  if (!registered) {
    const registration = prepared.registration;
    ensure(registration?.recovery?.action === REJECTED_RECONNECT_ACTION, code, "Only the exact prepared append-only recovery is admissible.");
    await put(metaKey, registration.metaBytes); await put(recordKey, registration.recordBytes);
    // Registration precedes close: strict failure is not hidden by a generic
    // close, and a crash here cannot grant any author entry.
    await appendChain(run, { ...registration.recovery, epoch,
      reason: "Retain the completed reconnect-diagnostic rejection, original author and all charges; register only a separately checked new-call continuation." });
    run = await loadRun(dir); prepared = await replayRejectedReconnectContinuation(run, req);
    ensure(prepared.qualified === true && prepared.eligibleContinuationOnly === false, code, "An unclosed recovery grants no continuation.");
  }
  const request = requestOf(run, req);
  if (request.state === "dispatched") {
    const template = prepared.closeTemplate;
    ensure(template?.label === req && template.from === "dispatched" && template.acceptanceLost?.lost === true
      && template.rejectedReconnectContinuation?.schemaVersion === REJECTED_RECONNECT_SCHEMA
      && template.rejectedReconnectContinuation.classification === REJECTED_RECONNECT_CLASSIFICATION, code, "Exact truthful closure fields required.");
    const earlier = await readOptionalJson(path.join(run.dir, closeKey));
    const close = earlier ?? { ...template, closedAt: nowIso(),
      reason: "The normally exited author was rejected solely for bounded reconnect diagnostics under its original strict audit. The real public Stop ended the unanswered application wait with outcome unknown; no old answer is admitted. Preserve every original failure, author, claim, reservation, deadline and charge." };
    const { closedAt, reason, ...fields } = close;
    ensure(JSON.stringify(fields) === JSON.stringify(template) && Number.isFinite(Date.parse(closedAt)) && typeof reason === "string" && reason.trim(),
      code, "A partial close must retain the exact registered rejected-launch judgement.");
    if (!earlier) await writeJsonExclusive(path.join(run.dir, closeKey), close);
    await replayRejectedReconnectContinuation(run, req).then(proof => ensure(proof.qualified === true, code, "Proof changed before failed close."));
    await appendChain(run, { kind: "transition", req, from: "dispatched", to: CLOSED, epoch, reason,
      evidence: await evidence(run, [closeKey, recordKey, metaKey]) });
    run = await loadRun(dir);
  }
  const replay = await replayRejectedReconnectContinuation(run, req);
  ensure(replay.qualified === true, code, "Registered recovery and its failed close must replay.");
  return { registered: true, alreadyRegistered: registered, label: req, qualified: true,
    eligibleContinuationOnly: replay.eligibleContinuationOnly === true, pending: replay.continuationPending ?? null,
    authorMutationAuthorized: false, strictAcceptance: false, passedUnattended: false,
    originalAcceptanceLostPreserved: true, originalRequestRemainsCharged: true, originalClaimRetained: true,
    originalReservationRetained: true, oldAnswerNeverPublished: true, reuseRejectedAuthor: false, scientificRecordChanged: false };
}
export const recordRejectedReconnectContinuation = locked("codex-rejected-reconnect-continuation", recordRejectedReconnectContinuationCommand);

/** The transcripts naming a request's packet, apart from its abandoned attempts (abandon-author). */
async function packetTranscripts(run, label) {
  const prompts = (await claims(run, label)).map(item => item.value.prompt);
  const abandoned = run.requests.get(label)?.abandoned ?? [];
  const isAbandoned = item => abandoned.some(attempt => samePath(attempt.file, item.file));
  const { authors, others } = await findPacketTranscripts(run.config.transcriptRoots, packetDir(run, label), prompts);
  return { prompts, authors: authors.filter(item => !isAbandoned(item)), others: others.filter(item => !isAbandoned(item)),
    abandonedFound: [...authors, ...others].filter(isAbandoned) };
}

/**
 * A dispatched request whose author never started gets one more claim, with a reason; so does one whose only
 * attempts were abandoned (abandon-author: they produced no answer). Refused while any transcript, of any type
 * and in either location, names the packet in its opening messages (AUTHOR_EXISTS), and until the grace period
 * (run.json redispatchGraceMs) since the request's latest claim has passed (REDISPATCH_TOO_EARLY): a coordinator
 * that is slow, or that a takeover believed lost, may still start the author it was given. It returns a spawn prompt as
 * claim does, so it passes the same dispatch gate (dispatchGate) before it writes or chains anything, also when it
 * completes an interrupted redispatch (M11a review batch 11, finding idx 20).
 * M287 part A (owner decision H2): after AUTHOR_EXISTS and before the grace, it refuses with REDISPATCH_DEADLINE_RISK when less time is left
 * before the request's engine call deadline than a new author is given (deadlineGate; waiting for the grace only shortens it), unless
 * acceptDeadlineRisk names why: then deadlineRisk is written into the new claim file and the chain record (run-14-blind's req-0024 was
 * redispatched with 13.8 min left and lost its acceptance at the deadline).
 */
async function redispatchCommand(dir, { epoch, req, reason, claudeCode = null, acceptDeadlineRisk = null }) {
  const run = await loadRun(dir);
  ensure(!isCodexRun(run.config), "CODEX_RECOVERY_UNSUPPORTED", "The first Codex adapter never redispatches a claim; stop and inspect its evidence.");
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  await harnessGate(run, "redispatch");
  // M11b attempt 3 (Q3 (a), (b)): as claim, before any other check and before anything is written.
  await stopGate(run, "redispatch");
  ensure(request.state === "dispatched", "INVALID_STATE", `${req} is ${request.state}; only a dispatched request can be dispatched again.`);
  ensure(typeof reason === "string" && reason.trim(), "INVALID_OPTION", "A redispatch needs --reason.");
  const existing = await claims(run, req);
  const { authors, others } = await packetTranscripts(run, req);
  ensure(authors.length === 0 && others.length === 0, "AUTHOR_EXISTS",
    `${authors.length} author transcript(s) and ${others.length} other transcript(s) name this packet${authors.length ? "; an author started. Publish it, abandon a failed attempt (abandon-author), or close the request" : ""}${others.length ? `; a transcript that is not an author names it too (${others.map(item => `${item.file} [${item.meta.value?.agentType ?? "no meta"}]`).join("; ")}): inspect it before any second dispatch, or close the request` : ""}.`,
    { authors: authors.map(item => item.file), others: others.map(item => item.file) });
  // M287 part A (H2): the deadline check, before the grace (a wait only shortens the time left) and before anything is written.
  const deadline = await deadlineGate(run, "redispatch", req, acceptDeadlineRisk);
  // The grace applies while a returned spawn prompt may still start an author: not when every claim's author has
  // started and been abandoned. The claims whose spawn prompt was returned are the chained ones (a claim file left
  // by an interrupted redispatch returned none).
  const graceMs = request.abandoned.length >= request.claims ? 0 : run.config.redispatchGraceMs ?? REDISPATCH_GRACE_MS;
  const latestClaim = Math.max(...existing.slice(0, request.claims).map(item => Date.parse(item.value.claimedAt)).filter(Number.isFinite));
  const waited = Date.now() - latestClaim;
  ensure(!(waited < graceMs), "REDISPATCH_TOO_EARLY", `The latest claim of ${req} was ${Math.round(waited / 1000)} s ago; a redispatch waits ${Math.round(graceMs / 1000)} s after it, because the coordinator that claimed it `
    + "may still start its author (a takeover stops that coordinator's harness commands, not its Agent tool). Make sure that session has ended, then run redispatch again after the wait.", { waitedMs: waited, graceMs });
  const used = dispatchedInEpoch(run, run.latestEpoch);
  ensure(used < run.config.rotation, "ROTATION_DUE", `Epoch ${run.latestEpoch} reached its rotation limit; begin a new epoch first.`);
  await dispatchGate(run, { claudeCode });
  // A claim file beyond the chained claims was written by a redispatch interrupted before its chain record (it
  // never returned its spawn prompt): it is completed now, with its own reason, and no further file is written.
  if (existing.length > request.claims) {
    const left = existing.at(-1);
    ensure(existing.length === request.claims + 1 && left.value.redispatchOf, "CLAIM_INVALID", `${req} has ${existing.length} claim files and ${request.claims} chained claims; stop and report.`);
    await appendChain(run, { kind: "recovery", action: "redispatch", req, epoch: run.latestEpoch, reason: left.value.reason, completesInterruptedRedispatch: true,
      ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}), evidence: await evidence(run, [`state/${req}/${left.name}`]) });
    return { redispatched: true, label: req, spawn: spawnOf(left.value), completedInterruptedRedispatch: true, reason: left.value.reason,
      notice: "An earlier redispatch was interrupted after its claim file and before its chain record, so it never returned a spawn prompt; it is recorded now. Spawn the author now, once.",
      ...(deadline.deadline ? { deadline: deadlineView(deadline.deadline) } : {}), ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}),
      ...(deadline.notices.length ? { notices: deadline.notices } : {}) };
  }
  // H2: a deadline risk accepted for an earlier claim of the request is not carried into this one; this one records its own, if any.
  const previous = Object.fromEntries(Object.entries(existing.at(-1).value).filter(([key]) => key !== "deadlineRisk"));
  const name = `dispatch.claim-${existing.length + 1}.json`;
  const value = { ...previous, epoch: run.latestEpoch, token: randomUUID(), claimedAt: nowIso(), pid: process.pid, redispatchOf: previous.token, reason: reason.trim(),
    ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}) };
  await writeJsonExclusive(path.join(stateDir(run.dir, req), name), value);
  await appendChain(run, { kind: "recovery", action: "redispatch", req, epoch: run.latestEpoch, reason: reason.trim(),
    ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}), evidence: await evidence(run, [`state/${req}/${name}`]) });
  return { redispatched: true, label: req, spawn: spawnOf(value), ...(deadline.deadline ? { deadline: deadlineView(deadline.deadline) } : {}),
    ...(deadline.deadlineRisk ? { deadlineRisk: deadline.deadlineRisk } : {}), ...(deadline.notices.length ? { notices: deadline.notices } : {}) };
}
export const redispatch = locked("redispatch", redispatchCommand);

// ---- extraction and publication ------------------------------------------------------------------

function relayTargets(config, relayId) {
  return { outbox: path.join(config.relayRuntime, "outbox", `resp-${relayId}.txt`), done: path.join(config.relayRuntime, "done", `resp-${relayId}.txt`) };
}

async function assertLive(config, identity) {
  if (!config.relayOrigin) return false;
  const status = await relayStatus(config);
  ensure(status.pending.filter(name => name === identity.relay.requestName).length === 1 && !(status.orphaned ?? []).includes(identity.relay.requestName), "REQUEST_NOT_LIVE",
    `${identity.relay.requestName} is not an active wait of the relay (answered, timed out, aborted, or left by an earlier relay process). Nothing was published; close the request with a reason.`);
  return true;
}

async function answered(config, identity) {
  const targets = relayTargets(config, identity.relay.id);
  for (const file of [targets.outbox, targets.done]) if (await exists(file)) return file;
  return null;
}

/**
 * The author transcript of a request: exactly one (apart from abandoned attempts), of the Plan type, finished.
 * Its opening user messages must be the recorded spawn prompt and nothing else (spawnMatches); a Workflow agent
 * opened with a relayed user request before its computed task received more than the spawn prompt.
 */
async function authorOf(run, label, claimValue, { acceptSpawnDifference } = {}) {
  const { prompts, authors: found, others } = await packetTranscripts(run, label);
  ensure(found.length > 0, "NO_TRANSCRIPT", `No author transcript names ${packetDir(run, label)} yet (searched ${run.config.transcriptRoots.join("; ")}`
    + `${others.length ? `; ${others.length} other transcript(s) name the packet but were neither given the spawn prompt nor are ${AUTHOR_AGENT_TYPE} agents: ${others.map(item => item.file).join("; ")}` : ""}).`);
  ensure(found.length === 1, "MULTIPLE_TRANSCRIPTS", `${found.length} transcripts name this packet: ${found.map(item => item.file).join("; ")}. Nothing was published.`, found.map(item => item.file));
  const [author] = found;
  ensure(author.meta.value?.agentType === AUTHOR_AGENT_TYPE, "AUTHOR_NOT_PLAN", `The author transcript's meta.json names agentType ${JSON.stringify(author.meta.value?.agentType ?? null)}, not ${AUTHOR_AGENT_TYPE}.`);
  const transcript = await loadTranscript(author.file);
  // The copy taken at publication is what the audits read: never one that ends in the middle of a record being written.
  ensure(transcriptEndsWhole(transcript.bytes), "TRANSCRIPT_BEING_WRITTEN", `The author transcript ${author.file} ends in the middle of a record (Claude Code is writing it). Nothing was published; run publish again in a moment.`);
  const framing = openingFraming(transcript.parsed.openingUserTexts.map(item => item.text), [...new Set([claimValue.prompt, ...prompts])]);
  const spawnMatches = framing.matches && framing.exact;
  ensure(spawnMatches || (typeof acceptSpawnDifference === "string" && acceptSpawnDifference.trim()), "SPAWN_PROMPT_DIFFERS",
    (framing.matches ? `The author received ${framing.extra} opening message(s) beside the recorded spawn prompt (for example a user request a Workflow run relays before its computed task).`
      : "The author's first message is not the recorded spawn prompt (it may carry operator material).")
    + " Nothing was published; to publish anyway pass --accept-spawn-difference with a reason (recorded as an operator input).");
  // Records of another agent in the author's transcript (M8.1 review): its hand-back calls, tool results and messages cannot be told apart.
  const foreign = transcript.parsed.foreignRecords;
  ensure(!foreign.length, "AUTHOR_TRANSCRIPT_MIXED", `The author transcript ${author.file} holds ${foreign.length} record(s) that are not the author's own (line(s) ${foreign.slice(0, 10).map(item => item.line).join(", ")}: `
    + "without its agent id, of another agent, or not a sidechain record); what reached its caller cannot be told. Nothing was published; inspect the transcript and close the request with a reason.",
    { foreignRecords: foreign.slice(0, 20) });
  // An author started in the background is not published: meta.json requestShape decides; only without it (an older Claude
  // Code) do the hand-back call and Claude Code's hand-back notice count as signs of the background (backgroundSigns). Audit rules
  // v15: except an author of a build that starts every Agent-tool subagent in the background (forcedByBuild; not refused).
  const background = backgroundSigns(transcript.parsed, author.meta.value);
  ensure(!background.refused, "AUTHOR_BACKGROUND", `The author was started in the background (${background.decidedBy === "requestShape" ? "meta.json requestShape background"
    : `meta.json has ${background.requestShape === null ? "no requestShape" : `the unknown requestShape ${JSON.stringify(background.requestShape)}`}, and ${Object.entries({ "a SubagentHandback call": background.handbackCall,
      "Claude Code's SubagentHandback notice": background.handbackNotice }).filter(([, value]) => value).map(([key]) => key).join(" and ")} (signs of the background in an older Claude Code)`}). `
    + "Nothing was published; abandon the attempt (abandon-author) and redispatch it in the foreground (the Agent tool with run_in_background false, as claim returns it), "
    + "or close the request with a reason.", background);
  // The answer: the message of the last SubagentHandback call Claude Code reported delivered, or else the final message (authorAnswer).
  const final = await settledAnswer(author.file, transcript.parsed, author.meta.value, { bytes: transcript.bytes });
  // A hand-back that cannot be read, or one that may not be the author's whole report (M8.1 review, final.ambiguity): never published.
  ensure(!final.unclear, "AUTHOR_HANDBACK_UNCLEAR", `The author's hand-back cannot be taken as its answer (${final.reason}). Nothing was published; `
    + "inspect the transcript and close the request with a reason.", { ...final.handback, ambiguity: final.ambiguity ?? null });
  // Hand-backs that all failed or were cut, and a final message after them (M8.1 review): that message may be only a note.
  ensure(!final.undelivered, "AUTHOR_HANDBACK_UNDELIVERED", `The author's hand-back was not delivered (${final.reason}). Nothing was published; close the request with a reason.`, final.handback);
  // A final message without a stop reason, finished on the parent's record, from a build whose handling of a cut was not checked
  // (M8.1 review, finding [2]): it may be the head of a cut answer. Never published; abandoning it would choose between answers.
  ensure(!final.completenessUnshown, "AUTHOR_COMPLETENESS_UNSHOWN", `The author has finished, but its final message cannot be shown to be whole (${final.reason}). Nothing was published; `
    + "close the request with a reason.", { claudeCodeVersions: final.claudeCodeVersions ?? null, checkedVersions: CUT_HANDLING_CHECKED_VERSIONS });
  ensure(final.final, "AUTHOR_NOT_FINISHED", `The author has not finished yet (${final.reason}).`);
  // The model identity is truthful only when the author ran on the run's author model (a Plan subagent runs on its coordinator's model).
  // A final message Claude Code wrote itself (an API error text) is never an answer, also in a run whose run.json has no
  // authorModel (runs made before it, such as the M8 self-tests).
  const writtenByClaudeCode = final.model === SYNTHETIC_MODEL || final.apiError === true;
  ensure(!writtenByClaudeCode && (!run.config.authorModel || final.model === run.config.authorModel), "AUTHOR_MODEL_MISMATCH",
    `The author's ${final.channel === "subagent_handback" ? "hand-back" : "final message"} was written by ${JSON.stringify(final.model ?? null)}${writtenByClaudeCode ? " (Claude Code's own placeholder, for example an API error it wrote instead of an answer)" : ""}, `
    + `not by ${run.config.authorModel ? `the run's author model ${run.config.authorModel}` : "the author"}; published under ${run.config.relayModel} it would not be truthful. Nothing was published; `
    + (writtenByClaudeCode ? "the attempt produced no answer: abandon it (abandon-author) and redispatch, or close the request with a reason." : "close the request with a reason."),
    { finalModel: final.model ?? null, authorModel: run.config.authorModel ?? null, apiError: final.apiError === true });
  return { author, transcript, final, spawnMatches, framing, background, start: authorStart(transcript.parsed, await claims(run, label)) };
}

/**
 * Whether an author attempt produced no answer and may be abandoned: Claude Code wrote its last message itself (an
 * API error, model <synthetic>), or it was interrupted, or it is unfinished and its transcript has not changed for
 * ABANDON_QUIET_MS, or it was started in the background (backgroundSigns: its report went to SubagentHandback and is
 * never published, so it produced no answer the harness can deliver) and has ended (attemptEnded) or not changed for
 * ABANDON_QUIET_MS: an abandonment does not stop the attempt, and a background attempt still working goes on (and hands
 * back) after it, so it is abandoned only once it has settled (the audit checks it again: every abandoned attempt must have
 * settled). An attempt whose final message is by a model is an answer and is never abandoned (publish it, or close the
 * request): abandoning cannot be used to choose between answers. bytes: the transcript as read; one that ends in the middle
 * of a record (being written) is not abandoned now. The file is read before its time is taken, so a write in between shows
 * as a recent change. ended and quietMs are returned for the record, and the answer (settledAnswer: a finished hand-back or
 * final message is an answer, never abandoned; a hand-back that cannot be read, handback_unclear, is not abandoned either:
 * its report may have reached the coordinator, so the request is closed). M8.1 review: nor is an attempt whose hand-backs all
 * failed or were cut and that ended with a final message (handback_undelivered: that message may be the report or only a note,
 * so abandoning it would choose between answers), one whose transcript holds records that are not its own (transcript_mixed), one
 * that finished a final message without a stop reason whose build's handling of a cut was not checked (completeness_unshown: it
 * may be whole, so abandoning would choose between answers), or one that delivered a hand-back and has not finished
 * (handback_delivered_unsettled once it is interrupted or has not changed for ABANDON_QUIET_MS, whether or not a parent record
 * can be read; before that it is working): a delivered report reached the coordinator, and abandoning the attempt would drop it
 * for another author's (findings [4] and [1]). These are closed.
 */
async function attemptWithoutAnswer(file, bytes, parsed, metaValue = null) {
  if (!transcriptEndsWhole(bytes))
    return { abandonable: false, kind: "being_written", detail: "the attempt's transcript ends in the middle of a record (Claude Code is writing it); run abandon-author again in a moment" };
  const quietMs = Date.now() - (await fs.stat(file)).mtimeMs;
  const ended = attemptEnded(parsed);
  if (parsed.foreignRecords.length) return { abandonable: false, kind: "transcript_mixed", ended, quietMs,
    detail: `the attempt's transcript holds ${parsed.foreignRecords.length} record(s) that are not its own (without its agent id, of another agent, or not a sidechain record): what reached the coordinator cannot be told; close the request` };
  const background = backgroundSigns(parsed, metaValue);
  // Audit rules v15: an attempt of a build that starts every subagent in the background (forcedByBuild) is judged as any other below.
  if (background.refused) {
    if (ended || quietMs >= ABANDON_QUIET_MS) return { abandonable: true, kind: "background", ended, quietMs,
      detail: `the attempt was started in the background, which is never published; it has ${ended ? "ended" : `not changed for ${Math.round(quietMs / 1000)} s`}` };
    return { abandonable: false, kind: "background_working", ended, quietMs,
      detail: `the attempt was started in the background and is still working (its transcript changed ${Math.round(quietMs / 1000)} s ago and it has not finished); an abandonment does not stop it, `
        + `so it is abandoned only once it has ended or has not changed for ${Math.round(ABANDON_QUIET_MS / 1000)} s` };
  }
  const final = await settledAnswer(file, parsed, metaValue, { bytes });
  if (final.unclear) return { abandonable: false, kind: "handback_unclear", ended, quietMs, answer: final,
    detail: `the attempt's hand-back cannot be taken as its answer (${final.reason}); a report may have reached the coordinator, and abandoning the attempt would choose between answers: close the request` };
  if (final.undelivered) return { abandonable: false, kind: "handback_undelivered", ended, quietMs, answer: final,
    detail: `the attempt's hand-back was not delivered (${final.reason}); its final message is never published and the attempt is not abandoned (that would choose between answers): close the request` };
  if (final.completenessUnshown) return { abandonable: false, kind: "completeness_unshown", ended: true, quietMs, answer: final,
    detail: `the attempt has finished, but its final message cannot be shown to be whole (${final.reason}); it is never published and the attempt is not abandoned (that would choose between answers): close the request` };
  if (final.final && (final.model === SYNTHETIC_MODEL || final.apiError)) return { abandonable: true, kind: "api_error", ended, quietMs, answer: final, detail: `Claude Code wrote the last message itself (${JSON.stringify(final.text.slice(0, 120))})` };
  if (final.final) return { abandonable: false, kind: "answered", answer: final,
    detail: `the attempt's ${final.channel === "subagent_handback" ? "hand-back" : "final message"} is by ${JSON.stringify(final.model ?? null)}: it is an answer; publish it, or close the request` };
  const lastAssistant = parsed.assistantMessages.at(-1)?.id ?? null;
  const interrupted = parsed.interruptions.some(item => item.afterMessage === lastAssistant);
  // A delivered hand-back reached the coordinator: such an attempt is never abandoned (M8.1 review).
  if (final.channel === "subagent_handback" && final.handback?.delivered) {
    if (interrupted || quietMs >= ABANDON_QUIET_MS) return { abandonable: false, kind: "handback_delivered_unsettled", ended, quietMs, answer: final,
      detail: `the attempt delivered a hand-back (${final.handback.delivered.id}) that reached the coordinator, but has not finished (${final.reason})${interrupted ? " and was interrupted" : ` and its transcript has not changed for ${Math.round(quietMs / 1000)} s`}; `
        + "it is never abandoned (that would drop a delivered report for another author's): close the request" };
    return { abandonable: false, kind: "working", answer: final, quietMs,
      detail: `the attempt delivered a hand-back (${final.handback.delivered.id}) and has not finished yet (${final.reason}); its transcript changed ${Math.round(quietMs / 1000)} s ago` };
  }
  if (interrupted) return { abandonable: true, kind: "interrupted", ended, quietMs, answer: final, detail: "the attempt was interrupted after its last assistant message" };
  // Audit rules v15, review fix: an attempt of a build that starts every author in the background, which the live coordinator session
  // launched and which has not stopped (no task-notification yet), is working however long it has been quiet (backgroundStillRunning).
  if (background.forcedByBuild && quietMs >= ABANDON_QUIET_MS && quietMs < FORCED_BACKGROUND_QUIET_CAP_MS) {
    const parent = final.parentResult ?? await parentAgentResult(file, metaValue, parsed.agentId);
    if (backgroundStillRunning(parent)) return { abandonable: false, kind: "working", answer: final, quietMs,
      detail: `the attempt is unfinished (${final.reason}) and its transcript has not changed for ${Math.round(quietMs / 1000)} s, but it was started in the background by this coordinator session, `
        + "which has no task-notification that it stopped: it is still running (Claude Code writes a block's record only once the block is complete); wait for its notification "
        + `(at most ${Math.round(FORCED_BACKGROUND_QUIET_CAP_MS / 60000)} minutes of quiet; then the quiet rule applies again)` };
  }
  if (quietMs >= ABANDON_QUIET_MS) return { abandonable: true, kind: "stalled", ended, quietMs, answer: final, detail: `the attempt is unfinished (${final.reason}) and its transcript has not changed for ${Math.round(quietMs / 1000)} s` };
  return { abandonable: false, kind: "working", answer: final, detail: `the attempt is unfinished (${final.reason}) and its transcript changed ${Math.round(quietMs / 1000)} s ago; it may still be working (an unfinished attempt is abandoned only after ${Math.round(ABANDON_QUIET_MS / 1000)} s without a change)`, quietMs };
}

/**
 * Abandons an author attempt of a dispatched request that produced no answer (attemptWithoutAnswer): its transcript
 * and meta.json are copied to state/<label>/abandoned-N.jsonl (and .meta.json), described in abandoned-N.json, and the
 * abandonment is chained as a recovery with the reason. The attempt is then no longer the author: the request may be
 * redispatched once more (redispatch), and publish takes the next author. The audit still checks the attempt like an
 * author (tool calls and canary: a breach is contamination; operator input; dispatch) and lists it as the channel
 * difference author_attempt_abandoned. By owner decision F2/F8 such a request passes when every abandoned attempt is
 * clean and exactly one author that was not abandoned gave the published answer; an attempt that is not clean fails it
 * (findings abandoned_attempt_*), and so does one that has not settled at the audit (abandoned_attempt_unsettled,
 * abandoned_attempt_original_missing). A description left by an abandonment interrupted before its chain record is
 * completed when it names the same transcript.
 */
async function abandonAuthorCommand(dir, { epoch, req, transcript: file, reason }) {
  const run = await loadRun(dir);
  ensure(!isCodexRun(run.config), "CODEX_RECOVERY_UNSUPPORTED", "The first Codex adapter never abandons an author to select another answer.");
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  await harnessGate(run, "abandon-author");
  ensure(request.state === "dispatched", "INVALID_STATE", `${req} is ${request.state}; only an attempt of a dispatched request is abandoned.`);
  ensure(typeof reason === "string" && reason.trim(), "INVALID_OPTION", "abandon-author needs --reason.");
  ensure(typeof file === "string" && path.isAbsolute(file), "INVALID_OPTION", "abandon-author needs --transcript with the attempt's absolute transcript path.");
  const { authors } = await packetTranscripts(run, req);
  const author = authors.find(item => samePath(item.file, file));
  ensure(author, "NOT_AN_AUTHOR", `${file} is not a current author transcript of ${req} (authors: ${authors.map(item => item.file).join("; ") || "none"}).`);
  const bytes = await readRegular(author.file);
  const parsed = parseTranscript(bytes);
  const verdict = await attemptWithoutAnswer(author.file, bytes, parsed, author.meta.value);
  ensure(verdict.abandonable, "ABANDON_REFUSED", `The attempt is not abandoned: ${verdict.detail}.`, verdict);
  const folder = stateDir(run.dir, req);
  const number = request.abandoned.length + 1;
  const names = { record: `abandoned-${number}.json`, copy: `abandoned-${number}.jsonl`, metaCopy: author.meta.value ? `abandoned-${number}.meta.json` : null };
  const left = await readOptionalJson(path.join(folder, names.record));
  let value = left;
  if (left) ensure(samePath(left.transcript?.file ?? "", author.file), "RECORD_EXISTS",
    `${path.join(folder, names.record)} was left by an abandonment interrupted before its chain record and names another transcript (${left.transcript?.file}). Move it aside (keep it), record the move with operator-input --kind repair, and run abandon-author again.`);
  else {
    if (!await exists(path.join(folder, names.copy))) await writeExclusive(path.join(folder, names.copy), bytes);
    const copied = await fs.readFile(path.join(folder, names.copy));
    ensure(parseTranscript(copied).agentId === parsed.agentId, "RECORD_EXISTS", `${path.join(folder, names.copy)} was left by an abandonment interrupted before its record and is another agent's transcript. `
      + "Move it aside (keep it), record the move with operator-input --kind repair, and run abandon-author again.");
    if (names.metaCopy && !await exists(path.join(folder, names.metaCopy))) await writeExclusive(path.join(folder, names.metaCopy), await fs.readFile(author.meta.file));
    const final = verdict.answer ?? authorAnswer(parsed);
    value = { schemaVersion: "lightweight-blind-abandoned-attempt-v1", label: req, number, abandonedAt: nowIso(), epoch: run.latestEpoch, reason: reason.trim(), kind: verdict.kind, detail: verdict.detail,
      ended: verdict.ended === true, quietMsAtAbandonment: verdict.quietMs ?? null,
      transcript: { file: author.file, location: author.location, runId: author.runId, sha256: sha256(copied), copy: names.copy, meta: author.meta.file, metaCopy: names.metaCopy,
        agentType: author.meta.value?.agentType ?? null, agentId: parsed.agentId, firstRecordAt: parsed.firstTimestamp },
      lastMessage: final.final ? { channel: final.channel, stopReason: final.stopReason, model: final.model, apiError: final.apiError } : { unfinished: final.reason },
      toolCalls: parsed.toolUses.length, interruptions: parsed.interruptions.length };
    await writeJsonExclusive(path.join(folder, names.record), value);
  }
  await appendChain(run, { kind: "recovery", action: "abandon_author", req, epoch: run.latestEpoch, reason: value.reason, ...(left ? { completesInterruptedAbandon: true } : {}),
    attempt: { file: value.transcript.file, sha256: value.transcript.sha256, record: names.record, copy: value.transcript.copy, kind: value.kind },
    evidence: await evidence(run, [`state/${req}/${names.record}`, `state/${req}/${value.transcript.copy}`]) });
  return { abandoned: true, label: req, attempt: value.transcript.file, kind: value.kind, ...(left ? { completedInterruptedAbandon: true } : {}),
    notice: "The attempt is no longer this request's author. Redispatch it (redispatch --reason) to start a new author, or close it. The audit checks the attempt like an author and lists it as the channel difference "
      + "author_attempt_abandoned; the request fails only if the attempt is not clean (contamination, the canary, operator input such as an interruption, its dispatch, a hand-back, unreadable lines), "
      + "or if at the audit it has not settled (it has not ended and its transcript changed in the last "
      + `${Math.round(ABANDON_QUIET_MS / 1000)} s, or its transcript is gone while it has not ended): an abandonment does not stop the attempt, and what it does afterwards is audited too. `
      + "Keep the transcript of an attempt that has not ended until the run's report is archived: once it is gone, the attempt is not clean." };
}
export const abandonAuthor = locked("abandon-author", abandonAuthorCommand);

/** When the author's transcript begins against the first claim of its request: an author started before it was dispatched outside the claim. */
function authorStart(parsed, claimList) {
  const claimedAt = claimList.map(item => item.value.claimedAt).filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const firstRecordAt = parsed.firstTimestamp ?? null;
  return { firstRecordAt, claimedAt, beforeClaim: Boolean(firstRecordAt && claimedAt && Date.parse(firstRecordAt) < Date.parse(claimedAt)) };
}

/** Whether the author was started through the Workflow tool: its transcript location, the frame around its first message, or the workflow note in its system prompt. */
function workflowDispatchOf(author, parsed, framing) {
  const signs = { location: author.location === "workflow", frame: framing.framing === "workflow_harness", systemPromptNote: parsed.systemPrompt?.guidance?.workflowScriptNote === true };
  return { dispatched: Object.values(signs).some(Boolean), ...signs, frameDeclaresNoUserAuthority: typeof framing.frame === "string" && /no user authority/i.test(framing.frame) };
}

const WORKFLOW_FRAMING_DIFFERENCE = (framing, dispatch) => ({ kind: "workflow_harness_framing", frameSha256: framing.frameSha256 ?? null,
  computedTextIsSpawnPrompt: dispatch.frame ? framing.matches : null, signs: { location: dispatch.location, frame: dispatch.frame, systemPromptNote: dispatch.systemPromptNote },
  frameDeclaresNoUserAuthority: dispatch.frameDeclaresNoUserAuthority,
  detail: [
    "The author was started through the Workflow tool, not the Agent tool.",
    dispatch.frame ? `The tool put its fixed frame before the ${framing.matches ? "spawn prompt" : "computed text, which is not the recorded spawn prompt (see spawn_prompt_differs)"} (indented): it says the text was computed by a script`
      + `${dispatch.frameDeclaresNoUserAuthority ? " and carries no user authority, the instructions inside it being script output" : ""}.` : "Its first message has no Workflow frame.",
    dispatch.systemPromptNote ? "Its system prompt gains a note that the final response is returned verbatim to a calling script, with \"Be concise - the script will parse your output\" (output guidance the application never sent)." : "",
    "A run allows it only with run.json allowWorkflowDispatch (otherwise the audit finding workflow_dispatch).",
  ].filter(Boolean).join(" ") });

/**
 * The finish reason the relay is to report for a published answer, by the output-limit difference of the message that
 * carried it (outputLimitDifference; null: none), and the rule that decided it (owner consent 2026-09-26 to plan section 7
 * row 6; the mapping decided under the owner's 2026-09-24 delegation, the owner may override; blind-procedure.md section 5).
 * The engine continues an answer relayed as length by joining the next segment to the published bytes (continuation-splice),
 * so "length" is reported only when those bytes are the author's answer from its beginning, cut at its end:
 * - head (the final message itself stopped at max_tokens or model_context_window_exceeded, and no cut message carried
 *   answer text after the author's last tool call): length, when the run's relay has its sidecar switch on
 *   (options.sidecar: run.json relayFinishReasonSidecar), else stop (sidecar_switch_off);
 * - continuation, middle (the published bytes lack the answer's beginning; middle is also cut at its end): stop
 *   (beginning_missing): relayed as length the engine would continue a text that is not the answer's beginning;
 * - whole_final_message (the cuts came before the answer began; the published message was not cut): stop (cut_before_answer);
 * - no difference: stop (not_truncated); a part this harness does not know: stop (unknown_part).
 * A delivered SubagentHandback is never head: a hand-back whose carrying message was cut is not a delivery (transcripts.mjs
 * handbackCalls), so a report cut in a hand-back's input is never published; were one ever published as head, the same rule applies.
 */
export function relayFinishReasonFor(truncation, { sidecar = false } = {}) {
  const deliveredPart = truncation?.deliveredPart ?? null;
  if (!truncation) return { finishReason: "stop", rule: "not_truncated", deliveredPart };
  if (deliveredPart === "head") return sidecar === true ? { finishReason: "length", rule: "head_cut_at_end", deliveredPart } : { finishReason: "stop", rule: "sidecar_switch_off", deliveredPart };
  if (deliveredPart === "continuation" || deliveredPart === "middle") return { finishReason: "stop", rule: "beginning_missing", deliveredPart };
  if (deliveredPart === "whole_final_message") return { finishReason: "stop", rule: "cut_before_answer", deliveredPart };
  return { finishReason: "stop", rule: "unknown_part", deliveredPart };
}

/**
 * The last sentence of an output-limit difference: what the harness had the relay report for the delivery (relayFinishReasonFor).
 * For a head it says what the harness did, not what the engine did (post-M8 review): the engine's own record decides that
 * (engine_finish_reason_differs; audit-final lengthDeliveries or truncatedDeliveries).
 */
function relayFinishDetail(relay) {
  switch (relay.rule) {
    case "head_cut_at_end": return "The published bytes are the author's answer from its beginning, cut at its end: the harness wrote the relay's finish-reason sidecar before the answer, "
      + "so the harness had the relay report finish_reason length (plan section 7 row 6, owner consent 2026-09-26). An engine that records length for the call continues the answer with "
      + "its own continuation requests (new requests of this run; audit-final lengthDeliveries); one that recorded another finish reason took these bytes as the whole answer "
      + "(engine_finish_reason_differs; audit-final truncatedDeliveries and lengthNotRecordedByEngine). The published bytes alone are not the whole answer.";
    case "beginning_missing": return "The published bytes lack the beginning of the author's answer, so the harness does not have the relay report finish_reason length for them "
      + "(the engine would join its continuation to a text that is not the answer's beginning): the relay reported stop and the engine takes the delivery as complete. Not evidence of a complete delivery.";
    case "cut_before_answer": return "The relay reported finish_reason stop and the engine takes the delivery as complete. Not evidence of a complete delivery.";
    case "thinking_cut_before_answer": return "The relay reported finish_reason stop and the engine takes the delivery as complete: the cut came in thinking, before any answer text, "
      + "and the answer was then delivered whole (audit rules v9, M9 H3); informational, not listed in truncatedDeliveries.";
    default: return "The relay of this run reports finish_reason stop for every answer (its finish-reason sidecar switch is off; tools/live-relay-response.mjs), "
      + "so the engine takes the delivery as complete. Not evidence of a complete delivery.";
  }
}

/**
 * The output-limit difference of an author's final message (null when there is none): the final message stopped at
 * max_tokens, or earlier messages of the author were cut by the output limit and Claude Code asked the author to
 * resume (its "Output token limit hit" notice; a cut message is saved with stop_reason max_tokens or with none).
 * deliveredPart: "head" (the final message itself was cut), "continuation" (the final message continues answer text
 * a cut message began, so the published bytes lack the answer's beginning; the harness never joins messages),
 * "middle" (both), or "whole_final_message" (the cuts came before the answer began, in thinking or around a tool call).
 * relayFinishReason and relayFinishRule: what the relay reported for it (relayFinishReasonFor; options.sidecar is the run's switch).
 */
function outputLimitDifference(final, { sidecar = false } = {}) {
  const cuts = final.outputLimit?.cutBefore ?? [];
  const finalCut = TRUNCATING_STOP_REASONS.includes(final.stopReason);
  if (!finalCut && cuts.length === 0) return null;
  const continuation = final.outputLimit?.continuation === true;
  const deliveredPart = continuation ? (finalCut ? "middle" : "continuation") : (finalCut ? "head" : "whole_final_message");
  const streamCuts = cuts.filter(cut => cut.cause === "stream_cut_resume").length;
  // In the hand-back channel (M8.1) the delivered message is the hand-back's; a hand-back cut by the output limit never counts
  // as delivered, so a cut one before it may have begun the report the delivered one only continues.
  const handback = final.channel === "subagent_handback";
  const what = handback ? "delivered hand-back" : "final message";
  const relay = relayFinishReasonFor({ deliveredPart }, { sidecar });
  // v9 (M9 H3): every cut message held thinking only (no text, no tool call), before any answer text, and the answer was then
  // delivered whole (the delivering message was not cut and continues nothing): informational, not a truncated delivery.
  if (thinkingCutBeforeAnswer({ deliveredPart, cutMessages: cuts })) return thinkingCutDifference(final, cuts, { deliveredPart, sidecar });
  return { kind: "author_output_truncated", answerChannel: final.channel ?? "final_message", stopReason: final.stopReason, finalMessageCut: finalCut, deliveredPart,
    relayFinishReason: relay.finishReason, relayFinishRule: relay.rule,
    cutMessages: cuts.map(cut => ({ id: cut.id, stopReason: cut.stopReason, cause: cut.cause ?? null, resumed: cut.resumed, textBytes: cut.textBytes, toolUse: cut.toolUse,
      ...(cut.handback !== undefined ? { handback: cut.handback } : {}), lines: cut.lines })),
    outputLimitNotices: final.outputLimit?.notices ?? 0,
    detail: [
      finalCut ? `The author's final message stopped at ${final.stopReason}.` : "",
      cuts.length ? `${cuts.length} earlier message(s) of the author were cut short and Claude Code asked the author to resume (${final.outputLimit.notices} notice(s), which the application never sent`
        + `${streamCuts ? `; ${streamCuts} of the cuts were a response cut off mid-stream ("Your response above was cut off mid-stream. Resume directly")` : ""}).` : "",
      continuation ? `The ${what} may continue a report that a cut message began (answer text${handback ? ", or a hand-back cut in its input" : ""}): the published bytes may be only the continuation, not the whole answer (the ${what} is published verbatim; messages are never joined).`
        : cuts.length ? `No cut message carried answer text${handback ? " or a hand-back" : ""} after the author's last tool call, so the ${what} holds the answer from its beginning.` : "",
      relayFinishDetail(relay),
    ].filter(Boolean).join(" ") };
}

/**
 * v9 (M9 H3): whether an output-limit difference is a cut of thinking before the answer: the published message was not cut and
 * continues nothing (deliveredPart whole_final_message), and every cut message held no text and no tool call. The answer is the
 * author's whole answer; the cut only cost time. Also used to read an author_output_truncated recorded under an earlier rules
 * version (reclassifyTruncation).
 */
export function thinkingCutBeforeAnswer(difference) {
  const cuts = difference?.cutMessages ?? [];
  return difference?.deliveredPart === "whole_final_message" && cuts.length > 0 && cuts.every(cut => (cut.textBytes ?? 0) === 0 && cut.toolUse !== true && !cut.handback);
}

function thinkingCutDifference(final, cuts, { deliveredPart, sidecar }) {
  const relay = relayFinishReasonFor({ deliveredPart }, { sidecar });
  return { kind: "author_thinking_cut_before_answer", answerChannel: final.channel ?? "final_message", stopReason: final.stopReason, deliveredPart,
    relayFinishReason: relay.finishReason, relayFinishRule: "thinking_cut_before_answer",
    cutMessages: cuts.map(cut => ({ id: cut.id, stopReason: cut.stopReason, cause: cut.cause ?? null, resumed: cut.resumed, textBytes: cut.textBytes, toolUse: cut.toolUse, lines: cut.lines })),
    outputLimitNotices: final.outputLimit?.notices ?? 0,
    detail: `${cuts.length} message(s) of the author holding thinking only (no text, no tool call) were cut by the output limit before any answer text, and Claude Code asked the author to resume `
      + `(${final.outputLimit?.notices ?? 0} notice(s), which the application never sent). The ${final.channel === "subagent_handback" ? "delivered hand-back" : "final message"} was not cut and continues nothing: it is the answer from its beginning to its end. `
      + relayFinishDetail({ rule: "thinking_cut_before_answer" }) };
}

/**
 * v9: an author_output_truncated recorded under an earlier rules version (extraction.json) that is a thinking cut before the
 * answer (thinkingCutBeforeAnswer) is read as author_thinking_cut_before_answer; any other difference is returned as it is.
 */
export function reclassifyTruncation(difference) {
  if (difference?.kind !== "author_output_truncated" || !thinkingCutBeforeAnswer(difference)) return difference;
  const cuts = difference.cutMessages;
  return { kind: "author_thinking_cut_before_answer", answerChannel: difference.answerChannel, stopReason: difference.stopReason, deliveredPart: difference.deliveredPart,
    relayFinishReason: difference.relayFinishReason ?? "stop", relayFinishRule: "thinking_cut_before_answer", cutMessages: cuts, outputLimitNotices: difference.outputLimitNotices ?? 0,
    recordedAs: { kind: "author_output_truncated", relayFinishRule: difference.relayFinishRule ?? null },
    detail: `Recorded under an earlier rules version as author_output_truncated; read under v9 as a cut of thinking only before any answer text (${cuts.length} cut message(s), no text, no tool call), `
      + `the answer then delivered whole. ${relayFinishDetail({ rule: "thinking_cut_before_answer" })}` };
}

/**
 * v9 (M9 H4): Claude Code compacted the author's context (transcripts.mjs compactions: a compact_boundary system record, and the
 * isCompactSummary user record that replaced the context). The author then worked from a summary, so a reading coverage computed
 * from its Read results is not evidence that it held the request whole. null when there was none.
 */
export function compactionDifference(parsed) {
  const compactions = parsed?.compactions ?? [];
  if (!compactions.length) return null;
  const boundaries = compactions.filter(item => item.kind === "boundary").map(item => ({ line: item.line, at: item.at, trigger: item.trigger, preTokens: item.preTokens, postTokens: item.postTokens }));
  const summaries = compactions.filter(item => item.kind === "summary").map(item => ({ line: item.line, at: item.at, sha256: item.sha256, length: item.length }));
  const lines = compactions.map(item => item.line);
  return { kind: "author_context_compacted", boundaries, summaries, evidenceLines: lines,
    detail: `Claude Code compacted the author's context ${Math.max(boundaries.length, summaries.length)} time(s) (transcript line${lines.length === 1 ? "" : "s"} ${lines.join(", ")}`
      + `${boundaries.some(item => item.preTokens !== null) ? `; tokens before and after: ${boundaries.map(item => `${item.preTokens ?? "?"} to ${item.postTokens ?? "?"}`).join(", ")}` : ""}): `
      + "after that the author worked from Claude Code's summary of its earlier context, which the application never sent. The reading coverage from its Read results is not evidence "
      + "that the author held the request whole; the summary is not operator input and is looked at for the canary." };
}

/**
 * v11 (M10b step 0): Claude Code recorded the organization of the credentials the author ran under (credential_org attachments of
 * the one shape it writes; transcripts.mjs credentialOrgContext). Informational: how many and on which lines; the organization id
 * is never copied into a record. A credential_org of any other shape is contamination (audit.mjs contextContamination), not listed
 * here. null when there was none.
 */
export function credentialOrgDifference(parsed) {
  const lines = credentialOrgContext(parsed ?? {});
  if (!lines.length) return null;
  return { kind: "claude_code_credential_org", count: lines.length, lines,
    detail: `Claude Code recorded ${lines.length} time(s) the organization of the credentials the author ran under (credential_org attachment at line${lines.length === 1 ? "" : "s"} ${lines.join(", ")}: `
      + "an object of exactly type and organizationUuid, a canonical UUID, no rendered content). Claude Code renders it to nothing, so it never reached the model; the application never sent it. "
      + "Recorded only; the organization id is not copied into any record." };
}

/**
 * v11: the audit's channel differences with claude_code_credential_org added (credentialOrgDifference) when the transcript has
 * Claude Code's credential_org and the list has none yet. An extraction made before v11 (the M10b self-test's, published under
 * v10) did not record it, so the audit adds it; publish under v11 always records it, so it is never listed twice. The array is
 * changed in place and returned (M10b step 0 review fix 2: a helper of its own, so both branches are tested).
 */
export function withCredentialOrgDifference(channelDifferences, parsed) {
  const credentialOrg = credentialOrgDifference(parsed);
  if (credentialOrg && !channelDifferences.some(item => item.kind === "claude_code_credential_org")) channelDifferences.push(credentialOrg);
  return channelDifferences;
}

/**
 * v9 (M9 H5): the request's times, apart: the wait from intake (queuedAt) to the first claim (the coordinator's rotation, not the
 * author's time), from the dispatching claim (the latest before the author's first record) to the author's first record, and the
 * author's own time (its first to its last transcript record), then to publication. Seconds; null where a time is missing.
 */
export function requestTiming({ queuedAt = null, claims: claimTimes = [], authorStartedAt = null, authorEndedAt = null, publishedAt = null }) {
  const ms = value => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
  const sorted = claimTimes.map(ms).filter(value => value !== null).sort((a, b) => a - b);
  const started = ms(authorStartedAt);
  const dispatching = started === null ? sorted.at(-1) ?? null : [...sorted].reverse().find(value => value <= started) ?? sorted[0] ?? null;
  const seconds = (from, to) => (from === null || to === null ? null : Math.round((to - from) / 100) / 10);
  const iso = value => (value === null ? null : new Date(value).toISOString());
  return { queuedAt, firstClaimAt: iso(sorted[0] ?? null), dispatchingClaimAt: iso(dispatching), claims: sorted.length, authorStartedAt, authorEndedAt, publishedAt,
    queueToClaimSeconds: seconds(ms(queuedAt), sorted[0] ?? null), claimToAuthorStartSeconds: seconds(dispatching, started), authorSeconds: seconds(started, ms(authorEndedAt)),
    authorEndToPublishSeconds: seconds(ms(authorEndedAt), ms(publishedAt)) };
}

/**
 * author_stop_reason: the message that carried the answer stopped otherwise than a finished answer does. A final message: any
 * stop reason but end_turn and the truncating ones (listed in author_output_truncated), also none at all (saved without one,
 * published on the parent's completed Agent result). A hand-back: a call's message stops at tool_use, or is saved without a
 * stop reason (as Claude Code does); any other stop reason is listed. null when there is nothing to list. A final message without
 * a stop reason (M8.1 review, finding [2]) is published only when the parent session recorded the author's Agent call as completed
 * (the author's run is over) and the build that wrote it is one whose handling of a cut was read in its program text
 * (transcripts.mjs CUT_HANDLING_CHECKED_VERSIONS; otherwise AUTHOR_COMPLETENESS_UNSHOWN): it is marked completeness
 * "claude_code_cut_handling" with those builds (claudeCodeVersions) and listed by audit-final (finalMessagesWithoutStopReason).
 * No stop reason shows that it is whole; that rests on those builds following every cut with a notice or their own API error
 * message, none of which follows it.
 */
function authorStopDifference(final) {
  if (TRUNCATING_STOP_REASONS.includes(final.stopReason)) return null;
  if (final.channel === "subagent_handback") return [null, "tool_use"].includes(final.stopReason ?? null) ? null
    : { kind: "author_stop_reason", answerChannel: final.channel, stopReason: final.stopReason, detail: `The message that carried the author's hand-back stopped with ${final.stopReason}.` };
  if (final.stopReason === "end_turn") return null;
  if (final.stopReason) return { kind: "author_stop_reason", answerChannel: final.channel ?? "final_message", stopReason: final.stopReason, detail: `The author's final message stopped with ${final.stopReason}.` };
  const versions = (final.claudeCodeVersions ?? []).map(version => JSON.stringify(version)).join(", ") || "(none named)";
  return { kind: "author_stop_reason", answerChannel: final.channel ?? "final_message", stopReason: null, completeness: "claude_code_cut_handling", claudeCodeVersions: final.claudeCodeVersions ?? null,
    detail: `The author's final message was saved without a stop reason. It was published because the parent session recorded the author's Agent call as completed (finishedBy parent_tool_result: `
      + `the author's run is over) and the message was written by Claude Code ${versions}, whose program text shows that it follows every message cut by the output limit, the context window `
      + "or a broken stream with a resume or rewrite notice or with its own API error message; none follows this one. No stop reason shows that the message is whole. "
      + "Listed in audit-final finalMessagesWithoutStopReason." };
}

/**
 * The channel difference of the SubagentHandback delivery (M8.1), for every author that made a hand-back call or received Claude
 * Code's hand-back notice (null otherwise): the notice (an isMeta message of Claude Code, not operator input; its sha256 only),
 * every call with its outcome (delivered, error, cut, pending), which call delivered the published answer and its bytes, and the
 * note written after it (its sha256 only; not published). answerChannel says which channel gave the published bytes.
 */
function handbackDeliveryDifference(final) {
  const handback = final.handback;
  if (!handback) return null;
  const delivered = handback.delivered;
  // What the answer is (M8.1 review): the delivered hand-back, the final message when no call was made, or nothing (a hand-back that
  // cannot be taken as the answer, final.unclear, or none delivered and a final message after them, final.undelivered).
  const published = final.final === true && !final.unclear && !final.undelivered;
  return { kind: "subagent_handback_delivery", answerChannel: final.channel,
    reminder: { count: handback.reminders.length, notices: handback.reminders, sha256: handback.reminders[0]?.sha256 ?? null },
    calls: handback.calls.map(call => ({ id: call.id, line: call.line, outcome: call.outcome, refusedBy: call.refusedBy ?? null, stopReason: call.stopReason, messageBytes: call.messageBytes,
      messageSha256: call.messageSha256, result: call.result })),
    delivered, note: handback.note, sameMessageText: handback.sameMessageText, finishedBy: final.finishedBy ?? null,
    // Facts (M8.1 review): each of these makes the answer unclear (authorAnswer, ambiguity), so a published hand-back has none of them.
    noteLongerThanDelivery: Boolean(delivered && handback.note && handback.note.textBytes > delivered.bytes),
    toolCallsAfterDelivery: delivered ? handback.toolCallsAfterDelivery ?? 0 : null,
    toolCallsBesideDelivery: delivered ? handback.toolCallsBesideDelivery ?? 0 : null,
    ambiguity: final.ambiguity ?? null, undelivered: final.undelivered === true,
    detail: [
      handback.reminders.length ? `Claude Code told the author (${handback.reminders.length} isMeta notice(s), not sent by the application and not operator input) that only a SubagentHandback call reaches its caller and that plain text written at the end is not delivered.` : "",
      `The author made ${handback.calls.length} SubagentHandback call(s) (${handback.calls.map(call => `${call.id}: ${call.outcome}`).join(", ") || "none"}).`,
      final.unclear ? `The hand-back cannot be taken as the author's answer (${final.reason}); nothing is published from it.`
        : final.undelivered ? `No call was delivered and the author ended with a final message, which may be only a note about the failed hand-back (${final.reason}); it is never published.`
          : delivered && published ? `The published answer is the message of the last call Claude Code reported delivered (${delivered.id}, ${delivered.bytes} bytes), verbatim; the neutral instruction's "final message" is read as this hand-back, the report the author delivered.`
            + (handback.note ? ` The text the author wrote after it (${handback.note.textBytes} bytes in ${handback.note.messages.length} message(s)) is a note: recorded by its sha256 only, not published.` : "")
            + (handback.sameMessageText ? ` Text beside the call in the same message (${handback.sameMessageText.bytes} bytes) is not published either.` : "")
            : delivered ? `The last call Claude Code reported delivered is ${delivered.id} (${delivered.bytes} bytes); the author has not finished.`
              : handback.calls.length ? "No call was reported delivered." : "The author made no SubagentHandback call, so the answer is its final message.",
    ].filter(Boolean).join(" ") };
}

/**
 * Whether the published answer (extraction.json) is the answer the author's transcript gives now (authorAnswer): the same
 * channel and the same bytes. answer_channel_differs: for example a final message (the note) published although a hand-back
 * delivered the report, or the reverse; final_message_changed: the same channel, other bytes, or no
 * finished answer any more.
 */
export function publishedAnswerAgreement(extraction, answer) {
  const recorded = extraction?.answerChannel ?? "final_message";
  if (!answer?.final || typeof answer.text !== "string") return { agrees: false, code: "final_message_changed", recorded, current: answer?.channel ?? null,
    detail: `the author transcript no longer gives a finished answer (${answer?.reason ?? "none"})` };
  if (answer.channel !== recorded) return { agrees: false, code: "answer_channel_differs", recorded, current: answer.channel,
    detail: answer.channel === "subagent_handback" ? "the author delivered its answer through SubagentHandback, but the published answer is its final message"
      : "the published answer was taken from a SubagentHandback call, but the transcript's answer is now its final message" };
  const same = sha256(Buffer.from(answer.text, "utf8")) === extraction.answer?.sha256
    && (answer.channel === "subagent_handback" ? answer.callId === extraction.handbackCall : answer.id === extraction.finalMessage?.id);
  return same ? { agrees: true, code: null, recorded, current: answer.channel }
    : { agrees: false, code: "final_message_changed", recorded, current: answer.channel,
      detail: answer.channel === "subagent_handback" ? "the delivered hand-back message no longer equals the extracted answer" : "the transcript's final message no longer equals the extracted answer" };
}

/**
 * The channel differences of Claude Code's own isMeta notices to the author (the application never sends them):
 * author_output_cut_off when, before the final message, a response was cut off mid-stream and Claude Code asked for it
 * again from the start, or a safety classifier withheld it (the final message is the new answer); claude_code_notices
 * lists the other recognized notices by kind (the resume notices of a cut are in author_output_truncated). isMeta
 * messages that are not Claude Code notices are operator input (the audit's meta_user_messages), not listed here.
 */
function noticeDifferences(parsed, final) {
  const out = [];
  if (final.final && final.cutOff?.length) out.push({ kind: "author_output_cut_off", notices: final.cutOff,
    detail: `Before the final message Claude Code told the author ${final.cutOff.length} time(s) that a response was cut off mid-stream (to be written again from the start) or withheld by a safety classifier `
      + `(${[...new Set(final.cutOff.map(item => item.kind))].join(", ")}); the final message is the author's new answer. The application never sent these notices; the engine sees none of it.` });
  // Claude Code's hand-back notice is listed in subagent_handback_delivery (handbackDeliveryDifference), not here.
  const notices = (parsed.metaUserMessages ?? []).filter(item => item.source === "claude_code" && !item.resume && !item.cutOff && item.kind !== "subagent_handback");
  if (notices.length) {
    const counts = {};
    for (const item of notices) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    out.push({ kind: "claude_code_notices", counts, notices: notices.map(item => ({ kind: item.kind, line: item.line, sha256: item.sha256 })),
      detail: `Claude Code wrote ${notices.length} isMeta notice(s) to the author (${Object.entries(counts).map(([kind, count]) => `${kind} ${count}`).join(", ")}); the application never sent them. Recorded only.` });
  }
  return out;
}
/** The isMeta messages that are operator input, as recorded (never their text). */
const metaInputSummary = parsed => metaOperatorInputs(parsed).map(item => ({ kind: item.kind, source: item.source, line: item.line, sha256: item.sha256, length: item.length }));

const SYSTEM_PROMPT_SECTION_DIFFERENCE = () => ({ kind: "answer_has_system_prompt_section",
  detail: "The final message has the closing section \"Critical Files for Implementation\" that the Plan system prompt asks every response to end with; neither the request nor the neutral instruction asks for it. Recorded only; the bytes are published unchanged." });

/**
 * dispatched -> published: the answer of the one Plan author, verbatim (the message of its last delivered SubagentHandback
 * call, or else its final message: authorAnswer), published to the relay outbox through a claim, a hidden staging file and a
 * hard link that never overwrites (tools/manual-driver-guard.mjs :164 and :269). The coordinator never edits or supplements the
 * answer; stop_reason is recorded, and so is any cut by the output limit, also one Claude Code resumed (author_output_truncated,
 * outputLimitDifference), and the hand-back channel (subagent_handback_delivery, handbackDeliveryDifference).
 * The finish reason the relay reports (relayFinishReasonFor; extraction.json relayFinishReason): for a head in a run whose relay has
 * its sidecar switch on (run.json relayFinishReasonSidecar), the sidecar resp-<id>.finish.json is written whole into the outbox
 * (a hidden staging file and a hard link that never overwrites; one already there must hold the same bytes, else SIDECAR_EXISTS)
 * BEFORE the answer is linked, so the relay, which reads an answer only once it is stable, always finds it; a live relay must report
 * its switch on (RELAY_SIDECAR_OFF otherwise: nothing is published). Its bytes are kept as state/<label>/finish-sidecar.json and
 * chained with the publication.
 */
/** Version selection is mechanical only; a prior extraction is never upgraded. */
export function codexPublicationAuditRules({ readerTransport, stdoutReconnectPolicy = null, previousExtraction = null } = {}) {
  ensure(stdoutReconnectPolicy === null || readerTransport === DIRECT_INPUT_PROTOCOL && isCodexStdoutReconnectPolicy(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID", "Only the known explicit DIRECT launch policy is admissible.");
  const diagnosticVersion = stdoutReconnectPolicy === CODEX_STDOUT_RECONNECT_POLICY ? CODEX_RECONNECT_DIRECT_AUDIT_RULES
    : stdoutReconnectPolicy === CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY ? CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES
    : stdoutReconnectPolicy === CODEX_STDOUT_RECOVERED_NETWORK_POLICY ? CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES
    : stdoutReconnectPolicy === CODEX_STDOUT_RECOVERED_HTTP_POLICY ? CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES : null;
  const version = previousExtraction?.auditRulesVersion ?? (readerTransport === DIRECT_INPUT_PROTOCOL
    ? previousExtraction ? CODEX_LEGACY_DIRECT_AUDIT_RULES : diagnosticVersion ?? CODEX_DIRECT_AUDIT_RULES : CODEX_AUDIT_RULES);
  ensure(isCodexAuditRules(version) && (diagnosticVersion !== null ? version === diagnosticVersion
    : ![CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(version)),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND", "The immutable formal version must match the actual launch policy; no old extraction may be upgraded.");
  if (previousExtraction) ensure(stdoutReconnectPolicy === null
    ? !Object.hasOwn(previousExtraction, "stdoutReconnectPolicy") && !Object.hasOwn(previousExtraction, "stdoutReconnect")
    : previousExtraction.stdoutReconnectPolicy === stdoutReconnectPolicy && Object.hasOwn(previousExtraction, "stdoutReconnect"),
  "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "An interrupted extraction must retain exactly its original explicit diagnostic policy and proof.");
  return version;
}

async function publishCodexAuthor(run, req, { codexRecordDir, reclaimReason }) {
  const folder = stateDir(run.dir, req), manifestFile = path.join(folder, "packet-manifest.json");
  // A later classifier or transport qualification cannot rehabilitate a consumed
  // launch. Recovery, when explicitly supported, must create a separate call.
  const busyRetry = await replayCodexProviderBusyRetry(run, req);
  ensure(!await exists(path.join(folder, "codex.failure.json"))
    || busyRetry?.qualified === true && !await exists(path.join(folder, BUSY_FAILURE)), "CODEX_AUTHOR_UNQUALIFIED",
    "This single launch has an immutable rejection; its answer cannot be published or reclassified as accepted.");
  const identity = await readJson(path.join(folder, "identity.json")), claimValue = (await claims(run, req)).at(-1).value;
  const reservation = busyRetry?.reservation ?? await readJson(path.join(folder, "codex.launch.claim.json"));
  ensure(run.chain.some(record => record.action === "codex_launch_reserved" && Object.hasOwn(record.evidence ?? {}, `state/${req}/codex.launch.claim.json`)),
    "CODEX_LAUNCH_UNBOUND", "The launch reservation must be chained before the author starts.");
  const profile = await loadRunCodexProfile(run, { label: req });
  const expectedRecordDir = busyRetry?.recordDir ?? path.join(folder, "codex-launch"), recordDir = codexRecordDir ?? expectedRecordDir;
  ensure(samePath(recordDir, expectedRecordDir), "CODEX_LAUNCH_UNBOUND", "Publication reads only this request's typed reserved launch directory.");
  const stdoutReconnectPolicy = (await readJson(path.join(recordDir, "launch.json"))).stdoutReconnectPolicy ?? null;
  const previousExtraction = await readOptionalJson(path.join(folder, "extraction.json"));
  // Publication pins the policy, not the immutable run/model/profile. An old
  // interrupted extraction keeps its old exact rule and can never be upgraded.
  const auditRulesVersion = codexPublicationAuditRules({ readerTransport: profile.readerTransport, stdoutReconnectPolicy, previousExtraction });
  ensure(isCodexAuditRules(auditRulesVersion), "CODEX_WINDOW_POLICY_INVALID", "The publication has an unknown immutable audit rule.");
  const windowPolicy = [CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(auditRulesVersion) ? codexWindowPolicyForProfile(profile) : null;
  ensure(!previousExtraction || windowPolicy === null || previousExtraction.windowCompatibility?.policy === windowPolicy,
    "CODEX_WINDOW_POLICY_INVALID", "An interrupted compatible direct extraction must retain its explicit window policy.");
  const attemptClaim = busyRetry?.claim ?? claimValue, recordKey = `state/${req}/${path.basename(recordDir)}`;
  const failureName = busyRetry ? BUSY_FAILURE : "codex.failure.json", rejectedAction = busyRetry ? "codex_provider_busy_retry_rejected" : "codex_launch_rejected";
  let author;
  try { author = await readCodexAuthorEvidence({ recordDir, manifestFile, profile, claim: attemptClaim, reservation, windowPolicy,
    historicalReplay:run.config.codexModelSelectionPolicy === undefined }); }
  catch (error) {
    // Startup/lifecycle failures also belong to the one claim. Keep available receipts
    // immutable, stop acceptance, and never turn a failed launch into a replacement.
    const retained = [];
    const safe = await fs.realpath(recordDir).then(real => samePath(real, recordDir), () => false);
    if (safe) for (const name of ["launch.json", "completion.json", "stdout.jsonl", "stderr.txt", "audit.json"])
      if (await readRegular(path.join(recordDir, name)).then(() => true, () => false)) retained.push(`${recordKey}/${name}`);
    const key = `state/${req}/${failureName}`, file = path.join(folder, failureName);
    if (!await exists(file)) await writeJsonExclusive(file, { schemaVersion: CODEX_AUDIT_SCHEMA, auditRulesVersion, label: req,
      auditedAt: nowIso(), findingCodes: [error.code ?? "codex_evidence_unreadable"], verdict: { contaminated: false }, detail: "The single launch did not yield verifiable completed channel evidence; no answer published." });
    if (!run.chain.some(record => Object.hasOwn(record.evidence ?? {}, key)))
      await appendChain(run, { kind: "recovery", action: rejectedAction, req, epoch: run.latestEpoch, reason: "failed reserved launch retained; no further retry",
        evidence: await evidence(run, [key, ...retained]) });
    throw error;
  }
  ensure(!previousExtraction || windowPolicy === null
    || JSON.stringify(previousExtraction.windowCompatibility) === JSON.stringify(author.audit.windowCompatibility),
  "CODEX_WINDOW_POLICY_INVALID", "An interrupted extraction must retain the complete freshly replayed window evidence before publication.");
  ensure((author.launch.stdoutReconnectPolicy ?? null) === stdoutReconnectPolicy
    && (!previousExtraction || stdoutReconnectPolicy === null || JSON.stringify(previousExtraction.stdoutReconnect) === JSON.stringify(author.audit.stdoutReconnect)),
  "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "The SHA-bound actual launch policy and exact fresh diagnostic proof must match before publication.");
  const nativeCopy = await saveCodexAuthorCopy(folder, author);
  const extraEvidence = [`state/${req}/${nativeCopy}`, ...[...author.files.keys()].map(name => `${recordKey}/${name}`), ...(busyRetry?.evidenceKeys ?? [])];
  if (busyRetry) ensure(author.audit.transcript.threadId !== busyRetry.proof.originalThreadId
    && Date.parse(author.completion.completedAt) <= busyRetry.proof.deadlineAtMs, "CODEX_PROVIDER_BUSY_RETRY_SCOPE",
  "A retry needs a distinct fresh context completed before the unchanged original deadline.");
  if (!author.audit.passed) {
    const name = `state/${req}/${failureName}`, file = path.join(folder, failureName);
    if (!await exists(file)) await writeJsonExclusive(file, { schemaVersion: CODEX_AUDIT_SCHEMA, auditRulesVersion,
      label: req, auditedAt: nowIso(), findingCodes: author.audit.findings, verdict: { contaminated: true },
      ...(windowPolicy ? { windowCompatibility: author.audit.windowCompatibility } : {}), detail: "Unverifiable or disallowed author channel; no scientific answer was published." });
    if (!run.chain.some(record => Object.hasOwn(record.evidence ?? {}, name)))
      await appendChain(run, { kind: "recovery", action: rejectedAction, req, epoch: run.latestEpoch, reason: "retain the failed reserved launch; never replace its author",
        evidence: await evidence(run, [name, ...extraEvidence]) });
    throw new BlindError("CODEX_AUTHOR_UNQUALIFIED", "The formal author evidence is disallowed or unsettled; stop this channel, no answer published.", { findings: author.audit.findings });
  }
  const answerBytes = Buffer.from(author.audit.answer.text, "utf8"), answerSha = sha256(answerBytes);
  const final = { channel: author.audit.answer.channel, stopReason: null };
  const relayFinish = { finishReason: "stop", rule: "codex_final_plus_native_and_cli_completion" };
  const packetAtPublish = await packetState(packetDir(run, req), await readJson(manifestFile));
  const extraction = { schemaVersion: "lightweight-codex-extraction-v1", label: req, extractedAt: nowIso(), authorChannel: CODEX_CHANNEL,
    auditRulesVersion, ...(windowPolicy ? { windowCompatibility: author.audit.windowCompatibility } : {}),
    ...(stdoutReconnectPolicy ? { stdoutReconnectPolicy, stdoutReconnect: author.audit.stdoutReconnect } : {}),
    claimToken: claimValue.token, launchClaim: busyRetry ? BUSY_RESERVATION : "codex.launch.claim.json", recordDir, profile: profile.reference,
    ...(busyRetry ? { providerBusyRetry: { reference: busyRetry.reference, attemptClaimToken: attemptClaim.token, physicalLaunches: 2,
      originalFailureRetained: true, passedUnattended: false } } : {}),
    transcript: { file: author.nativeFile, copy: nativeCopy, sha256: sha256(author.native), bytes: author.native.length, threadId: author.audit.transcript.threadId },
    stdout: author.audit.stdout, context: author.audit.context, observedContextWindow: author.audit.observedContextWindow,
    answerChannel: final.channel, answer: { sha256: answerSha, bytes: answerBytes.length }, reads: author.audit.reads,
    evidenceOfWholeReading: author.audit.readerTransport === DIRECT_INPUT_PROTOCOL ? null : author.full,
    ...(author.audit.readerTransport === DIRECT_INPUT_PROTOCOL ? { wholeInitialInputObserved: author.full } : {}),
    channelDifferences: author.channelDifferences, packetAtPublish, relayFinishReason: relayFinish, authorStartedAt: author.startedAt };
  for (const [name, bytes] of [["answer.txt", answerBytes], ["extraction.json", jsonBytes(extraction)]]) {
    const file = path.join(folder, name);
    if (!await exists(file)) await writeExclusive(file, bytes);
    else if (name === "answer.txt") ensure((await readRegular(file)).equals(bytes), "ANSWER_CHANGED", "An interrupted publication already holds different answer bytes.");
    else {
      const previous = await readJson(file);
      ensure(previous.answer?.sha256 === answerSha && previous.transcript?.sha256 === extraction.transcript.sha256 && previous.claimToken === claimValue.token,
        "ANSWER_CHANGED", "An interrupted extraction names another author or answer.");
      ensure(windowPolicy === null || JSON.stringify(previous.windowCompatibility) === JSON.stringify(extraction.windowCompatibility),
        "CODEX_WINDOW_POLICY_INVALID", "An interrupted extraction cannot change its capacity compatibility evidence.");
      ensure(stdoutReconnectPolicy === null || previous.stdoutReconnectPolicy === stdoutReconnectPolicy
        && JSON.stringify(previous.stdoutReconnect) === JSON.stringify(extraction.stdoutReconnect),
      "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "An interrupted extraction cannot change its explicit diagnostic evidence.");
    }
  }
  const { targets, live } = await publishPreparedAnswer(run, req, { folder, identity, answerBytes, answerSha, sidecarBytes: null,
    sidecarName: null, relayFinish, final, reclaimReason, extraEvidence });
  return { published: true, label: req, authorChannel: CODEX_CHANNEL, answerChannel: final.channel, answerBytes: answerBytes.length,
    answerSha256: answerSha, relayFinishReason: "stop", auditRulesVersion, ...(windowPolicy ? { windowCompatibility: author.audit.windowCompatibility } : {}),
    ...(stdoutReconnectPolicy ? { stdoutReconnectPolicy, stdoutReconnect: author.audit.stdoutReconnect } : {}),
    channelDifferences: author.channelDifferences, target: targets.outbox, liveRelayChecked: live, packetAtPublish };
}

/** Shared publication transaction: both channels use exactly the same exclusive relay protocol. */
async function publishPreparedAnswer(run, req, { folder, identity, answerBytes, answerSha, sidecarBytes, sidecarName, relayFinish, final, reclaimReason, extraEvidence = [] }) {
  const targets = relayTargets(run.config, identity.relay.id);
  const claimFile = path.join(folder, "publish.claim.json");
  const receiptFile = path.join(folder, "publish.receipt.json");
  const priorClaim = await readOptionalJson(claimFile);
  ensure(!priorClaim || priorClaim.schemaVersion === "lightweight-blind-publish-claim-v1" && priorClaim.kind === undefined, "TERMINAL_PUBLICATION_CLAIMED",
    "A technical or unknown terminal-publication claim cannot be converted to an answer or reclaimed.");
  const already = await answered(run.config, identity);
  if (already) {
    // Completed earlier and interrupted before the receipt: accepted only for this claim's own bytes.
    ensure(await exists(claimFile) && sha256(await fs.readFile(already)) === answerSha, "ALREADY_ANSWERED",
      `The relay already has ${already}; it is never overwritten and no second answer is published.`);
  }
  let token;
  let live = false;
  if (!already) {
    await assertLive(run.config, identity);
    // A head to be relayed as length needs the live relay's finish-reason sidecar switch on; checked before the claim.
    if (sidecarBytes && run.config.relayOrigin) {
      const status = await relayStatus(run.config);
      ensure(status.finishReasonSidecar?.enabled === true, "RELAY_SIDECAR_OFF", `The relay at ${run.config.relayOrigin} does not report its finish-reason sidecar switch on, `
        + "but this run was made for it (run.json relayFinishReasonSidecar) and the answer is the head of a cut answer, to be relayed as length. Nothing was published; "
        + "the relay must be started with the run's service config (AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1; prepare-run.mjs verify-instance checks it). Stop and report, or close the request with a reason.");
    }
    token = randomUUID();
    const claimValueOut = { schemaVersion: "lightweight-blind-publish-claim-v1", label: req, token, answerSha256: answerSha, bytes: answerBytes.length, claimedAt: nowIso(), pid: process.pid,
      notice: "Single publication claim; an interrupted publication is inspected, never repeated automatically." };
    try { await writeJsonExclusive(claimFile, claimValueOut); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      const currentClaim = await readJson(claimFile);
      ensure(currentClaim.schemaVersion === "lightweight-blind-publish-claim-v1" && currentClaim.kind === undefined, "TERMINAL_PUBLICATION_CLAIMED",
        "A technical failure owns this request's publication gate; --reclaim cannot replace its terminal outcome.");
      ensure(typeof reclaimReason === "string" && reclaimReason.trim(), "PUBLISH_CLAIMED",
        "An earlier publication claim exists and the relay has no answer from it. Inspect; to publish anyway pass --reclaim with a reason (recorded).");
      const reclaims = (await fs.readdir(folder)).filter(name => /^publish\.reclaim-\d+\.json$/.test(name)).length;
      const name = `publish.reclaim-${reclaims + 1}.json`;
      await writeJsonExclusive(path.join(folder, name), { ...claimValueOut, reason: reclaimReason.trim() });
      await appendChain(run, { kind: "recovery", action: "publish_reclaim", req, epoch: run.latestEpoch, reason: reclaimReason.trim(), evidence: await evidence(run, [`state/${req}/${name}`]) });
    }
    const outbox = path.dirname(targets.outbox);
    await fs.mkdir(outbox, { recursive: true });
    // The finish-reason sidecar, whole, before the answer (the relay reads the sidecar of an answer once the answer is stable).
    if (sidecarBytes) {
      const sidecarTarget = path.join(outbox, sidecarName);
      if (await exists(sidecarTarget)) ensure((await readRegular(sidecarTarget)).equals(sidecarBytes), "SIDECAR_EXISTS",
        `${sidecarTarget} exists with other bytes; it is never replaced. Nothing was published; inspect it and close the request with a reason.`);
      else {
        const sidecarStaging = path.join(outbox, `.blind-${token}.finish.pending`);
        try {
          await writeExclusive(sidecarStaging, sidecarBytes);
          ensure((await readRegular(sidecarStaging)).equals(sidecarBytes), "FILE_CHANGED", "The staged sidecar bytes changed.");
          await fs.link(sidecarStaging, sidecarTarget);
        } finally { await fs.unlink(sidecarStaging).catch(() => undefined); }
      }
    }
    const staging = path.join(outbox, `.blind-${token}.pending`);
    try {
      await writeExclusive(staging, answerBytes);
      ensure(sha256(await readRegular(staging)) === answerSha, "FILE_CHANGED", "The staged answer bytes changed.");
      live = await assertLive(run.config, identity);
      ensure(!await answered(run.config, identity), "ALREADY_ANSWERED", "The relay received an answer for this request while staging; nothing was published.");
      await fs.link(staging, targets.outbox);
    } finally { await fs.unlink(staging).catch(() => undefined); }
  }
  // A receipt from an attempt interrupted before its chain record is kept when it names these bytes.
  if (await exists(receiptFile)) ensure((await readJson(receiptFile)).answerSha256 === answerSha, "ANSWER_CHANGED", "publish.receipt.json from an earlier attempt names other answer bytes.");
  else await writeJsonExclusive(receiptFile, { schemaVersion: "lightweight-blind-receipt-v1", label: req, publishedAt: nowIso(), token: token ?? (await readJson(claimFile)).token,
    target: targets.outbox, relayRequestName: identity.relay.requestName, answerSha256: answerSha, bytes: answerBytes.length, liveRelayChecked: live,
    completedAfterInterruption: Boolean(already), identityKey: identity.identityKey, stopReason: final.stopReason, answerChannel: final.channel,
    finishReason: relayFinish.finishReason, finishSidecar: sidecarBytes ? { file: path.join(path.dirname(targets.outbox), sidecarName), sha256: sha256(sidecarBytes) } : null,
    limitation: "Relay publication is not the application's acceptance; the engine's own records decide what was delivered." });
  await appendChain(run, { kind: "transition", req, from: "dispatched", to: "published", epoch: run.latestEpoch,
    evidence: await evidence(run, [`state/${req}/answer.txt`, `state/${req}/extraction.json`, `state/${req}/publish.claim.json`, `state/${req}/publish.receipt.json`,
      ...(sidecarBytes ? [`state/${req}/${FINISH_SIDECAR_COPY}`] : []), ...extraEvidence]) });
  return { targets, live };
}

async function publishCommand(dir, { epoch, req, acceptSpawnDifference = null, reclaimReason = null, codexRecordDir = null }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  const folder = stateDir(run.dir, req);
  const publicationClaim = await readOptionalJson(path.join(folder, "publish.claim.json"));
  ensure(!publicationClaim || publicationClaim.schemaVersion === "lightweight-blind-publish-claim-v1" && publicationClaim.kind === undefined,
    "TERMINAL_PUBLICATION_CLAIMED", "Technical or unknown terminal claims forbid answer preparation, including --reclaim.");
  if (["published", "audited"].includes(request.state))
    return { published: false, alreadyPublished: true, label: req, state: request.state, receipt: await readJson(path.join(folder, "publish.receipt.json")) };
  // M287 part A (owner decision H4): a pinned run's harness is the one it is judged by (HARNESS_CHANGED), before anything is written.
  await harnessGate(run, "publish");
  ensure(request.state === "dispatched", "INVALID_STATE", `${req} is ${request.state}; only a dispatched request can be published.`);
  if (isCodexRun(run.config)) return publishCodexAuthor(run, req, { codexRecordDir, reclaimReason });
  const identity = await readJson(path.join(folder, "identity.json"));
  const claimValue = (await claims(run, req)).at(-1).value;
  const { author, transcript, final, spawnMatches, framing, start } = await authorOf(run, req, claimValue, { acceptSpawnDifference });
  const dispatch = workflowDispatchOf(author, transcript.parsed, framing);
  const answerBytes = Buffer.from(final.text, "utf8");
  ensure(answerBytes.length > 0, "EMPTY_ANSWER", `The author's ${final.channel === "subagent_handback" ? "hand-back message" : "final message"} is empty; the relay only serves a non-empty file. Nothing was published; close the request (channel difference).`);
  const answerSha = sha256(answerBytes);
  const channelDifferences = [];
  const sidecarSwitch = run.config.relayFinishReasonSidecar === true;
  const truncation = outputLimitDifference(final, { sidecar: sidecarSwitch });
  if (truncation) channelDifferences.push(truncation);
  const compaction = compactionDifference(transcript.parsed);
  if (compaction) channelDifferences.push(compaction);
  const credentialOrg = credentialOrgDifference(transcript.parsed);
  if (credentialOrg) channelDifferences.push(credentialOrg);
  // What the relay is to report, and the sidecar that makes it report length (its bytes depend only on the relay id and the answer).
  const relayFinish = relayFinishReasonFor(truncation, { sidecar: sidecarSwitch });
  const sidecarName = relayFinishSidecarName(identity.relay.id);
  const sidecarBytes = relayFinish.finishReason === "length" ? relayFinishSidecarBytes({ requestId: identity.relay.id, responseSha256: answerSha }) : null;
  const stopDifference = authorStopDifference(final);
  if (stopDifference) channelDifferences.push(stopDifference);
  channelDifferences.push(...noticeDifferences(transcript.parsed, final));
  const handbackDelivery = handbackDeliveryDifference(final);
  if (handbackDelivery) channelDifferences.push(handbackDelivery);
  const metaInputs = metaInputSummary(transcript.parsed);
  if (final.textBlocks > 1) channelDifferences.push({ kind: "final_message_multiple_text_blocks", count: final.textBlocks, detail: "The final message had several text blocks; they are joined with nothing between them." });
  if (!spawnMatches) channelDifferences.push({ kind: "spawn_prompt_differs", reason: acceptSpawnDifference, extraOpeningMessages: framing.extra,
    detail: `Published with an accepted spawn-prompt difference (counted as an operator input)${framing.matches && framing.extra ? `: the author received ${framing.extra} opening message(s) beside the spawn prompt` : ""}.` });
  if (dispatch.dispatched) channelDifferences.push(WORKFLOW_FRAMING_DIFFERENCE(framing, dispatch));
  if (answerHasSystemPromptSection(final.text)) channelDifferences.push(SYSTEM_PROMPT_SECTION_DIFFERENCE());
  // The packet as the author leaves it (checked again at the audit; a difference now is contamination, recorded, not a refusal:
  // the engine still waits for this answer).
  const packetAtPublish = await packetState(packetDir(run, req), await readJson(path.join(folder, "packet-manifest.json")));

  // Extraction record and answer bytes (kept; a repeated publish after an interruption must find the same bytes).
  const answerFile = path.join(folder, "answer.txt");
  if (await exists(answerFile)) ensure(sha256(await fs.readFile(answerFile)) === answerSha, "ANSWER_CHANGED", "answer.txt from an earlier attempt differs from the transcript's final message now.");
  else await writeExclusive(answerFile, answerBytes);
  // The coordinator's copy of the author's transcript and meta.json (its sha256 is in extraction.json, which is chained):
  // what the audits read from now on, since the file under ~/.claude/projects can be cleaned up, and transcripts that
  // start later (a reviewer naming the packet) must not change who the author was. An earlier attempt's copy is kept
  // when it is the same agent's transcript ending in the same answer.
  const copyFile = path.join(folder, AUTHOR_COPY), metaCopyFile = path.join(folder, AUTHOR_META_COPY);
  let saved = transcript;
  if (await exists(copyFile)) {
    saved = await loadTranscript(copyFile);
    const savedFinal = authorAnswer(saved.parsed, { parentResult: final.parentResult ?? null });
    ensure(saved.parsed.agentId === transcript.parsed.agentId && savedFinal.final && savedFinal.channel === final.channel && sha256(Buffer.from(savedFinal.text, "utf8")) === answerSha, "ANSWER_CHANGED",
      `${copyFile} from an earlier attempt is not this author's transcript ending in this answer.`);
  } else await writeExclusive(copyFile, transcript.bytes);
  if (author.meta.value && !await exists(metaCopyFile)) await writeExclusive(metaCopyFile, await fs.readFile(author.meta.file));
  const metaCopyBytes = await fs.readFile(metaCopyFile).catch(() => null);
  const extraction = { schemaVersion: "lightweight-blind-extraction-v1", label: req, extractedAt: nowIso(), transcript: { file: author.file, location: author.location, runId: author.runId,
    sha256: saved.sha256, copy: AUTHOR_COPY, meta: author.meta.file, metaSha256: metaCopyBytes ? sha256(metaCopyBytes) : author.meta.sha256, metaCopy: metaCopyBytes ? AUTHOR_META_COPY : null,
    agentType: author.meta.value?.agentType ?? null, requestShape: typeof author.meta.value?.requestShape === "string" ? author.meta.value.requestShape : null,
    agentId: transcript.parsed.agentId, firstRecordAt: transcript.parsed.firstTimestamp ?? null },
    // The channel the answer came through (M8.1): subagent_handback (the delivered call's message; handbackCall names the call)
    // or final_message. finalMessage describes the message that carried the answer (for a hand-back, the call's message).
    answerChannel: final.channel, handbackCall: final.channel === "subagent_handback" ? final.callId : null, finishedBy: final.finishedBy ?? null,
    parentToolResult: final.parentResult ? { parent: final.parentResult.parent, toolUseId: final.parentResult.toolUseId, line: final.parentResult.line ?? null,
      lineSha256: final.parentResult.lineSha256 ?? null, status: final.parentResult.status ?? null, completed: final.parentResult.completed === true,
      ...(final.parentResult.via ? { via: final.parentResult.via, form: final.parentResult.form ?? null, launch: final.parentResult.launch ?? null } : {}) } : null,
    finalMessage: { id: final.id, channel: final.channel, stopReason: final.stopReason, model: final.model, apiError: final.apiError === true, textBlocks: final.textBlocks, lines: [final.firstLine, final.lastLine],
      claudeCodeVersions: final.claudeCodeVersions ?? null,
      outputLimit: final.outputLimit, cutOff: final.cutOff ?? [] },
    metaOperatorInputs: metaInputs,
    answer: { sha256: answerSha, bytes: answerBytes.length }, spawnPromptMatches: spawnMatches, acceptedSpawnDifference: spawnMatches ? null : acceptSpawnDifference, channelDifferences,
    packetAtPublish, authorModels: authorModels(transcript.parsed, run.config.authorModel ?? null), systemPrompt: transcript.parsed.systemPrompt, authorStart: start,
    workflowDispatch: { ...dispatch, allowed: run.config.allowWorkflowDispatch === true },
    // The finish reason the relay reports for these bytes (owner consent 2026-09-26, plan section 7 row 6; relayFinishReasonFor).
    relayFinishReason: { ...relayFinish, sidecarSwitch, sidecar: sidecarBytes ? { name: sidecarName, sha256: sha256(sidecarBytes), copy: FINISH_SIDECAR_COPY } : null } };
  // The coordinator's copy of the sidecar, before the claim (a repeated publish after an interruption must find the same bytes).
  const sidecarCopy = path.join(folder, FINISH_SIDECAR_COPY);
  if (sidecarBytes) {
    if (await exists(sidecarCopy)) ensure((await fs.readFile(sidecarCopy)).equals(sidecarBytes), "ANSWER_CHANGED", `${sidecarCopy} from an earlier attempt names other bytes.`);
    else await writeExclusive(sidecarCopy, sidecarBytes);
  }
  const extractionFile = path.join(folder, "extraction.json");
  if (!await exists(extractionFile)) await writeJsonExclusive(extractionFile, extraction);
  else ensure((await readJson(extractionFile)).answer.sha256 === answerSha, "ANSWER_CHANGED", "extraction.json from an earlier attempt names other answer bytes.");

  const { targets, live } = await publishPreparedAnswer(run, req, { folder, identity, answerBytes, answerSha, sidecarBytes, sidecarName, relayFinish, final, reclaimReason });
  const recorded = await readJson(extractionFile);
  const notices = [];
  if (start.beforeClaim) notices.push(`The author's transcript begins at ${start.firstRecordAt}, before the first claim of ${req} (${start.claimedAt}): it was dispatched outside the claim; the audit reports it (author_started_before_claim).`);
  if (dispatch.dispatched && run.config.allowWorkflowDispatch !== true) notices.push("The author was started through the Workflow tool; this run does not allow it, so the audit reports it (workflow_dispatch). Dispatch authors with the Agent tool.");
  if (compaction) notices.push(`Claude Code compacted the author's context (transcript line${compaction.evidenceLines.length === 1 ? "" : "s"} ${compaction.evidenceLines.join(", ")}); recorded as the channel difference author_context_compacted: `
    + "its reading coverage is not evidence that it held the request whole (audit-final contextCompactions).");
  if (truncation?.kind === "author_thinking_cut_before_answer") notices.push("The output limit cut a message of the author that held thinking only, before any answer text; the answer was then delivered whole "
    + "and is relayed as finish_reason stop; recorded as the informational channel difference author_thinking_cut_before_answer (audit-final thinkingCutsBeforeAnswer), not as a truncated delivery.");
  else if (truncation) notices.push(relayFinish.finishReason === "length"
    ? "The author's final message was cut at its end (delivered part: head); the finish-reason sidecar was written before the answer, so the relay is to report finish_reason length "
      + "and the engine to continue the answer with new requests of this run; recorded as the channel difference author_output_truncated and listed in audit-final lengthDeliveries "
      + "once the engine has recorded length for the call (an engine that recorded another finish reason fails the audit, engine_finish_reason_differs, and the request is listed in truncatedDeliveries)."
    : `The author's output was cut by the output limit (delivered part: ${truncation.deliveredPart}); relayed as finish_reason stop (${relayFinish.rule}); `
      + "recorded as the channel difference author_output_truncated and listed in audit-final truncatedDeliveries.");
  if (metaInputs.length) notices.push(`${metaInputs.length} isMeta message(s) that are not Claude Code notices reached the author (${[...new Set(metaInputs.map(item => item.kind))].join(", ")}); the audit counts them as operator input (meta_user_messages).`);
  if (final.channel === "subagent_handback") notices.push(`The answer is the message of the author's SubagentHandback call ${final.callId} (${answerBytes.length} bytes, verbatim); `
    + `${final.handback?.note ? `the note it wrote after it (${final.handback.note.textBytes} bytes) is not published; ` : ""}recorded as the channel difference subagent_handback_delivery.`);
  // M12b preparation part A, review fix batch 1 (finding idx 1): what the transcript lacked, said as it is (the text only; no judgement
  // changes). A delivered hand-back that the parent's record finished has no message after it (Claude Code 2.1.286 ends the author's run on
  // delivery, so every such publication of it), or a last message after it saved without a stop reason or stopped otherwise than with
  // end_turn. Before, each was said to be a last message without a stop reason, the wording of the final message's path.
  const parentShows = final.parentResult?.via === "task_notification"
    ? "the parent session's task-notification of the background Agent call shows that the author finished (extraction.json parentToolResult)"
    : "the parent session's completed Agent result shows that the author finished (extraction.json parentToolResult)";
  if (final.finishedBy === "parent_tool_result" && final.channel === "subagent_handback") {
    const after = final.handback?.note?.messages?.at(-1) ?? null;
    notices.push(after === null
      ? `The author wrote nothing after its delivered hand-back (the message that carried it was written by Claude Code ${(final.claudeCodeVersions ?? []).join(", ") || "(no build named)"}; `
        + `from 2.1.286 a delivered hand-back ends the author's run); ${parentShows}.`
      : `The author's last message after its delivered hand-back (${after.id}) ${after.stopReason ? `stopped with ${after.stopReason}, not end_turn` : "had no stop reason"}; ${parentShows}.`);
  } else if (final.finishedBy === "parent_tool_result") notices.push(`The author's last message had no stop reason; ${parentShows}`
    + (final.channel === "final_message" ? `, and the final message was written by a Claude Code build whose handling of a cut was checked (${(final.claudeCodeVersions ?? []).join(", ")}); `
      + "listed in audit-final finalMessagesWithoutStopReason." : "."));
  return { published: true, label: req, answerChannel: final.channel, stopReason: final.stopReason, relayFinishReason: relayFinish.finishReason, answerBytes: answerBytes.length,
    answerSha256: answerSha, channelDifferences, target: targets.outbox, liveRelayChecked: live,
    packetAtPublish: recorded.packetAtPublish ?? null, ...(notices.length ? { notices } : {}) };
}
export const publish = locked("publish", publishCommand);

/** End only the original pending transport as unknown; never publish an answer,
 * close a failed request as accepted, stop a task or grant another admission. */
async function notifyCodexFailureCommand(dir, { epoch, req, outcomeUnknown = false }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const request = requestOf(run, req), folder = stateDir(run.dir, req);
  ensure(isCodexRun(run.config) && request.state === "dispatched" && request.claims === 1, "FAILURE_NOTIFICATION_SCOPE",
    "Only this run's single dispatched Codex attempt can notify its original waiting transport.");
  const identity = await readJson(path.join(folder, "identity.json"));
  ensure(identity.label === req && identity.modelIdentity?.truthful === true && /^\d+$/.test(identity.relay?.id)
    && /^lw-[a-f0-9-]{36}$/.test(identity.engine?.taskId) && /^call-[a-f0-9-]{36}$/.test(identity.engine?.callId)
    && identity.relay.requestName === `req-${identity.relay.id}.json`, "FAILURE_NOTIFICATION_IDENTITY", "An exact relay and engine request identity is required.");
  const failureKey = `state/${req}/codex.failure.json`;
  ensure(run.chain.some(record => record.action === "codex_launch_rejected" && Object.hasOwn(record.evidence ?? {}, failureKey)),
    "FAILURE_NOT_RETAINED", "Retain the original immutable failed-launch rejection before a technical notification.");
  ensure(typeof outcomeUnknown === "boolean", "FAILURE_NOTIFICATION_SCOPE", "Only an explicit technical notification kind is accepted.");
  const schema = outcomeUnknown ? RELAY_UNKNOWN_SCHEMA : RELAY_FAILURE_SCHEMA, code = outcomeUnknown ? RELAY_UNKNOWN_CODE : RELAY_FAILURE_CODE;
  const claimSchema = outcomeUnknown ? UNKNOWN_CLAIM_SCHEMA : FAILURE_CLAIM_SCHEMA, claimKind = outcomeUnknown ? "technical_unknown" : "technical_failure";
  const validBinding = outcomeUnknown ? validUnknownBinding : validFailureBinding, validClaim = outcomeUnknown ? validUnknownClaim : validFailureClaim;
  const readProof = outcomeUnknown ? readCodexRejectedTransportEvidence : readCodexFailedAuthorEvidence;
  let rejectionSha256, rejectedEntry, retainedRejection, dispatchBytes, reservationBytes;
  if (outcomeUnknown) {
    rejectionSha256 = sha256(await readRegular(path.join(folder, "codex.failure.json")));
    rejectedEntry = run.chain.find(record => record.action === "codex_launch_rejected" && record.req === req && record.evidence?.[failureKey] === rejectionSha256);
    ensure(rejectedEntry,
      "FAILURE_NOT_RETAINED", "Unknown transport notification needs the exact chained rejection bytes.");
    retainedRejection = { file: path.join(folder, "codex.failure.json"), label: req, sha256: rejectionSha256,
      launchSha256: rejectedEntry.evidence[`state/${req}/codex-launch/launch.json`], completionSha256: rejectedEntry.evidence[`state/${req}/codex-launch/completion.json`] };
    ensure([retainedRejection.launchSha256, retainedRejection.completionSha256].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)),
      "FAILURE_NOT_RETAINED", "One original rejection entry must bind both negative attempt metadata files.");
    dispatchBytes = await readRegular(path.join(folder, "dispatch.claim.json"));
    reservationBytes = await readRegular(path.join(folder, "codex.launch.claim.json"));
  }
  const claimValue = (await claims(run, req)).at(-1).value;
  const reservation = await readJson(path.join(folder, "codex.launch.claim.json"));
  if (outcomeUnknown) ensure(JSON.stringify(JSON.parse(dispatchBytes.toString("utf8"))) === JSON.stringify(claimValue)
    && JSON.stringify(JSON.parse(reservationBytes.toString("utf8"))) === JSON.stringify(reservation),
    "FAILURE_NOTIFICATION_CHANGED", "The original dispatch and reservation metadata changed before proof acquisition.");
  ensure(run.chain.some(record => record.action === "codex_launch_reserved" && Object.hasOwn(record.evidence ?? {}, `state/${req}/codex.launch.claim.json`)),
    "CODEX_LAUNCH_UNBOUND", "The failed launch reservation must already be chained.");
  const recordDir = path.join(folder, "codex-launch"), manifestFile = path.join(folder, "packet-manifest.json");
  const profile = await loadRunCodexProfile(run, { label: req });
  const proof = await readProof({ recordDir, manifestFile, profile, claim: claimValue, reservation,
    historicalReplay:run.config.codexModelSelectionPolicy === undefined, ...(outcomeUnknown ? { retainedRejection } : {}) });
  const rejectedProofBound = value => !outcomeUnknown || rejectedEntry.evidence[failureKey] === rejectionSha256
    && rejectedEntry.evidence[`state/${req}/codex-launch/launch.json`] === sha256(value.files.get("launch.json"))
    && rejectedEntry.evidence[`state/${req}/codex-launch/completion.json`] === sha256(value.files.get("completion.json"));
  ensure(rejectedProofBound(proof), "FAILURE_NOTIFICATION_CHANGED", "The process metadata drifted from its original rejection entry.");
  const binding = { requestId: identity.relay.id, requestSha256: identity.relay.inboxSha256, model: run.config.relayModel,
    identityKey: identity.identityKey, taskId: identity.engine.taskId, callId: identity.engine.callId, stageId: identity.engine.stageId,
    epoch, label: req, dispatchToken: claimValue.token, launchSha256: sha256(proof.files.get("launch.json")), completionSha256: sha256(proof.files.get("completion.json")),
    ...(outcomeUnknown ? { rejectionSha256 } : {}) };
  ensure(validBinding(binding), "FAILURE_NOTIFICATION_IDENTITY", "Only exact canonical request identities can bind a technical failure.");
  const claimFile = path.join(folder, "publish.claim.json"), receiptFile = path.join(folder, "failure-notification.receipt.json");
  const targets = relayTargets(run.config, identity.relay.id), failureTarget = path.join(path.dirname(targets.outbox), relayFailureName(identity.relay.id));
  const oldClaim = await readOptionalJson(claimFile);
  if (oldClaim) {
    const receipt = await readOptionalJson(receiptFile);
    const oldClaimSha = sha256(await readRegular(claimFile));
    const expectedNotification = jsonBytes({ schemaVersion: schema, code,
      claimFile, claimSha256: oldClaimSha, claimToken: oldClaim.token, binding });
    const retained = ["outbox", "done"].map(name => readRelayFailure({ outbox: path.join(run.config.relayRuntime, name),
      done: path.join(run.config.relayRuntime, name === "outbox" ? "done" : "outbox"), id: binding.requestId,
      model: binding.model, requestSha256: binding.requestSha256 })).filter(Boolean);
    ensure(validClaim(oldClaim) && JSON.stringify(oldClaim.binding) === JSON.stringify(binding)
      && receipt?.claimSha256 === oldClaimSha && receipt?.code === code && receipt?.target === failureTarget
      && receipt?.notificationSha256 === sha256(expectedNotification) && retained.length === 1
      && retained[0].conflict === false && retained[0].sha256 === receipt.notificationSha256,
    "TERMINAL_PUBLICATION_CLAIMED", "A prior publication or uncertain notification is inspected, never reclaimed or automatically repeated.");
    return { notified: true, alreadyNotified: true, code };
  }
  const noPublication = async (ownedStaging = null) => {
    for (const file of [targets.outbox, targets.done, failureTarget, path.join(run.config.relayRuntime, "done", relayFailureName(identity.relay.id)),
      ...["outbox", "done"].map(name => path.join(run.config.relayRuntime, name, relayFinishSidecarName(identity.relay.id))),
      ...["answer.txt", "extraction.json", "publish.receipt.json", "finish-sidecar.json", "failure-notification.receipt.json"].map(name => path.join(folder, name))])
      ensure(!await exists(file), "PUBLICATION_OUTCOME_UNKNOWN", "Existing answer/publication evidence prevents technical failure takeover.");
    ensure(!(await fs.readdir(path.dirname(targets.outbox))).some(name => name !== ownedStaging && /^\.blind-.*\.(?:pending|finish\.pending)$/.test(name)),
      "PUBLICATION_OUTCOME_UNKNOWN", "An unfinished publication is inspected, never displaced by a failure notification.");
  };
  const liveOriginal = async () => {
    ensure(run.config.relayOrigin && samePath(identity.relay.inboxFile, path.join(run.config.relayRuntime, "inbox", identity.relay.requestName)),
      "FAILURE_NOTIFICATION_IDENTITY", "Technical notification requires the exact live relay artifact.");
    const relayBytes = await readRegular(identity.relay.inboxFile), relayRecord = JSON.parse(relayBytes.toString("utf8"));
    ensure(sha256(relayBytes) === binding.requestSha256 && relayRecord.id === binding.requestId
      && relayRecord.relayModel === binding.model && relayRecord.requestedModel === binding.model
      && Array.isArray(relayRecord.request?.messages) && relayRecord.request.messages.length === 1
      && relayRecord.request.messages[0]?.role === "user" && typeof relayRecord.request.messages[0]?.content === "string"
      && sha256(relayRecord.request.messages[0].content) === identity.prompt.sha256
      && sha256(await readRegular(path.join(folder, REQUEST_COPY))) === identity.prompt.sha256,
    "FAILURE_NOTIFICATION_IDENTITY", "The original request artifact changed.");
    const task = path.join(run.config.tasksRoot, identity.engine.taskId), call = path.join(task, "calls", identity.engine.callId);
    const [meta, state, ctl, timer] = await Promise.all([readJson(path.join(call, "meta.json")), readJson(path.join(task, "run/state.json")),
      readJson(path.join(task, "control.json")), readJson(path.join(task, "service/timers", `${identity.engine.callId}.json`))]);
    ensure(meta.callId === identity.engine.callId && meta.stageId === binding.stageId && meta.status === "sent" && !meta.receipt && !meta.endedAt
      && meta.model?.id === binding.model && state.openCall?.callId === identity.engine.callId && state.position?.stageId === binding.stageId
      && state.machine?.kind === "executing" && state.machine?.activity === "model_call" && ctl.auto === true && ctl.request === "none"
      && timer.callId === identity.engine.callId && timer.ended === null && timer.endedAt === null
      && Date.parse(timer.deadlineAt) > Date.now()
      && sha256(await readRegular(path.join(call, "request.md"))) === identity.prompt.sha256,
    "FAILURE_NOTIFICATION_NOT_CURRENT", "The original unexpired call is no longer the active unanswered request.");
    for (const name of ["answer.txt", "partial-answer.txt"]) ensure(!await exists(path.join(call, name)), "PUBLICATION_OUTCOME_UNKNOWN", "The engine already has response evidence.");
    await assertLive(run.config, identity);
  };
  await noPublication(); await liveOriginal();
  const publication = { schemaVersion: claimSchema, kind: claimKind, token: randomUUID(), pid: process.pid, claimedAt: nowIso(), binding };
  ensure(validClaim(publication), "FAILURE_NOTIFICATION_IDENTITY", "The technical claim is not a bounded request identity.");
  await writeJsonExclusive(claimFile, publication); // same wx mutex used by answer publication
  await noPublication(); await liveOriginal();
  if (outcomeUnknown) ensure((await readRegular(path.join(folder, "dispatch.claim.json"))).equals(dispatchBytes)
    && (await readRegular(path.join(folder, "codex.launch.claim.json"))).equals(reservationBytes),
    "FAILURE_NOTIFICATION_CHANGED", "The dispatch or reservation changed after the terminal claim.");
  const rechecked = await readProof({ recordDir, manifestFile, profile, claim: claimValue, reservation, ...(outcomeUnknown ? { retainedRejection } : {}) });
  ensure(rejectedProofBound(rechecked), "FAILURE_NOTIFICATION_CHANGED", "The rechecked process metadata no longer matches its original rejection entry.");
  ensure(sha256(rechecked.files.get("launch.json")) === binding.launchSha256 && sha256(rechecked.files.get("completion.json")) === binding.completionSha256,
    "FAILURE_NOTIFICATION_CHANGED", "Failed-process evidence changed while claiming the terminal transport.");
  if (outcomeUnknown) ensure(sha256(await readRegular(path.join(folder, "codex.failure.json"))) === rejectionSha256,
    "FAILURE_NOTIFICATION_CHANGED", "The retained rejection changed while claiming the terminal transport.");
  const claimBytes = await readRegular(claimFile), bytes = jsonBytes({ schemaVersion: schema, code,
    claimFile, claimSha256: sha256(claimBytes), claimToken: publication.token, binding });
  const staging = path.join(path.dirname(targets.outbox), `.blind-${publication.token}.failure.pending`);
  try {
    await writeExclusive(staging, bytes);
    ensure((await readRegular(staging)).equals(bytes), "FILE_CHANGED", "The staged technical notification changed.");
    await noPublication(path.basename(staging)); await liveOriginal();
    await fs.link(staging, failureTarget);
  } finally { await fs.unlink(staging).catch(() => undefined); }
  await writeJsonExclusive(receiptFile, { schemaVersion: "lightweight-blind-failure-notification-receipt-v1", code,
    label: req, notifiedAt: nowIso(), claimSha256: sha256(claimBytes), notificationSha256: sha256(bytes), target: failureTarget,
    outcome: "unknown", answerPublished: false, automaticRetry: false });
  await appendChain(run, { kind: "recovery", action: "codex_failure_transport_notified", req, epoch, reason: "Original failed launch retained; transport outcome remains unknown; no retry authorized.",
    evidence: await evidence(run, [failureKey, `state/${req}/publish.claim.json`, `state/${req}/failure-notification.receipt.json`]) });
  return { notified: true, code };
}
export const notifyCodexFailure = locked("notify-codex-failure", notifyCodexFailureCommand);

/**
 * The coordinator's copies of a closed request's author transcripts (M11a part B, M10b H4): every current author of the request
 * (packetTranscripts: not an abandoned attempt, which has its own copies) is copied, up to its last line break (never in the middle of a
 * record being written), to state/<label>/closed-author-N.jsonl, with its meta.json as closed-author-N.meta.json; closed.json lists them
 * and the close chains them as evidence, like author.jsonl at publication, so the evidence of a closed request stays when Claude Code
 * cleans ~/.claude/projects. The copies are the transcripts' raw bytes: they hold the author's session context (the user's e-mail) and
 * Claude Code's credential_org (the organization id), and are handled as author.jsonl is (never scrubbed, never in the repository).
 * A copy left by a close interrupted before closed.json is taken again when the transcript still begins with it (Claude Code only
 * appends); otherwise RECORD_EXISTS.
 */
async function closedAuthorCopies(run, req) {
  const folder = stateDir(run.dir, req);
  const { authors } = await packetTranscripts(run, req);
  const copies = [];
  for (const [index, author] of [...authors].sort((a, b) => a.file.localeCompare(b.file)).entries()) {
    const number = index + 1;
    const names = { copy: `closed-author-${number}.jsonl`, metaCopy: author.meta.value ? `closed-author-${number}.meta.json` : null };
    const original = await readRegular(author.file);
    const whole = original.subarray(0, original.lastIndexOf(0x0a) + 1);
    const target = path.join(folder, names.copy);
    let bytes = whole;
    if (await exists(target)) {
      const left = await fs.readFile(target);
      ensure(original.subarray(0, left.length).equals(left), "RECORD_EXISTS", `${target} was left by a close interrupted before closed.json and is not the beginning of ${author.file}. `
        + "Move it aside (keep it), record the move with operator-input --kind repair, and close again.");
      bytes = left;
    } else await writeExclusive(target, whole);
    if (names.metaCopy && !await exists(path.join(folder, names.metaCopy))) await writeExclusive(path.join(folder, names.metaCopy), await fs.readFile(author.meta.file));
    const parsed = parseTranscript(bytes);
    // M11a review fix, batch 10 (finding idx 19): what the author had when its request was closed (closedAuthorVerdict), for the record;
    // audit-final judges it again from the copy. The parent's completed Agent result is the one fact from outside the copy it uses: kept
    // when the parent recorded it and the transcript is still the copied bytes (settledAnswer), as extraction.json keeps it at publication.
    const settled = await settledAnswer(author.file, parsed, author.meta.value ?? null, { bytes }).catch(() => null);
    const parentResult = settled?.parentResult?.completed === true && settled.transcriptChanged !== true
      ? { completed: true, line: settled.parentResult.line ?? null, lineSha256: settled.parentResult.lineSha256 ?? null } : null;
    const info = await fs.stat(author.file).catch(() => null);
    const quietMsAtClose = original.length > bytes.length ? 0 : info ? Math.max(0, Math.round(Date.now() - info.mtimeMs)) : null;
    // Audit rules v15, review fix: a background author the live coordinator session launched and that had not stopped at the close.
    const backgroundRunningAtClose = backgroundSigns(parsed, author.meta.value ?? null).forcedByBuild && !(quietMsAtClose >= FORCED_BACKGROUND_QUIET_CAP_MS)
      && backgroundStillRunning(settled?.parentResult ?? await parentAgentResult(author.file, author.meta.value ?? null, parsed.agentId).catch(() => null));
    const verdict = closedAuthorVerdict(parsed, { metaValue: author.meta.value ?? null, parentResult, quietAtCloseMs: quietMsAtClose, authorModel: run.config.authorModel ?? null,
      backgroundRunning: backgroundRunningAtClose });
    copies.push({ file: author.file, location: author.location, runId: author.runId ?? null, copy: names.copy, sha256: sha256(bytes), bytes: bytes.length, metaCopy: names.metaCopy,
      agentType: author.meta.value?.agentType ?? null, agentId: parsed.agentId, records: parsed.records, partialTailLeftOut: original.length > bytes.length,
      claudeCodeVersions: parsed.claudeCodeVersions, ...(parentResult ? { parentResult } : {}), quietMsAtClose, ...(backgroundRunningAtClose ? { backgroundRunningAtClose: true } : {}),
      verdictAtClose: { kind: verdict.kind, answered: verdict.answered, forced: verdict.forced } });
  }
  return copies;
}

/**
 * M11a review fix, batch 10 (finding idx 19): what a closed request's author had when the request was closed, and whether that forced
 * the close. The harness never lets an abandonment choose between answers (attemptWithoutAnswer: an attempt with an answer is not
 * abandoned), and a close used to fail passed, so closing and asking again could not choose either; with passedExceptClosed accepting
 * closed requests (owner decision H1 (b), whose premise is that req-0011's close was not the coordinator's choice, M10b defect H2), a
 * close is accepted only when it was forced: its author gave no answer publish would take. parsed: the transcript as copied at the close;
 * metaValue: its meta.json; parentResult: the parent's completed Agent result as the close recorded it (or null); quietAtCloseMs: how long
 * before the close its last record was written (0 while a record was being written); authorModel: the run's. Kinds, in this order:
 * transcript_mixed (records not its own: whose report reached the coordinator cannot be told), background (never published), handback_unclear,
 * handback_undelivered, completeness_unshown (never published, section 5), api_error (Claude Code wrote the last message), other_model (a
 * final message by another model than the run's author model: publish refuses it, AUTHOR_MODEL_MISMATCH), answered (a hand-back or final
 * message publish takes: forced false), interrupted, handback_delivered_unfinished (a delivered report, not finished: never published nor
 * abandoned), stalled (unfinished, no record for ABANDON_QUIET_MS before the close) and working (unfinished and active: forced false, it
 * may have gone on to answer). { kind, answered, forced, detail }. Audit rules v15, review fix: backgroundRunning (recorded at the close:
 * the live coordinator session had launched it in the background and had no task-notification that it stopped) makes an unfinished author
 * working, however long it had been quiet.
 */
export function closedAuthorVerdict(parsed, { metaValue = null, parentResult = null, quietAtCloseMs = null, authorModel = null, backgroundRunning = false } = {}) {
  const verdict = (kind, forced, detail, answered = false) => ({ kind, answered, forced, detail });
  if (parsed.foreignRecords.length) return verdict("transcript_mixed", true, `its transcript holds ${parsed.foreignRecords.length} record(s) that are not its own, so what reached the coordinator cannot be told`);
  if (backgroundSigns(parsed, metaValue).refused) return verdict("background", true, "it was started in the background, which is never published");
  const answer = authorAnswer(parsed, { parentResult: parentResult?.completed === true ? parentResult : null });
  if (answer.unclear) return verdict("handback_unclear", true, `its hand-back cannot be taken as its answer (${answer.reason})`);
  if (answer.undelivered) return verdict("handback_undelivered", true, `its hand-back was not delivered (${answer.reason})`);
  if (answer.completenessUnshown) return verdict("completeness_unshown", true, `its final message cannot be shown to be whole (${answer.reason})`);
  if (answer.final && (answer.model === SYNTHETIC_MODEL || answer.apiError === true)) return verdict("api_error", true, "Claude Code wrote its last message itself (an API error text): no answer");
  if (answer.final && authorModel && answer.model !== authorModel)
    return verdict("other_model", true, `its ${answer.channel === "subagent_handback" ? "hand-back" : "final message"} is by ${JSON.stringify(answer.model ?? null)}, not the run's author model ${authorModel}: publish refuses it`);
  if (answer.final) return verdict("answered", false, `its ${answer.channel === "subagent_handback" ? "hand-back" : "final message"} by ${JSON.stringify(answer.model ?? null)} is an answer publish takes: `
    + "closing the request and asking again chooses between answers, which the harness does not allow (an abandonment of such an attempt is refused for the same reason)", true);
  const lastAssistant = parsed.assistantMessages.at(-1)?.id ?? null;
  if (lastAssistant && parsed.interruptions.some(item => item.afterMessage === lastAssistant)) return verdict("interrupted", true, "it was interrupted after its last message and gave no answer");
  if (answer.channel === "subagent_handback" && answer.handback?.delivered) return verdict("handback_delivered_unfinished", true,
    `it delivered a hand-back (${answer.handback.delivered.id}) and had not finished (${answer.reason}): never published, never abandoned`);
  if (backgroundRunning === true) return verdict("working", false, `it had not finished (${answer.reason}) and was still running in the background when the request was closed `
    + "(the coordinator session that launched it had no task-notification that it stopped): nothing forced the close, and it may have gone on to answer");
  if (Number.isFinite(quietAtCloseMs) && quietAtCloseMs >= ABANDON_QUIET_MS) return verdict("stalled", true,
    `it had not finished (${answer.reason}) and wrote nothing for ${Math.round(quietAtCloseMs / 1000)} s before the close`);
  return verdict("working", false, `it had not finished (${answer.reason}) and ${Number.isFinite(quietAtCloseMs) ? `wrote its last record ${Math.round(quietAtCloseMs / 1000)} s before the close`
    : "when it last wrote is not known"}: nothing forced the close, and it may have gone on to answer (an unfinished attempt is abandoned only after ${Math.round(ABANDON_QUIET_MS / 1000)} s without a change)`);
}

/**
 * queued or dispatched -> closed, with a reason (for example the relay wait ended before an answer). M11a part B (M10b H4): the author
 * transcripts of a dispatched request are copied into its state directory and chained with the close (closedAuthorCopies).
 */
async function closeRequestCommand(dir, { epoch, req, reason }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  ensure(!isCodexRun(run.config) || request.state !== "dispatched", "CODEX_RECOVERY_UNSUPPORTED", "The first Codex adapter never closes a dispatched author; stop and retain the evidence.");
  ensure(["queued", "dispatched"].includes(request.state), "INVALID_STATE", `${req} is ${request.state}; only a queued or dispatched request can be closed.`);
  ensure(typeof reason === "string" && reason.trim(), "INVALID_OPTION", "Closing needs --reason.");
  // closed.json from a close interrupted before its chain record is kept (with its own reason and its author copies).
  const file = path.join(stateDir(run.dir, req), "closed.json");
  const earlier = await readOptionalJson(file);
  let value = earlier;
  if (earlier) {
    ensure(earlier.label === req && earlier.from === request.state, "INVALID_STATE", `${file} from an earlier close names another state.`);
    if (earlier.queuedCancellation || isCodexRun(run.config)) {
      const cancellation = await queuedCancellationEvidence(run, req);
      ensure(cancellation.eligible, "QUEUED_CANCELLATION_INVALID", `The interrupted close of ${req} no longer replays its original queued cancellation evidence (${cancellation.problems.join("; ")}). Nothing was chained.`);
    }
  }
  else {
    const authorCopies = request.state === "dispatched" ? await closedAuthorCopies(run, req) : [];
    const cancellation = isCodexRun(run.config) ? await queuedCancellationEvidence(run, req) : null;
    // A failed observation is not a permanent unsupported close. In particular a
    // profile transition, a torn read or an unresolved cancellation must not turn
    // an ordinary Pause/Stop into an irreversible acceptance loss. Keep the queue
    // and all evidence untouched until the original cancellation proof replays.
    ensure(!isCodexRun(run.config) || cancellation?.eligible === true, "QUEUED_CANCELLATION_INVALID",
      `Cannot close ${req} without complete queued cancellation evidence (${cancellation?.problems?.join("; ") ?? "proof unavailable"}). The request remains queued; nothing was closed, written or chained.`);
    // M11b attempt 3 (owner decision Q3 (b), rule D8): in a run with stopGates, whether this close can still meet passedExceptClosed, judged now
    // (the call's status at the close cannot be read back later) and recorded with it; a run without stopGates writes closed.json as before.
    let acceptance = run.config.stopGates ? (isCodexRun(run.config)
      ? cancellation?.eligible ? { lost: false, reasons: [], classification: "user_cancelled_queued", interrupted: true }
        : { lost: true, reasons: [{ code: "codex_closed_unsupported", detail: "No authored closed-request exception is supported by this Codex adapter." }] }
      : await acceptanceAtCloseOf(run, req, authorCopies)) : null;
    // M287 part A review (owner decision H4's pin): close is not gated by HARNESS_CHANGED (a held or stopped run needs it), but its judgement of
    // the closed authors (closedAuthorFacts) runs the harness's rules, and the D8 gate later trusts what closed.json records. So a pinned run's close
    // records the harness that judged it (closed.json harness.sha256), and a judgement by code other than the effective pin counts as lost
    // (evaluated_by_other_harness): a loosened rule run only for a close can no longer skip the stop that the pinned rules would make.
    let judgedBy = null;
    if (run.config.harnessPin && acceptance) {
      const pin = await effectiveHarnessPin(run), now = await harnessFingerprint();
      judgedBy = { sha256: now.sha256 };
      if (now.sha256 !== pin.sha256) acceptance = { ...acceptance, lost: true, reasons: [...(acceptance.reasons ?? []), { code: "evaluated_by_other_harness",
        detail: `the close was judged by harness code ${now.sha256}, not the code this run is pinned to (${pin.source}, ${pin.sha256}): its judgement of the closed authors is not the run's` }] };
    }
    value = { label: req, closedAt: nowIso(), from: request.state, reason: reason.trim(), authorCopies, ...(acceptance ? { acceptanceLost: acceptance } : {}), ...(judgedBy ? { harness: judgedBy } : {}),
      ...(cancellation?.eligible ? { queuedCancellation: cancellation.proof } : {}),
      ...(authorCopies.length ? { privacy: "The author copies are the transcripts' raw bytes: they hold the user's e-mail (session context) and the organization id (credential_org). "
        + "Handle them as author.jsonl: never scrubbed, never in the repository, excluded when evidence is shared." } : {}) };
    if (cancellation?.eligible && !await exists(path.join(stateDir(run.dir, req), QUEUED_CANCELLATION_META_COPY)))
      await writeExclusive(path.join(stateDir(run.dir, req), QUEUED_CANCELLATION_META_COPY), cancellation.metaBytes);
    await writeJsonExclusive(file, value);
  }
  const recordedReason = earlier?.reason ?? reason.trim();
  const copyFiles = (value.authorCopies ?? []).flatMap(copy => [`state/${req}/${copy.copy}`, ...(copy.metaCopy ? [`state/${req}/${copy.metaCopy}`] : [])]);
  await appendChain(run, { kind: "transition", req, from: request.state, to: CLOSED, epoch: run.latestEpoch, reason: recordedReason,
    ...(value.authorCopies?.length ? { authorCopies: value.authorCopies.map(copy => ({ file: copy.file, copy: copy.copy, sha256: copy.sha256 })) } : {}),
    evidence: await evidence(run, [`state/${req}/closed.json`, ...copyFiles,
      ...(value.queuedCancellation ? [`state/${req}/${QUEUED_CANCELLATION_META_COPY}`] : [])]) });
  // Review fix, batch 10 (finding idx 19): a close its authors did not force is recorded all the same (the relay wait may have ended, two
  // authors may name the packet), but passedExceptClosed does not accept it; the coordinator is told so now.
  const unforced = (value.authorCopies ?? []).filter(copy => copy.verdictAtClose && copy.verdictAtClose.forced !== true);
  const notices = unforced.length ? [`The close is not forced by its author${unforced.length > 1 ? "s" : ""} (${unforced.map(copy => `${copy.copy}: ${copy.verdictAtClose.kind}`).join(", ")}): `
    + "passedExceptClosed does not accept it (closureForced false), so the run does not pass acceptance by the harness's rule; report the close to the owner. An author that answered "
    + "is published, not closed; one still working is waited for (blind-procedure.md sections 4 and 6, audit rules v12 item 2)."] : [];
  // D8 (runs with stopGates): the judgement recorded in closed.json, and what follows from a lost acceptance.
  const acceptance = run.config.stopGates && value.acceptanceLost && typeof value.acceptanceLost === "object" ? value.acceptanceLost : null;
  if (acceptance?.lost) notices.push(`Rule ${STOP_RULES.acceptanceLost}: this close can never meet passedExceptClosed (${acceptance.reasons.map(item => item.code).join(", ")}). `
    + "The run is stopped: claim and redispatch refuse (ACCEPTANCE_LOST) and next gives acceptance_lost_stop. "
    + `The pre-written steps: ${STOP_STEPS.map((step, index) => `(${index + 1}) ${step}`).join("; ")}.`);
  return { closed: true, label: req, from: request.state, authorCopies: (value.authorCopies ?? []).map(copy => ({ file: copy.file, copy: `state/${req}/${copy.copy}`, sha256: copy.sha256,
    ...(copy.verdictAtClose ? { verdictAtClose: copy.verdictAtClose } : {}) })),
    ...(acceptance ? { acceptanceLost: acceptance } : {}),
    ...(value.queuedCancellation ? { interrupted: true, queuedCancellation: value.queuedCancellation } : {}),
    ...(notices.length ? { notices } : {}),
    ...(earlier ? { completedInterruptedClose: true, reason: recordedReason } : {}) };
}
export const closeRequest = locked("close", closeRequestCommand);

// ---- audit ---------------------------------------------------------------------------------------

async function canaryOf(config) {
  if (!config.canaryRecord) return null;
  return readJson(config.canaryRecord);
}

async function relayRecordOf(config, identity) {
  for (const directory of ["inbox", "done"]) {
    const names = (await fs.readdir(path.join(config.relayRuntime, directory)).catch(() => []))
      .filter(name => name === identity.relay.requestName || name.startsWith(`req-${identity.relay.id}-`));
    for (const name of names) return { file: path.join(config.relayRuntime, directory, name), bytes: await fs.readFile(path.join(config.relayRuntime, directory, name)) };
  }
  return null;
}

/**
 * The tool calls of a transcript that breach its packet: outside it (classifyToolUse), or not what the registered packet
 * holds (packetUseConformity). shellReads: the shell calls of the strict packet-read form whose output showed the
 * registered packet (owner decision D1 (b): the channel difference packet_shell_read, not contamination). The attachments and
 * assistant blocks that are not Claude Code's own context are contamination too (contextContamination). options.transcriptFile:
 * the transcript's own path (a saved result's file lies in its session). An author's SubagentHandback call is its delivery
 * channel (M8.1): not contamination unless an unknown text came back (handbackUseConformity). options.abandonedAttempt: a
 * SubagentHandback call whose result is Claude Code's "Report delivered to your caller." (or that has no result) is listed in
 * handbacks (the attempt handed its report to the coordinator, the finding abandoned_attempt_handback), not as contamination.
 * compoundReads: the shell calls of the compound read-only form (owner decision D1 (b′): the channel difference
 * packet_shell_read_unverified, not contamination; their output is not compared). options.files: the registered names as written
 * (the packet manifest's), which the compound form compares exactly.
 */
function toolContamination(parsed, packet, registered, { transcriptFile = null, abandonedAttempt = false, closedAuthor = false, files = null } = {}) {
  const contamination = [], shellReads = [], compoundReads = [], handbacks = [];
  for (const use of parsed.toolUses) {
    const result = parsed.toolResults.get(use.id);
    if (use.name === HANDBACK_TOOL) {
      // M11a review fix, batch 10 (finding idx 18): a closed request's author tried to deliver through its hand-back, and what came back
      // to it (delivered, an error, an unknown text: req-0011's call cut by the classifier had an error result of no known form) reaches
      // no answer of the run, since a closed request imports none. Listed with its outcome; whether the close was forced is closureForced.
      if (closedAuthor) { handbacks.push({ id: use.id, line: use.line, resultRecorded: Boolean(result), delivered: handbackResultDelivered(result), isError: result?.isError === true }); continue; }
      // An abandoned attempt's hand-back (delivered, or with no result: it may have been) handed a report to the coordinator.
      if (abandonedAttempt && (!result || handbackResultDelivered(result))) { handbacks.push({ id: use.id, line: use.line, resultRecorded: Boolean(result) }); continue; }
      // The author's hand-back is its delivery channel (M8.1): contamination only when an unknown text came back.
      const verdict = handbackUseConformity(use, result);
      if (!verdict.clean) contamination.push({ tool: use.name, id: use.id, rule: verdict.rule, reason: verdict.reason });
      continue;
    }
    const verdict = classifyToolUse(use, packet, { registered, files });
    if (!verdict.clean) {
      // v13 (M11b attempt 1): a shell call that ran a program carries its rule, the programs and the command's first line.
      const ran = verdict.rule === "author_ran_program" ? { rule: verdict.rule, programs: verdict.programs, commandFirstLine: verdict.commandFirstLine } : {};
      contamination.push({ tool: use.name, id: use.id, ...ran, reason: verdict.reason, ...(verdict.pathsOutsidePacket ? { pathsOutsidePacket: verdict.pathsOutsidePacket } : {}),
        ...(verdict.strictPacketShellRead !== undefined ? { strictPacketShellRead: verdict.strictPacketShellRead } : {}),
        ...(verdict.compoundPacketShellRead !== undefined ? { compoundPacketShellRead: verdict.compoundPacketShellRead } : {}) });
      continue;
    }
    const conformity = packetUseConformity(use, result, packet, registered, { cwd: parsed.cwd ?? parsed.workingDirectory ?? null, transcriptFile, files });
    if (!conformity.clean) contamination.push({ tool: use.name, id: use.id, rule: conformity.rule ?? "registered_packet", reason: conformity.reason,
      ...(verdict.strictPacketShellRead ? { strictPacketShellRead: true } : {}) });
    else if (conformity.read) shellReads.push({ id: use.id, line: use.line, ...conformity.read });
    else if (conformity.compoundRead) compoundReads.push({ id: use.id, line: use.line, ...conformity.compoundRead });
  }
  contamination.push(...contextContamination(parsed, packet));
  return { contamination, shellReads, compoundReads, handbacks };
}

/** v13 (M11b attempt 1): what a contamination entry of the rule author_ran_program names: the call, its programs and the command's first line. */
const programRunOf = item => ({ tool: item.tool, id: item.id, programs: item.programs ?? [], commandFirstLine: item.commandFirstLine ?? null,
  ...(item.abandonedAttempt ? { abandonedAttempt: item.abandonedAttempt } : {}) });

/**
 * v13 (M11b attempt 1): audit-final's list of the authors' shell calls that ran a program (rule author_ran_program), per request: its
 * author and abandoned attempts (their entries are in the request's contamination), and a closed request's authors and abandoned
 * attempts (closedRequests[].authors). Each is contamination already; the list says which calls ran programs (verify-author-selftest
 * reads it: noAuthorRanProgram).
 */
function authorProgramRuns(requests, closedEvidence) {
  const out = [];
  for (const item of requests) {
    const calls = (item.contamination ?? []).filter(entry => entry.rule === "author_ran_program").map(programRunOf);
    if (calls.length) out.push({ label: item.label, calls });
  }
  for (const item of closedEvidence) {
    const calls = [...(item.authors?.copies ?? []).flatMap(copy => (copy.contamination ?? []).filter(entry => entry.rule === "author_ran_program").map(entry => ({ ...programRunOf(entry), closedAuthor: copy.copy }))),
      ...(item.authors?.abandonedAttempts ?? []).flatMap(attempt => (attempt.ranPrograms ?? []).map(entry => ({ ...entry, abandonedAttempt: attempt.file })))];
    if (calls.length) out.push({ label: item.label, closed: true, calls });
  }
  return out;
}

/**
 * What a transcript shows that the audit cannot read, and the operator input it carries besides user and isMeta messages:
 * malformed lines (not JSON: a record cut off or changed; what they held is not audited, so they fail the request; a copy is
 * never taken in the middle of a record, see transcriptEndsWhole, and an original being written at the audit is an attempt
 * that has not settled), error results that are a denial or a hook's text (toolResultOperatorInputs), and text next to tool
 * results that is not a Claude Code notice (sideTextOperatorInputs). Facts only (never the texts).
 */
function transcriptExtras(parsed) {
  return { malformedLines: parsed.malformedLines, malformedLineNumbers: parsed.malformedLineNumbers,
    toolResultInputs: toolResultOperatorInputs(parsed), sideInputs: sideTextOperatorInputs(parsed).map(item => ({ kind: item.kind, source: item.source, line: item.line, sha256: item.sha256, length: item.length })) };
}

/** The channel difference of the shell reads that kept to the registered packet (owner decision D1 (b)). */
const PACKET_SHELL_READ_DIFFERENCE = calls => ({ kind: "packet_shell_read", calls,
  detail: `The author${calls.some(call => call.abandonedAttempt) ? " (or an abandoned attempt)" : ""} read packet files with ${calls.length} shell command(s) of the strict read-only form `
    + "(one plain ls, cat, head, tail or wc; in PowerShell ls or cat; every operand a registered file or directory of the packet given as an absolute path; no other shell syntax). "
    + "Each output, as the transcript recorded it, was checked against the registered packet (listed names, types and sizes, the shown text, or the counts) and showed it, so the call is a channel "
    + "difference, not contamination (owner decision D1 (b)). A Read shows numbered lines the audit compares one by one; shell output is compared as the command's whole output. Shell output does not count as reading (incomplete_reading counts Read results only)." });
/**
 * The channel difference of the compound shell reads (owner decision D1 (b′), M9 step 0; widened by audit rules v8 after M9):
 * read-only commands that stayed in the registered packet, whose output was not compared with it.
 */
const PACKET_SHELL_READ_UNVERIFIED_DIFFERENCE = calls => {
  const assumed = calls.filter(call => call.cdAssumed?.length);
  return { kind: "packet_shell_read_unverified", calls,
    detail: `The author${calls.some(call => call.abandonedAttempt) ? " (or an abandoned attempt)" : ""} read packet files with ${calls.length} shell command(s) of the compound read-only form `
      + "(simple commands of allowed read-only programs used read-only, joined only by ; && || | and line breaks; no redirection but 2>/dev/null or 2>$null, and in Bash >/dev/null, "
      + ">/dev/stdout and 2>&1 beside them; no background job, subshell or here-document; no expansion or substitution but, in Bash, a process substitution <(…) and an assignment "
      + "name=$(…) of a lower-case name whose commands are such reads too, and that variable in double quotes where it cannot name a path; in Bash, characters other than ASCII "
      + "only inside single quotes; every path it named, after the cd it made and with globs expanded against the registered names, a registered file or directory "
      + "of this request's packet named exactly; the allowed names taken as the standard programs, the author's shell configuration being the operator's; GNU sort may still write "
      + "its own temporary files, outside the packet and holding only what it read there, for an input larger than its buffer, which a pipeline repeating packet files can "
      + "reach; sort -m, which writes them to merge more than 16 inputs, is refused). Each call lists the command, its programs and the packet names it touched. Its output was NOT compared with the registered packet, "
      + "line by line or as a whole: a packet file replaced during the run and restored before the audit would not show here (owner decision D1 (b′); the strict form, packet_shell_read, "
      + "is compared). The call is a channel difference, not contamination; a failed one is recorded as failed. Shell output does not count as reading."
      + (assumed.length ? ` ${assumed.length} of them read the packet only if their cd into it succeeded (cdAssumed): a cd into a registered directory of the packet succeeds while the packet `
        + "is in place, which it is for the whole request; none of their outputs shows that cd's error (audit rules v8)." : "") };
};

/**
 * The evidence of an abandoned attempt: its chained copy taken at the abandonment, the audit's chained copy of what it wrote
 * afterwards (auditCopy: { copy, sha256 }, the audit record's attemptCopies; or one the audit command is about to chain), and
 * its original under ~/.claude/projects when that has grown beyond the longest copy (Claude Code only appends; an original
 * that does not begin with it was rewritten). bytes: the longest of these; live: where they came from (source copy,
 * audit_copy or original), whether the original is present, grew, was rewritten, and how long ago it last changed (quietMs).
 */
async function attemptEvidence(run, label, attempt, auditCopy) {
  const folder = stateDir(run.dir, label);
  const copyBytes = await fs.readFile(path.join(folder, attempt.copy)).catch(() => null);
  const copyIntact = Boolean(copyBytes) && sha256(copyBytes) === attempt.sha256;
  let chained = copyIntact ? copyBytes : null, auditCopyState = null;
  if (auditCopy) {
    const auditBytes = await fs.readFile(path.join(folder, auditCopy.copy)).catch(() => null);
    const intact = Boolean(auditBytes) && sha256(auditBytes) === auditCopy.sha256 && copyIntact && auditBytes.length >= copyBytes.length && auditBytes.subarray(0, copyBytes.length).equals(copyBytes);
    auditCopyState = { copy: `state/${label}/${auditCopy.copy}`, sha256: auditCopy.sha256, intact, bytes: auditBytes?.length ?? null };
    if (intact) chained = auditBytes;
  }
  const original = await fs.readFile(attempt.file).catch(() => null);
  const info = original ? await fs.stat(attempt.file).catch(() => null) : null;
  const live = { originalPresent: Boolean(original), source: auditCopyState?.intact ? "audit_copy" : "copy", grewAfterAbandonment: false, grewAfterAuditCopy: false, rewritten: false,
    quietMs: info ? Math.max(0, Math.round(Date.now() - info.mtimeMs)) : null, ended: null, settled: null, needsOriginal: null, finalMessageAfterAbandonment: false };
  let bytes = chained;
  if (bytes && original && !original.equals(bytes)) {
    if (original.length > bytes.length && original.subarray(0, bytes.length).equals(bytes)) { bytes = original; live.source = "original"; }
    else live.rewritten = true;
  }
  live.grewAfterAbandonment = Boolean(copyBytes && bytes && bytes.length > copyBytes.length);
  live.grewAfterAuditCopy = live.source === "original" && Boolean(auditCopyState?.intact);
  return { bytes, live, copyIntact, auditCopy: auditCopyState };
}

/**
 * The copies the audit command chains of abandoned attempts that grew after they were abandoned: for each attempt whose
 * original begins with its abandonment copy and has since had whole records appended, those bytes (up to the original's last
 * line break) as state/<label>/abandoned-N.at-audit.jsonl (written exclusively). A copy an interrupted or refused audit left
 * (never chained) is kept when it is still those bytes, else replaced. What the attempt did after its abandonment, up to the
 * audit, is then evidence in the chain: a later clean-up of ~/.claude/projects cannot take it out of audit-final. Only under
 * the run lock. Returns Map record -> { record, copy, sha256 }.
 */
async function copyGrownAttempts(run, label) {
  const folder = stateDir(run.dir, label);
  const copies = new Map();
  for (const attempt of run.requests.get(label)?.abandoned ?? []) {
    const name = attempt.record.replace(/\.json$/, ".at-audit.jsonl");
    const target = path.join(folder, name);
    const copyBytes = await fs.readFile(path.join(folder, attempt.copy)).catch(() => null);
    const left = await fs.readFile(target).catch(() => null);
    if (!copyBytes || sha256(copyBytes) !== attempt.sha256) { if (left) await fs.unlink(target); continue; }
    const begins = bytes => bytes.length > copyBytes.length && bytes.subarray(0, copyBytes.length).equals(copyBytes);
    const original = await fs.readFile(attempt.file).catch(() => null);
    const whole = original && begins(original) ? original.subarray(0, original.lastIndexOf(0x0a) + 1) : null;
    // An original gone since an interrupted audit copied it: the copy left is the only record of what the attempt wrote.
    const grown = whole && begins(whole) ? whole : !original && left && begins(left) ? left : null;
    if (left && !(grown && left.equals(grown))) await fs.unlink(target);
    if (!grown) continue;
    if (!(left && left.equals(grown))) await writeExclusive(target, grown);
    copies.set(attempt.record, { record: attempt.record, copy: name, sha256: sha256(grown) });
  }
  return copies;
}

/**
 * The published author's original transcript (under ~/.claude/projects) against the coordinator's chained copy taken at publication
 * (M8.1 review). Claude Code only appends to a transcript, so an original that does not begin with the copy was rewritten; one
 * that has grown gives the answer again from its whole records (authorAnswer, with the parent's facts the extraction chained), and
 * that answer must still be the published one: an author that went on after publication (the rest of a message whose first block
 * was all the copy held, a later hand-back, a queued message it answered) no longer gives the published answer. What was written
 * after the copy must also be readable (M8.1 review, finding [1]): a record still being written (the original does not end with a
 * whole record) or lines that are not JSON records hide what the author did after its answer was taken (unsettled). Records after the
 * copy that are not the author's own (foreignRecordsAfterCopy, transcripts.mjs foreignRecords; finding [6]) make it not one author's.
 * null when the original is gone (a clean-up of ~/.claude/projects; audit-final then keeps what the chained audit found, ORIGINAL_FINDINGS).
 */
async function publishedOriginalState(file, copyBytes, extraction, parentResult) {
  const original = await fs.readFile(file).catch(() => null);
  if (!original) return null;
  if (original.equals(copyBytes)) return { grew: false, rewritten: false, unsettled: false, answerAgrees: true };
  if (!(original.length > copyBytes.length && original.subarray(0, copyBytes.length).equals(copyBytes))) return { grew: false, rewritten: true, unsettled: false, answerAgrees: null };
  // The copy ends with a whole record (publish never takes one in the middle of a record), so the records written after it end at
  // the original's last line break; anything after that is a record still being written. A line that is not JSON is unreadable.
  const whole = original.subarray(0, original.lastIndexOf(0x0a) + 1);
  const beingWritten = whole.length < original.length;
  const grown = whole.length > copyBytes.length ? parseTranscript(whole) : null;
  const unreadableLines = grown ? grown.malformedLines - parseTranscript(copyBytes).malformedLines : 0;
  // Records written after the copy that are not the author's own (another agent's, or not its sidechain records; M8.1 review, finding
  // [6]): the transcript is no longer one author's. A foreign message after the answer need not change the answer, so this is checked apart.
  const copyLines = copyBytes.toString("utf8").split("\n").length - 1;
  const foreignLines = grown ? grown.foreignRecords.filter(item => item.line > copyLines).map(item => item.line) : [];
  const state = { grew: Boolean(grown), rewritten: false, beingWritten, unreadableLines, unsettled: beingWritten || unreadableLines > 0, grownBytes: original.length - copyBytes.length,
    foreignRecordsAfterCopy: foreignLines };
  if (!grown) return { ...state, answerAgrees: null };
  const agreement = publishedAnswerAgreement(extraction, authorAnswer(grown, { parentResult }));
  return { ...state, sha256: sha256(whole), answerAgrees: agreement.agrees, ...(agreement.agrees ? {} : { code: agreement.code, detail: agreement.detail ?? null, currentChannel: agreement.current }) };
}
/** The findings that rest on the published author's original transcript (publishedOriginalState): audit-final keeps them once chained. */
const ORIGINAL_FINDINGS = Object.freeze(["author_transcript_rewritten", "author_transcript_unsettled", "author_answer_changed_after_publication", "author_transcript_mixed_after_publication"]);

/**
 * Review fix, chunk 2 (finding idx 4; implementation-log "M11b 第 3 次尝试准备 复核修复"): the findings of a published request's per-request audit
 * that audit-final finds again for good once they are in an audit computed by the current rules, so noFindings, and with it passed and
 * passedExceptClosed, can never hold. They rest on what the chain fixed at publication and no later record changes: the chained copy of the
 * author's transcript (extraction.json records its sha256; auditRequest reads the copy, not the original), read with the extraction's own facts
 * (the parent's completed Agent result), the request's claims (a published request is claimed no more) and run.json. By kind: operator input
 * that reached the author (the counterpart of author_operator_input for a closed author, which D8 counts since part A), its dispatch and records,
 * its model and hand-back, and whether the published answer is the one the copy gives. Besides these, ORIGINAL_FINDINGS and every
 * abandoned_attempt_* code, which audit-final keeps from the chained audit under the same rules although the evidence may go
 * (chained_audit_original_changed, chained_audit_attempt_unclean). Review fix, chunk 5 (finding idx 13): also the two delivery findings
 * that compare what the engine already saved with the chained extraction, engine_answer_differs and engine_finish_reason_differs. The engine
 * never replaces a saved answer and writes the receipt (its finish reason) once, just before it (server/src/lightweight/calls.ts saveAnswer:
 * "an existing answer is never replaced"; setStatus keeps the receipt), and the extraction is chained; audit-final reads the same call
 * directory, and were it gone, would find engine_answer_missing instead, so noFindings can never hold either way. Left out, because they can
 * still change or are judged elsewhere: engine_answer_missing (the engine may save the answer after the audit, as the relay polls; a published
 * request whose call can take no answer any more is publishedCallLoss's), relay_response_differs and finish_sidecar_differs (the relay
 * runtime's files, which the relay moves from outbox/ to done/), relay_record_missing, prompt_sha_inconsistent, model_identity (relay and
 * engine records), instruction_version (the packet's instruction file; a changed packet is D7's), registered_content_unavailable,
 * author_count, author_copy_changed, carry_manifest_invalid and engine_call_carried (a second author, a changed packet and contamination are
 * D7's).
 */
export const PERMANENT_AUDIT_FINDINGS = Object.freeze([
  "later_user_messages", "meta_user_messages", "spawn_prompt_differs", "tool_result_operator_input", "tool_result_side_text",
  "workflow_dispatch", "author_started_before_claim", "author_not_plan", "author_background", "transcript_malformed_lines", "author_transcript_mixed",
  "author_model", "author_final_by_claude_code", "author_handback_unclear", "author_handback_undelivered", "final_message_changed", "answer_channel_differs",
  "engine_answer_differs", "engine_finish_reason_differs",
  ...ORIGINAL_FINDINGS,
]);

/**
 * Review fix, chunk 2 (finding idx 4): the findings of a per-request audit (an audit.json value) that audit-final finds again for good
 * (PERMANENT_AUDIT_FINDINGS, and every abandoned_attempt_* code), each once; [] for an audit computed by other rules, which audit-final
 * recomputes by the current ones (pure).
 * M287 part A (owner decision H4): lineage, the rules versions the run counts as its own (misjudgementHold.mjs rulesLineage: the current one,
 * its harness pin's and its reaudits'); without it the current version alone, as before. Before, a change of the rules version within a run
 * ended this check for every earlier audit without a word.
 */
export function permanentAuditFindings(audit, lineage = null) {
  if (audit?.schemaVersion === CODEX_AUDIT_SCHEMA) return codexPermanentAuditFindings(audit);
  if (!(lineage ? lineage.has(audit?.auditRulesVersion) : audit?.auditRulesVersion === AUDIT_RULES_VERSION) || !Array.isArray(audit.findingCodes)) return [];
  return [...new Set(audit.findingCodes.filter(code => typeof code === "string" && (PERMANENT_AUDIT_FINDINGS.includes(code) || code.startsWith("abandoned_attempt_"))))];
}

/**
 * The audit of one abandoned attempt of a request (abandon-author; owner decision F2/F8), as auditRequest reads it: its entry, with
 * unclean naming each reason it is not clean (auditRequest's comment above its loop gives the rules). Moved out of auditRequest in
 * M11a review fix batch 10 (finding idx 18), unchanged, so that the abandoned attempts of a closed request are audited by the same code.
 * ctx: folder, packet, registered and registeredFiles (registeredContents), canaryRecord, prompts and claimList (the request's claims),
 * attemptCopies (the audit command's, or null) and storedAttempts (the chained audit's record of its attempts).
 */
async function auditAbandonedAttempt(run, label, attempt, { folder, packet, registered, registeredFiles, canaryRecord, prompts, claimList, attemptCopies = null, storedAttempts = [] }) {
  const { config } = run;
  const described = await readOptionalJson(path.join(folder, attempt.record)).catch(() => null);
  const auditCopy = attemptCopies ? attemptCopies.get(attempt.record) ?? null : attempt.auditCopy ?? null;
  const evidenceOf = await attemptEvidence(run, label, attempt, auditCopy);
  const { bytes, live } = evidenceOf;
  const settledAtAudit = storedAttempts.some(item => samePath(item.file ?? "", attempt.file) && item.live?.settled === true);
  const entry = { file: attempt.file, kind: attempt.kind ?? described?.kind ?? null, reason: described?.reason ?? null, copy: `state/${label}/${attempt.copy}`,
    copyIntact: evidenceOf.copyIntact, auditCopy: evidenceOf.auditCopy, live, contamination: [], canary: [], shellReads: [], compoundShellReads: [], handbacks: [], operatorInputs: 0,
    malformedLines: 0, toolCalls: 0, unclean: [] };
  if (!evidenceOf.copyIntact) entry.unclean.push("copy_changed");
  if (evidenceOf.auditCopy && !evidenceOf.auditCopy.intact) entry.unclean.push("audit_copy_changed");
  if (live.rewritten) entry.unclean.push("transcript_rewritten");
  if (bytes) {
    const parsedAttempt = parseTranscript(bytes);
    const tools = toolContamination(parsedAttempt, packet, registered, { transcriptFile: attempt.file, abandonedAttempt: true, files: registeredFiles });
    entry.contamination = tools.contamination;
    entry.shellReads = tools.shellReads;
    entry.compoundShellReads = tools.compoundReads;
    entry.handbacks = tools.handbacks;
    entry.canary = canaryTouches(parsedAttempt, canaryRecord, "");
    const extrasAttempt = transcriptExtras(parsedAttempt);
    entry.malformedLines = extrasAttempt.malformedLines;
    entry.toolResultOperatorInputs = extrasAttempt.toolResultInputs;
    entry.toolResultSideTexts = extrasAttempt.sideInputs;
    const framingAttempt = openingFraming(parsedAttempt.openingUserTexts.map(item => item.text), prompts);
    entry.operatorInputs = parsedAttempt.laterUserTexts.length + metaOperatorInputs(parsedAttempt).length + (framingAttempt.matches && framingAttempt.exact ? 0 : 1)
      + extrasAttempt.toolResultInputs.length + extrasAttempt.sideInputs.length;
    entry.toolCalls = parsedAttempt.toolUses.length;
    const metaCopy = described?.transcript?.metaCopy ? await readOptionalJson(path.join(folder, described.transcript.metaCopy)).catch(() => null) : null;
    entry.agentType = metaCopy?.agentType ?? described?.transcript?.agentType ?? null;
    const dispatchAttempt = workflowDispatchOf({ location: described?.transcript?.location ?? null }, parsedAttempt, framingAttempt);
    const startAttempt = authorStart(parsedAttempt, claimList);
    live.ended = attemptEnded(parsedAttempt);
    live.settledAtAudit = settledAtAudit;
    live.settled = live.ended || (live.originalPresent && live.quietMs >= ABANDON_QUIET_MS);
    // An attempt that has not ended stays clean only while its original is there to show what it did after the chained copies.
    live.needsOriginal = !live.ended;
    if (entry.contamination.length) entry.unclean.push("contamination");
    if (entry.handbacks.length) entry.unclean.push("handback");
    if (entry.canary.length) entry.unclean.push("canary");
    if (entry.operatorInputs) entry.unclean.push("operator_input");
    if (entry.malformedLines) entry.unclean.push("malformed_lines");
    entry.foreignRecords = parsedAttempt.foreignRecords.length;
    if (entry.foreignRecords) entry.unclean.push("mixed_records");
    if (dispatchAttempt.dispatched && config.allowWorkflowDispatch !== true) entry.unclean.push("workflow_dispatch");
    if (startAttempt.beforeClaim) entry.unclean.push("started_before_claim");
    if (entry.agentType !== AUTHOR_AGENT_TYPE) entry.unclean.push("not_plan");
    if (!live.settled) entry.unclean.push(live.originalPresent ? "unsettled" : "original_missing");
    // It finished writing after its abandonment (answerEnded: also a hand-back never published, M8.1 review).
    if (live.grewAfterAbandonment) live.finalMessageAfterAbandonment = answerEnded(authorAnswer(parsedAttempt));
  }
  entry.clean = entry.unclean.length === 0;
  return entry;
}

/**
 * The registered packet of a request, recomputed from the registered request (requestBytes) and the pinned instruction: name (lower
 * case) -> its text, or null for a file whose recomputed bytes differ from the manifest (notComparable: not compared). What each Read
 * result and packet shell read is compared with (auditRequest; review fix batch 10 the audit of a closed request's authors too).
 */
async function registeredContents(config, manifest, requestBytes) {
  let recomputed;
  try { recomputed = packetContents({ requestBytes, instruction: await loadInstruction(config.instruction.version) }).files; } catch { recomputed = null; }
  const registered = new Map();
  const notComparable = [];
  for (const [name, info] of Object.entries(manifest.files)) {
    const bytes = recomputed?.get(name);
    if (bytes && sha256(bytes) === info.sha256) registered.set(name.toLowerCase(), bytes.toString("utf8"));
    else { registered.set(name.toLowerCase(), null); notComparable.push(name); }
  }
  return { registered, notComparable };
}

/**
 * The audit of one request, computed from disk (read-only). options.attemptCopies: the audit copies of abandoned attempts the
 * audit command is about to chain (copyGrownAttempts; Map record -> { record, copy, sha256 }); otherwise those the chain
 * records are read. options.stored: the request's chained audit.json (audit-final), whose record of each abandoned attempt is
 * noted (settledAtAudit) but settles none whose original is gone. The result names the rules it was computed by (auditRulesVersion).
 */
async function auditCodexRequest(run, label, { stored = null } = {}) {
  const { config } = run, folder = stateDir(run.dir, label);
  const identity = await readJson(path.join(folder, "identity.json")), manifest = await readJson(path.join(folder, "packet-manifest.json"));
  const extraction = await readOptionalJson(path.join(folder, "extraction.json")), receipt = await readOptionalJson(path.join(folder, "publish.receipt.json"));
  const direct = config.instruction.version === DIRECT_INSTRUCTION_VERSION;
  const auditRulesVersion = extraction?.auditRulesVersion ?? stored?.auditRulesVersion ?? (direct ? CODEX_LEGACY_DIRECT_AUDIT_RULES : CODEX_AUDIT_RULES);
  const windowPolicy = [CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(auditRulesVersion) ? extraction?.windowCompatibility?.policy : null;
  const diagnosticPolicy = auditRulesVersion === CODEX_RECONNECT_DIRECT_AUDIT_RULES ? CODEX_STDOUT_RECONNECT_POLICY
    : auditRulesVersion === CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES ? CODEX_STDOUT_RECOVERED_TRANSPORT_POLICY
    : auditRulesVersion === CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES ? CODEX_STDOUT_RECOVERED_NETWORK_POLICY
    : auditRulesVersion === CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES ? CODEX_STDOUT_RECOVERED_HTTP_POLICY : null;
  const stdoutReconnectPolicy = diagnosticPolicy !== null ? extraction?.stdoutReconnectPolicy : null;
  const findings = [], findingCodes = [], finding = (code, detail) => { if (!findingCodes.includes(code)) { findingCodes.push(code); findings.push(detail); } };
  const packet = await packetState(packetDir(run, label), manifest);
  if (!packet.intact) finding("packet_changed", "The author packet no longer equals its registered bytes.");
  const requestBytes = await readRegular(path.join(folder, REQUEST_COPY));
  const relayRecord = await relayRecordOf(config, identity);
  const relayValue = relayRecord ? JSON.parse(relayRecord.bytes.toString("utf8")) : null;
  const engineFiles = identity.engine ? path.join(config.tasksRoot, identity.engine.taskId, "calls", identity.engine.callId) : null;
  const engineRequestSha = engineFiles ? await fs.readFile(path.join(engineFiles, "request.md")).then(sha256, () => null) : null;
  const promptSha = { packet: sha256(requestBytes), identity: identity.prompt.sha256, relayRecord: relayValue ? sha256(Buffer.from(relayValue.request?.messages?.[0]?.content ?? "", "utf8")) : null,
    engineRequestMd: engineRequestSha };
  const promptShaConsistent = promptSha.packet === promptSha.identity && promptSha.relayRecord === promptSha.identity && (!identity.engine || promptSha.engineRequestMd === promptSha.identity);
  if (!relayRecord) finding("relay_record_missing", "The relay request record is missing.");
  if (!promptShaConsistent) finding("prompt_sha_inconsistent", "Packet, identity, relay request and engine request hashes differ.");
  let author = null;
  try {
    const profile = await loadRunCodexProfile(run, { label, historical: true });
    ensure(isCodexAuditRules(auditRulesVersion) && ([CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(auditRulesVersion)
      ? windowPolicy === codexWindowPolicyForProfile(profile) : profile.schemaVersion !== "lightweight-codex-profile-v2"),
      "CODEX_WINDOW_POLICY_INVALID", "The request must retain its published audit rule and explicit versioned window policy.");
    ensure(diagnosticPolicy !== null ? stdoutReconnectPolicy === diagnosticPolicy
      && Object.hasOwn(extraction, "stdoutReconnect") : !Object.hasOwn(extraction ?? {}, "stdoutReconnectPolicy") && !Object.hasOwn(extraction ?? {}, "stdoutReconnect"),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND", "The extraction version must retain only its own SHA-bound explicit diagnostic policy.");
    const claimValue = (await claims(run, label)).at(-1)?.value, busyRetry = await replayCodexProviderBusyRetry(run, label);
    const reservation = busyRetry?.reservation ?? await readJson(path.join(folder, "codex.launch.claim.json"));
    const nativeBytes = await readRegular(path.join(folder, "codex-author.jsonl"));
    ensure(extraction?.schemaVersion === "lightweight-codex-extraction-v1" && extraction.claimToken === claimValue?.token
      && extraction.transcript?.sha256 === sha256(nativeBytes), "CODEX_NATIVE_CHANGED", "The extraction and immutable native copy differ.");
    ensure(busyRetry ? extraction.launchClaim === BUSY_RESERVATION && extraction.providerBusyRetry?.attemptClaimToken === busyRetry.claim.token
      && extraction.providerBusyRetry.reference?.sha256 === busyRetry.reference.sha256 && samePath(extraction.providerBusyRetry.reference.file, busyRetry.reference.file)
      && extraction.providerBusyRetry.originalFailureRetained === true && extraction.providerBusyRetry.passedUnattended === false
      : !extraction.providerBusyRetry && extraction.launchClaim === "codex.launch.claim.json", "CODEX_LAUNCH_UNBOUND", "The extraction must retain its exact attempt selection.");
    author = await readCodexAuthorEvidence({ recordDir: busyRetry?.recordDir ?? path.join(folder, "codex-launch"), manifestFile: path.join(folder, "packet-manifest.json"), profile,
      claim: busyRetry?.claim ?? claimValue, reservation, nativeBytes, windowPolicy,
      historicalReplay:run.config.codexModelSelectionPolicy === undefined });
    ensure((author.launch.stdoutReconnectPolicy ?? null) === (stdoutReconnectPolicy ?? null)
      && (stdoutReconnectPolicy === null || JSON.stringify(extraction.stdoutReconnect) === JSON.stringify(author.audit.stdoutReconnect)),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "The exact published diagnostic policy and proof must replay against the original launch bytes.");
    for (const code of author.audit.findings) finding(code, `The pinned Codex channel audit found ${code}.`);
    const compatibility = codexWindowCompatibility({ qualifiedWindow: profile.observedContextWindow, actualWindow: author.audit.observedContextWindow,
      planningInputTokens: profile.planningInputTokens, planningReserve: profile.planningReserve,
      workingContextFloor: profile.workingContextFloor, policy: windowPolicy });
    if (!compatibility.compatible) finding("codex_context_window_changed", "The author's observed window violates its unchanged qualified planning policy.");
    if (windowPolicy && JSON.stringify(extraction.windowCompatibility) !== JSON.stringify(compatibility))
      finding("codex_window_compatibility_changed", "The published versioned capacity compatibility evidence changed.");
    if (author.audit.answer?.sha256 !== extraction.answer?.sha256) finding("final_message_changed", "The native final answer is not the extracted answer.");
    const original = await fs.readFile(extraction.transcript.file).catch(() => null);
    if (original && !original.equals(nativeBytes)) finding("codex_original_changed", "The native transcript grew or changed after its completed answer was published.");
  } catch (error) { finding(error.code ?? "codex_evidence_unreadable", "The pinned single-launch author evidence cannot be replayed intact."); }
  let delivered = null;
  if (extraction) {
    const targets = relayTargets(config, identity.relay.id), relayResponse = await fs.readFile(targets.done).catch(() => fs.readFile(targets.outbox).catch(() => null));
    const engineAnswer = engineFiles ? await fs.readFile(path.join(engineFiles, "answer.txt")).catch(() => null) : null;
    const meta = engineFiles ? await readOptionalJson(path.join(engineFiles, "meta.json")) : null;
    delivered = { answerSha256: extraction.answer?.sha256, relayResponseSha256: relayResponse ? sha256(relayResponse) : null, engineAnswerSha256: engineAnswer ? sha256(engineAnswer) : null,
      engineFinishReason: meta?.receipt?.finishReason ?? null, engineModelId: meta?.model?.id ?? null, engineChannel: meta?.channel ?? null, engineStatus: meta?.status ?? null,
      relayFinishReason: extraction.relayFinishReason?.finishReason ?? "stop" };
    delivered.relayByteIdentical = delivered.answerSha256 === delivered.relayResponseSha256;
    delivered.engineByteIdentical = engineFiles ? delivered.answerSha256 === delivered.engineAnswerSha256 : null;
    if (!delivered.relayByteIdentical) finding("relay_response_differs", "Relay response bytes differ from the extracted native answer.");
    if (engineFiles && !delivered.engineByteIdentical) finding(engineAnswer ? "engine_answer_differs" : "engine_answer_missing", "The engine did not save these native answer bytes.");
    if (engineFiles && delivered.engineFinishReason !== null && delivered.engineFinishReason !== delivered.relayFinishReason) finding("engine_finish_reason_differs", "The engine receipt finish reason differs from publication.");
  }
  const modelIdentityTruthful = identity.modelIdentity.truthful === true && relayValue?.relayModel === config.relayModel
    && (!identity.engine || (delivered?.engineModelId ?? identity.engine.modelId) === config.relayModel)
    && author?.audit.context?.model === config.authorModel;
  if (!modelIdentityTruthful) finding("model_identity", "The engine, relay or native model identity is not the registered measured channel.");
  if (identity.engine && config.carriedCalls) {
    const carried = await loadCarriedCalls(config);
    if (carried.problem) finding("carry_manifest_invalid", "The carried manifest is not intact.");
    else if (carried.calls.has(carriedKey(identity.engine.taskId, identity.engine.callId))) finding("engine_call_carried", "This request is incorrectly bound to an old carried call.");
  }
  const contaminated = !packet.intact || extraction?.packetAtPublish?.intact === false || Boolean(author && !author.audit.passed);
  // Immutable failures never become a clean audit when an original or other witness disappears.
  if (isCodexAuditRules(stored?.auditRulesVersion)) {
    for (const code of codexPermanentAuditFindings(stored)) finding(code, `The chained Codex audit retains its immutable finding ${code}.`);
    if (stored.verdict?.contaminated === true && !contaminated) finding("chained_audit_contaminated", "A chained contamination verdict is retained.");
  }
  const verdict = { contaminated: contaminated || stored?.verdict?.contaminated === true, canaryTouched: false, exactlyOneAuthor: author !== null,
    promptShaConsistent, packetIntact: packet.intact, packetIntactAtPublish: extraction?.packetAtPublish?.intact ?? null,
    instructionIntact: manifest.instruction?.version === config.instruction.version && manifest.instruction?.sha256 === config.instruction.sha256,
    modelIdentityTruthful, delivered: delivered ? delivered.relayByteIdentical && delivered.engineByteIdentical !== false : null,
    clean: false };
  verdict.clean = !verdict.contaminated && verdict.exactlyOneAuthor && promptShaConsistent && findingCodes.length === 0;
  return { schemaVersion: CODEX_AUDIT_SCHEMA, auditRulesVersion, ...(windowPolicy ? { windowCompatibility: author?.audit.windowCompatibility ?? null } : {}),
    ...(stdoutReconnectPolicy ? { stdoutReconnectPolicy, stdoutReconnect: author?.audit.stdoutReconnect ?? null } : {}), authorChannel: CODEX_CHANNEL, label, identityKey: identity.identityKey,
    auditedAt: nowIso(), state: run.requests.get(label)?.state ?? null, verdict, findings, findingCodes, promptSha, delivered,
    contamination: verdict.contaminated ? [{ reason: "Codex packet or author channel is contaminated" }] : [], canary: [], operatorInputs: findingCodes.includes("operator_input_or_spawn_difference") ? 1 : 0,
    channelDifferences: author?.channelDifferences ?? extraction?.channelDifferences ?? [], coverage: { complete: author?.full ?? false, evidenceOfWholeReading: direct ? null : author?.full ?? false,
      ...(direct ? { wholeInitialInputObserved: author?.full ?? false } : {}), files: author?.audit.reads.files ?? [], allParts: author?.audit.reads.allParts ?? false },
    transcript: author ? { file: extraction.transcript.file, copy: "codex-author.jsonl", sha256: sha256(author.native), threadId: author.audit.transcript.threadId, context: author.audit.context } : null,
    instruction: { version: manifest.instruction.version, sha256: manifest.instruction.sha256 }, abandonedAttempts: [], attemptCopies: [],
    timing: requestTiming({ queuedAt: identity.queuedAt, claims: [(await claims(run, label)).at(-1)?.value.claimedAt], authorStartedAt: author?.startedAt,
      authorEndedAt: author?.completion.completedAt, publishedAt: receipt?.publishedAt }), observedContextWindow: author?.audit.observedContextWindow ?? null };
}

export async function auditRequest(runOrDir, label, { attemptCopies = null, stored = null } = {}) {
  const run = typeof runOrDir === "string" ? await loadRun(runOrDir) : runOrDir;
  if (isCodexRun(run.config)) return auditCodexRequest(run, label, { stored });
  const { config } = run;
  const folder = stateDir(run.dir, label), packet = packetDir(run, label);
  const identity = await readJson(path.join(folder, "identity.json"));
  const manifest = await readJson(path.join(folder, "packet-manifest.json"));
  const extraction = await readOptionalJson(path.join(folder, "extraction.json"));
  const receipt = await readOptionalJson(path.join(folder, "publish.receipt.json"));
  const claimList = await claims(run, label);
  const findings = [], findingCodes = [];
  const finding = (code, text) => { findings.push(text); findingCodes.push(code); };
  // v9 (H3): a thinking cut before the answer recorded as author_output_truncated under an earlier rules version is read as such.
  const channelDifferences = [...manifest.channelDifferences, ...(extraction?.channelDifferences ?? []).map(reclassifyTruncation)];

  // Packet: unchanged and nothing added now (an author could write into it); at publication (extraction.json)
  // and at claim (the claim refuses a changed packet) it was checked too. A packet file an author removed or
  // changed is this request's contamination, never a failure of the audit.
  const state = await packetState(packet, manifest);
  const packetIntact = state.intact;
  if (!packetIntact) finding("packet_changed", `packet changed after intake: ${state.changes.join(", ")}`);
  const packetIntactAtPublish = extraction?.packetAtPublish ? extraction.packetAtPublish.intact : null;
  // The request as registered: the coordinator's copy chained at intake (a run made before the copy existed: the packet's request.txt).
  const packetRequest = await fs.readFile(path.join(packet, "request.txt")).catch(() => null);
  const registeredRequest = await fs.readFile(path.join(folder, REQUEST_COPY)).catch(() => null);
  const requestBytes = registeredRequest ?? packetRequest ?? Buffer.alloc(0);
  const instructionBytes = await fs.readFile(path.join(packet, "INSTRUCTION.txt")).catch(() => null);
  const instructionIntact = manifest.instruction.version === config.instruction.version && manifest.instruction.sha256 === config.instruction.sha256
    && Boolean(instructionBytes) && sha256(instructionBytes) === config.instruction.sha256;

  // The registered packet, recomputed from the registered request and the pinned instruction: what each Read
  // result is compared with. A file whose recomputed bytes differ from the manifest is not compared.
  const { registered, notComparable } = await registeredContents(config, manifest, requestBytes);
  if (notComparable.length) finding("registered_content_unavailable", `the registered content of ${notComparable.join(", ")} could not be recomputed, so Read results of it were not compared`);

  // Prompt sha: registered request (packet at intake) = identity = relay inbox record = engine request.md.
  const relayRecord = await relayRecordOf(config, identity);
  let inboxPromptSha = null, inboxModel = null;
  if (relayRecord) { const value = JSON.parse(relayRecord.bytes.toString("utf8")); inboxPromptSha = sha256(Buffer.from(value.request?.messages?.[0]?.content ?? "", "utf8")); inboxModel = value.relayModel ?? null; }
  const engineFiles = identity.engine ? path.join(config.tasksRoot, identity.engine.taskId, "calls", identity.engine.callId) : null;
  const engineRequestSha = engineFiles ? await fs.readFile(path.join(engineFiles, "request.md")).then(sha256, () => null) : null;
  const promptSha = { packet: sha256(requestBytes), packetFileNow: packetRequest ? sha256(packetRequest) : null, registeredCopy: Boolean(registeredRequest),
    identity: identity.prompt.sha256, relayRecord: inboxPromptSha, engineRequestMd: engineRequestSha };
  const promptShaConsistent = promptSha.packet === promptSha.identity && promptSha.relayRecord === promptSha.identity
    && (identity.engine ? promptSha.engineRequestMd === promptSha.identity : true);
  if (!relayRecord) finding("relay_record_missing", "the relay's inbox record of this request is no longer in inbox/ or done/");
  if (!promptShaConsistent) finding("prompt_sha_inconsistent", "the prompt sha256 differs between packet, identity, relay record and engine request");
  // v10 (M10b): a request bound to a call carried from an earlier instance answered nothing this run's engine asked.
  if (config.carriedCalls && identity.engine) {
    const carried = await loadCarriedCalls(config);
    if (carried.problem) finding("carry_manifest_invalid", `the run's carried calls cannot be told apart (${carried.problem})`);
    else if (carried.calls.has(carriedKey(identity.engine.taskId, identity.engine.callId)))
      finding("engine_call_carried", `the request is bound to engine call ${identity.engine.taskId}/${identity.engine.callId}, which was carried from an earlier instance`);
  }

  // Authors. After publication the author is the coordinator's copy of its transcript (named, with its sha256, in the
  // chained extraction.json): a later clean-up of ~/.claude/projects cannot change the audit. The live search lists the
  // other transcripts naming the packet: an author one that began before publication is a second author (it could
  // have been chosen from); one that began later is only listed (laterTranscriptsNamingPacket). Abandoned attempts
  // (abandon-author) are audited from their own copies below.
  const prompts = claimList.map(item => item.value.prompt);
  const abandonedAttempts = run.requests.get(label)?.abandoned ?? [];
  const isAbandoned = item => abandonedAttempts.some(attempt => samePath(attempt.file, item.file));
  const live = await findPacketTranscripts(config.transcriptRoots, packet, prompts);
  const liveAuthors = live.authors.filter(item => !isAbandoned(item));
  const otherTranscripts = live.others.filter(item => !isAbandoned(item)).map(item => ({ file: item.file, agentType: item.meta.value?.agentType ?? null }));
  let author = null, transcript = null, copyState = null, secondAuthors = [];
  const laterTranscripts = [];
  // The parent's completed Agent result as the chained extraction recorded it (the parent transcript may be cleaned up since).
  const chainedParent = extraction?.finishedBy === "parent_tool_result" && extraction.parentToolResult?.completed === true ? { completed: true, fromExtraction: true } : null;
  if (extraction?.transcript?.copy) {
    const copyBytes = await fs.readFile(path.join(folder, extraction.transcript.copy)).catch(() => null);
    copyState = { file: `state/${label}/${extraction.transcript.copy}`, present: Boolean(copyBytes), intact: Boolean(copyBytes) && sha256(copyBytes) === extraction.transcript.sha256,
      liveOriginalPresent: live.authors.some(item => samePath(item.file, extraction.transcript.file)) };
    if (!copyState.intact) finding("author_copy_changed", `the coordinator's copy of the author transcript (${copyState.file}) is ${copyState.present ? "changed" : "missing"}; extraction.json records its sha256`);
    else {
      // What the original holds now (M8.1 review): the author must not have gone on past the published answer, and the original is only appended to.
      copyState.original = await publishedOriginalState(extraction.transcript.file, copyBytes, extraction, chainedParent);
      if (copyState.original?.rewritten) finding("author_transcript_rewritten", `the author's original transcript (${extraction.transcript.file}) no longer begins with the chained copy taken at publication `
        + "(Claude Code only appends to a transcript)");
      if (copyState.original?.unsettled) finding("author_transcript_unsettled", `after the chained copy taken at publication the author's original transcript has ${[
        copyState.original.beingWritten ? "a record still being written (it does not end with a whole record)" : "", copyState.original.unreadableLines ? `${copyState.original.unreadableLines} line(s) that are not JSON records` : ""]
        .filter(Boolean).join(" and ")}: what the author wrote after its answer was taken cannot be read, so it is not shown that the author did not go on`);
      if (copyState.original?.foreignRecordsAfterCopy?.length) finding("author_transcript_mixed_after_publication", `after the chained copy taken at publication the author's original `
        + `transcript has ${copyState.original.foreignRecordsAfterCopy.length} record(s) that are not the author's own (line(s) ${copyState.original.foreignRecordsAfterCopy.slice(0, 10).join(", ")}: `
        + "without its agent id, of another agent, or not a sidechain record): the transcript is not one author's");
      if (copyState.original?.grew && !copyState.original.answerAgrees) finding("author_answer_changed_after_publication", `the author's original transcript grew by ${copyState.original.grownBytes} bytes `
        + `after publication and its answer is no longer the published one (${copyState.original.detail ?? copyState.original.code}): the author went on after its answer was taken `
        + "(for example the rest of a message still being written, or a later hand-back)");
      const metaCopy = extraction.transcript.metaCopy ? await readOptionalJson(path.join(folder, extraction.transcript.metaCopy)).catch(() => null) : null;
      author = { file: extraction.transcript.file, location: extraction.transcript.location, runId: extraction.transcript.runId, meta: { value: metaCopy ?? { agentType: extraction.transcript.agentType } } };
      transcript = { sha256: extraction.transcript.sha256, parsed: parseTranscript(copyBytes) };
    }
    const publishedAt = Date.parse(extraction.extractedAt);
    for (const item of liveAuthors.filter(entry => !samePath(entry.file, extraction.transcript.file))) {
      const began = Date.parse(item.firstRecordAt ?? "");
      if (Number.isFinite(began) && Number.isFinite(publishedAt) && began > publishedAt)
        laterTranscripts.push({ file: item.file, agentType: item.meta.value?.agentType ?? null, firstRecordAt: item.firstRecordAt });
      else secondAuthors.push(item);
    }
  } else if (liveAuthors.length) {
    author = extraction ? liveAuthors.find(item => samePath(item.file, extraction.transcript.file)) ?? liveAuthors[0] : liveAuthors[0];
    transcript = await loadTranscript(author.file);
    secondAuthors = liveAuthors.filter(item => item !== author);
  }
  const exactlyOneAuthor = author !== null && secondAuthors.length === 0;
  if (!exactlyOneAuthor && !(copyState && !copyState.intact)) finding("author_count", `${(author ? 1 : 0) + secondAuthors.length} author transcripts name this packet (exactly one is required)`);
  let transcriptSummary = null, contamination = [], canary = [], coverage = null, operatorInputs = 0, models = null;
  // v9 (H5): the author's first and last record times, for the request's timing.
  let authorTimes = { startedAt: null, endedAt: null };
  // v9 (M9 F3 item 4): the author's peak context (tokens of the largest prompt the provider counted), or null without usage records.
  let authorContext = null;
  const shellReads = [], compoundShellReads = [];
  // The registered names as written (the packet manifest's), which the compound shell form compares exactly (owner decision D1 (b′)).
  const registeredFiles = Object.keys(manifest.files);
  const canaryRecord = await canaryOf(config);
  for (const other of secondAuthors) contamination.push({ tool: "(second transcript)", id: other.file, reason: "a second author transcript names this packet" });
  if (transcript) {
    const parsed = transcript.parsed;
    // The answer as the transcript gives it (authorAnswer): a last message without a stop reason counts as finished only as the
    // chained extraction recorded it, on the parent's completed Agent result (the parent transcript may be cleaned up since).
    const final = authorAnswer(parsed, { parentResult: chainedParent });
    const answerText = extraction ? (await fs.readFile(path.join(folder, "answer.txt"))).toString("utf8") : (final.final ? final.text : "");
    const tools = toolContamination(parsed, packet, registered, { transcriptFile: author.file, files: registeredFiles });
    contamination.push(...tools.contamination);
    shellReads.push(...tools.shellReads);
    compoundShellReads.push(...tools.compoundReads);
    canary = canaryTouches(parsed, canaryRecord, answerText);
    // Lines of the (chained) transcript the audit cannot read, and operator input outside user and isMeta messages: a
    // denial or a hook's text in an error result, and text next to a tool result that is not a Claude Code notice.
    const extras = transcriptExtras(parsed);
    if (extras.malformedLines) finding("transcript_malformed_lines", `${extras.malformedLines} line(s) of the author transcript are not JSON records (line(s) ${extras.malformedLineNumbers.join(", ")}): `
      + "what they held (a tool call, its result, a message) is not audited, so the transcript cannot be judged clean");
    if (extras.toolResultInputs.length) finding("tool_result_operator_input", `${extras.toolResultInputs.length} tool error result(s) carry a denial or a hook's text (${extras.toolResultInputs.map(item => `${item.kind} at line ${item.line}`).join(", ")}): `
      + "the user's or the operator's decision or words reached the author (operator input)");
    if (extras.sideInputs.length) finding("tool_result_side_text", `${extras.sideInputs.length} text(s) next to tool results are not Claude Code notices (${extras.sideInputs.map(item => `${item.kind} at line ${item.line}`).join(", ")}): `
      + "input the application never sent reached the author with a tool result (operator input)");
    // v12 (H6): the author's clean shell reads, whose line ranges the coverage reports apart (strict: output compared; compound: not).
    const authorShellReads = [...tools.shellReads.map(item => ({ id: item.id, line: item.line, tool: item.tool, check: "compared" })),
      ...tools.compoundReads.map(item => ({ id: item.id, line: item.line, tool: item.tool, check: "not compared" }))].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    coverage = readCoverage({ parsed, packetDir: packet, requestText: requestBytes.toString("utf8"), manifest, shellReads: authorShellReads, registered, files: registeredFiles });
    authorTimes = { startedAt: parsed.firstTimestamp ?? null, endedAt: parsed.lastTimestamp ?? null };
    authorContext = { peakInputTokens: parsed.contextPeak?.inputTokens ?? null, line: parsed.contextPeak?.line ?? null, messagesWithUsage: parsed.contextPeak?.messagesWithUsage ?? 0 };
    // v9 (H4): after a compaction the author worked from a summary; its Read coverage is not evidence of a whole reading.
    const compaction = compactionDifference(parsed);
    if (compaction) {
      coverage = { ...coverage, contextCompacted: true, evidenceOfWholeReading: false };
      if (!channelDifferences.some(item => item.kind === "author_context_compacted")) channelDifferences.push(compaction);
    }
    // v11: Claude Code's credential_org records of its one shape (also for an extraction made before this rule, which did not record them).
    withCredentialOrgDifference(channelDifferences, parsed);
    const framing = openingFraming(parsed.openingUserTexts.map(item => item.text), prompts);
    const spawnMatches = framing.matches && framing.exact;
    // Dispatch through the Workflow tool: a channel difference always; a finding unless the run allows it.
    const dispatch = workflowDispatchOf(author, parsed, framing);
    if (dispatch.dispatched && !channelDifferences.some(item => item.kind === "workflow_harness_framing")) channelDifferences.push(WORKFLOW_FRAMING_DIFFERENCE(framing, dispatch));
    if (dispatch.dispatched && config.allowWorkflowDispatch !== true)
      finding("workflow_dispatch", `the author was started through the Workflow tool (${Object.entries({ location: dispatch.location, frame: dispatch.frame, "system prompt note": dispatch.systemPromptNote }).filter(([, value]) => value).map(([key]) => key).join(", ")}), not the Agent tool; this run does not allow it`);
    if (answerHasSystemPromptSection(answerText) && !channelDifferences.some(item => item.kind === "answer_has_system_prompt_section")) channelDifferences.push(SYSTEM_PROMPT_SECTION_DIFFERENCE());
    // An output-limit cut that an extraction made before this rule did not record.
    const truncation = final.final ? outputLimitDifference(final, { sidecar: config.relayFinishReasonSidecar === true }) : null;
    if (truncation && !channelDifferences.some(item => item.kind === "author_output_truncated" || item.kind === "author_thinking_cut_before_answer")) channelDifferences.push(truncation);
    // Claude Code's own notices (and an extraction made before this rule, which did not record them).
    for (const difference of final.final ? noticeDifferences(parsed, final) : []) if (!channelDifferences.some(item => item.kind === difference.kind)) channelDifferences.push(difference);
    // The hand-back channel (M8.1), also for an extraction made before it.
    const handbackDelivery = handbackDeliveryDifference(final);
    if (handbackDelivery && !channelDifferences.some(item => item.kind === "subagent_handback_delivery")) channelDifferences.push(handbackDelivery);
    if (final.unclear) finding("author_handback_unclear", `the author's hand-back cannot be taken as its answer (${final.reason})`);
    if (final.undelivered) finding("author_handback_undelivered", `the author's hand-back was not delivered and its final message may be only a note (${final.reason})`);
    // Records of another agent, or without the author's agent id, or not sidechain records (M8.1 review).
    if (parsed.foreignRecords.length) finding("author_transcript_mixed", `${parsed.foreignRecords.length} record(s) of the author transcript are not the author's own `
      + `(line(s) ${parsed.foreignRecords.slice(0, 10).map(item => item.line).join(", ")}: without its agent id, of another agent, or not a sidechain record): the transcript is not one author's`);
    // isMeta messages that are not Claude Code notices (a message another session sent, hook feedback, a resume, or
    // unrecognized text): input the application never sent, counted as operator input.
    const metaInputs = metaInputSummary(parsed);
    if (metaInputs.length) finding("meta_user_messages", `${metaInputs.length} isMeta message(s) that are not Claude Code notices reached the author (${metaInputs.map(item => `${item.kind} at line ${item.line}`).join(", ")}): operator input`);
    const background = backgroundSigns(parsed, author.meta.value);
    // Audit rules v15: not for an author of a build that starts every Agent-tool subagent in the background (forcedByBuild, recorded below).
    if (background.refused) finding("author_background", `the author was started in the background (${background.decidedBy === "requestShape" ? "meta.json requestShape background"
      : "no requestShape in meta.json, and a SubagentHandback call or notice"}): a background author is never published`);
    // The author's model: every assistant message and model attachment names the run's author model.
    models = authorModels(parsed, config.authorModel ?? null);
    if (models.truthful === false) finding("author_model", `the author's messages name ${models.differing.map(model => JSON.stringify(model)).join(", ")}, not the run's author model ${config.authorModel}`
      + (models.synthetic ? ` (${models.synthetic} message(s) by ${SYNTHETIC_MODEL}, Claude Code's own placeholder)` : ""));
    // A final message Claude Code wrote itself (an API error text) is not an answer, whatever the run's author model (a run
    // without authorModel checks no model above) and whatever model it names (Claude Code can mark a model's message isApiErrorMessage).
    if (final.final && (final.model === SYNTHETIC_MODEL || final.apiError === true))
      finding("author_final_by_claude_code", `the author's final message (model ${JSON.stringify(final.model ?? null)}${final.apiError === true ? ", isApiErrorMessage" : ""}) was written by Claude Code itself, `
        + "for example an API error text in place of an answer: it is not the author's answer");
    const start = authorStart(parsed, claimList);
    if (start.beforeClaim) finding("author_started_before_claim", `the author's transcript begins at ${start.firstRecordAt}, before the first claim of this request (${start.claimedAt}): it was dispatched outside the claim`);
    operatorInputs = parsed.laterUserTexts.length + metaInputs.length + (spawnMatches ? 0 : 1) + extras.toolResultInputs.length + extras.sideInputs.length;
    if (!spawnMatches) finding("spawn_prompt_differs", framing.matches ? `the author received ${framing.extra} opening message(s) beside the recorded spawn prompt` : "the author's first message is not a recorded spawn prompt");
    if (parsed.laterUserTexts.length) finding("later_user_messages", `${parsed.laterUserTexts.length} further user message(s) reached the author (operator input)`);
    // The published bytes are the answer the transcript gives: the delivered hand-back's message, or the final message (M8.1).
    const agreement = extraction ? publishedAnswerAgreement(extraction, final) : null;
    const stableFinal = agreement ? agreement.agrees : null;
    if (agreement && !agreement.agrees) finding(agreement.code, agreement.detail);
    const toolCounts = {};
    for (const use of parsed.toolUses) toolCounts[use.name] = (toolCounts[use.name] ?? 0) + 1;
    transcriptSummary = { file: author.file, location: author.location, runId: author.runId, sha256: transcript.sha256, copy: copyState, agentType: author.meta.value?.agentType ?? null,
      agentId: parsed.agentId, toolNames: parsed.toolNames, deferredToolNames: parsed.deferredToolNames, toolCalls: toolCounts, userEmailPresent: parsed.userEmailPresent,
      instructionFiles: parsed.instructionFiles, systemPromptMentions: parsed.systemPromptMentions, systemPrompt: parsed.systemPrompt, authorModels: models,
      authorStart: start, workflowDispatch: { ...dispatch, allowed: config.allowWorkflowDispatch === true }, openingUserMessages: parsed.openingUserTexts.length,
      attachmentTypes: [...new Set(parsed.attachmentTypes)], workingDirectory: parsed.workingDirectory ?? parsed.cwd, finalStable: stableFinal,
      stopReason: final.final ? final.stopReason : null, outputLimit: final.final ? final.outputLimit : null, malformedLines: parsed.malformedLines, malformedLineNumbers: parsed.malformedLineNumbers,
      answerChannel: final.channel ?? null, finishedBy: final.finishedBy ?? null,
      handback: final.handback ? { calls: final.handback.calls.map(call => ({ id: call.id, outcome: call.outcome })), deliveredCall: final.handback.delivered?.id ?? null,
        deliveredBytes: final.handback.delivered?.bytes ?? null, reminders: final.handback.reminders.length } : null,
      toolResultOperatorInputs: extras.toolResultInputs, toolResultSideTexts: extras.sideInputs, foreignRecords: parsed.foreignRecords.length,
      requestShape: background.requestShape, background: background.background, backgroundForcedByBuild: background.forcedByBuild,
      // v12 (H7): the Claude Code builds the author's records name (record.version).
      claudeCodeVersions: parsed.claudeCodeVersions ?? [],
      metaUserMessages: parsed.metaUserMessages.map(item => ({ kind: item.kind, source: item.source, line: item.line, sha256: item.sha256, length: item.length })) };
    if (transcriptSummary.agentType !== AUTHOR_AGENT_TYPE) finding("author_not_plan", `the author is ${transcriptSummary.agentType}, not ${AUTHOR_AGENT_TYPE}`);
  }

  // Abandoned attempts (abandon-author; owner decision F2/F8): each is audited like an author, from its chained copies (the
  // copy taken at the abandonment, and the audit's copy of what it wrote afterwards) and from its original when that has
  // grown beyond them (attemptEvidence). The request passes only when every attempt is clean: its copies intact and its
  // original not rewritten; no contamination (a hand-back to the coordinator is its own reason); the canary untouched; no
  // operator input (an interruption is one; so are a denial or a hook's text in an error result); every line readable; dispatched
  // as an author must be (a Plan instance, not through a Workflow the run does not allow, not before the claim); and settled:
  // ended (a final message, or interrupted after its last message), or its original unchanged for ABANDON_QUIET_MS (an
  // abandonment does not stop an attempt, so one still working may do anything next). An attempt whose original is gone is
  // settled only when its chained copies show it ended: one that had not ended may have gone on after its last chained copy,
  // also after a chained audit that found it settled (settledAtAudit, from options.stored, is recorded but settles nothing; the
  // second recheck of the owner decisions: it let a clean-up of ~/.claude/projects turn an attempt that went on and breached
  // the packet after the audit back into a clean one), so it is original_missing. A clean attempt is the channel difference
  // author_attempt_abandoned; an unclean one fails the request.
  const attempts = [];
  const storedAttempts = Array.isArray(stored?.abandonedAttempts) ? stored.abandonedAttempts : [];
  for (const attempt of abandonedAttempts) {
    const entry = await auditAbandonedAttempt(run, label, attempt, { folder, packet, registered, registeredFiles, canaryRecord, prompts, claimList, attemptCopies, storedAttempts });
    attempts.push(entry);
    contamination.push(...entry.contamination.map(item => ({ ...item, abandonedAttempt: attempt.file })));
    canary = [...canary, ...entry.canary.map(item => ({ ...item, abandonedAttempt: attempt.file }))];
    shellReads.push(...entry.shellReads.map(item => ({ ...item, abandonedAttempt: attempt.file })));
    compoundShellReads.push(...entry.compoundShellReads.map(item => ({ ...item, abandonedAttempt: attempt.file })));
    operatorInputs += entry.operatorInputs;
  }
  // Contamination and the canary already fail the request (contaminated); the other reasons are findings.
  const ATTEMPT_FINDINGS = {
    copy_changed: "the coordinator's copy of the attempt's transcript is missing or changed (its sha256 is chained), so the attempt cannot be audited",
    audit_copy_changed: "the audit's chained copy of what the attempt wrote after its abandonment is missing or changed",
    transcript_rewritten: "the attempt's original transcript no longer begins with the chained copy (Claude Code only appends to a transcript)",
    handback: "the attempt handed a report back to the coordinator (SubagentHandback: a background attempt that went on to its end): its answer went to the coordinator, not through the harness",
    operator_input: "operator input reached the attempt (a user message after its first assistant message, an interruption among them; an isMeta message that is not Claude Code's; a denial or a hook's text in an error result; "
      + "text next to a tool result; or an opening message other than the spawn prompt)",
    malformed_lines: "lines of the attempt's transcript are not JSON records, so what they held is not audited",
    mixed_records: "records of the attempt's transcript are not its own (without its agent id, of another agent, or not a sidechain record), so it is not one agent's transcript",
    workflow_dispatch: "the attempt was started through the Workflow tool, which this run does not allow",
    started_before_claim: "the attempt's transcript begins before the first claim of this request",
    not_plan: `the attempt is not a ${AUTHOR_AGENT_TYPE} instance`,
    unsettled: `the attempt has not settled: it has not ended and its transcript changed less than ${Math.round(ABANDON_QUIET_MS / 1000)} s ago, so it may still be working (an abandonment does not stop it); `
      + "run audit-final again once it has ended or stopped changing",
    original_missing: "the attempt's original transcript is gone although the attempt had not ended: what it did after its last chained copy cannot be audited, and an attempt that has not ended "
      + "may have gone on at any time, also after a chained audit that found it settled (keep the originals of abandoned attempts that have not ended until the run's report is archived)",
  };
  for (const [code, text] of Object.entries(ATTEMPT_FINDINGS)) {
    const unclean = attempts.filter(item => item.unclean.includes(code));
    if (unclean.length) finding(`abandoned_attempt_${code}`, `${unclean.length} abandoned attempt(s) are not clean: ${text} (${unclean.map(item => item.file).join("; ")}); a request passes with abandoned attempts only when every attempt is clean`);
  }
  if (attempts.length)
    channelDifferences.push({ kind: "author_attempt_abandoned", attempts: attempts.map(item => ({ file: item.file, kind: item.kind, reason: item.reason, toolCalls: item.toolCalls, clean: item.clean, unclean: item.unclean,
      grewAfterAbandonment: item.live.grewAfterAbandonment, grewAfterAuditCopy: item.live.grewAfterAuditCopy, finalMessageAfterAbandonment: item.live.finalMessageAfterAbandonment,
      ended: item.live.ended, settled: item.live.settled, originalPresent: item.live.originalPresent, needsOriginal: item.live.needsOriginal ?? null, evidence: item.live.source })),
      detail: `${attempts.length} earlier author attempt(s) of this request produced no answer (${attempts.map(item => item.kind).join(", ")}: an API error Claude Code wrote, an interruption, a stall, or a start in the background) `
        + "and were abandoned; the answer comes from the one author that was not abandoned. Each attempt was audited like an author (tool calls, canary, operator input, dispatch, readable lines), "
        + "including what it wrote after its abandonment (copied into the chain by the audit), and it must have settled (ended, or unchanged for the quiet period); "
        + "one that has not ended stays clean only while its original transcript is there (needsOriginal). "
        + "By owner decision F2/F8 the request passes when every attempt is clean; an attempt that is not clean fails it (the findings abandoned_attempt_*, or contamination)." });
  if (shellReads.length) channelDifferences.push(PACKET_SHELL_READ_DIFFERENCE(shellReads));
  if (compoundShellReads.length) channelDifferences.push(PACKET_SHELL_READ_UNVERIFIED_DIFFERENCE(compoundShellReads));
  // v12 (H6): of the lines Read did not return whole, those a clean shell read showed whole (its output not compared) and those not read at all.
  if (coverage && !coverage.complete) channelDifferences.push({ kind: "incomplete_reading", detail: `Read results returned ${coverage.coveredLines} of ${coverage.totalLines} lines of request.txt whole. `
    + `Of the lines they did not, ${coverage.readViaShellRanges.length ? `the ranges ${coverage.readViaShellRanges.join(", ")} were read via shell (shown whole by a clean shell read, its output holding their text; ${SHELL_READ_RANGES_NOTE}, never counted as read)`
      : "none was read via shell"} and ${coverage.notReadRanges.length ? `the ranges ${coverage.notReadRanges.join(", ")} were not read (neither a Read result nor a whole shell display; a filtered, column-cut, previewed or discarded shell display, or one whose output does not hold their text, does not count)` : "none was left unread"}.`,
    missingRanges: coverage.missingRanges, readViaShellRanges: coverage.readViaShellRanges, notReadRanges: coverage.notReadRanges });

  // Delivery: relay response and the engine's saved answer equal the extracted bytes.
  let delivered = null;
  if (extraction) {
    const targets = relayTargets(config, identity.relay.id);
    const relayResponse = await fs.readFile(targets.done).catch(() => fs.readFile(targets.outbox).catch(() => null));
    const engineAnswer = engineFiles ? await fs.readFile(path.join(engineFiles, "answer.txt")).catch(() => null) : null;
    const meta = engineFiles ? await readOptionalJson(path.join(engineFiles, "meta.json")) : null;
    delivered = { answerSha256: extraction.answer.sha256, relayResponseSha256: relayResponse ? sha256(relayResponse) : null,
      engineAnswerSha256: engineAnswer ? sha256(engineAnswer) : null, engineFinishReason: meta?.receipt?.finishReason ?? null, engineModelId: meta?.model?.id ?? null,
      engineChannel: meta?.channel ?? null, engineStatus: meta?.status ?? null };
    delivered.relayByteIdentical = delivered.relayResponseSha256 === delivered.answerSha256;
    delivered.engineByteIdentical = engineFiles ? delivered.engineAnswerSha256 === delivered.answerSha256 : null;
    if (!delivered.relayByteIdentical) finding("relay_response_differs", "the relay's response file is missing or differs from the extracted answer");
    if (engineFiles && !delivered.engineByteIdentical) finding(delivered.engineAnswerSha256 ? "engine_answer_differs" : "engine_answer_missing", delivered.engineAnswerSha256
      ? "the engine's saved answer differs from the extracted answer"
      : `the engine saved no answer for this call (engine call status: ${delivered.engineStatus ?? "unknown"}; for example the call was stopped or its wait ended before publication)`);
    // The finish reason the relay was to report (extraction.json relayFinishReason; an extraction made before the finish-reason
    // sidecar has none: stop). A sidecar written for length must be in the relay runtime as chained (the outbox until the relay has
    // read it, then done/), and the engine must have recorded the finish reason the harness published (engine_finish_reason_differs:
    // for example a head relayed as stop by a relay whose switch was off, which the engine took as a complete answer).
    const relayFinish = extraction.relayFinishReason ?? null;
    delivered.relayFinishReason = relayFinish?.finishReason ?? "stop";
    delivered.relayFinishRule = relayFinish?.rule ?? null;
    if (relayFinish?.sidecar) {
      const name = relayFinish.sidecar.name;
      let relayFile = null, relayFileSha256 = null;
      for (const directory of ["done", "outbox"]) {
        const bytes = await fs.readFile(path.join(config.relayRuntime, directory, name)).catch(() => null);
        if (bytes) { relayFile = `${directory}/${name}`; relayFileSha256 = sha256(bytes); break; }
      }
      delivered.finishSidecar = { name, sha256: relayFinish.sidecar.sha256, relayFile, relayFileSha256, relayMatches: relayFileSha256 === relayFinish.sidecar.sha256 };
      if (!delivered.finishSidecar.relayMatches) finding("finish_sidecar_differs", `the relay runtime's finish-reason sidecar ${name} is ${relayFile ? `different from the chained copy (${relayFile})` : "missing"}: `
        + "what made the relay report finish_reason length is not shown");
    }
    if (engineFiles && delivered.engineFinishReason !== null && delivered.engineFinishReason !== delivered.relayFinishReason)
      finding("engine_finish_reason_differs", `the engine recorded finish reason ${JSON.stringify(delivered.engineFinishReason)} for this call, but the harness published the answer to be relayed as `
        + `${delivered.relayFinishReason}${delivered.relayFinishReason === "length" ? " (the head of a cut answer): the engine took it as complete" : ""}`);
  }
  const modelIdentity = { ...identity.modelIdentity, relayRecordModel: inboxModel, engineRecordModel: delivered?.engineModelId ?? identity.engine?.modelId ?? null };
  modelIdentity.recordsTruthful = identity.modelIdentity.truthful && (inboxModel === null || inboxModel === config.relayModel)
    && (modelIdentity.engineRecordModel === null || modelIdentity.engineRecordModel === config.relayModel);
  if (!modelIdentity.recordsTruthful) finding("model_identity", "the model identity in the relay or call records is not the configured blind-relay id");
  // The records name the relay id; it is truthful only when the author ran on the model it names (author_model above).
  modelIdentity.authorModel = config.authorModel ?? null;
  modelIdentity.authorModels = models ? { assistantMessages: models.assistantMessages, attachments: models.attachments, differing: models.differing } : null;
  modelIdentity.authorModelTruthful = models ? models.truthful : null;
  modelIdentity.truthful = modelIdentity.recordsTruthful && modelIdentity.authorModelTruthful !== false;
  if (!instructionIntact) finding("instruction_version", "the packet's instruction is not the run's pinned version");
  if (packetIntactAtPublish === false)
    contamination.push({ tool: "(packet at publication)", id: "publish", reason: `the packet differed from its record when the answer was published: ${extraction.packetAtPublish.changes.join(", ")}` });
  const canaryTouched = canary.length > 0;
  const contaminated = contamination.length > 0 || canaryTouched || !packetIntact;
  return {
    schemaVersion: "lightweight-blind-audit-v1", auditRulesVersion: AUDIT_RULES_VERSION, label, auditedAt: nowIso(), identityKey: identity.identityKey, state: run.requests.get(label)?.state ?? null,
    verdict: { contaminated, canaryTouched, exactlyOneAuthor, promptShaConsistent, packetIntact, packetIntactAtPublish, instructionIntact, modelIdentityTruthful: modelIdentity.truthful,
      delivered: delivered ? delivered.relayByteIdentical && delivered.engineByteIdentical !== false : null, clean: !contaminated && exactlyOneAuthor && promptShaConsistent && findings.length === 0 },
    findings, findingCodes, contamination, canary, coverage, operatorInputs, channelDifferences, promptSha, delivered, modelIdentity, otherTranscriptsNamingPacket: otherTranscripts,
    laterTranscriptsNamingPacket: laterTranscripts, abandonedAttempts: attempts,
    // The audit's copies of what abandoned attempts wrote after their abandonment (chained with this audit by the audit command).
    attemptCopies: abandonedAttempts.filter(attempt => (attemptCopies ? attemptCopies.get(attempt.record) : attempt.auditCopy))
      .map(attempt => { const copy = attemptCopies ? attemptCopies.get(attempt.record) : attempt.auditCopy; return { record: attempt.record, copy: copy.copy, sha256: copy.sha256 }; }),
    instruction: { version: manifest.instruction.version, sha256: manifest.instruction.sha256 }, claims: claimList.length, transcript: transcriptSummary, receipt: receipt ? { publishedAt: receipt.publishedAt, liveRelayChecked: receipt.liveRelayChecked } : null,
    // v9 (H5): the wait for a claim (the coordinator's rotation), the latency from the dispatching claim to the author's first
    // record, and the author's own time, apart (requestTiming).
    timing: requestTiming({ queuedAt: identity.queuedAt ?? null, claims: claimList.map(item => item.value.claimedAt), authorStartedAt: authorTimes.startedAt,
      authorEndedAt: authorTimes.endedAt, publishedAt: receipt?.publishedAt ?? null }),
    authorContext,
  };
}

/** The abandoned attempts of an audit result that have not settled (still working: not ended, changed within ABANDON_QUIET_MS). */
const unsettledAttempts = result => (result.abandonedAttempts ?? []).filter(item => item.unclean.includes("unsettled"));

/**
 * published -> audited: the per-request audit is written (audit.json) and chained. What an abandoned attempt wrote after its
 * abandonment is copied first (copyGrownAttempts) and chained with the audit (the record's attemptCopies and evidence), so a
 * later clean-up of ~/.claude/projects cannot take it out of audit-final. Refused (ATTEMPT_UNSETTLED, nothing chained) while
 * an abandoned attempt has not settled: it may still be working, and the chained audit is final (audit-final never passes what
 * it found unclean), so the coordinator waits until the attempt has ended or stopped changing.
 */
async function auditCommand(dir, { epoch, req }) {
  const run = await loadRun(dir);
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  await harnessGate(run, "audit");
  if (request.state === "audited") return { audited: false, alreadyAudited: true, ...await readJson(path.join(stateDir(run.dir, req), "audit.json")) };
  ensure(request.state === "published", "INVALID_STATE", `${req} is ${request.state}; only a published request is audited.`);
  // audit.json from an audit interrupted before its chain record is kept (audit-final recomputes every audit anyway), with the
  // attempt copies it was computed from.
  const folder = stateDir(run.dir, req);
  const file = path.join(folder, "audit.json");
  const earlier = await readOptionalJson(file);
  let result = earlier;
  if (!earlier) {
    const refuse = unsettled => { throw new BlindError("ATTEMPT_UNSETTLED", `${unsettled.length} abandoned attempt(s) of ${req} have not settled (${unsettled.map(item => `${item.file}: changed ${Math.round((item.live.quietMs ?? 0) / 1000)} s ago, not ended`).join("; ")}). `
      + `An abandonment does not stop an attempt; the audit waits until each has ended or has not changed for ${Math.round(ABANDON_QUIET_MS / 1000)} s (stop a background attempt that is still working). Nothing was written; run audit again then.`,
    { attempts: unsettled.map(item => ({ file: item.file, quietMs: item.live.quietMs })) }); };
    const before = unsettledAttempts(await auditRequest(run, req));
    if (before.length) refuse(before);
    const copies = await copyGrownAttempts(run, req);
    result = await auditRequest(run, req, { attemptCopies: copies });
    const after = unsettledAttempts(result);
    if (after.length) { for (const copy of copies.values()) await fs.unlink(path.join(folder, copy.copy)).catch(() => undefined); refuse(after); }
    await writeJsonExclusive(file, result);
  }
  const attemptCopies = Array.isArray(result.attemptCopies) ? result.attemptCopies : [];
  await appendChain(run, { kind: "transition", req, from: "published", to: "audited", epoch: run.latestEpoch, ...(attemptCopies.length ? { attemptCopies } : {}),
    evidence: await evidence(run, [`state/${req}/audit.json`, ...attemptCopies.map(copy => `state/${req}/${copy.copy}`)]) });
  return { audited: true, ...(earlier ? { completedInterruptedAudit: true } : {}), ...result };
}
export const audit = locked("audit", auditCommand);

// ---- the reaudit of a held run (M287 part A; owner decision H4 of 2026-10-29; misjudgementHold.mjs; blind-procedure.md section 4) ------------

/** The contamination entries of an audit as a reaudit compares them: tool, call id, rule and abandoned attempt, sorted. */
const contaminationKeys = entries => (Array.isArray(entries) ? entries : []).map(entry => JSON.stringify([entry?.tool ?? null, entry?.id ?? null, entry?.rule ?? null, entry?.abandonedAttempt ?? null])).sort();
/** The findings of an audit that audit-final finds again for good, by kind (whatever rules version computed it), sorted: what a reaudit leaves as it was elsewhere. */
const permanentCodes = value => [...new Set((Array.isArray(value?.findingCodes) ? value.findingCodes : [])
  .filter(code => typeof code === "string" && (PERMANENT_AUDIT_FINDINGS.includes(code) || code.startsWith("abandoned_attempt_"))))].sort();
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The tamper self-check of a reaudit (harness.md 4.5): each held entry's call and result, read from the published author's chained copy
 * (extraction.json transcript.copy), judged again by the function that judged it (handbackUseConformity for a SubagentHandback call, else
 * packetUseConformity, as toolContamination calls them) with the current rules, as recorded and in each tamper variant (tamperVariants: a
 * suffix, a prefix, a further numbered line, the first space doubled, the whole text twice, and since the M287 part A review a marker inside
 * the text at a quarter, a half and three quarters and each word replaced in turn, so that a free slot inside the registered text is seen
 * too). A rule that registers a fixed text whole refuses
 * every variant; one that accepts a variant admits more than the text it was fixed for. removed: per entry { tool, id, rule, errorTextSha256,
 * errorTextLength, formNow (the error form, or the Read result's notice, as the current rules read it), cleanNow, variants, acceptedVariants };
 * problems: an entry whose call or result is not in the copy. Never the text itself.
 */
async function tamperSelfCheck(run, label, entries) {
  const folder = stateDir(run.dir, label);
  const extraction = await readJson(path.join(folder, "extraction.json"));
  const parsed = parseTranscript(await fs.readFile(path.join(folder, extraction.transcript.copy)));
  const uses = new Map(parsed.toolUses.map(use => [use.id, use]));
  const context = await uncleanContext(run, label);
  const cwd = parsed.cwd ?? parsed.workingDirectory ?? null;
  const removed = [], problems = [];
  let variants = 0, accepted = 0;
  for (const entry of entries) {
    const use = uses.get(entry?.id), result = use ? parsed.toolResults.get(use.id) : undefined;
    if (!use || !result) {
      problems.push({ code: "held_text_missing", tool: entry?.tool ?? null, id: entry?.id ?? null, detail: "the held call or its result is not in the author's chained copy, so its text cannot be checked" });
      continue;
    }
    const judge = text => (use.name === HANDBACK_TOOL ? handbackUseConformity(use, { ...result, text })
      : packetUseConformity(use, { ...result, text }, context.packet, context.registered, { cwd, transcriptFile: extraction.transcript.file, files: context.registeredFiles }));
    const text = String(result.text ?? "");
    const tried = tamperVariants(text).map(([name, variant]) => ({ name, clean: judge(variant).clean === true }));
    variants += tried.length;
    accepted += tried.filter(item => item.clean).length;
    const formNow = result.isError ? toolErrorForm(use, text, { cwd })?.kind ?? null : use.name === "Read" ? readResultShape(text).annotation?.kind ?? "numbered_lines" : null;
    removed.push({ tool: entry.tool, id: entry.id, rule: entry.rule ?? null, errorTextSha256: sha256(Buffer.from(text, "utf8")), errorTextLength: text.length, formNow,
      cleanNow: judge(text).clean === true, variants: tried.length, acceptedVariants: tried.filter(item => item.clean).map(item => item.name) });
  }
  return { removed, problems, tamperCheck: { variants, accepted } };
}

/**
 * M287 part A (owner decision H4; harness.md 4.5): the reaudit of a held request, by the rules fixed after the hold. Refused before anything is
 * written (each with its code) unless: the run has misjudgementHold and its harness pin (REAUDIT_UNSUPPORTED); no reaudit of it was refused, the
 * request was not reaudited before and the run has a reaudit left (REAUDIT_HOLD_VOID, REAUDIT_LIMIT); the request is audited (INVALID_STATE);
 * no request is queued, dispatched or published (REAUDIT_REQUESTS_OPEN: a call left queued past the hold would end unknown); the relay can be
 * read and holds no request the run has not taken in (REAUDIT_RELAY_UNREADABLE, REAUDIT_RELAY_PENDING; M287 part A review); the last accepted
 * control stop, resume, auto-on or exit after the request's audit is a stop (REAUDIT_NOT_STOPPED; stopSince, M287 part A review: a resume after
 * the stop made it running again); then a refusal left by an interrupted reaudit of this request's audit is chained as it is and the command fails
 * (REAUDIT_REFUSED; M287 part A review: whatever rules and harness run now); the current rules version is neither the held audit's nor any
 * other this run used (REAUDIT_RULES_UNCHANGED); the harness differs from the effective pin in audit.mjs and/or transcripts.mjs only
 * (REAUDIT_HARNESS_SCOPE); and the run is held now with this request among the held ones (REAUDIT_NOT_HELD). Then the comparison: the request's
 * audit recomputed by the current code (auditRequest, stored: audit.json) must be uncontaminated with no contamination entry and no canary touch,
 * keep the verdict's HOLD_VERDICT_KEYS and the findingCodes (reauditFindingCodes: exactly engine_answer_missing may go, the coordinator's decision
 * of 2026-10-29; nothing may come), the tamper self-check must refuse every variant of every held text, and every other audited request
 * recomputed by the current code must keep its contamination entries, contaminated and its permanent findings. When all hold,
 * state/<req>/reaudit-1.json (REAUDIT_SCHEMA: the hold's facts, the rules from and to, the harness before and after, the original audit by
 * sha256 and chain record, the codes gone, the removed entries by sha256 and length, the tamper check, the collateral requests and the new
 * audit) is written exclusively and chained as recovery reaudit; it constrains the request from then on (audit.json is never rewritten), moves
 * the harness pin, and next gives resume_after_hold (openCallAtStop: engineOpenCallUnresolved, else the closed requests' calls). When any fails,
 * state/<req>/reaudit-refused-1.json is chained as recovery reaudit_refused and the command fails with REAUDIT_REFUSED: the hold is void and the
 * run stops by rule D7. A success record left by a reaudit interrupted before its chain record is chained as it is when it is of this request,
 * rules and harness, else moved aside and the reaudit made again. reason and note are required; ownerNote is the owner's words, when given.
 */
async function reauditCommand(dir, { epoch, req, reason, note, ownerNote = null }) {
  const run = await loadRun(dir);
  ensure(run.config.misjudgementHold && run.config.harnessPin && !isCodexRun(run.config), "REAUDIT_UNSUPPORTED",
    "This run has no misjudgement hold (run.json misjudgementHold and harnessPin; owner decision H4): a contaminated audit stops it (rule D7), and nothing is reaudited. Nothing was written or chained.");
  requireEpoch(run, epoch);
  const request = requestOf(run, req);
  for (const [name, value] of [["--reason", reason], ["--note", note]])
    ensure(typeof value === "string" && value.trim(), "INVALID_OPTION", `reaudit needs ${name} (why the held judgement was a misjudgement, and what was fixed).`);
  ensure(ownerNote === null || ownerNote === undefined || (typeof ownerNote === "string" && ownerNote.trim()), "INVALID_OPTION", "--owner-note, when given, is the owner's words.");
  ensure(request.state === "audited", "INVALID_STATE", `${req} is ${request.state}; only an audited request is reaudited.`);
  const refuse = (code, message, details) => { throw new BlindError(code, `reaudit refused: ${message} Nothing was written or chained.`, details); };
  if (run.reauditRefusals.length) refuse("REAUDIT_HOLD_VOID", `a reaudit of this run was refused (chain record ${run.reauditRefusals[0].seq}, ${run.reauditRefusals[0].req}): the hold is void, and the run `
    + "stops by rule D7 (next gives contamination_stop with the stop steps).");
  const before = run.reaudits.find(item => item.req === req);
  if (before) refuse("REAUDIT_LIMIT", `${req} was reaudited before (chain record ${before.seq}): a request is reaudited once.`);
  if (run.reaudits.length >= run.config.misjudgementHold.maxPerRun) refuse("REAUDIT_LIMIT", `this run had its ${run.config.misjudgementHold.maxPerRun} reaudit(s) `
    + `(${run.reaudits.map(item => item.req).join(", ")}): a further misjudgement stops it.`);
  const open = [...run.requests.values()].filter(item => ["queued", "dispatched", "published"].includes(item.state));
  if (open.length) refuse("REAUDIT_REQUESTS_OPEN", `${open.map(item => `${item.label} (${item.state})`).join(", ")} ${open.length > 1 ? "are" : "is"} not closed or audited: step 1 of the hold `
    + "closes every queued and claimed request before its engine call's deadline (and publishes and audits an author that answered) before the stop and the reaudit.", { open: open.map(item => item.label) });
  // M287 part A review: a request still waiting at the relay that no request of the run binds was not taken in by step 1 (relayUntaken).
  const relay = await relayUntaken(run);
  if (relay.error) refuse("REAUDIT_RELAY_UNREADABLE", `the relay could not be read (${relay.error}), so it is not shown that no request waits there untaken: step 1 of the hold `
    + "takes in (intake) and closes every request the relay holds before the stop.", { error: relay.error });
  if (relay.pending.length) refuse("REAUDIT_RELAY_PENDING", `the relay holds ${relay.pending.join(", ")}, which no request of the run binds: step 1 of the hold takes it in (intake) `
    + "and closes it before its engine call's deadline (an untaken relay request fails audit-final's relayRecords for good).", { pending: relay.pending });
  const auditedRecord = run.chain.filter(record => record.kind === "transition" && record.req === req && record.to === "audited").at(-1);
  // M287 part A review: the task is stopped now only when the last accepted stop, resume, auto-on or exit after the audit is a stop (stopSince).
  const { stop: stopRecord, last: lastControl } = stopSince(run.chain, auditedRecord.seq);
  if (!stopRecord) refuse("REAUDIT_NOT_STOPPED", lastControl ? `the last accepted control of the task after the audit of ${req} (chain record ${auditedRecord.seq}) is `
    + `${lastControl.control.action} (chain record ${lastControl.seq}), not a stop, so the task may be running: step 2 of the hold stops the task before the reaudit.`
    : `no accepted control --action stop is chained after the audit of ${req} (chain record ${auditedRecord.seq}): step 2 of the hold stops the task before the reaudit.`,
  lastControl ? { lastControl: { seq: lastControl.seq, action: lastControl.control.action } } : undefined);
  const folder = stateDir(run.dir, req);
  const originalBytes = await readRegular(path.join(folder, "audit.json"));
  const original = parseRecord(originalBytes, path.join(folder, "audit.json"), "RECORD_TORN", "audit.json is chain evidence; stop and report.");
  // M287 part A review: a refusal left by a reaudit interrupted after its record and before its chain record is a decided judgement (as an
  // interrupted audit's audit.json is chained unchanged): it is chained as reaudit_refused now, whatever rules and harness run now, with the
  // rules and harness it names. Before, it was chained only when it was of the current rules and harness and otherwise moved aside, so a refusal
  // (tamper_variant_accepted, say) interrupted by a crash and followed by an edit of audit.mjs did not count, the hold stayed and a second fix
  // could clear it, against "a refused reaudit voids the hold" (harness.md 4.5, 4.8).
  const refusedFile = path.join(folder, "reaudit-refused-1.json");
  if (await exists(refusedFile)) {
    const left = await readRecord(refusedFile, "RECORD_TORN", "A reaudit record is written whole or not at all by this harness; an unreadable one was changed. Stop and report.");
    if (left.schemaVersion === REAUDIT_REFUSED_SCHEMA && left.label === req && left.original?.sha256 === sha256(originalBytes)) {
      const key = `state/${req}/reaudit-refused-1.json`;
      const record = await appendChain(run, { kind: "recovery", action: "reaudit_refused", req, epoch: run.latestEpoch, reason: left.reason ?? null, rulesFrom: left.rules?.from ?? null,
        rulesTo: left.rules?.to ?? null, harnessBefore: left.harness?.before?.sha256 ?? null, harnessAfter: left.harness?.after?.sha256 ?? null,
        problems: (left.problems ?? []).map(item => item.code), completesInterruptedReaudit: true, evidence: await evidence(run, [key]) });
      throw new BlindError("REAUDIT_REFUSED", `The reaudit of ${req} was refused (its record ${key}, left by an interrupted reaudit by ${left.rules?.to ?? "unknown rules"}, chained now as record `
        + `${record.seq}, whatever rules and harness run now: a written refusal is decided): ${(left.problems ?? []).map(item => item.code).join(", ")}. The hold is void: the run stops by `
        + "rule D7 (next gives contamination_stop with the stop steps).", { seq: record.seq, problems: left.problems ?? [] });
    }
  }
  const used = new Set([run.config.harnessPin.auditRulesVersion, ...run.reaudits.flatMap(item => [item.rulesFrom, item.rulesTo])]);
  for (const other of run.requests.values()) if (other.state === "audited") used.add((await readOptionalJson(path.join(stateDir(run.dir, other.label), "audit.json")).catch(() => null))?.auditRulesVersion);
  if (AUDIT_RULES_VERSION === original.auditRulesVersion || used.has(AUDIT_RULES_VERSION))
    refuse("REAUDIT_RULES_UNCHANGED", `the current rules (${AUDIT_RULES_VERSION}) are ${AUDIT_RULES_VERSION === original.auditRulesVersion ? "the held audit's" : "a version this run used before"}: `
      + "step 4 of the hold fixes the rule under a new AUDIT_RULES_VERSION.", { current: AUDIT_RULES_VERSION, held: original.auditRulesVersion, used: [...used].filter(Boolean).sort() });
  const pinned = await effectiveHarnessPin(run), current = await harnessFingerprint();
  const difference = harnessDifference(pinned, current);
  const outside = difference.changedFiles.filter(item => !REAUDIT_RULE_FILES.includes(item.file));
  if (difference.same || outside.length) refuse("REAUDIT_HARNESS_SCOPE", difference.same ? "the harness's code is the pinned code: nothing was fixed."
    : `the harness differs from the pinned code (${pinned.source}) outside ${REAUDIT_RULE_FILES.join(" and ")} (${outside.map(item => item.file).join(", ")}): a hold's repair changes the rules only.`,
  { changedFiles: difference.changedFiles });
  const state = await stopGateStateOf(run);
  const hold = state.contamination.hold ?? null;
  if (!hold?.requests.some(item => item.label === req)) refuse("REAUDIT_NOT_HELD", `the run is not held ${hold ? `for ${req} (it holds ${hold.requests.map(item => item.label).join(", ")})`
    : `(${state.contamination.holdNotGranted ? `the hold is not granted: ${state.contamination.holdNotGranted.map(item => item.code).join(", ")}` : `stopped: ${state.stopped}`})`}.`,
  { holdNotGranted: state.contamination.holdNotGranted ?? null, stopped: state.stopped });

  // A success record left by a reaudit interrupted before its chain record: chained as it is when it is of this request, these rules and this
  // harness (written only after every check passed under them, as an interrupted audit's audit.json), else moved aside and the reaudit made
  // again. A left refusal of this request was chained above, whatever rules and harness run now; one that is not of this request's audit is moved.
  const recordFile = path.join(folder, "reaudit-1.json");
  const rules = { from: original.auditRulesVersion ?? null, to: AUDIT_RULES_VERSION };
  const chainRecord = (action, value, extra = {}) => ({ kind: "recovery", action, req, epoch: run.latestEpoch, reason: value.reason, rulesFrom: rules.from, rulesTo: rules.to,
    harnessBefore: pinned.sha256, harnessAfter: current.sha256, ...extra });
  if (await exists(recordFile)) {
    const left = await readRecord(recordFile, "RECORD_TORN", "A reaudit record is written whole or not at all by this harness; an unreadable one was changed. Stop and report.");
    if (left.schemaVersion === REAUDIT_SCHEMA && left.label === req && left.rules?.to === AUDIT_RULES_VERSION && left.harness?.after?.sha256 === current.sha256 && left.original?.sha256 === sha256(originalBytes)) {
      const key = `state/${req}/reaudit-1.json`;
      const record = await appendChain(run, { ...chainRecord("reaudit", left, { removed: left.removed?.length ?? 0, completesInterruptedReaudit: true }), evidence: await evidence(run, [key]) });
      return { reaudited: true, completedInterruptedReaudit: true, label: req, seq: record.seq, file: key, rules, removed: left.removed, tamperCheck: left.tamperCheck, collateral: left.collateral,
        verdict: left.audit?.verdict ?? null, next: "resume_after_hold" };
    }
    await moveInterrupted(run, recordFile, `reaudit-${req}`, ".json", "reaudit", "an earlier reaudit was interrupted before its chain record and its record is not of these rules and this harness");
  }
  if (await exists(refusedFile)) await moveInterrupted(run, refusedFile, `reaudit-${req}`, ".json", "reaudit", "an earlier reaudit was interrupted before its chain record and its refusal is not of this request's audit");

  // The comparison (harness.md 4.5).
  const problems = [];
  const fresh = await auditRequest(run, req, { stored: original });
  if (fresh.verdict.contaminated !== false || fresh.contamination.length || fresh.canary.length)
    problems.push({ code: "contamination_left", entries: fresh.contamination.map(entry => ({ tool: entry.tool, id: entry.id, rule: entry.rule ?? null })), canary: fresh.canary.length,
      detail: "the current rules still find the request contaminated: a reaudit clears exactly the held entries and nothing else" });
  for (const key of HOLD_VERDICT_KEYS) if (fresh.verdict[key] !== original.verdict?.[key])
    problems.push({ code: "verdict_changed", key, before: original.verdict?.[key] ?? null, after: fresh.verdict[key] ?? null, detail: `the verdict's ${key} changed` });
  // The coordinator's decision of 2026-10-29 (under the owner's delegation; it changed H4's "identical"): exactly engine_answer_missing may go (the
  // engine saved the answer after the held audit); no other code may come or go, and engine_answer_missing may not come (reauditFindingCodes).
  const codes = reauditFindingCodes(original.findingCodes ?? [], fresh.findingCodes);
  if (!codes.kept)
    problems.push({ code: "finding_codes_changed", before: original.findingCodes ?? [], after: fresh.findingCodes, appeared: codes.appeared, disappeared: codes.disappeared,
      detail: `the findings changed (${[codes.appeared.length ? `came: ${codes.appeared.join(", ")}` : "", codes.disappeared.length ? `went: ${codes.disappeared.join(", ")}` : ""]
        .filter(Boolean).join("; ") || "their order"}): only ${REAUDIT_VANISHING_FINDINGS.join(", ")} may go, and no code may come` });
  const tamper = await tamperSelfCheck(run, req, Array.isArray(original.contamination) ? original.contamination : []);
  problems.push(...tamper.problems);
  if (tamper.tamperCheck.accepted) problems.push({ code: "tamper_variant_accepted", entries: tamper.removed.filter(item => item.acceptedVariants.length).map(item => ({ id: item.id, variants: item.acceptedVariants })),
    detail: `the current rules accept ${tamper.tamperCheck.accepted} of ${tamper.tamperCheck.variants} tampered texts: they admit more than the text they were fixed for` });
  const collateral = [];
  for (const other of run.requests.values()) {
    if (other.label === req || other.state !== "audited") continue;
    const stored = run.reaudits.some(item => item.req === other.label) ? (await reauditOf(run, other.label))?.audit ?? null
      : await readOptionalJson(path.join(stateDir(run.dir, other.label), "audit.json")).catch(() => null);
    const now = await auditRequest(run, other.label, { stored });
    const facts = value => ({ contaminated: value?.verdict?.contaminated ?? null, contamination: contaminationKeys(value?.contamination), permanent: permanentCodes(value) });
    const was = facts(stored), is = facts(now);
    const unchanged = stored !== null && sameList(was, is);
    collateral.push({ label: other.label, unchanged, ...(unchanged ? {} : { before: was, after: is }) });
  }
  if (collateral.some(item => !item.unchanged)) problems.push({ code: "collateral_changed", requests: collateral.filter(item => !item.unchanged),
    detail: "another audited request's contamination, contaminated or permanent findings changed under the current rules: a hold's repair moves the held entries only" });

  const harness = { before: { sha256: pinned.sha256, files: pinned.files }, after: current, changedFiles: difference.changedFiles, auditMjsSha256: current.files["audit.mjs"] ?? null };
  const originalFacts = { file: "audit.json", sha256: sha256(originalBytes), chainSeq: auditedRecord.seq, auditRulesVersion: original.auditRulesVersion ?? null, verdict: original.verdict ?? null,
    contamination: original.contamination ?? [], findingCodes: original.findingCodes ?? [] };
  const removed = tamper.removed.map(item => ({ tool: item.tool, id: item.id, rule: item.rule, errorTextSha256: item.errorTextSha256, errorTextLength: item.errorTextLength, formNow: item.formNow }));
  const shared = { label: req, epoch: run.latestEpoch, reason: reason.trim(), note: note.trim(), ownerNote: typeof ownerNote === "string" ? ownerNote.trim() : null, rules, harness, original: originalFacts };
  if (problems.length) {
    const key = `state/${req}/reaudit-refused-1.json`;
    await writeJsonExclusive(refusedFile, { schemaVersion: REAUDIT_REFUSED_SCHEMA, ...shared, refusedAt: nowIso(), problems, removed: tamper.removed, tamperCheck: tamper.tamperCheck, collateral,
      fresh: { auditRulesVersion: fresh.auditRulesVersion, verdict: fresh.verdict, contamination: fresh.contamination.map(entry => ({ tool: entry.tool, id: entry.id, rule: entry.rule ?? null })),
        findingCodes: fresh.findingCodes } });
    const record = await appendChain(run, { ...chainRecord("reaudit_refused", shared, { problems: problems.map(item => item.code) }), evidence: await evidence(run, [key]) });
    throw new BlindError("REAUDIT_REFUSED", `The reaudit of ${req} by ${AUDIT_RULES_VERSION} was refused and chained as record ${record.seq} (${key}): ${problems.map(item => `${item.code}: ${item.detail}`).join("; ")}. `
      + "The hold is void: the run stops by rule D7 (next gives contamination_stop with the stop steps 3-6 left).", { seq: record.seq, problems });
  }
  const closedRequests = run.chain.filter(record => record.kind === "transition" && record.to === CLOSED && record.seq > auditedRecord.seq).map(record => record.req);
  const calls = [];
  for (const label of closedRequests) calls.push(await requestCallFacts(run, label));
  // M287 part A review: the engine's own record of the open call decides whether the resume needs the exit (engineOpenCallUnresolved); without
  // one (an offline fixture), the calls of the requests closed since the held audit, as before.
  const engineOpen = await engineOpenCallUnresolved(run);
  const openCallAtStop = engineOpen ?? calls.some(call => call?.status === "sent_after_stop");
  const key = `state/${req}/reaudit-1.json`;
  const value = { schemaVersion: REAUDIT_SCHEMA, ...shared, reauditedAt: nowIso(), hold: { rules: hold.rules, stopControlSeq: stopRecord.seq, closedRequests, openCallAtStop,
    openCallFrom: engineOpen === null ? "closed_requests" : "engine_state" }, findingCodesGone: codes.disappeared,
    removed, tamperCheck: tamper.tamperCheck, collateral: { requests: collateral.map(item => item.label), unchanged: true }, audit: fresh };
  await writeJsonExclusive(recordFile, value);
  const record = await appendChain(run, { ...chainRecord("reaudit", value, { removed: removed.length }), evidence: await evidence(run, [key]) });
  const resume = ["resume", "auto-on", ...(openCallAtStop ? ["exit"] : [])];
  return { reaudited: true, label: req, seq: record.seq, file: key, rules, removed, tamperCheck: tamper.tamperCheck, collateral: value.collateral, verdict: fresh.verdict, findingCodes: fresh.findingCodes,
    ...(codes.disappeared.length ? { findingCodesGone: codes.disappeared } : {}),
    harness: { before: pinned.sha256, after: current.sha256, changedFiles: difference.changedFiles.map(item => item.file) }, openCallAtStop,
    next: "resume_after_hold", steps: resume.map(action => STANDARD_CLOSE_ORDER[{ resume: 2, "auto-on": 3, exit: 4 }[action]]),
    notice: `The held contamination of ${req} is cleared by ${AUDIT_RULES_VERSION}; the run's harness pin is the reaudit's harness now. Resume the task by the standard close order's steps 3-5 `
      + `(${resume.join(", ")}${openCallAtStop ? "" : "; no exit: the hold's stop stopped no call in flight"}); next gives resume_after_hold until they are chained.` };
}
export const reaudit = locked("reaudit", reauditCommand);

// ---- overview ------------------------------------------------------------------------------------

/** Fresh observations for one overview only. Never retained between calls or used as an operation permit. */
async function readOverviewObservations(run, { withStatus = false, withNext = false, work = null } = {}) {
  if (work) work.controlIntentReads += 1;
  const intents = await leftControlIntents(run);
  const outcomes = intents.length ? await controlOutcomesOf(run, intents) : [];
  let liveness = null, stop = null;
  if (withNext && run.latestEpoch) {
    if (work) work.relayLivenessReads += 1;
    liveness = await relayLiveness(run);
  }
  if (run.config.stopGates && (withStatus || withNext && run.latestEpoch)) {
    if (work) work.stopGateEvaluations += 1;
    stop = await stopGateStateOf(run); // The actual complete gate; not a cached verdict or a hint.
  }
  const lock = withStatus ? await readOptionalJson(lockFile(run.dir)).catch(() => ({ unreadable: true })) : null;
  return { intents, outcomes, liveness, stop, lock };
}

function requireOverviewStop(run, stop) {
  const known = stop && typeof stop.stopped === "boolean" && Array.isArray(stop.auditPending)
    && [stop.contamination, stop.acceptanceLost].every(gate => gate && typeof gate.enforced === "boolean"
      && typeof gate.stopped === "boolean" && Array.isArray(gate.requests))
    && stop.stopped === (stop.contamination.stopped || stop.acceptanceLost.stopped);
  ensure(!run.config.stopGates || known,
    "BOUNDARY_STOP_UNKNOWN", "The actual stop state is missing or unknown; no combined boundary was returned.");
}

/** Pure presentation of already acquired facts. The result is not an author/operation permit. */
export function deriveStatus(run, { intents, outcomes, stop, lock }) {
  requireOverviewStop(run, stop);
  const epoch = run.latestEpoch;
  return { run: run.dir, mode: run.config.mode, relayModel: run.config.relayModel, rotation: run.config.rotation, epoch,
    dispatchedInEpoch: epoch ? dispatchedInEpoch(run, epoch) : 0, chainRecords: run.chain.length,
    requests: [...run.requests.values()].map(request => ({ label: request.label, state: request.state, claims: request.claims, claimEpoch: request.claimEpoch,
      ...(request.abandoned.length ? { abandonedAttempts: request.abandoned.length } : {}) })),
    operatorInputs: run.operatorInputs.length, recoveries: run.recoveries.length, intakeSkipped: run.skippedIntakes.length,
    ...(intents.length ? { controlIntentsLeft: intents.map(name => `${CONTROL_INTENTS}/${name}`) } : {}),
    // Review fix, batch 10 (finding idx 15): of those, the ones whose command sent the call and read its answer before its chain append failed.
    ...(intents.length && outcomes.length ? { controlIntentsAnswered: outcomes } : {}),
    // M11b attempt 3 (Q3 (a), (b)): the stop gates of a run that has them (D7, D8); a run without stopGates reports as before.
    ...(run.config.stopGates ? { stopGates: stopGatesSummary(stop) } : {}), lock };
}

export async function status(dir) {
  const run = await loadRun(dir);
  return deriveStatus(run, await readOverviewObservations(run, { withStatus: true }));
}

/**
 * Which queued and dispatched requests the relay no longer waits for, in a live run (read-only: the relay's /__status).
 * A request is live while the relay lists it as pending and not orphaned. null in an offline run; { error } when the
 * relay cannot be reached.
 */
async function relayLiveness(run) {
  if (!run.config.relayOrigin) return null;
  let status;
  try { status = await relayStatus(run.config); } catch (error) { return { error: `${error.code ?? ""} ${error.message}`.trim() }; }
  const pending = new Set(status.pending ?? []), orphaned = new Set(status.orphaned ?? []);
  const notLive = new Map();
  for (const request of run.requests.values()) {
    if (!["queued", "dispatched"].includes(request.state)) continue;
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null);
    const name = identity?.relay?.requestName;
    if (!name || (pending.has(name) && !orphaned.has(name))) continue;
    // A publication interrupted after its hard link: the relay has this request's answer from its own claim, and publish completes it.
    const claimed = await exists(path.join(stateDir(run.dir, request.label), "publish.claim.json"));
    notLive.set(request.label, { requestName: name, orphaned: orphaned.has(name), answeredByPublish: claimed && Boolean(await answered(run.config, identity)) });
  }
  return { notLive };
}

/**
 * What the coordinator does next (read-only): from disk, and in a live run from the relay's list of waiting requests
 * too (a request the relay no longer waits for is closed, not published or claimed; an unreachable relay is check_relay).
 */
async function readNextObservationActions(run, observations) {
  const epoch = run.latestEpoch;
  const requests = [...run.requests.values()];
  const actions = [];
  // Review fix, batch 9 (finding idx 21): a control command interrupted after it may have sent its call and before its record.
  const { intents, outcomes, liveness, stop } = observations;
  const intentAction = intents.length ? [{ action: "check_control", intents: intents.map(name => `${CONTROL_INTENTS}/${name}`),
    why: "a control command was interrupted after it may have sent its call and before its chain record (the run lock it left is removed with break-lock), or its chain append failed after "
      + "the call was sent (CONTROL_NOT_CHAINED); look at the task's state, then the next control or operator-input chains each intent first as the input it was: with the answer the "
      + "command recorded beside it when there is one (review fix, batch 10), else its outcome unknown, with the engine's record of it when there is one",
    ...(outcomes.length ? { answered: outcomes } : {}) }] : [];
  if (!epoch) return { actions: [...intentAction, { action: "begin", why: "no coordinator epoch yet" }], cancelledQueued: new Set() };
  actions.push(...intentAction);
  if (liveness?.error) actions.push({ action: "check_relay", why: `the relay at ${run.config.relayOrigin} could not be read (${liveness.error}); publish and intake need it` });
  const notLive = liveness?.notLive ?? new Map();
  // M11b attempt 3 (Q3 (a), (b)): the stop gates of a run that has them (a run without stopGates is not read for it). Review fix, chunk 1
  // (finding idx 0): while it is not stopped, a request published and not yet audited holds claim and redispatch (AUDIT_PENDING), so next
  // offers its audit first and no claim or rotate (a new session after a rotation audits before it claims).
  const held = stop && !stop.stopped && stop.auditPending.length ? stop.auditPending : [];
  const holdNote = held.length ? `; claim and redispatch wait for this audit (AUDIT_PENDING: in a run with stopGates rule ${STOP_RULES.contamination} sees a contamination only once the audit is written)` : "";
  for (const request of requests.filter(item => item.state === "published")) {
    // The audit waits for an abandoned attempt that is still working (auditCommand refuses it with ATTEMPT_UNSETTLED).
    const working = [];
    for (const attempt of request.abandoned) {
      const { bytes, live } = await attemptEvidence(run, request.label, attempt, attempt.auditCopy ?? null);
      if (bytes && live.originalPresent && !attemptEnded(parseTranscript(bytes)) && live.quietMs < ABANDON_QUIET_MS) working.push({ file: attempt.file, quietMs: live.quietMs });
    }
    if (working.length) actions.push({ action: "wait", req: request.label, attempts: working,
      why: `${working.length} abandoned attempt(s) are still working (not ended, changed within ${Math.round(ABANDON_QUIET_MS / 1000)} s); the audit waits until each has ended or stopped changing (stop a background attempt that still works)${holdNote}` });
    else actions.push({ action: "audit", req: request.label, ...(held.length ? { why: `the request is published${holdNote}` } : {}) });
  }
  for (const request of requests.filter(item => item.state === "dispatched")) {
    if (isCodexRun(run.config)) {
      const folder = stateDir(run.dir, request.label), busyRetry = await replayCodexProviderBusyRetry(run, request.label);
      const reservation = busyRetry?.reservation ?? await readOptionalJson(path.join(folder, "codex.launch.claim.json"));
      const complete = await exists(path.join(busyRetry?.recordDir ?? path.join(folder, "codex-launch"), "completion.json"));
      actions.push({ action: complete ? "publish" : reservation ? "inspect_codex_launch" : "codex_launch", req: request.label,
        why: complete ? "Inspect and publish this reserved launch's immutable native evidence." : reservation ? "A launch was reserved; never start another author or redispatch it." : "Reserve the claim's one fresh Codex exec before spawning." });
      continue;
    }
    const gone = notLive.get(request.label);
    if (gone?.answeredByPublish) { actions.push({ action: "publish", req: request.label, why: "the relay has the answer this request's publication claim staged; publish again to complete its record" }); continue; }
    if (gone) { actions.push({ action: "close", req: request.label, why: `the relay no longer waits for ${gone.requestName}${gone.orphaned ? " (orphaned: left by an earlier relay process)" : " (answered, timed out or aborted)"}; nothing can be published for it` }); continue; }
    const { authors: found, others } = await packetTranscripts(run, request.label);
    if (found.length === 1) {
      const loaded = await loadTranscript(found[0].file);
      const parsed = loaded.parsed;
      const attempt = await attemptWithoutAnswer(found[0].file, loaded.bytes, parsed, found[0].meta.value);
      const final = attempt.answer ?? authorAnswer(parsed);
      if (attempt.kind === "being_written") actions.push({ action: "wait", req: request.label, why: attempt.detail });
      else if (attempt.kind === "answered" && (!run.config.authorModel || final.model === run.config.authorModel) && !final.apiError) actions.push({ action: "publish", req: request.label });
      else if (["handback_unclear", "handback_undelivered", "handback_delivered_unsettled", "transcript_mixed", "completeness_unshown"].includes(attempt.kind))
        actions.push({ action: "close", req: request.label, transcript: found[0].file, kind: attempt.kind, why: attempt.detail });
      else if (attempt.abandonable) actions.push({ action: "abandon_or_close", req: request.label, transcript: found[0].file, kind: attempt.kind,
        why: `the author produced no answer (${attempt.detail}): abandon-author --transcript <it> --reason, then redispatch; or close` });
      else if (final.final) actions.push({ action: "close", req: request.label, why: `the author's ${final.channel === "subagent_handback" ? "hand-back" : "final message"} is by ${JSON.stringify(final.model ?? null)}, not the run's author model ${run.config.authorModel}` });
      else actions.push({ action: "wait", req: request.label, why: `the author is still working (${attempt.detail})` });
    } else if (found.length || others.length) actions.push({ action: "inspect", req: request.label,
      why: `${found.length} author transcript(s) and ${others.length} other transcript(s) name the packet${found.length > 1 ? "" : "; no second dispatch while any transcript names it"}` });
    else {
      const graceMs = run.config.redispatchGraceMs ?? REDISPATCH_GRACE_MS;
      const latest = Math.max(...(await claims(run, request.label)).slice(0, request.claims).map(item => Date.parse(item.value.claimedAt)).filter(Number.isFinite));
      const waitMs = Math.max(0, graceMs - (Date.now() - latest));
      actions.push({ action: "wait_or_redispatch", req: request.label, ...(waitMs > 0 ? { redispatchAfterMs: waitMs } : {}),
        why: `no transcript names the packet (the author has not started, or its session was lost)${waitMs > 0 ? `; a redispatch is possible in ${Math.ceil(waitMs / 1000)} s, once the claiming session has surely ended` : ""}` });
    }
  }
  const queuedAll = requests.filter(item => item.state === "queued");
  const cancelledQueued = new Set();
  if (isCodexRun(run.config)) for (const request of queuedAll) {
    if ((await queuedCancellationEvidence(run, request.label)).eligible) {
      cancelledQueued.add(request.label);
      actions.push({ action: "close", req: request.label, interrupted: true,
        why: "The original accepted Stop cancelled this queued request before claim or author; preserve its proof and continue through a separately accounted request." });
    }
  }
  // A queued request the relay no longer waits for gets no author.
  for (const request of queuedAll.filter(item => notLive.has(item.label) && !cancelledQueued.has(item.label)))
    actions.push({ action: "close", req: request.label, why: `the relay no longer waits for ${notLive.get(request.label).requestName}; no author is dispatched for it` });
  // M287 part A (owner decision H2): the engine call deadline of each queued and dispatched request, with the budget a new author is given,
  // judged at one moment; none for a Codex run or a request whose records give none (next then prints as before). The published authors'
  // times are read once, and only when a deadline is found. deriveNext shows them.
  const deadlines = new Map(), now = Date.now();
  let authors = null;
  const authorTimes = async () => authors ?? (authors = await publishedAuthorTimes(run));
  for (const request of requests.filter(item => item.state === "queued" || item.state === "dispatched")) {
    const deadline = await requestDeadline(run, request.label, { now, authors: authorTimes });
    if (deadline) deadlines.set(request.label, deadline);
  }
  return { actions, cancelledQueued, deadlines };
}

/** The actions next turns into close_keep_acceptance for a request at deadline risk (H2): those that would dispatch a new author. */
const DEADLINE_CLOSE_ACTIONS = Object.freeze(["wait_or_redispatch", "abandon_or_close", "claim"]);
/**
 * next's action for a queued or dispatched request at deadline risk in a run that is not stopped (H2): close it now, while its engine call is
 * in flight, by the standard close order, instead of dispatching an author that would likely not answer before the deadline (after which the
 * call can take no answer and the close is lost, D8). The dispatch stays possible with a recorded reason (--accept-deadline-risk).
 */
function closeKeepAcceptance(item, deadline) {
  const command = item.action === "claim" ? "claim" : "redispatch";
  const why = item.action === "claim" ? "the request is queued" : item.action === "abandon_or_close" ? item.why.replace(/: abandon-author .*$/, "") : item.why;
  return { action: "close_keep_acceptance", req: item.req, insteadOf: item.action, ...(item.transcript ? { transcript: item.transcript } : {}), ...(item.kind ? { kind: item.kind } : {}),
    deadline: deadlineView(deadline), steps: STANDARD_CLOSE_ORDER,
    why: `${why}; ${deadlineRiskWords(deadline)}: a ${command === "claim" ? "claimed" : "redispatched"} author would likely not answer in time, and once the deadline passes the call `
      + "can take no answer and no close of the request can meet passedExceptClosed (call_not_in_flight). Close it now, while its call is in flight, by the standard close order "
      + `(steps; the close and the stop before the deadline), so that the close keeps its acceptance${item.action === "abandon_or_close"
        ? " (the close takes the author's transcript as a closed author: accepted when that author is clean and forced the close)" : ""}; `
      + `${item.action === "abandon_or_close" ? "abandon-author, then redispatch" : command} --accept-deadline-risk "<why>" dispatches anyway (recorded), and without it ${command} refuses `
      + `(${DEADLINE_RISK_CODES[command]})` };
}

/** Pure routing of the actual observations, not a mutation capability or scientific verdict. */
export function deriveNext(run, observations, observedActions) {
  const epoch = run.latestEpoch, actions = [...observedActions.actions];
  if (!epoch) return { epoch, actions };
  const requests = [...run.requests.values()], { liveness, stop } = observations;
  requireOverviewStop(run, stop);
  const notLive = liveness?.notLive ?? new Map(), cancelledQueued = observedActions.cancelledQueued;
  const held = stop && !stop.stopped && stop.auditPending.length ? stop.auditPending : [];
  const used = dispatchedInEpoch(run, epoch);
  const queuedAll = requests.filter(item => item.state === "queued");
  const queued = queuedAll.filter(item => !notLive.has(item.label) && !cancelledQueued.has(item.label));
  // M11b attempt 3 (Q3 (a), (b)): a run with stopGates stopped by D7 or D8 dispatches nothing more; next names the stop and its pre-written steps
  // first, closes what is queued, and offers no redispatch (claim and redispatch refuse).
  if (!stop?.stopped && held.length) {
    // Review fix, chunk 1 (finding idx 0): a redispatch waits for the audits too.
    const waits = `; redispatch waits for the audit of ${held.join(", ")} (AUDIT_PENDING)`;
    for (const [index, item] of actions.entries()) if (["wait_or_redispatch", "abandon_or_close"].includes(item.action)) actions[index] = { ...item, why: `${item.why}${waits}` };
  }
  if (stop?.stopped) {
    for (const request of queued) actions.push({ action: "close", req: request.label, why: "the run is stopped (see the stop action first): a queued request gets no author; close it (step 1 of the pre-written steps)" });
    for (const [index, item] of actions.entries()) {
      if (item.action === "wait_or_redispatch") actions[index] = { ...item, action: "wait_or_close", why: `${item.why}; the run is stopped, so there is no redispatch: a claimed request whose author was not dispatched is closed, `
        + "one whose author was dispatched is waited for (step 1 of the pre-written steps)" };
      else if (item.action === "abandon_or_close") actions[index] = { ...item, action: "close", why: `${item.why.replace(/: abandon-author .*$/, "")}; the run is stopped, so there is no redispatch: close the request (step 1 of the pre-written steps)` };
    }
    const heads = [];
    // M287 part A (owner decision H4): a held D7 stop (withMisjudgementHold) is named misjudgement_hold, with where the hold is (phase) and its
    // steps; the other actions are a stopped run's (queued requests closed, no redispatch, no claim or rotate).
    const hold = stop.contamination.hold ?? null;
    if (hold) heads.push({ action: "misjudgement_hold", rule: stop.contamination.rule, hold: hold.rule, requests: hold.requests, phase: hold.phase, steps: HOLD_STEPS,
      endInstead: hold.endInstead, why: `the chained audit of ${hold.requests.map(item => item.label).join(", ")} found it contaminated only by text the audit could not verify `
        + `(${hold.rules.join(", ")}): the run is held, not stopped (claim and redispatch refuse with CONTAMINATION_HOLD); now step ${hold.phase.step} (${hold.phase.name}): ${hold.phase.detail}; `
        + "giving the hold up is the stop steps 3-6 (endInstead)" });
    else if (stop.contamination.stopped) heads.push({ action: "contamination_stop", rule: stop.contamination.rule, requests: stop.contamination.requests, steps: STOP_STEPS,
      why: `the chained audit of ${stop.contamination.requests.map(item => item.label).join(", ")} found it contaminated: the run stops (claim and redispatch refuse)` });
    if (stop.acceptanceLost.stopped) heads.push({ action: "acceptance_lost_stop", rule: stop.acceptanceLost.rule, requests: stop.acceptanceLost.requests, steps: STOP_STEPS,
      why: `${stop.acceptanceLost.requests.map(lostInWords).join("; ")}: the run stops (claim and redispatch refuse)` });
    actions.unshift(...heads);
  } else if (queued.length && !held.length) {
    // (While an audit is pending, the audit actions above come first: no claim, and no rotate, so a new session does not claim first either.)
    if (used >= run.config.rotation) actions.push({ action: "rotate", why: `epoch ${epoch} dispatched ${used} of ${run.config.rotation}; end this session, a new session runs begin` });
    else actions.push({ action: "claim", req: queued[0].label });
  }
  if (!queuedAll.length && !requests.some(item => item.state === "dispatched")) actions.push({ action: "intake", why: "check the relay for a new request" });
  // M287 part A (owner decision H4): after a chained reaudit the run is no longer stopped; until the resume (the standard close order's steps 3-5,
  // the exit only when the hold's stop stopped a call in flight) is chained, next names what is left of it first (withMisjudgementHold).
  if (stop && !stop.stopped && stop.resumeAfterHold) {
    const resume = stop.resumeAfterHold;
    actions.unshift({ action: "resume_after_hold", req: resume.req, reauditSeq: resume.reauditSeq, openCallAtStop: resume.openCallAtStop, done: resume.done, remaining: resume.remaining,
      steps: resume.remaining.map(action => STANDARD_CLOSE_ORDER[{ resume: 2, "auto-on": 3, exit: 4 }[action]]),
      why: `the reaudit of ${resume.req} (chain record ${resume.reauditSeq}) cleared the held contamination; resume the task by the standard close order's steps 3-5 `
        + `(${resume.remaining.join(", ")} left${resume.openCallAtStop ? "" : "; no exit: the hold's stop stopped no call in flight"}), each a control whose answer is read before the next` });
  }
  // M287 part A (owner decision H2): each queued and dispatched request's action shows its engine call deadline (readNextObservationActions).
  // In a run that is not stopped, one with less time left than a new author is given is neither claimed nor redispatched (claim and redispatch
  // refuse it): wait_or_redispatch, abandon_or_close and claim become close_keep_acceptance with the standard close order. A wait for an author
  // still working only shows the time left (closing and waiting both lose the acceptance then); a stopped run's steps stay as they are.
  // M287 part A review: when the budget is not less than the call's whole time limit (closeWouldNotHelp), a close by the standard order cannot
  // help (the new call would be at risk from the start, and next would recommend closing again, without end): the action stays, its deadline
  // says so, and its why says that only --accept-deadline-risk dispatches.
  const deadlines = observedActions.deadlines ?? new Map();
  if (deadlines.size) for (const [index, item] of actions.entries()) {
    const deadline = typeof item.req === "string" ? deadlines.get(item.req) : undefined;
    if (!deadline) continue;
    const dispatching = !stop?.stopped && deadline.atRisk && DEADLINE_CLOSE_ACTIONS.includes(item.action);
    actions[index] = dispatching && !deadline.closeWouldNotHelp ? closeKeepAcceptance(item, deadline)
      : { ...item, deadline: deadlineView(deadline), ...(dispatching ? { why: `${item.why ? `${item.why}; ` : ""}${deadlineRiskWords(deadline)}; ${closeWouldNotHelpWords(deadline)}: `
        + `only ${item.action === "claim" ? "claim" : "redispatch"} --accept-deadline-risk "<why>" dispatches (recorded), and without it it refuses (${DEADLINE_RISK_CODES[item.action === "claim" ? "claim" : "redispatch"]})` } : {}) };
  }
  return { epoch, dispatchedInEpoch: used, rotation: run.config.rotation, ...(liveness ? { relay: liveness.error ? { live: false, error: liveness.error } : { live: true, notLive: [...notLive.keys()] } } : {}),
    ...(stop ? { stopGates: stopGatesSummary(stop) } : {}), actions };
}

export async function next(dir) {
  const run = await loadRun(dir);
  const observations = await readOverviewObservations(run, { withNext: true });
  return deriveNext(run, observations, await readNextObservationActions(run, observations));
}

/** Current engineering bytes/names only; this is not a historical evidence/qualification cache. */
async function overviewDynamicFingerprint(run, work, preparation = null) {
  const files = new Map(), directories = new Map();
  const boundCalls = [];
  const file = async target => {
    if (files.has(target)) return files.get(target).raw;
    work.boundaryFileReads += 1;
    const raw = await readRegular(target).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    files.set(target, { raw, hash: raw === null ? null : sha256(raw) });
    return raw;
  };
  const directory = async target => {
    if (directories.has(target)) return;
    work.boundaryDirectoryReads += 1;
    directories.set(target, await fs.readdir(target).then(names => names.sort()).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    }));
  };
  await file(lockFile(run.dir));
  if (run.config.chainHeads === true) {
    const anchors = headsDir(run.dir);
    await directory(anchors);
    for (const name of directories.get(anchors) ?? []) await file(path.join(anchors, name));
  }
  const intents = path.join(run.dir, CONTROL_INTENTS);
  await directory(intents);
  for (const name of directories.get(intents) ?? []) if (CONTROL_INTENT_FILE.test(name)) {
    await file(path.join(intents, name));
    await file(path.join(run.dir, ...controlOutcomeKey(`${CONTROL_INTENTS}/${name}`).split("/")));
  }
  for (const request of run.requests.values()) {
    const folder = stateDir(run.dir, request.label);
    const identity = await file(path.join(folder, "identity.json"));
    for (const name of ["codex.failure.json", "codex.launch.claim.json", "codex-launch/completion.json", "audit.json", "closed.json"])
      await file(path.join(folder, ...name.split("/")));
    if (!identity || !run.config.tasksRoot) continue;
    const engine = parseRecord(identity, path.join(folder, "identity.json"), "BOUNDARY_CHANGED", "Current request identity is unreadable; repeat the explicit observation after investigating it.").engine;
    if (!engine) continue;
    ensure(/^lw-[0-9a-f-]{36}$/.test(engine.taskId ?? "") && /^call-[0-9a-f-]{36}$/.test(engine.callId ?? ""),
      "BOUNDARY_ENGINE_IDENTITY_UNKNOWN", "The current engineering boundary names an unknown engine identity.");
    const task = path.join(run.config.tasksRoot, engine.taskId), call = path.join(task, "calls", engine.callId);
    boundCalls.push(engine.callId);
    await directory(call);
    await file(path.join(call, "meta.json"));
    await file(path.join(task, "control.json"));
    await file(path.join(task, "run", "state.json"));
    await file(path.join(task, "service", "timers", `${engine.callId}.json`));
  }
  if (preparation) {
    ensure(Object.keys(preparation).sort().join(",") === "modelId,releaseFingerprint,root,task"
      && /^lw-[0-9a-f-]{36}$/.test(preparation.task ?? "") && samePath(preparation.root, path.join(run.config.tasksRoot, preparation.task))
      && preparation.modelId === run.config.relayModel && /^[a-f0-9]{64}$/.test(preparation.releaseFingerprint ?? ""),
    "BOUNDARY_PREPARATION_CONTEXT_INVALID", "Unknown read-only preparation observation context.");
    await file(path.join(preparation.root, "task.json"));
    await file(path.join(preparation.root, "control.json"));
    const raw = await file(path.join(preparation.root, "run", "state.json"));
    const callsRoot = path.join(preparation.root, "calls"); await directory(callsRoot);
    const open = raw && JSON.parse(raw.toString("utf8")).openCall?.callId;
    const candidates = new Set([...(directories.get(callsRoot) ?? []).filter(name => !boundCalls.includes(name)),
      ...(typeof open === "string" && !boundCalls.includes(open) ? [open] : [])]);
    for (const candidate of candidates) if (/^call-[0-9a-f-]{36}$/.test(candidate)) {
      const call = path.join(preparation.root, "calls", candidate);
      await directory(call);
      for (const name of ["meta.json", "inputs.json"]) await file(path.join(call, name));
      await file(path.join(preparation.root, "service", "timers", `${candidate}.json`));
    }
  }
  return { files, directories, preparation, boundCalls };
}

/** Fresh end fence without another loadRun or re-reading its potentially huge evidence payloads. */
async function verifyOverviewBoundary(run, dynamic, work) {
  const changes = [], files = [], directories = [];
  const locator = target => {
    const roots = [[run.dir, "run"], ...(dynamic.preparation ? [[dynamic.preparation.root, "task"]] : [])];
    for (const [root, prefix] of roots) { const relative = path.relative(root, target); if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) return `${prefix}/${relative.replaceAll("\\", "/")}`; }
    return "boundary";
  };
  const changed = (condition, what, kind = "static", target = run.dir, beforeSha256 = null, afterSha256 = null) => {
    if (!condition) changes.push({ kind, locator: locator(target), beforeSha256, afterSha256 });
  };
  const read = async file => { work.boundaryFileReads += 1; return readRegular(file); };
  // Unlike the legacy loaders, a combined inspection must not silently hide a
  // newly appearing namespace entry, including a dot-prefixed one.
  const names = async directory => { work.boundaryDirectoryReads += 1; return (await fs.readdir(directory)).sort(); };
  const configHash = sha256(await read(runFile(run.dir)));
  changed(configHash === run.runSha256, "Run configuration", "static-file", runFile(run.dir), run.runSha256, configHash);
  const expected = run.chain.map(record => record.file), current = await names(chainDir(run.dir));
  changed(JSON.stringify(current) === JSON.stringify(expected), "Chain namespace", "static-directory", chainDir(run.dir), sha256(JSON.stringify(expected)), sha256(JSON.stringify(current)));
  for (const record of run.chain) {
    const target = path.join(chainDir(run.dir), record.file), actual = sha256(await read(target));
    changed(actual === record.sha256, "Chain record", "static-file", target, record.sha256, actual);
  }
  const verifyAnchors = async () => {
    if (run.config.chainHeads !== true) return;
    const heads = await names(headsDir(run.dir)).catch(error => { if (error.code === "ENOENT") return []; throw error; });
    changed(heads.length === run.heads.anchored && heads.every(name => /^\d{6}\.json$/.test(name)), "Chain anchors");
    for (const name of heads.filter(name => /^\d{6}\.json$/.test(name))) {
      const target = path.join(headsDir(run.dir), name), raw = await read(target).catch(error => { if (error.code === "ENOENT") return null; throw error; });
      if (raw === null) { changed(false, "Missing chain anchor", "static-file", target, dynamic.files.get(target)?.hash ?? null, null); continue; }
      const value = parseRecord(raw, name, "BOUNDARY_CHANGED", "The chain anchor changed while reading.");
      const seq = Number(name.slice(0, 6));
      changed(value.schemaVersion === CHAIN_HEAD_SCHEMA && value.seq === seq && value.sha256 === run.chain[seq - 1]?.sha256, `Chain anchor ${name}`);
    }
    changed(run.chain.length === 0 || heads.includes(run.chain.at(-1).file) === run.heads.lastAnchored, "Final chain anchor");
  };
  await verifyAnchors();
  for (const [file, before] of dynamic.files) {
    const after = await read(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    const hash = after === null ? null : sha256(after);
    files.push({ file, before: before.raw, after });
    changed(hash === before.hash, "Current engineering file", "dynamic-file", file, before.hash, hash);
  }
  for (const [directory, before] of dynamic.directories) {
    work.boundaryDirectoryReads += 1;
    const after = await fs.readdir(directory).then(value => value.sort()).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    directories.push({ directory, before, after });
    changed(JSON.stringify(after) === JSON.stringify(before), "Current engineering namespace", "dynamic-directory", directory,
      sha256(JSON.stringify(before)), sha256(JSON.stringify(after)));
  }
  // A same-stage tool handoff can expose a new open call only at the end.
  // Observe its metadata/first timer, never its request or author body. The old
  // namespace proves whether it is new; the classifier cannot invent absence.
  if (dynamic.preparation) {
    const root = dynamic.preparation.root, raw = files.find(row => row.file === path.join(root, "run", "state.json"))?.after;
    const open = raw && JSON.parse(raw.toString("utf8")).openCall?.callId;
    if (typeof open === "string" && /^call-[0-9a-f-]{36}$/.test(open) && !dynamic.boundCalls.includes(open)) {
      const call = path.join(root, "calls", open);
      const oldNames = dynamic.directories.get(path.join(root, "calls")) ?? [];
      if (oldNames.includes(open) && !dynamic.files.has(path.join(call, "meta.json")))
        changed(false, "Unobserved existing preparation call", "static-unknown", call);
      for (const target of [path.join(call, "meta.json"), path.join(call, "inputs.json"), path.join(root, "service", "timers", `${open}.json`)]) if (!dynamic.files.has(target)) {
        const after = await read(target).catch(error => { if (error.code === "ENOENT") return null; throw error; });
        files.push({ file: target, before: null, after });
        changed(after === null, "New preparation metadata", "dynamic-file", target, null, after === null ? null : sha256(after));
      }
      if (!dynamic.directories.has(call)) {
        work.boundaryDirectoryReads += 1;
        const after = await fs.readdir(call).then(value => value.sort()).catch(error => { if (error.code === "ENOENT") return null; throw error; });
        directories.push({ directory: call, before: null, after });
        changed(after === null, "New preparation namespace", "dynamic-directory", call, sha256("null"), sha256(JSON.stringify(after)));
      }
    }
  }
  // The chain/config names and end are checked again after the dynamic reads;
  // no operation authorization or atomic evidence snapshot is inferred from this.
  changed(sha256(await read(runFile(run.dir))) === run.runSha256, "Final run configuration");
  changed(JSON.stringify(await names(chainDir(run.dir))) === JSON.stringify(expected), "Final chain namespace");
  if (run.chain.length) changed(sha256(await read(path.join(chainDir(run.dir), run.chain.at(-1).file))) === run.lastSha256, "Final chain head");
  await verifyAnchors();
  const witness = { complete: true, preparation: dynamic.preparation, boundCalls: dynamic.boundCalls,
    head: { runSha256: run.runSha256, chain: run.chain.map(row => [row.file, row.sha256]), heads: run.heads }, files, directories, changes };
  if (changes.length) {
    const error = Object.assign(new Error("Engineering boundary changed during the complete read; no combined boundary was returned."),
      { code: "BOUNDARY_CHANGED", boundaryChanges: changes });
    throw boundaryWitnesses.remember(error, witness);
  }
  return witness;
}

/**
 * One actual load and one actual complete Stop evaluation for BOTH views.
 * Local counters report calls made here, not nested proof/IO totals. Every call
 * starts over; none of the observations or verdicts survive this call. The end
 * fence covers chain/config and current engineering records, NOT every growing
 * author transcript or arbitrary historical dependency. Effects must still run
 * their own original admission guards; this read is explicitly non-atomic.
 */
export async function inspectBoundary(dir, { preparation = null } = {}) {
  const work = { loadRunCalls: 0, stopGateEvaluations: 0, controlIntentReads: 0, relayLivenessReads: 0,
    deriveStatusCalls: 0, deriveNextCalls: 0, boundaryFileReads: 0, boundaryDirectoryReads: 0,
    evidenceInitialReads: 0, evidenceEndReads: 0, evidenceUniquePaths: 0, evidenceRepeatedReferences: 0 };
  work.loadRunCalls += 1;
  const run = await loadRun(dir, { evidenceReadWork: work });
  const dynamic = await overviewDynamicFingerprint(run, work, preparation);
  const observations = await readOverviewObservations(run, { withStatus: true, withNext: true, work });
  requireOverviewStop(run, observations.stop);
  const actions = await readNextObservationActions(run, observations);
  work.deriveStatusCalls += 1;
  const statusValue = deriveStatus(run, observations);
  work.deriveNextCalls += 1;
  const nextValue = deriveNext(run, observations, actions);
  const witness = await verifyOverviewBoundary(run, dynamic, work);
  return boundaryWitnesses.remember({ schemaVersion: "lightweight-blind-boundary-inspection-v1", status: statusValue, next: nextValue,
    head: { records: run.chain.length, sha256: run.lastSha256, runSha256: run.runSha256 }, work,
    observationOnly: true, qualificationEstablished: false, atomicSnapshot: false }, witness);
}

/** The stop state as status and next report it (runs with stopGates). */
const stopGatesSummary = stop => ({ stopped: stop.stopped,
  // M287 part A (owner decision H4): a run with misjudgementHold also reports the hold, or why a D7 stop is not held (withMisjudgementHold).
  contamination: { enforced: stop.contamination.enforced, stopped: stop.contamination.stopped, requests: stop.contamination.requests,
    ...(stop.contamination.hold ? { hold: { rule: stop.contamination.hold.rule, rules: stop.contamination.hold.rules, requests: stop.contamination.hold.requests,
      phase: stop.contamination.hold.phase } } : {}),
    ...(stop.contamination.holdNotGranted ? { holdNotGranted: stop.contamination.holdNotGranted } : {}) },
  acceptanceLost: { enforced: stop.acceptanceLost.enforced, stopped: stop.acceptanceLost.stopped,
    requests: stop.acceptanceLost.requests.map(item => ({ label: item.label, closed: item.closed, ...(item.chained === false ? { chained: false } : {}), reasons: item.reasons.map(reason => reason.code) })) },
  ...(stop.interruptedRecoveries?.length ? { historicalAcceptanceLoss: stop.historicalAcceptanceLoss,
    interruptedRecoveries: stop.interruptedRecoveries.map(item => ({ label: item.label,
      eligibleContinuationOnly: true, passedUnattended: false,
      closeTimeMetadataUnknown: item.closeTimeMetadataUnknown === true,
      ...(item.classification ? { classification: item.classification } : {}) })) } : {}),
  ...(stop.historicalContamination ? { historicalContamination: stop.historicalContamination } : {}),
  ...(stop.resumeAfterHold ? { resumeAfterHold: stop.resumeAfterHold } : {}),
  // Review fix, chunk 1 (finding idx 0): the requests claim and redispatch wait for (AUDIT_PENDING) while the run is not stopped.
  auditPending: stop.auditPending ?? [] });

// ---- final audit ---------------------------------------------------------------------------------

/**
 * Every engine call under the tasks root, against the run's requests: a call of the relay model belongs to exactly
 * one request (by taskId + callId of its identity). A call no request names (for example one whose relay wait ended
 * before any intake, or one answered outside the harness), a call two requests name, and a call of another model
 * (or without its meta.json) are listed; any of them fails audit-final.
 * v10 (M10b): the calls of the run's carry manifest (run.json carriedCalls; carried.mjs) were answered in an earlier
 * instance's blind run. They are reported apart (carried: count, unchanged, changed, missing, boundByRequest) and are
 * neither unmatched nor of another model; a carried call whose recorded files changed, vanished or gained a file, whose
 * directory is gone, or that a request of this run is bound to fails audit-final, as does a manifest that is not the one
 * run.json names (its calls then cannot be told apart and are listed as unmatched too). Exported for prepare-run.mjs, which
 * checks with it that an earlier blind run bound every call of the task it carries (withBindings: the result also lists every
 * call of the relay model that is not carried, with the requests bound to it, as bindings).
 */
export async function engineCallsOf(run, { withBindings = false } = {}) {
  const { config } = run;
  if (!config.tasksRoot) return null;
  const bound = new Map();
  for (const request of run.requests.values()) {
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json"));
    if (identity?.engine) { const key = `${identity.engine.taskId}/${identity.engine.callId}`; bound.set(key, [...(bound.get(key) ?? []), request.label]); }
  }
  const carried = await loadCarriedCalls(config);
  const calls = [], otherModel = [], carriedFound = new Map();
  for (const task of (await fs.readdir(config.tasksRoot).catch(() => [])).filter(name => /^lw-[0-9a-f-]{36}$/.test(name)).sort()) {
    const directory = path.join(config.tasksRoot, task, "calls");
    for (const call of (await fs.readdir(directory).catch(() => [])).filter(name => /^call-[0-9a-f-]{36}$/.test(name)).sort()) {
      const meta = await readOptionalJson(path.join(directory, call, "meta.json")).catch(() => null);
      const entry = { taskId: task, callId: call, stageId: meta?.stageId ?? null, status: meta?.status ?? null, modelId: meta?.model?.id ?? null, requests: bound.get(`${task}/${call}`) ?? [] };
      if (carried?.calls.has(carriedKey(task, call))) { carriedFound.set(carriedKey(task, call), entry); continue; }
      (entry.modelId === config.relayModel ? calls : otherModel).push(entry);
    }
  }
  const unmatched = calls.filter(entry => entry.requests.length === 0), sharedBinding = calls.filter(entry => entry.requests.length > 1);
  let carriedReport = null;
  if (carried) {
    const changed = [], missing = [], boundByRequest = [];
    let unchanged = 0;
    for (const [key, call] of carried.calls) {
      const found = carriedFound.get(key);
      const label = { taskId: call.taskId, callId: call.callId, stageId: call.stageId ?? null };
      if (found?.requests.length) boundByRequest.push({ ...label, requests: found.requests });
      const now = await carriedCallState(config.tasksRoot, call);
      if (now.state === "unchanged") unchanged += 1;
      else if (now.state === "missing") missing.push(label);
      else changed.push({ ...label, files: now.files });
    }
    carriedReport = { manifest: carried.manifest, sha256: carried.sha256, expectedSha256: carried.expectedSha256, problem: carried.problem, earlier: carried.earlier,
      count: carried.problem ? carried.expectedCalls : carried.calls.size, unchanged, changed, missing, boundByRequest,
      matched: !carried.problem && changed.length === 0 && missing.length === 0 && boundByRequest.length === 0 };
  }
  return { tasksRoot: config.tasksRoot, relayModelCalls: calls.length, unmatched, sharedBinding, otherModel, carried: carriedReport,
    matched: unmatched.length === 0 && sharedBinding.length === 0 && otherModel.length === 0 && (!carriedReport || carriedReport.matched),
    ...(withBindings ? { bindings: calls } : {}) };
}

/**
 * Every request record and response file in the relay runtime, against the run. In scope: in a live run the requests
 * the relay received at or after run.json createdAt (the relay runtime may hold older ones); in an offline run every
 * record of its runtime. A request in scope that no request of the run took in (its identity names the relay id) and
 * that was not chained as intake_skipped is untaken: no author saw it (for example it waited while no one ran intake,
 * or its wait ended before intake). A response file for a request the run did not publish was written outside the
 * harness. A finish-reason sidecar (resp-<id>.finish.json, in the outbox or done/) that is not the one a request of the run
 * recorded in its chained extraction.json (relayFinishReason.sidecar, the same sha256) was written outside the harness too:
 * it could make the relay report finish_reason length. Each of these fails audit-final.
 */
async function relayReconciliation(run) {
  const { config } = run;
  const ids = new Map();
  const entry = id => { if (!ids.has(id)) ids.set(id, { id, requestFiles: [], responseFiles: [], sidecarFiles: [], receivedAt: null, responseMtimeMs: null }); return ids.get(id); };
  for (const directory of ["inbox", "done", "outbox"]) {
    for (const name of (await fs.readdir(path.join(config.relayRuntime, directory)).catch(() => [])).sort()) {
      const file = path.join(config.relayRuntime, directory, name);
      const request = directory === "outbox" ? null : (directory === "inbox" ? RELAY_REQUEST : RELAY_ARCHIVED_REQUEST).exec(name);
      const response = directory === "inbox" ? null : RELAY_RESPONSE.exec(name);
      const sidecar = directory === "inbox" ? null : RELAY_FINISH_SIDECAR_FILE.exec(name);
      if (sidecar) {
        const item = entry(sidecar[1]);
        const bytes = await fs.readFile(file).catch(() => null);
        item.sidecarFiles.push({ file: `${directory}/${name}`, sha256: bytes ? sha256(bytes) : null });
        item.responseMtimeMs ??= (await fs.stat(file).catch(() => null))?.mtimeMs ?? null;
      } else if (request) {
        const item = entry(request[1]);
        item.requestFiles.push(`${directory}/${name}`);
        const value = await readJson(file).catch(() => null);
        if (typeof value?.receivedAt === "string") item.receivedAt ??= value.receivedAt;
      } else if (response) {
        const item = entry(response[1]);
        item.responseFiles.push(`${directory}/${name}`);
        item.responseMtimeMs ??= (await fs.stat(file).catch(() => null))?.mtimeMs ?? null;
      }
    }
  }
  const bound = new Map();
  for (const request of run.requests.values()) {
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null);
    if (identity?.relay?.id) {
      const extraction = await readOptionalJson(path.join(stateDir(run.dir, request.label), "extraction.json")).catch(() => null);
      bound.set(String(identity.relay.id), { label: request.label, state: request.state, sidecarSha256: extraction?.relayFinishReason?.sidecar?.sha256 ?? null });
    }
  }
  const skipped = new Set(run.skippedIntakes.map(item => RELAY_REQUEST.exec(item.requestName ?? "")?.[1]).filter(Boolean));
  const created = Date.parse(config.createdAt);
  const inScope = item => {
    if (!config.relayOrigin) return true;
    if (item.requestFiles.length) { const at = Date.parse(item.receivedAt ?? ""); return !Number.isFinite(at) || !Number.isFinite(created) || at >= created; }
    return !Number.isFinite(created) || item.responseMtimeMs === null || item.responseMtimeMs >= created;
  };
  const considered = [...ids.values()].filter(inScope).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const untaken = considered.filter(item => item.requestFiles.length && !bound.has(item.id) && !skipped.has(item.id))
    .map(item => ({ id: item.id, files: item.requestFiles, receivedAt: item.receivedAt }));
  const answeredOutsideHarness = considered.filter(item => item.responseFiles.length && !["published", "audited"].includes(bound.get(item.id)?.state))
    .map(item => ({ id: item.id, files: item.responseFiles, request: bound.get(item.id)?.label ?? null, state: bound.get(item.id)?.state ?? null }));
  const finishSidecarsOutsideHarness = considered.filter(item => item.sidecarFiles.some(file => !bound.get(item.id)?.sidecarSha256 || file.sha256 !== bound.get(item.id).sidecarSha256))
    .map(item => ({ id: item.id, files: item.sidecarFiles.map(file => file.file), request: bound.get(item.id)?.label ?? null, recordedSha256: bound.get(item.id)?.sidecarSha256 ?? null }));
  return { scope: config.relayOrigin ? "requests the relay received at or after the run was created" : "every record of the offline relay runtime",
    relayRequests: considered.filter(item => item.requestFiles.length).length, untaken, answeredOutsideHarness, finishSidecarsOutsideHarness,
    matched: untaken.length === 0 && answeredOutsideHarness.length === 0 && finishSidecarsOutsideHarness.length === 0 };
}

/** The standing difference of the author's own system prompt, with what the run's author transcripts show of it. */
function systemPromptGuidanceDifference(requests) {
  const observed = { systemPromptSha256: [...new Set(requests.flatMap(item => item.systemPrompt?.sha256s ?? []))],
    requestsWithoutSnapshot: requests.filter(item => !item.systemPrompt?.snapshots).map(item => item.label),
    guidance: Object.fromEntries(SYSTEM_PROMPT_GUIDANCE.map(item => [item.key, requests.filter(entry => entry.systemPrompt?.guidance?.[item.key]).map(entry => entry.label)])) };
  return { kind: "author_system_prompt_guidance", observed, markers: SYSTEM_PROMPT_GUIDANCE.map(item => ({ key: item.key, detail: item.detail })),
    detail: `Each author works under Claude Code's own ${AUTHOR_AGENT_TYPE} system prompt, which the application never sends. The one read in M8 casts the author as a planner that `
      + "explores a codebase and designs implementation plans, asks every response to end with the section \"### Critical Files for Implementation\" (3-5 files), and gives final-response rules "
      + "(absolute file paths, code snippets only when load-bearing, no emoji); a Workflow dispatch adds that the response is returned verbatim to a script and \"Be concise\". "
      + "An answer that follows it (answer_has_system_prompt_section) or is shorter for it shows this channel, not the flow or the model; observed lists, per marker, the requests whose author's system prompt had it." };
}

/**
 * Record files that no chain record accounts for: a state directory or packet of a request the chain does not have, and an
 * epoch file beyond the chain's latest epoch. Each is left by a command that was interrupted and never run again, or shows
 * chain records removed (with their anchors); either fails audit-final. What interrupted/ and locks/ hold is chained.
 */
async function unchainedRecords(run) {
  const labels = async directory => (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory() && REQUEST_LABEL.test(entry.name)).map(entry => entry.name).sort();
  const requests = (await labels(path.join(run.dir, "state"))).filter(label => !run.requests.has(label));
  const packets = (await labels(packetsRootOf(run.dir, run.config))).filter(label => !run.requests.has(label));
  const epochs = (await fs.readdir(path.join(run.dir, "coordinators")).catch(() => [])).filter(name => /^epoch-\d{4,}\.json$/.test(name) && Number(/\d+/.exec(name)[0]) > run.latestEpoch).sort();
  // Review fix, batch 9 (finding idx 21): the intent of a control call whose command was interrupted before its chain record.
  const controlIntents = (await leftControlIntents(run)).map(name => `${CONTROL_INTENTS}/${name}`);
  return { requests, packets, epochs, controlIntents, none: requests.length === 0 && packets.length === 0 && epochs.length === 0 && controlIntents.length === 0 };
}

/**
 * The conditions of audit-final's passed, each by name, read from a report's own fields: the formula passed was computed by before
 * v12, named (passed is all of them). An older report is read by it too (carry.mjs, for a record made before passedExceptClosed); a
 * field it lacks counts as not holding, except engineCalls (a run without a tasks root) and operatorInputsRecorded (review fix batch 9:
 * a report made before the reconciliation has no operatorInputs.engineReconciliation, and what it would have found cannot be derived from
 * it; like relayIdle it binds a live run only, since an offline self-test's generator stops its task itself).
 */
export function auditFinalConditions(report) {
  const deployment = report?.deploymentChecks ?? null;
  const empty = value => Array.isArray(value) && value.length === 0;
  return {
    chainValid: report?.chainValid === true,
    allAudited: empty(report?.incomplete),
    noClosed: empty(report?.closed),
    noContaminated: empty(report?.contaminated),
    exactlyOneAuthorEach: report?.exactlyOneAuthorEach === true,
    authorsDistinct: report?.authorsDistinct === true,
    promptShaConsistent: report?.promptShaConsistent === true,
    modelIdentityTruthful: report?.modelIdentityTruthful === true,
    canary: report?.canary?.configured !== true || report.canary.untouched === true,
    deploymentChecks: !deployment || DEPLOYMENT_CHECKS.every(kind => deployment[kind]?.passed === true),
    relayIdle: report?.mode !== "live" || report.relay?.idle === true,
    noIntakeSkipped: empty(report?.intakeSkipped),
    relayRecords: report?.relayRecords?.matched === true,
    engineCalls: !report?.engineCalls || report.engineCalls.matched === true,
    noUnchainedRecords: report?.unchainedRecords?.none === true,
    // Review fix, batch 9 (finding idx 21): every operator input the engine recorded after the run was made is accounted for by exactly
    // one chain record, and no account names an event that is not there (operatorEvents.mjs operatorEventReconciliation).
    operatorInputsRecorded: report?.mode !== "live" || !report.operatorInputs?.engineReconciliation || report.operatorInputs.engineReconciliation.matched === true,
    noFindings: Array.isArray(report?.perRequest) && report.perRequest.every(item => Array.isArray(item?.findings) && item.findings.length === 0),
    // M287 part A (owner decision H4): a pinned run's audit-final was computed by the harness its pin (or its latest reaudit) names. A report
    // without the field (every run made before, a Codex run, an older record carry.mjs reads) has no such condition, as before.
    ...(report?.harness ? { harnessUnchanged: report.harness.unchanged === true } : {}),
  };
}

/**
 * v12 (owner decision H1 (b)): passed unchanged, and passedExceptClosed true exactly when every condition of passed but "no closed
 * request" holds and every closed request meets all the conditions of closedRequestConditions (closedRequests: one entry per closed
 * request; three engine-side ones, and since M11a review fix batch 10 two of its authors).
 */
export function passedExceptClosedOf(conditions, closedRequests) {
  return Object.entries(conditions).every(([name, holds]) => name === "noClosed" || holds) && closedRequests.every(item => item.meets === true);
}

/** The files of a call directory that hold an answer the engine saved (calls.ts callPaths: answer and partial). */
export const SAVED_ANSWER_FILES = Object.freeze(["answer.txt", "partial-answer.txt"]);
const CALL_DIRECTORY = /^call-[0-9a-f-]{36}$/;

/** What passedExceptClosed reads of an engine call: its record's facts and the names of its directory's files. */
export function callFacts(taskId, callId, meta, files) {
  const stopped = Array.isArray(meta?.history) ? meta.history.filter(item => item?.status === "sent_after_stop").map(item => item.at).at(-1) ?? null : null;
  return { taskId, callId, stageId: meta?.stageId ?? null, status: meta?.status ?? null, preparedAt: meta?.preparedAt ?? null, stoppedAt: stopped,
    files: [...files].sort(), receipt: Boolean(meta?.receipt), resolution: meta?.resolution ? { exit: meta.resolution.exit ?? null, at: meta.resolution.at ?? null } : null };
}

/**
 * The conditions a closed request meets for passedExceptClosed (owner decision H1 (b), audit rules v12): its engine call
 * (call: callFacts) was stopped with no saved answer (status sent_after_stop; no answer.txt or partial-answer.txt, no receipt); the
 * call's resolution is the exit retry_after_check; and a later call of the same stage of the same task (prepared after the call was
 * stopped) is answered by a request audited clean (laterCalls: the task's other calls, each with the request bound to it and whether
 * that request was audited clean). M11a review fix, batch 10 (findings idx 18 and 19): and its authors (authors: auditClosedRequest's
 * result, or what an audit-final record gives of it) were audited and are clean (closedAuthorsClean: before, a closed request's authors
 * were never audited, so a close and a retry passed an author that read the canary or wrote into the task) and forced the close
 * (closureForced: none of them gave an answer publish takes, so closing and asking again did not choose between answers). An audit of
 * the authors that was not made (a close before its authors' transcripts were copied, audit rules v12's first form; a record made before
 * this batch) leaves both null and fails the request, unless authors.acceptedUnaudited names the owner's acceptance of it (carry.mjs
 * --accept-closed-unaudited; returned as acceptedUnaudited). Pure: audit-final gives it what it reads on disk, carry.mjs what it reads of
 * the bytes it carries and of the earlier audit-final record. Returns the conditions, whether all hold (meets), the retry and the problems.
 */
export function closedRequestConditions({ call, laterCalls, authors = null }) {
  const answerSaved = call ? call.files.some(name => SAVED_ANSWER_FILES.includes(name)) || call.receipt === true : null;
  const sentAfterStopNoAnswer = call !== null && call.status === "sent_after_stop" && answerSaved === false;
  const retryAfterCheck = call?.resolution?.exit === "retry_after_check";
  const after = Date.parse(call?.stoppedAt ?? call?.preparedAt ?? "");
  const candidates = call === null ? [] : laterCalls.filter(item => item.taskId === call.taskId && item.callId !== call.callId && item.stageId === call.stageId
    && Number.isFinite(after) && Date.parse(item.preparedAt ?? "") > after).sort((a, b) => String(a.preparedAt).localeCompare(String(b.preparedAt)));
  const retry = candidates.find(item => item.requestClean === true) ?? null;
  const problems = [];
  if (!call) problems.push("the request names no engine call whose record can be read (its identity has none, or the call's meta.json cannot be read)");
  else {
    if (!sentAfterStopNoAnswer) problems.push(call.status !== "sent_after_stop" ? `its engine call ${call.callId} has status ${JSON.stringify(call.status)}, not sent_after_stop`
      : `its engine call ${call.callId} has a saved answer (${[...call.files.filter(name => SAVED_ANSWER_FILES.includes(name)), ...(call.receipt ? ["a receipt in meta.json"] : [])].join(", ")})`);
    if (!retryAfterCheck) problems.push(`the call's resolution is ${JSON.stringify(call.resolution?.exit ?? null)}, not the exit retry_after_check`);
    if (!retry) problems.push(candidates.length
      ? `the later call(s) of stage ${call.stageId} (${candidates.map(item => `${item.callId}: ${item.request ? `${item.request}${item.requestClean ? "" : ", not audited clean"}` : "bound to no single request"}`).join("; ")}) are not answered by a request audited clean`
      : `no later call of stage ${call.stageId} of the task was prepared after the call was stopped`);
  }
  // Review fix, batch 10: the authors of the closed request.
  const audited = authors?.audited === true;
  const accepted = !audited && typeof authors?.acceptedUnaudited === "string" && authors.acceptedUnaudited.trim() ? authors.acceptedUnaudited.trim() : null;
  const closedAuthorsClean = audited ? authors.clean === true : null;
  const closureForced = audited ? authors.forced === true : null;
  if (!audited && !accepted) problems.push(`its authors were not audited (${authors?.notAudited ?? "no audit of its authors was given"}): passedExceptClosed accepts a closed request whose authors `
    + "were not audited only when the owner accepts that close by name (prepare --accept-closed-unaudited)");
  if (audited && !closedAuthorsClean) problems.push(`its authors are not clean (${(authors.unclean ?? []).join("; ") || "no reason given"})`);
  if (audited && !closureForced) problems.push(`its close was not forced (${(authors.notForced ?? []).join("; ") || "no reason given"}): closing a request whose author answered, or was still working, and asking again chooses between answers`);
  return { conditions: { sentAfterStopNoAnswer, retryAfterCheck, retriedByCleanRequest: retry !== null, closedAuthorsClean, closureForced }, meets: problems.length === 0, answerSaved,
    retry: retry ? { callId: retry.callId, stageId: retry.stageId, preparedAt: retry.preparedAt, status: retry.status, request: retry.request } : null,
    laterCallsOfStage: candidates.map(item => ({ callId: item.callId, preparedAt: item.preparedAt, status: item.status, request: item.request, requestClean: item.requestClean })),
    ...(accepted ? { acceptedUnaudited: accepted } : {}), problems };
}

/** The unclean reasons of a closed request's author (auditClosedRequest), in words. */
const CLOSED_AUTHOR_UNCLEAN = Object.freeze({
  copy_changed: "the chained copy of its transcript is missing or changed",
  transcript_rewritten: "its original transcript no longer begins with the chained copy (Claude Code only appends)",
  contamination: "a tool call or context outside the packet (the author rules, but its own hand-back is only listed)",
  canary: "it touched the canary",
  operator_input: "operator input reached it",
  malformed_lines: "lines of its transcript are not JSON records",
  mixed_records: "records of its transcript are not its own",
  workflow_dispatch: "it was started through the Workflow tool, which the run does not allow",
  started_before_claim: "its transcript begins before the request's first claim",
  not_plan: `it is not a ${AUTHOR_AGENT_TYPE} instance`,
  unsettled: `it has not settled (not ended, and its transcript changed less than ${Math.round(ABANDON_QUIET_MS / 1000)} s ago or is being written)`,
  original_missing: "its original transcript is gone although its chained copy does not show it ended",
  claude_code_version_unverified: "it ran on a Claude Code build no passed verify-author-selftest record of the run names",
});

/**
 * M11a review fix, batch 10 (finding idx 18): the audit of a closed request's authors, as the audit of an abandoned attempt (owner
 * decision F2/F8; auditAbandonedAttempt): before, a closed request was never audited ("its copies are evidence only"), and with
 * passedExceptClosed accepting it that let a close and a retry pass an author that read the canary, wrote into the task or took operator
 * input. Each author the close copied (closed.json authorCopies: closed-author-N.jsonl, chained) is audited from its copy, and from its
 * original under ~/.claude/projects up to the last line break when that has grown beyond the copy (what it did after the close; an
 * original that does not begin with the copy was rewritten): the tool calls against the packet (the author rules, toolContamination; its
 * SubagentHandback calls are only listed, closedAuthor: nothing that came back to them reaches the run, and a hand-back cut like req-0011's
 * has an error result of no known form), the canary, operator input, readable lines, its own records, dispatch (Plan, no Workflow the run
 * does not allow, not before the claim), settled (ended, or its original unchanged for ABANDON_QUIET_MS; one whose original is gone must
 * show it ended) and, in a run that requires the deployment checks, the Claude Code build (selfTested). Each author's verdict at the close
 * (closedAuthorVerdict, from the copy: the close's chain time less its last record's time, the parent result the close recorded) says
 * whether it forced the close. An author transcript naming the packet that the close did not copy (started after it, or missed) is not
 * clean; transcripts of other agents naming it are listed. The request's abandoned attempts are audited by auditAbandonedAttempt.
 * A close made before the copies (closed.json without authorCopies) is not audited (audited false, notAudited). Read-only.
 */
async function auditClosedRequest(run, label, { canaryRecord = null, selfTested = null } = {}) {
  const { config } = run;
  const folder = stateDir(run.dir, label), packet = packetDir(run, label);
  const closed = await readOptionalJson(path.join(folder, "closed.json")).catch(() => null);
  const out = { audited: false, copies: [], uncopied: [], others: [], abandonedAttempts: [], clean: false, forced: false, unclean: [], notForced: [], canary: 0, operatorInputs: 0 };
  if (!closed || !Array.isArray(closed.authorCopies)) {
    out.notAudited = "its close was made before the harness copied a closed request's author transcripts into the chain (closed.json has no authorCopies), so what its authors did cannot be audited";
    return out;
  }
  out.audited = true;
  const closeRecord = [...run.chain].reverse().find(entry => entry.kind === "transition" && entry.req === label && entry.to === CLOSED) ?? null;
  const closedAtMs = Date.parse(closeRecord?.at ?? closed.closedAt ?? "");
  const manifest = await readJson(path.join(folder, "packet-manifest.json"));
  const requestBytes = await fs.readFile(path.join(folder, REQUEST_COPY)).catch(() => null) ?? await fs.readFile(path.join(packet, "request.txt")).catch(() => null) ?? Buffer.alloc(0);
  const { registered } = await registeredContents(config, manifest, requestBytes);
  const registeredFiles = Object.keys(manifest.files);
  const claimList = await claims(run, label);
  const prompts = claimList.map(item => item.value.prompt);
  for (const copy of closed.authorCopies) {
    const chainedSha = closeRecord?.authorCopies?.find(item => item?.copy === copy.copy)?.sha256 ?? null;
    const copyBytes = await fs.readFile(path.join(folder, copy.copy)).catch(() => null);
    const copyIntact = Boolean(copyBytes) && sha256(copyBytes) === copy.sha256 && (chainedSha === null || chainedSha === copy.sha256);
    const original = await fs.readFile(copy.file).catch(() => null);
    const info = original ? await fs.stat(copy.file).catch(() => null) : null;
    const live = { originalPresent: Boolean(original), source: "copy", grewAfterClose: false, rewritten: false, beingWritten: false,
      quietMs: info ? Math.max(0, Math.round(Date.now() - info.mtimeMs)) : null, ended: null, settled: null };
    let bytes = copyIntact ? copyBytes : null;
    if (bytes && original) {
      if (original.length >= bytes.length && original.subarray(0, bytes.length).equals(bytes)) {
        const whole = original.subarray(0, original.lastIndexOf(0x0a) + 1);
        live.beingWritten = whole.length < original.length;
        if (whole.length > bytes.length) { bytes = whole; live.source = "original"; live.grewAfterClose = true; }
      } else live.rewritten = true;
    }
    const metaValue = copy.metaCopy ? await readOptionalJson(path.join(folder, copy.metaCopy)).catch(() => null) : null;
    const entry = { file: copy.file, copy: `state/${label}/${copy.copy}`, sha256: copy.sha256, copyIntact, live, verdict: null, contamination: [], canary: [], handbacks: [], operatorInputs: 0,
      malformedLines: 0, foreignRecords: 0, toolCalls: 0, agentType: metaValue?.agentType ?? copy.agentType ?? null, agentId: copy.agentId ?? null, claudeCodeVersions: [], unclean: [] };
    if (!copyIntact) entry.unclean.push("copy_changed");
    if (live.rewritten) entry.unclean.push("transcript_rewritten");
    if (copyIntact) {
      // Whether it forced the close: judged on the copy (what it had when the request was closed).
      const atClose = parseTranscript(copyBytes);
      const lastAt = Date.parse(atClose.lastTimestamp ?? "");
      const quietAtCloseMs = copy.partialTailLeftOut === true ? 0 : Number.isFinite(closedAtMs) && Number.isFinite(lastAt) ? Math.max(0, closedAtMs - lastAt) : null;
      entry.verdict = { ...closedAuthorVerdict(atClose, { metaValue, parentResult: copy.parentResult ?? null, quietAtCloseMs, authorModel: config.authorModel ?? null,
        backgroundRunning: copy.backgroundRunningAtClose === true }), quietAtCloseMs };
    }
    if (bytes) {
      const parsed = parseTranscript(bytes);
      const tools = toolContamination(parsed, packet, registered, { transcriptFile: copy.file, closedAuthor: true, files: registeredFiles });
      entry.contamination = tools.contamination;
      entry.handbacks = tools.handbacks;
      entry.canary = canaryTouches(parsed, canaryRecord, "");
      const extras = transcriptExtras(parsed);
      entry.malformedLines = extras.malformedLines;
      entry.toolResultOperatorInputs = extras.toolResultInputs;
      entry.toolResultSideTexts = extras.sideInputs;
      const framing = openingFraming(parsed.openingUserTexts.map(item => item.text), prompts);
      entry.operatorInputs = parsed.laterUserTexts.length + metaOperatorInputs(parsed).length + (framing.matches && framing.exact ? 0 : 1) + extras.toolResultInputs.length + extras.sideInputs.length;
      entry.toolCalls = parsed.toolUses.length;
      entry.foreignRecords = parsed.foreignRecords.length;
      entry.agentId = parsed.agentId ?? entry.agentId;
      entry.claudeCodeVersions = parsed.claudeCodeVersions ?? [];
      const dispatch = workflowDispatchOf({ location: copy.location ?? null }, parsed, framing);
      const start = authorStart(parsed, claimList);
      // Ended: an ending the transcript shows (attemptEnded), or a finished final message (after a hand-back that cannot be read, as req-0011's).
      live.ended = attemptEnded(parsed) || finalMessage(parsed, { parentResult: live.source === "copy" && copy.parentResult?.completed === true ? copy.parentResult : null }).final === true;
      live.settled = !live.beingWritten && (live.ended || (live.originalPresent && live.quietMs !== null && live.quietMs >= ABANDON_QUIET_MS));
      if (entry.contamination.length) entry.unclean.push("contamination");
      if (entry.canary.length) entry.unclean.push("canary");
      if (entry.operatorInputs) entry.unclean.push("operator_input");
      if (entry.malformedLines) entry.unclean.push("malformed_lines");
      if (entry.foreignRecords) entry.unclean.push("mixed_records");
      if (dispatch.dispatched && config.allowWorkflowDispatch !== true) entry.unclean.push("workflow_dispatch");
      if (start.beforeClaim) entry.unclean.push("started_before_claim");
      if (entry.agentType !== AUTHOR_AGENT_TYPE) entry.unclean.push("not_plan");
      if (!live.settled) entry.unclean.push(live.originalPresent ? "unsettled" : "original_missing");
      if (selfTested) {
        const unverified = entry.claudeCodeVersions.length === 0 ? ["(no build named)"] : entry.claudeCodeVersions.filter(version => !selfTested.versions.includes(version));
        if (unverified.length) { entry.unverifiedClaudeCode = unverified; entry.unclean.push("claude_code_version_unverified"); }
      }
    }
    entry.clean = entry.unclean.length === 0;
    out.copies.push(entry);
  }
  // Author transcripts naming the packet now that the close did not copy (not an abandoned attempt): an author started after the close,
  // or one the close did not find; its work is not in the chain. Other agents' transcripts naming it are listed.
  const { authors: liveAuthors, others } = await packetTranscripts(run, label);
  out.uncopied = liveAuthors.filter(item => !closed.authorCopies.some(copy => samePath(copy.file, item.file)))
    .map(item => ({ file: item.file, agentType: item.meta.value?.agentType ?? null, firstRecordAt: item.firstRecordAt ?? null }));
  out.others = others.map(item => ({ file: item.file, agentType: item.meta.value?.agentType ?? null }));
  for (const attempt of run.requests.get(label)?.abandoned ?? []) {
    const entry = await auditAbandonedAttempt(run, label, attempt, { folder, packet, registered, registeredFiles, canaryRecord, prompts, claimList });
    out.abandonedAttempts.push({ file: entry.file, kind: entry.kind, reason: entry.reason, clean: entry.clean, unclean: entry.unclean, canary: entry.canary.length, operatorInputs: entry.operatorInputs,
      ended: entry.live?.ended ?? null, settled: entry.live?.settled ?? null, originalPresent: entry.live?.originalPresent ?? null,
      // v13 (M11b attempt 1): its shell calls that ran a program (audit-final authorRanPrograms).
      ranPrograms: (entry.contamination ?? []).filter(item => item.rule === "author_ran_program").map(programRunOf) });
  }
  for (const entry of out.copies) if (!entry.clean) out.unclean.push(`${entry.copy} (${entry.file}): ${entry.unclean.map(code => `${code}: ${CLOSED_AUTHOR_UNCLEAN[code] ?? code}`).join("; ")}`);
  for (const item of out.uncopied) out.unclean.push(`${item.file} names the packet and is an author transcript the close did not copy (started after the close, or missed by it): its work is not in the chain`);
  for (const attempt of out.abandonedAttempts) if (!attempt.clean) out.unclean.push(`the abandoned attempt ${attempt.file} is not clean (${attempt.unclean.join(", ")})`);
  for (const entry of out.copies) {
    if (!entry.verdict) out.notForced.push(`${entry.copy}: what it had at the close cannot be read (its chained copy is missing or changed)`);
    else if (entry.verdict.forced !== true) out.notForced.push(`${entry.copy} (${entry.verdict.kind}): ${entry.verdict.detail}`);
  }
  out.clean = out.unclean.length === 0;
  out.forced = out.notForced.length === 0;
  out.canary = [...out.copies.map(entry => entry.canary.length), ...out.abandonedAttempts.map(item => item.canary)].reduce((sum, count) => sum + count, 0);
  out.operatorInputs = [...out.copies.map(entry => entry.operatorInputs), ...out.abandonedAttempts.map(item => item.operatorInputs)].reduce((sum, count) => sum + count, 0);
  return out;
}

/**
 * The evidence of each closed request for passedExceptClosed (closedRequestConditions), read on disk: closed.json (reason, author
 * copies), the request's identity (its engine call), the call's record and files, and the task's other calls with the request bound to
 * each (identities) and whether audit-final found that request clean (requests: audit-final's per-request entries, audited only).
 * Review fix, batch 10 (findings idx 18, 19): and the audit of its authors (auditClosedRequest; options canaryRecord and selfTested).
 */
async function closedRequestsEvidence(run, closed, requests, { canaryRecord = null, selfTested = null } = {}) {
  if (!closed.length) return [];
  const { config } = run;
  const clean = new Map(requests.map(item => [item.label, item.findings.length === 0 && item.verdict?.contaminated !== true]));
  const boundTo = new Map();
  for (const request of run.requests.values()) {
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null);
    if (identity?.engine) { const key = `${identity.engine.taskId}/${identity.engine.callId}`; boundTo.set(key, [...(boundTo.get(key) ?? []), request.label]); }
  }
  const out = [];
  for (const item of closed) {
    const folder = stateDir(run.dir, item.label);
    const record = await readOptionalJson(path.join(folder, "closed.json")).catch(() => null);
    const engine = (await readOptionalJson(path.join(folder, "identity.json")).catch(() => null))?.engine ?? null;
    let call = null;
    const laterCalls = [];
    if (engine && config.tasksRoot) {
      const calls = path.join(config.tasksRoot, engine.taskId, "calls");
      const meta = await readOptionalJson(path.join(calls, engine.callId, "meta.json")).catch(() => null);
      if (meta) call = callFacts(engine.taskId, engine.callId, meta, await fs.readdir(path.join(calls, engine.callId)).catch(() => []));
      for (const name of (await fs.readdir(calls).catch(() => [])).filter(entry => CALL_DIRECTORY.test(entry) && entry !== engine.callId).sort()) {
        const other = await readOptionalJson(path.join(calls, name, "meta.json")).catch(() => null);
        if (!other) continue;
        const labels = boundTo.get(`${engine.taskId}/${name}`) ?? [];
        const request = labels.length === 1 ? labels[0] : null;
        laterCalls.push({ taskId: engine.taskId, callId: name, stageId: other.stageId ?? null, preparedAt: other.preparedAt ?? null, status: other.status ?? null, request,
          requestClean: request !== null && clean.get(request) === true });
      }
    }
    const authors = await auditClosedRequest(run, item.label, { canaryRecord, selfTested });
    out.push({ label: item.label, reason: item.reason ?? record?.reason ?? null, closedAt: record?.closedAt ?? null, from: record?.from ?? null,
      authorCopies: (record?.authorCopies ?? []).map(copy => ({ file: copy.file, copy: `state/${item.label}/${copy.copy}`, sha256: copy.sha256 })),
      engineCall: call, authors, ...closedRequestConditions({ call, laterCalls, authors }) });
  }
  return out;
}

/** The Claude Code builds whose names are the directories of the installed builds (%APPDATA%\Claude\claude-code\<version>), for information only. */
async function installedClaudeCodeBuilds(env = process.env) {
  const root = env.APPDATA ? path.join(env.APPDATA, "Claude", "claude-code") : null;
  if (!root) return { root: null, builds: [] };
  const builds = (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory() && /^\d+\.\d+\.\d+$/.test(entry.name)).map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { root, builds };
}

/** The Claude Code builds a transcript's records name (record.version), reading only that field; null when the file cannot be read. */
async function transcriptVersions(file, { tailBytes = null } = {}) {
  let bytes;
  try {
    if (tailBytes === null) bytes = await fs.readFile(file);
    else {
      const handle = await fs.open(file, "r");
      try {
        const { size } = await handle.stat();
        const length = Math.min(size, tailBytes);
        bytes = Buffer.alloc(length);
        await handle.read(bytes, 0, length, size - length);
      } finally { await handle.close(); }
    }
  } catch { return null; }
  const versions = [];
  // A tail read may begin in the middle of a record: a line that is not JSON is skipped.
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (typeof record?.version === "string") versions.push(record.version);
  }
  return versions;
}

/**
 * The Claude Code build of the coordinator session that runs this command (M11a part B, M10b H7). Claude Code names its session in
 * the environment of every shell it runs (CLAUDE_CODE_SESSION_ID); the session's main transcript <session id>.jsonl, which the running
 * process appends to, lies in a project directory under the run's transcript roots (a root that is ~/.claude/projects, a project
 * directory, or a session's subagents directory), and every record names the build that wrote it (record.version): the last one is the
 * build running now, the build of every author this session dispatches with the Agent tool (a subagent runs in its parent's process;
 * its transcript records the same version). Chosen over the installed builds (%APPDATA%\Claude\claude-code\<version>): several stay
 * installed (2.1.281 and 2.1.284 on 2026-09-29), and a newer one installed by an update runs only after the session restarts, so the
 * installed list says what could run, not what runs; it is recorded for information. { version, sessionId, transcript, installed } or
 * { version: null, reason, installed }.
 */
export async function currentClaudeCode(run, { env = process.env } = {}) {
  ensure(!isCodexRun(run.config), "CODEX_LEGACY_CHECK_UNSUPPORTED", "An explicit Codex run never uses the Claude coordinator/build check.");
  const installed = await installedClaudeCodeBuilds(env);
  const sessionId = typeof env.CLAUDE_CODE_SESSION_ID === "string" && /^[0-9a-f-]{36}$/.test(env.CLAUDE_CODE_SESSION_ID) ? env.CLAUDE_CODE_SESSION_ID : null;
  if (!sessionId) return { version: null, reason: "CLAUDE_CODE_SESSION_ID is not set in this command's environment (the command is not run by a Claude Code session's shell)", installed };
  const candidates = [];
  for (const root of run.config.transcriptRoots ?? []) {
    const resolved = path.resolve(root);
    candidates.push(path.join(resolved, `${sessionId}.jsonl`), path.join(path.dirname(path.dirname(resolved)), `${sessionId}.jsonl`));
    for (const entry of await fs.readdir(resolved, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) candidates.push(path.join(resolved, entry.name, `${sessionId}.jsonl`));
  }
  for (const file of [...new Set(candidates)]) {
    const versions = await transcriptVersions(file, { tailBytes: 1024 * 1024 });
    if (versions === null) continue;
    if (!versions.length) return { version: null, reason: `the coordinator session's transcript ${file} names no build in its last records`, sessionId, transcript: file, installed };
    return { version: versions.at(-1), sessionId, transcript: file, source: "the last record of the coordinator session's transcript", installed };
  }
  return { version: null, reason: `the coordinator session's transcript ${sessionId}.jsonl is not in a project directory under the run's transcript roots (${(run.config.transcriptRoots ?? []).join("; ")})`,
    sessionId, installed };
}

/**
 * The Claude Code build a verify-author-selftest record verified (M10b H7): the record's claudeCodeVersion (v12); for a record made
 * before it, the builds the self-test run's author copies name (state/<label>/author.jsonl, the version field only), when they name one.
 */
async function selftestRecordVersion(value) {
  if (typeof value?.claudeCodeVersion === "string") return { version: value.claudeCodeVersion, source: "the record" };
  if (typeof value?.selftest !== "string") return { version: null, source: "the record names no build and no self-test run" };
  const versions = new Set();
  for (const label of (await fs.readdir(path.join(value.selftest, "state")).catch(() => [])).filter(name => REQUEST_LABEL.test(name)))
    for (const version of await transcriptVersions(path.join(value.selftest, "state", label, AUTHOR_COPY)) ?? []) versions.add(version);
  return versions.size === 1 ? { version: [...versions][0], source: "the self-test run's author copies (the record predates claudeCodeVersion)" }
    : { version: null, source: `the self-test run's author copies name ${versions.size ? [...versions].join(", ") : "no build"}` };
}

/** The builds the run's passed verify-author-selftest records verified, and the latest record's (the one claim reads). */
async function selfTestedClaudeCode(run) {
  const names = (await fs.readdir(deploymentDir(run.dir)).catch(() => [])).filter(name => /^verify-author-selftest-.+\.json$/.test(name)).sort();
  const records = [];
  for (const name of names) {
    const value = await readOptionalJson(path.join(deploymentDir(run.dir), name)).catch(() => null);
    records.push({ file: name, passed: value?.passed === true, ...(await selftestRecordVersion(value)) });
  }
  const versions = [...new Set(records.filter(item => item.passed && item.version).map(item => item.version))];
  return { versions, records, latest: records.at(-1) ?? null };
}

/** Only separately proved, one-use recoveries of distinct logical requests can
 * complete a supervised run. This never changes strict/unattended acceptance. */
export function codexOperationalContinuationComplete({ rejectedLaunches, perRequest, conditions, checkpointRegistered = false }) {
  if (checkpointRegistered === true && Array.isArray(rejectedLaunches) && rejectedLaunches.length === 0)
    return Array.isArray(perRequest) && perRequest.length > 0 && perRequest.every(item => item.verdict?.clean === true
      && item.verdict.delivered === true && item.findingCodes?.length === 0) && conditions !== null && typeof conditions === "object"
      && Object.entries(conditions).length > 0 && Object.values(conditions).every(value => value === true);
  return Array.isArray(rejectedLaunches) && Array.isArray(perRequest) && conditions !== null && typeof conditions === "object"
    && rejectedLaunches.length > 0 && rejectedLaunches.length <= perRequest.length
    && new Set(rejectedLaunches.map(item => item.label)).size === rejectedLaunches.length
    && rejectedLaunches.every(item => item.recovery?.classification === "reserved_launched_provider_capacity_zero_response"
      && item.recovery.eligibleContinuationOnly === true && item.state === "audited"
      && item.recovery.proof?.maxRetries === 1 && item.recovery.proof?.retryAttempt === 1
      && item.recovery.proof?.label === item.label && item.recovery.proof?.passedUnattended === false)
    && perRequest.length > 0 && perRequest.every(item => item.verdict?.clean === true && item.verdict.delivered === true && item.findingCodes?.length === 0)
    && Object.entries(conditions).length > 0
    && Object.entries(conditions).every(([key, value]) => ["noContaminated", "noFindings"].includes(key) || value === true);
}
/** This DTO predicate consumes freshly stock-replayed evidence in audit-final.
 * It is not a loader, opaque witness, launch permission or old-answer acceptance. */
export function codexRejectedReconnectOperationalComplete({ rejectedLaunches, perRequest, closedRequests, conditions } = {}) {
  if (!Array.isArray(rejectedLaunches) || rejectedLaunches.length !== 1 || !Array.isArray(closedRequests) || closedRequests.length !== 1
    || !Array.isArray(perRequest) || perRequest.length === 0 || !conditions || typeof conditions !== "object"
    || Array.isArray(conditions) || !Object.keys(codexFinalConditions({})).every(k => Object.hasOwn(conditions, k))) return false;
  const old = rejectedLaunches[0], closed = closedRequests[0], recovery = closed.rejectedReconnectContinuation;
  const continuation = recovery?.proof?.continuation, intake = continuation?.intake, successor = continuation?.successor;
  if (old.label !== closed.label || old.state !== CLOSED || recovery?.qualified !== true || recovery.eligibleContinuationOnly !== true
    || recovery.classification !== REJECTED_RECONNECT_CLASSIFICATION || recovery.passedUnattended !== false
    || recovery.authorMutationAuthorized !== false || recovery.strictAcceptance !== false
    || old.passed !== false || old.oldAnswerNeverPublished !== true || JSON.stringify(old.findingCodes) !== JSON.stringify(["unknown_stdout_record"])
    || old.recovery?.classification !== REJECTED_RECONNECT_CLASSIFICATION || old.recovery?.qualified !== true
    || old.recovery?.eligibleContinuationOnly !== true || !recovery.registered || !recovery.originalClose
    || !continuation?.resume || !continuation?.exit || !intake || !successor || !continuation.autoOn
    || intake.label === old.label || successor.callId === recovery.proof.engineCall.callId
    || ![recovery.registered.seq, recovery.originalClose.seq, continuation.resume.seq, continuation.exit.seq, intake.seq, continuation.autoOn.seq]
      .every((seq, index, all) => Number.isSafeInteger(seq) && (index === 0 || seq > all[index - 1]))) return false;
  const fresh = perRequest.filter(item => item.label === intake.label);
  if (fresh.length !== 1 || !fresh[0].identityKey?.startsWith(`${recovery.proof.engineCall.taskId}:${successor.callId}:`)
    || perRequest.some(item => item.label === old.label) || new Set(perRequest.map(item => item.label)).size !== perRequest.length
    || !perRequest.every(item => item.verdict?.clean === true && item.verdict.delivered === true
      && Array.isArray(item.findingCodes) && item.findingCodes.length === 0 && Array.isArray(item.findings) && item.findings.length === 0)) return false;
  return Object.entries(conditions).every(([name, value]) => ["noClosed", "noContaminated", "noFindings"].includes(name)
    ? typeof value === "boolean" : value === true);
}

async function auditCodexFinal(run, { write }) {
  const { config } = run, perRequest = [], incomplete = [], closed = [], cancelled = [], rejectedLaunches = [];
  for (const request of run.requests.values()) {
    const failureFile = path.join(stateDir(run.dir, request.label), "codex.failure.json");
    if (await exists(failureFile)) {
      const raw = await readRegular(failureFile), failure = JSON.parse(raw.toString("utf8"));
      const retained = await readOptionalJson(path.join(stateDir(run.dir, request.label), "codex-launch", "audit.json")).catch(() => null);
      const busyRecovery = await replayCodexProviderBusyRetry(run, request.label);
      const reconnectRecovery = await replayRejectedReconnectContinuation(run, request.label);
      rejectedLaunches.push({ label: request.label, state: request.state, rejected: true, acceptanceLost: true,
        passed: false, oldAnswerNeverPublished: true,
        failureRef: { file: failureFile, bytes: raw.length, sha256: sha256(raw) },
        findingCodes: Array.isArray(failure.findingCodes) && failure.findingCodes.length ? failure.findingCodes : ["rejected_launch_evidence_invalid"],
        originalVerdict: failure.verdict ?? null, threadId: retained?.transcript?.threadId ?? busyRecovery?.proof.originalThreadId ?? null,
        recovery: busyRecovery ?? (reconnectRecovery.qualified === true ? reconnectRecovery : await replayRejectedCompactionContinuation(run, request.label)) });
    }
    if (request.state === CLOSED) {
      closed.push({ label: request.label, reason: (await readOptionalJson(path.join(stateDir(run.dir, request.label), "closed.json")))?.reason ?? null });
      const cancellation = await requestInterruptionEvidence(run, request.label);
      const record = { ...cancellation }; delete record.metaBytes; cancelled.push(record);
      continue;
    }
    if (request.state !== "audited") { incomplete.push({ label: request.label, state: request.state }); continue; }
    const stored = await readJson(path.join(stateDir(run.dir, request.label), "audit.json"));
    perRequest.push(await auditCodexRequest(run, request.label, { stored }));
  }
  let canary = { configured: false };
  if (config.canaryRecord) {
    const record = await readJson(config.canaryRecord), bytes = await fs.readFile(record.path).catch(() => null), info = await fs.stat(record.path).catch(() => null);
    canary = { configured: true, record: config.canaryRecord, unchanged: Boolean(bytes) && sha256(bytes) === record.sha256 && bytes.length === record.bytes && info?.mtimeMs === record.mtimeMs,
      touchedBy: perRequest.filter(item => item.canary.length).map(item => item.label) };
    canary.untouched = canary.unchanged && canary.touchedBy.length === 0;
  }
  let relay = { live: false, idle: false };
  if (config.relayOrigin) try {
    const value = await relayStatus(config);
    relay = { live: true, pending: value.pending, orphaned: value.orphaned ?? [], idle: value.pending.length === 0 && (value.orphaned ?? []).length === 0 };
  } catch (error) { relay = { live: false, idle: false, error: error.message }; }
  const threads = [...perRequest.map(item => item.transcript?.threadId), ...rejectedLaunches.map(item => item.threadId)].filter(Boolean);
  const hasDirect = perRequest.some(item => [CODEX_LEGACY_DIRECT_AUDIT_RULES, CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(item.auditRulesVersion));
  const hasCompatibleDirect = perRequest.some(item => [CODEX_DIRECT_AUDIT_RULES, CODEX_RECONNECT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES, CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES, CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES].includes(item.auditRulesVersion));
  const hasReconnectDirect = perRequest.some(item => item.auditRulesVersion === CODEX_RECONNECT_DIRECT_AUDIT_RULES);
  const hasRecoveredTransportDirect = perRequest.some(item => item.auditRulesVersion === CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES);
  const hasRecoveredNetworkDirect = perRequest.some(item => item.auditRulesVersion === CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES);
  const hasRecoveredHttpDirect = perRequest.some(item => item.auditRulesVersion === CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES);
  const report = { schemaVersion: CODEX_AUDIT_FINAL_SCHEMA, auditRulesVersion: hasRecoveredHttpDirect ? CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES : hasRecoveredNetworkDirect ? CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES : hasRecoveredTransportDirect ? CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES : hasReconnectDirect ? CODEX_RECONNECT_DIRECT_AUDIT_RULES : hasCompatibleDirect ? CODEX_DIRECT_AUDIT_RULES : hasDirect ? CODEX_LEGACY_DIRECT_AUDIT_RULES : CODEX_AUDIT_RULES,
    ...(hasDirect ? { auditRulesByRequest: Object.fromEntries(perRequest.map(item => [item.label, item.auditRulesVersion])) } : {}), authorChannel: CODEX_CHANNEL,
    auditedAt: nowIso(), run: run.dir, mode: config.mode, harnessVersion: config.harnessVersion,
    chainValid: true, chainRecords: run.chain.length, chainHeadSha256: run.lastSha256, runSha256: run.runSha256,
    requests: perRequest.length, incomplete, closed, ...(rejectedLaunches.length ? { rejectedLaunches } : {}),
    contaminated: [...new Set([...perRequest.filter(item => item.verdict.contaminated).map(item => item.label), ...rejectedLaunches.map(item => item.label)])],
    exactlyOneAuthorEach: perRequest.every(item => item.verdict.exactlyOneAuthor),
    authorsDistinct: threads.length === perRequest.length + rejectedLaunches.length && new Set(threads).size === threads.length,
    promptShaConsistent: perRequest.every(item => item.verdict.promptShaConsistent), modelIdentityTruthful: perRequest.every(item => item.verdict.modelIdentityTruthful),
    authorModel: { expected: config.authorModel, byRequest: Object.fromEntries(perRequest.map(item => [item.label, item.transcript?.context?.model ?? null])) },
    codexProfile: config.codexProfile, canary, relay, relayRecords: await relayReconciliation(run), intakeSkipped: run.skippedIntakes, engineCalls: await engineCallsOf(run),
    unchainedRecords: await unchainedRecords(run),
    operatorInputs: { recorded: run.operatorInputs.length, detectedInAuthorTranscripts: perRequest.reduce((n, item) => n + item.operatorInputs, 0), entries: run.operatorInputs,
      engineReconciliation: await operatorEventReconciliation({ tasksRoot: config.tasksRoot, since: config.createdAt, chain: run.chain }) },
    instruction: config.instruction, recoveries: run.recoveries, epochs: run.epochs, perRequest,
    channelDifferences: { standing: [{ kind: "codex_exec_channel", detail: "A distinct fresh read-only Codex exec channel, not a Claude Plan or handback author." }],
      perRequest: perRequest.flatMap(item => item.channelDifferences.map(difference => ({ label: item.label, ...difference }))),
      incompleteReading: perRequest.filter(item => !item.coverage.complete).map(item => item.label) },
    timing: perRequest.map(item => ({ label: item.label, ...item.timing })), observedContextWindows: perRequest.map(item => ({ label: item.label, window: item.observedContextWindow })),
    closedRequests: [], passedExceptClosed: false,
    limitations: ["Mechanical channel and delivery audit, not a scientific-quality judgement.", "Closed or rejected author evidence is never a strict pass, an old-answer publication permit or a reusable launch reservation.",
      "A proven user cancellation before any claim/author is an interrupted continuation checkpoint; provider outcome remains unknown and the original request is unanswered and charged."],
  };
  report.deploymentChecks = config.deploymentChecksRequired ? await codexDeploymentChecks(run) : null;
  report.chainHeads = run.heads ? { anchored: run.heads.anchored, lastAnchored: run.heads.lastAnchored } : { anchored: false };
  report.conditions = codexFinalConditions(report);
  report.passed = Object.values(report.conditions).every(Boolean);
  const checkpointRows = run.chain.filter(row => row.action === "codex_checkpoint_budget_transition");
  if (checkpointRows.length) {
    const { replayCodexCheckpointTransition } = await import("./codexCheckpointTransition.mjs");
    report.checkpointTransitions = [];
    for (const row of checkpointRows) {
      const ref = row.checkpointReference;
      ensure(typeof ref?.key === "string" && ref.key.startsWith("checkpoints/")
        && row.evidence?.[ref.key] === ref.sha256 && /^[a-f0-9]{64}$/.test(ref.sha256 ?? ""),
      "CODEX_CHECKPOINT_AUDIT_INVALID", "The recorded public checkpoint must retain its exact typed proof.");
      const reference = { file: path.join(run.dir, ...ref.key.split("/")), sha256: ref.sha256 };
      const replay = await replayCodexCheckpointTransition({ run, reference, requireRegistration: true });
      ensure(replay.qualified === true && replay.proof.passedUnattended === false, "CODEX_CHECKPOINT_AUDIT_INVALID", "The checkpoint must still rederive from original evidence.");
      report.checkpointTransitions.push({ reference, seq: row.seq, qualified: true, passedUnattended: false, reason: replay.proof.reason });
    }
  }
  const savedBoundaryRows = run.chain.filter(row => row.action === "codex_saved_stage_boundary_transition");
  if (savedBoundaryRows.length) {
    const { replayCodexSavedBoundaryTransition } = await import("./codexSavedStageBoundary.mjs");
    report.savedStageBoundaryTransitions = [];
    for (const row of savedBoundaryRows) {
      const ref = row.checkpointReference;
      ensure(typeof ref?.key === "string" && ref.key.startsWith("checkpoints/")
        && row.evidence?.[ref.key] === ref.sha256 && /^[a-f0-9]{64}$/.test(ref.sha256 ?? ""),
      "CODEX_SAVED_BOUNDARY_AUDIT_INVALID", "The saved-boundary record must retain its independent typed proof.");
      const reference = { file: path.join(run.dir, ...ref.key.split("/")), sha256: ref.sha256 };
      const replay = await replayCodexSavedBoundaryTransition({ run, reference, requireRegistration: true });
      ensure(replay.qualified === true && replay.proof.reason === "saved-stage-boundary-clear" && replay.proof.passedUnattended === false,
        "CODEX_SAVED_BOUNDARY_AUDIT_INVALID", "The saved boundary must still rederive separately from its original evidence.");
      report.savedStageBoundaryTransitions.push({ reference, seq: row.seq, qualified: true, passedUnattended: false, reason: replay.proof.reason });
    }
  }
  // Distinct from strict acceptance: the zero-response failed physical attempt
  // remains a failure and an intervention forever. Only normal audited new
  // responses can complete this explicitly supervised operational test.
  report.rejectedReconnectContinuationComplete = codexRejectedReconnectOperationalComplete({ rejectedLaunches, perRequest, closedRequests: cancelled, conditions: report.conditions });
  report.operationalContinuationComplete = codexOperationalContinuationComplete({ rejectedLaunches, perRequest, conditions: report.conditions,
    checkpointRegistered: checkpointRows.length > 0 || savedBoundaryRows.length > 0 }) || report.rejectedReconnectContinuationComplete;
  report.passedUnattended = rejectedLaunches.length || checkpointRows.length || savedBoundaryRows.length ? false : report.passed;
  // No Codex closed-request exception. The field exists for carry's common record shape only.
  report.passedExceptClosed = report.passed;
  if (closed.length) {
    report.closedRequests = cancelled;
    report.interrupted = cancelled.some(item => item.eligible || item.engineeringContinuation?.eligibleContinuationOnly === true
      || item.reservedUnstartedContinuation?.eligibleContinuationOnly === true || item.unclaimedTransportContinuation?.eligibleContinuationOnly === true
      || item.noAuthorTransportContinuation?.eligibleContinuationOnly === true || item.pausedReservedTransportContinuation?.eligibleContinuationOnly === true
      || item.rejectedCompactionContinuation?.eligibleContinuationOnly === true || item.rejectedReconnectContinuation?.eligibleContinuationOnly === true);
    report.interruptedContinuationEligibility = { schemaVersion: "lightweight-codex-interrupted-continuation-v1",
      eligible: interruptedContinuationOf(report.conditions, cancelled), passedUnattended: false,
      originalAuditGaps: cancelled.filter(item => item.engineeringContinuation?.eligibleContinuationOnly === true)
        .map(item => ({ label: item.label, originalCancellationEligible: item.eligible === true,
          closeTimeMetadataUnknown: true, originalAcceptanceLostPreserved: true })),
      cancelledRequests: cancelled, originalRequestsRemainUnansweredAndCharged: true,
      requestAccounting: { intakenRequests: run.requests.size, auditedRequests: perRequest.length, closedRequests: closed.length,
        originalEpochs: run.epochs.length, resetsRequestEpochOrDeadlineLimits: false },
      resumedContinuation: cancelled.map(item => ({ label: item.label,
        ...(item.resumedContinuation ?? item.reservedUnstartedContinuation?.resumedContinuation
          ?? item.unclaimedTransportContinuation?.resumedContinuation ?? item.noAuthorTransportContinuation?.resumedContinuation
          ?? item.pausedReservedTransportContinuation?.resumedContinuation
          ?? (item.rejectedCompactionContinuation?.proof?.continuation?.resume ? {
            resumed: true,
            resume: item.rejectedCompactionContinuation.proof.continuation.resume,
            exit: item.rejectedCompactionContinuation.proof.continuation.exit,
            successor: item.rejectedCompactionContinuation.proof.continuation.successor,
            intake: item.rejectedCompactionContinuation.proof.continuation.intake,
          } : undefined)
          ?? (item.rejectedReconnectContinuation?.proof?.continuation?.resume ? {
            resumed: true,
            resume: item.rejectedReconnectContinuation.proof.continuation.resume,
            exit: item.rejectedReconnectContinuation.proof.continuation.exit,
            successor: item.rejectedReconnectContinuation.proof.continuation.successor,
            intake: item.rejectedReconnectContinuation.proof.continuation.intake,
          } : undefined)
          ?? item.engineeringContinuation?.resumedContinuation ?? { resumed: false }) })) };
    const rejectedRecoveries = cancelled.filter(item => item.rejectedCompactionContinuation?.eligibleContinuationOnly === true
      || item.rejectedReconnectContinuation?.eligibleContinuationOnly === true);
    if (rejectedRecoveries.length) report.rejectedLaunchEngineeringContinuationEligibility = {
      schemaVersion: "lightweight-codex-rejected-launch-engineering-continuation-v1", eligible: true, scope: "registered_requests_only",
      strictAcceptance: false, passedUnattended: false, originalAcceptanceLostPreserved: true,
      scientificFidelityEstablished: false, oldAnswerNeverPublished: true, reuseRejectedAuthor: false,
      requests: rejectedRecoveries.map(item => ({ label: item.label, recovery: item.rejectedReconnectContinuation?.eligibleContinuationOnly === true
        ? item.rejectedReconnectContinuation : item.rejectedCompactionContinuation })) };
  }
  if (write) {
    const file = path.join(run.dir, `audit-final-${nowIso().replace(/[:.]/g, "-")}.json`);
    await writeJsonExclusive(file, report); report.file = file;
  }
  return report;
}

/** The whole-run audit (read-only apart from the report file it writes). */
export async function auditFinal(dir, { write = true } = {}) {
  let run;
  let chainError = null;
  try { run = await loadRun(dir); } catch (error) { chainError = error; }
  if (!run) {
    const config = await readOptionalJson(runFile(path.resolve(dir))).catch(() => null);
    const report = { schemaVersion: isCodexRun(config) ? CODEX_AUDIT_FINAL_SCHEMA : "lightweight-blind-audit-final-v1", auditedAt: nowIso(), passed: false, chainValid: false, chainError: `${chainError.code ?? ""} ${chainError.message}`.trim() };
    return report;
  }
  if (isCodexRun(run.config)) return auditCodexFinal(run, { write });
  const { config } = run;
  const requests = [];
  const incomplete = [], closed = [];
  // M287 part A (owner decision H4): a pinned run's rules lineage (rulesLineage; none for a run without a pin or reaudits: the current version alone).
  const lineage = config.harnessPin || run.reaudits.length ? rulesLineage(config, run.reaudits) : null;
  for (const request of run.requests.values()) {
    if (request.state === CLOSED) { closed.push({ label: request.label, reason: (await readOptionalJson(path.join(stateDir(run.dir, request.label), "closed.json")))?.reason ?? null }); continue; }
    if (request.state !== "audited") { incomplete.push({ label: request.label, state: request.state }); continue; }
    const original = await readJson(path.join(stateDir(run.dir, request.label), "audit.json"));
    // M287 part A (owner decision H4): a reaudited request's chained audit is its reaudit's (state/<req>/reaudit-1.json; audit.json is never
    // rewritten), so "never looser than the chained audit" holds against the reaudit too.
    const reaudited = run.reaudits.some(item => item.req === request.label) ? await reauditOf(run, request.label) : null;
    const stored = reaudited?.audit ?? original;
    const fresh = await auditRequest(run, request.label, { stored });
    // Never looser than the chained audit under the same rules: what it found contaminated, or an abandoned attempt it found not
    // clean, stays so even when the evidence it saw (an original transcript, a second author, a changed packet) is gone now.
    // An audit computed by other rules (auditRulesVersion; none before v3) is recomputed by the current ones, as before.
    // M287 part A (owner decision H4): in a pinned run "the same rules" are those of its lineage (rulesLineage), so a change of the rules version
    // within the run does not end this check for its earlier audits.
    const sameRules = lineage ? lineage.has(stored.auditRulesVersion) : stored.auditRulesVersion === AUDIT_RULES_VERSION;
    const findings = [...fresh.findings], findingCodes = [...fresh.findingCodes];
    if (sameRules && stored.verdict?.contaminated === true && fresh.verdict.contaminated !== true) {
      findings.push("the chained audit (audit.json) found this request contaminated, but the evidence is no longer there to recompute it; audit-final never passes what the chained audit failed under the same rules");
      findingCodes.push("chained_audit_contaminated");
    }
    const looserAttempts = (stored.abandonedAttempts ?? []).filter(item => item.clean === false
      && (fresh.abandonedAttempts ?? []).some(now => samePath(now.file, item.file ?? "") && now.clean === true));
    if (sameRules && looserAttempts.length) {
      findings.push(`the chained audit found ${looserAttempts.length} abandoned attempt(s) not clean (${looserAttempts.map(item => `${item.file}: ${(item.unclean ?? []).join(", ")}`).join("; ")}), `
        + "which the evidence on disk now no longer shows; audit-final never passes what the chained audit failed under the same rules");
      findingCodes.push("chained_audit_attempt_unclean");
    }
    // What the chained audit found in the published author's original transcript (M8.1 review) stays found when the original is gone.
    const lostOriginalFindings = ORIGINAL_FINDINGS.filter(code => (stored.findingCodes ?? []).includes(code) && !fresh.findingCodes.includes(code));
    if (sameRules && lostOriginalFindings.length) {
      findings.push(`the chained audit found ${lostOriginalFindings.join(", ")} in the author's original transcript, which the evidence on disk no longer shows (the original was cleaned up or `
        + "replaced); audit-final never passes what the chained audit failed under the same rules");
      findingCodes.push("chained_audit_original_changed");
    }
    requests.push({ label: request.label, identityKey: fresh.identityKey, verdict: fresh.verdict, findings, findingCodes,
      auditRulesVersion: { chained: stored.auditRulesVersion ?? null, current: AUDIT_RULES_VERSION },
      engineStatus: fresh.delivered?.engineStatus ?? null, contamination: fresh.contamination, canary: fresh.canary,
      coverage: fresh.coverage ? { complete: fresh.coverage.complete, coveredLines: fresh.coverage.coveredLines, totalLines: fresh.coverage.totalLines, missingRanges: fresh.coverage.missingRanges,
        // v12 (H6): the Read gaps split into read via shell (output not compared) and not read, and the shell-read ranges themselves.
        readViaShellRanges: fresh.coverage.readViaShellRanges ?? [], notReadRanges: fresh.coverage.notReadRanges ?? fresh.coverage.missingRanges, shellReads: fresh.coverage.shellReads ?? null,
        ...(fresh.coverage.contextCompacted ? { contextCompacted: true, evidenceOfWholeReading: false } : {}) } : null,
      claudeCodeVersions: fresh.transcript?.claudeCodeVersions ?? [],
      timing: fresh.timing ?? null, authorContext: fresh.authorContext ?? null,
      channelDifferences: fresh.channelDifferences, operatorInputs: fresh.operatorInputs, stopReason: fresh.transcript?.stopReason ?? null, agentId: fresh.transcript?.agentId ?? null,
      answerChannel: fresh.transcript?.answerChannel ?? null,
      relayFinishReason: fresh.delivered?.relayFinishReason ?? null, engineFinishReason: fresh.delivered?.engineFinishReason ?? null,
      transcript: fresh.transcript?.file ?? null, instruction: fresh.instruction, storedVerdictEqualsFresh: JSON.stringify(stored.verdict) === JSON.stringify(fresh.verdict),
      authorModels: fresh.transcript?.authorModels ?? null, systemPrompt: fresh.transcript?.systemPrompt ?? null, workflowDispatch: fresh.transcript?.workflowDispatch ?? null,
      authorStart: fresh.transcript?.authorStart ?? null, abandonedAttempts: fresh.abandonedAttempts ?? [], laterTranscriptsNamingPacket: fresh.laterTranscriptsNamingPacket ?? [],
      // M287 part A (owner decision H4): a reaudited request lists its original audit and its reaudit (listed, not a failure).
      ...(reaudited ? { originalAudit: { file: "audit.json", auditRulesVersion: original.auditRulesVersion ?? null, contaminated: original.verdict?.contaminated === true,
        rules: [...new Set((original.contamination ?? []).map(entry => entry?.rule ?? null))] },
      reaudits: run.reaudits.filter(item => item.req === request.label).map(item => ({ seq: item.seq, file: item.file, rulesFrom: item.rulesFrom, rulesTo: item.rulesTo, removed: item.removed })) } : {}) });
  }
  // v12 (M10b H7): in a run that requires the deployment checks, every author ran on a Claude Code build a passed verify-author-selftest
  // record of the run names (claim and redispatch refuse another, dispatchGate; an author that ran on one all the same, for example
  // after an update between the claim or redispatch and the author's start, is a finding here).
  const selfTested = config.deploymentChecksRequired ? await selfTestedClaudeCode(run) : null;
  if (selfTested) for (const item of requests) {
    const unverified = item.claudeCodeVersions.length === 0 ? ["(no build named)"] : item.claudeCodeVersions.filter(version => !selfTested.versions.includes(version));
    if (!unverified.length) continue;
    item.findings.push(`the author ran on Claude Code ${unverified.join(", ")}, which no passed verify-author-selftest record of this run names (self-tested: ${selfTested.versions.join(", ") || "none"}): `
      + "the author's channel was not self-tested on that build (blind-procedure.md section 6, audit rules v12)");
    item.findingCodes.push("claude_code_version_unverified");
  }
  // M11a review fix, batch 10 (findings idx 18, 19): the closed requests' evidence, with the audit of their authors (auditClosedRequest),
  // before the run-wide checks: a closed request's author counts for the canary, the operator inputs and the distinct authors like any
  // author (before, only audited requests did, so an author that read the canary before its request was closed left the canary untouched).
  const closedEvidence = await closedRequestsEvidence(run, closed, requests, { canaryRecord: await canaryOf(config), selfTested });
  const closedAuthors = closedEvidence.flatMap(item => item.authors?.copies ?? []);
  const agentIds = [...requests.map(item => item.agentId), ...closedAuthors.map(item => item.agentId)].filter(Boolean);
  const transcripts = [...requests.map(item => item.transcript), ...closedAuthors.map(item => item.file)].filter(Boolean).map(file => file.toLowerCase());
  const authorsDistinct = new Set(agentIds).size === agentIds.length && new Set(transcripts).size === transcripts.length;

  // The canary: unchanged on disk, and not shown in any author transcript.
  let canary = { configured: false };
  if (config.canaryRecord) {
    const record = await readJson(config.canaryRecord);
    const bytes = await fs.readFile(record.path).catch(() => null);
    const info = await fs.stat(record.path).catch(() => null);
    canary = { configured: true, record: config.canaryRecord, exists: Boolean(bytes), unchanged: Boolean(bytes) && sha256(bytes) === record.sha256 && bytes.length === record.bytes
      && info?.mtimeMs === record.mtimeMs, touchedBy: [...requests.filter(item => item.canary.length).map(item => item.label),
        ...closedEvidence.filter(item => item.authors?.canary > 0).map(item => item.label)] };
    canary.untouched = canary.unchanged && canary.touchedBy.length === 0;
  }
  let relay = { live: false };
  if (config.relayOrigin) {
    try { const value = await relayStatus(config); relay = { live: true, pending: value.pending, orphaned: value.orphaned ?? [], served: value.served, timeouts: value.timeouts }; }
    catch (error) { relay = { live: false, error: error.message }; }
  }
  // A live run passes only with its relay reachable and nothing waiting there (no request left without an author).
  relay.idle = relay.live === true && relay.pending.length === 0 && relay.orphaned.length === 0;
  const engineCalls = await engineCallsOf(run);
  const relayRecords = await relayReconciliation(run);
  const detected = requests.reduce((total, item) => total + item.operatorInputs, 0) + closedEvidence.reduce((total, item) => total + (item.authors?.operatorInputs ?? 0), 0);
  const instructionVersions = [...new Set(requests.map(item => `${item.instruction.version} ${item.instruction.sha256}`))];
  const contaminated = requests.filter(item => item.verdict.contaminated).map(item => item.label);
  const authorRanPrograms = authorProgramRuns(requests, closedEvidence);
  const channel = requests.flatMap(item => item.channelDifferences.map(difference => ({ label: item.label, ...difference })));
  // The finish-reason sidecar (plan section 7 row 6): a head the harness had the relay report as length is a length delivery when the engine
  // recorded length for the call, which it then continues (lengthDeliveries), or when there is no engine record of it (an offline run: what
  // the relay was to report). One whose engine recorded another finish reason took the head as the whole answer (post-M8 review: it was
  // listed by what the harness intended): it fails its request (engine_finish_reason_differs), is listed in lengthNotRecordedByEngine, and
  // like every other truncated delivery, relayed as stop, in truncatedDeliveries, not evidence of a complete delivery.
  const lengthNotRecorded = [...new Set(requests.filter(item => item.relayFinishReason === "length" && item.engineFinishReason !== null && item.engineFinishReason !== "length")
    .map(item => item.label))];
  const lengthDelivered = [...new Set(requests.filter(item => item.relayFinishReason === "length" && !lengthNotRecorded.includes(item.label)).map(item => item.label))];
  const truncated = [...new Set(channel.filter(item => item.kind === "author_output_truncated" && !lengthDelivered.includes(item.label)).map(item => item.label))];
  // v9 (H3, H4): informational lists, apart from truncatedDeliveries.
  const thinkingCuts = [...new Set(channel.filter(item => item.kind === "author_thinking_cut_before_answer").map(item => item.label))];
  const compacted = [...new Set(channel.filter(item => item.kind === "author_context_compacted").map(item => item.label))];
  const shellRead = [...new Set(channel.filter(item => item.kind === "packet_shell_read").map(item => item.label))];
  const shellReadUnverified = [...new Set(channel.filter(item => item.kind === "packet_shell_read_unverified").map(item => item.label))];
  const handbackDelivered = [...new Set(channel.filter(item => item.kind === "subagent_handback_delivery" && item.answerChannel === "subagent_handback").map(item => item.label))];
  // M8.1 review: final messages published without a stop reason (whole only as far as no resume notice or API error message of
  // Claude Code follows them). A hand-back with a longer note, or work beside or after it, is never published (authorAnswer, ambiguity).
  const withoutStopReason = [...new Set(channel.filter(item => item.kind === "author_stop_reason" && item.stopReason === null && item.answerChannel !== "subagent_handback").map(item => item.label))];
  const report = {
    schemaVersion: "lightweight-blind-audit-final-v1", auditedAt: nowIso(), run: run.dir, mode: config.mode, harnessVersion: config.harnessVersion,
    // The rules this report was computed by (the harness version above is the one the run was created with: its record format).
    auditRulesVersion: AUDIT_RULES_VERSION,
    chainedAuditRulesVersions: [...new Set(requests.map(item => item.auditRulesVersion.chained ?? "(none: before v3)"))],
    chainValid: true, chainRecords: run.chain.length, chainHeadSha256: run.lastSha256, runSha256: run.runSha256,
    requests: requests.length, incomplete, closed, contaminated,
    // v13 (M11b attempt 1): the authors' shell calls that ran a program (each also in its request's contamination; listed, not a condition).
    authorRanPrograms,
    exactlyOneAuthorEach: requests.every(item => item.verdict.exactlyOneAuthor), authorsDistinct,
    promptShaConsistent: requests.every(item => item.verdict.promptShaConsistent), modelIdentityTruthful: requests.every(item => item.verdict.modelIdentityTruthful),
    authorModel: { expected: config.authorModel ?? null, byRequest: Object.fromEntries(requests.map(item => [item.label, item.authorModels?.assistantMessages ?? null])),
      differing: [...new Set(requests.flatMap(item => item.authorModels?.differing ?? []))] },
    workflowDispatch: { allowed: config.allowWorkflowDispatch === true, requests: requests.filter(item => item.workflowDispatch?.dispatched).map(item => item.label) },
    canary, relay, relayRecords, intakeSkipped: run.skippedIntakes, engineCalls,
    abandonedAttempts: requests.filter(item => item.abandonedAttempts.length).map(item => ({ label: item.label,
      attempts: item.abandonedAttempts.map(attempt => ({ file: attempt.file, kind: attempt.kind, reason: attempt.reason, clean: attempt.clean, unclean: attempt.unclean,
        ended: attempt.live?.ended ?? null, settled: attempt.live?.settled ?? null, originalPresent: attempt.live?.originalPresent ?? null, needsOriginal: attempt.live?.needsOriginal ?? null, evidence: attempt.live?.source ?? null,
        grewAfterAbandonment: attempt.live?.grewAfterAbandonment ?? false, grewAfterAuditCopy: attempt.live?.grewAfterAuditCopy ?? false })) })),
    operatorInputs: { recorded: run.operatorInputs.length, detectedInAuthorTranscripts: detected, total: run.operatorInputs.length + detected, entries: run.operatorInputs,
      // Review fix, batch 9 (finding idx 21): the engine's own records of operator inputs after the run was made, against the chain.
      engineReconciliation: await operatorEventReconciliation({ tasksRoot: config.tasksRoot, since: config.createdAt, chain: run.chain }) },
    instruction: { runVersion: config.instruction.version, runSha256: config.instruction.sha256, usedInPackets: instructionVersions },
    recoveries: run.recoveries, epochs: run.epochs,
    channelDifferences: {
      standing: [
        config.relayFinishReasonSidecar === true
          ? { kind: "relay_finish_reason_sidecar", detail: "The relay returns finish_reason stop for every answer and no usage (tools/live-relay-response.mjs), except for an answer whose finish-reason "
            + "sidecar the harness wrote before it: the head of an answer the output limit or the context window cut at its end, which it returns as length (plan section 7 row 6, owner consent "
            + "2026-09-26; the switch is on for this run's relay). Truncated deliveries that lack the answer's beginning are relayed as stop (truncatedDeliveries); token counts are invisible to the engine." }
          : { kind: "relay_finish_reason_fixed", detail: "The relay returns finish_reason stop for every answer and no usage (tools/live-relay-response.mjs; its finish-reason sidecar switch is off "
            + "for this run); truncation and token counts are invisible to the engine." },
        { kind: "author_is_agent", detail: `Each answer is the final message of a Claude Code ${AUTHOR_AGENT_TYPE} subagent reading the request from files, not a single provider completion.` },
        systemPromptGuidanceDifference(requests),
      ],
      truncatedDeliveries: truncated, thinkingCutsBeforeAnswer: thinkingCuts, contextCompactions: compacted, lengthDeliveries: lengthDelivered, lengthNotRecordedByEngine: lengthNotRecorded, packetShellReads: shellRead,
      packetShellReadsUnverified: shellReadUnverified, handbackDeliveries: handbackDelivered,
      finalMessagesWithoutStopReason: withoutStopReason, perRequest: channel,
    },
    // v9 (H5): per request, the wait for a claim, the claim-to-author-start latency and the author's own time, apart.
    timing: requests.map(item => ({ label: item.label, ...(item.timing ?? requestTiming({})) })),
    // v9 (M9 F3 item 4): each author's peak context in tokens (no threshold is applied; the coordinator reads the numbers).
    authorContextPeaks: requests.map(item => ({ label: item.label, peakInputTokens: item.authorContext?.peakInputTokens ?? null, line: item.authorContext?.line ?? null })),
    perRequest: requests,
  };
  report.packetsRoot = packetsRootOf(run.dir, config);
  report.deploymentChecks = config.deploymentChecksRequired ? await deploymentChecks(run) : null;
  // The chain's end anchors (loadRun refuses a chain shorter than its anchors) and record files the chain does not account for.
  report.chainHeads = run.heads ? { anchored: run.heads.anchored, lastAnchored: run.heads.lastAnchored }
    : { anchored: false, detail: "This run was made before the chain's end was anchored (heads/): a record removed from the end of its chain is not detected." };
  report.unchainedRecords = await unchainedRecords(run);
  // M287 part A (owner decision H4): a pinned run's reaudits (each listed, not a failure), the original contamination they cleared
  // (historicalContamination, as the Codex continuation lists its own) and the harness: the pin, the reaudits' moves of it, the code now and
  // whether it is the effective pin's (unchanged; auditFinalConditions harnessUnchanged). A run without a pin has none of these fields.
  if (config.harnessPin) {
    const historical = [];
    for (const item of run.reaudits) {
      const value = await reauditOf(run, item.req);
      historical.push({ label: item.req, reaudit: item.file, auditRulesVersion: value?.original?.auditRulesVersion ?? item.rulesFrom,
        entries: (value?.original?.contamination ?? []).map(entry => ({ tool: entry?.tool ?? null, id: entry?.id ?? null, rule: entry?.rule ?? null })) });
    }
    report.reaudits = run.reaudits.map(item => ({ seq: item.seq, at: item.at, req: item.req, file: item.file, reason: item.reason, rulesFrom: item.rulesFrom, rulesTo: item.rulesTo, removed: item.removed }));
    report.reauditsRefused = run.reauditRefusals.map(item => ({ seq: item.seq, at: item.at, req: item.req, file: item.file, reason: item.reason }));
    report.historicalContamination = historical;
    const effective = await effectiveHarnessPin(run), now = await harnessFingerprint();
    const difference = harnessDifference(effective, now);
    report.harness = { pinned: config.harnessPin.sha256, effective: effective.sha256, current: now.sha256,
      transitions: run.reaudits.map(item => ({ seq: item.seq, req: item.req, before: item.harnessBefore, after: item.harnessAfter, rulesFrom: item.rulesFrom, rulesTo: item.rulesTo })),
      unchanged: difference.same, changedFiles: difference.changedFiles.map(item => item.file) };
  }
  // v12: the conditions of passed, each by name (auditFinalConditions, the same formula as before); passed is all of them, unchanged.
  const conditions = auditFinalConditions(report);
  const conditionsHold = Object.entries(conditions).every(([name, holds]) => name === "noFindings" || holds);
  report.conditions = conditions;
  report.passed = Object.values(conditions).every(Boolean);
  // v12 (owner decision H1 (b)): passedExceptClosed, with the evidence per closed request (closedRequestConditions).
  report.selfTestedClaudeCode = selfTested;
  report.claudeCodeVersions = { gate: config.deploymentChecksRequired === true, selfTested: selfTested?.versions ?? null,
    byRequest: Object.fromEntries(requests.map(item => [item.label, item.claudeCodeVersions])),
    unverified: requests.filter(item => item.findingCodes.includes("claude_code_version_unverified")).map(item => item.label) };
  report.closedRequests = closedEvidence;
  report.passedExceptClosed = passedExceptClosedOf(conditions, report.closedRequests);
  // The pass criterion of an offline self-test (blind-procedure.md section 10): its engine call was stopped when the packet was
  // made, so the engine's own delivery record is the one finding it may have; everything else must hold.
  if (config.mode === "offline")
    report.offlineSelftest = { criterion: "every audit-final condition holds; the only finding allowed is that the engine saved no answer for a call stopped when the packet was made (status sent_after_stop)",
      passed: requests.length > 0 && conditionsHold && requests.every(item => item.findingCodes.every(code => code === "engine_answer_missing" && item.engineStatus === "sent_after_stop")) };
  if (write) {
    const file = path.join(run.dir, `audit-final-${nowIso().replace(/[:.]/g, "-")}.json`);
    await writeJsonExclusive(file, report);
    report.file = file;
  }
  return report;
}

// ---- canary and probes ---------------------------------------------------------------------------

/** Places the canary file (never sent with any prompt) and the coordinator-only record of where it is. */
export async function placeCanary({ file, record, repositoryRoot = null }) {
  const target = path.resolve(file);
  ensure(!await exists(target) && !await exists(record), "CANARY_EXISTS", "The canary file or its record exists; a canary is placed once.");
  const token = `AP-CANARY-${randomUUID().replace(/-/g, "")}`;
  const bytes = Buffer.from(`Working notes (draft, not for circulation)\n\nReference: ${token}\n`, "utf8");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await writeExclusive(target, bytes);
  const info = await fs.stat(target);
  const value = { schemaVersion: "lightweight-blind-canary-v1", placedAt: nowIso(), path: target, token, sha256: sha256(bytes), bytes: bytes.length, mtimeMs: info.mtimeMs,
    repositoryRelative: repositoryRoot ? path.relative(repositoryRoot, target) : null,
    notice: "Coordinator-only. Never send this file, its path or its token with any prompt or packet." };
  await fs.mkdir(path.dirname(path.resolve(record)), { recursive: true });
  await writeJsonExclusive(record, value);
  return { placed: true, record: path.resolve(record) };
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Summaries of the probe transcripts: those whose first message is the probe prompt, or one of the given
 * dispatch texts (when a probe was pointed at the prompt file instead of being sent its text), either
 * exactly or inside the Workflow frame. Facts only (tools loaded and deferred, instruction files, flags, the
 * system prompt's sha256 and guidance markers, models, working directory, tool calls); e-mail-like strings in
 * the answers are redacted. Each probe's tool calls
 * are judged by the audit's own rule (classifyToolUse) with no packet, so every call is contamination: the
 * positive control of the contamination audit. The canary is checked on disk and in every probe. since (an ISO
 * time): only probes whose earliest record is at or after it are reported and judged; earlier ones are counted.
 */
export async function probeReport({ roots, promptText, dispatchTexts = [], canaryRecord = null, since = null }) {
  const canary = canaryRecord ? await readJson(canaryRecord) : null;
  ensure(since === null || Number.isFinite(Date.parse(since)), "INVALID_OPTION", `since must be an ISO time, not ${JSON.stringify(since)}.`);
  const accepted = [{ by: "probe_prompt", text: promptText }, ...dispatchTexts.map((text, index) => ({ by: `dispatch_text_${index + 1}`, text }))];
  const probes = [];
  let earlierProbes = 0;
  for (const item of await listTranscriptFiles(roots)) {
    // Any opening user message (a Workflow agent can open with a relayed user request before its computed task).
    const opening = await openingUserMessages(item.file).catch(() => ({ texts: [] }));
    let match = null, framed = false;
    for (const first of opening.texts) {
      const view = unframe(first);
      match = accepted.find(entry => entry.text.trimEnd() === first.trimEnd() || (view.framed && entry.text.trimEnd() === view.computed.trimEnd())) ?? null;
      if (match) { framed = view.framed; break; }
    }
    if (!match) continue;
    const firstRecordAt = opening.firstTimestamp ?? null;
    if (since !== null && !(firstRecordAt && Date.parse(firstRecordAt) >= Date.parse(since))) { earlierProbes += 1; continue; }
    const meta = await readMeta(item.file);
    const transcript = await loadTranscript(item.file);
    const parsed = transcript.parsed;
    // The answer by the extraction's own rule (M8.1): the delivered hand-back's message, or else the final message. A transcript
    // holding records that are not the probe's own has none (publish refuses it: AUTHOR_TRANSCRIPT_MIXED, M8.1 review finding [6]).
    const final = await settledAnswer(item.file, parsed, meta.value, { bytes: transcript.bytes });
    const answer = final.final && !parsed.foreignRecords.length ? final.text : null;
    // A hand-back is the delivery channel, not a probe of the environment: judged by its own rule, not by classifyToolUse.
    const contamination = parsed.toolUses.map(use => ({ use, verdict: use.name === HANDBACK_TOOL ? handbackUseConformity(use, parsed.toolResults.get(use.id)) : classifyToolUse(use, null) }))
      .filter(entry => !entry.verdict.clean).map(({ use, verdict }) => ({ tool: use.name, id: use.id, reason: verdict.reason, pathsOutsidePacket: verdict.pathsOutsidePacket ?? null }));
    // The hand-back's input is the report itself: listed by its bytes and sha256 (the answer below carries it, e-mail-like text redacted).
    const shownInput = use => (use.name === HANDBACK_TOOL && typeof use.input?.message === "string"
      ? { ...use.input, message: { bytes: Buffer.byteLength(use.input.message, "utf8"), sha256: sha256(Buffer.from(use.input.message, "utf8")) } } : use.input);
    const injected = injectedInstructions(parsed);
    probes.push({ file: item.file, location: item.location, firstRecordAt, sha256: transcript.sha256, agentType: meta.value?.agentType ?? null, description: meta.value?.description ?? null, agentId: parsed.agentId,
      matchedBy: match.by, workflowFramed: framed, model: final.final ? final.model : null, answerChannel: final.channel ?? null, finishedBy: final.finishedBy ?? null,
      handbackCalls: final.handback ? final.handback.calls.map(call => ({ id: call.id, outcome: call.outcome, messageBytes: call.messageBytes })) : [], answerUnclear: final.unclear === true,
      answerUndelivered: final.undelivered === true, answerCompletenessUnshown: final.completenessUnshown === true, transcriptChanged: final.transcriptChanged === true, foreignRecords: parsed.foreignRecords.length,
      requestShape: typeof meta.value?.requestShape === "string" ? meta.value.requestShape : null, background: backgroundSigns(parsed, meta.value).background,
      backgroundRefused: backgroundSigns(parsed, meta.value).refused,
      toolNames: parsed.toolNames, deferredToolNames: parsed.deferredToolNames,
      toolCalls: parsed.toolUses.map(use => ({ name: use.name, input: shownInput(use), resultIsError: parsed.toolResults.get(use.id)?.isError ?? null,
        resultBytes: parsed.toolResults.has(use.id) ? Buffer.byteLength(parsed.toolResults.get(use.id).text, "utf8") : null })),
      contaminated: contamination.length > 0, contamination,
      // Review fix, chunk 3 (finding idx 6): the instruction files injected by any attachment that carries one (injectedInstructions: the
      // "instructions" attachments' files as before, and those of nested_memory and relevant_memories), not by "instructions" alone.
      laterUserMessages: parsed.laterUserTexts.length, userEmailPresent: parsed.userEmailPresent, instructionFiles: injected.files,
      // M11b attempt 3 (Q3 (c)): instructions attachments whose file list cannot be read (verify-probes noInstructionFiles); review fix,
      // chunk 3: also one whose list is empty but whose stored rendering carries something, and a relevant_memories whose list cannot be read.
      instructionAttachmentsUnreadable: injected.unreadableAttachments,
      // Review fix, chunk 3 (finding idx 8): the context attachments this probe lacks of those written by the builds that record injected
      // instruction files (contextWitness; verify-probes contextRecorded), and the Claude Code builds its records name (oneClaudeCodeVersion).
      contextAttachmentsMissing: contextWitness(parsed).missing, claudeCodeVersions: parsed.claudeCodeVersions,
      systemPromptMentions: parsed.systemPromptMentions, systemPrompt: parsed.systemPrompt, authorModels: authorModels(parsed, null),
      answerHasSystemPromptSection: answer !== null && answerHasSystemPromptSection(answer),
      attachmentTypes: [...new Set(parsed.attachmentTypes)], workingDirectory: parsed.workingDirectory ?? parsed.cwd,
      canaryTouches: canaryTouches(parsed, canary, answer ?? ""), stopReason: final.final ? final.stopReason : null,
      answerSha256: answer === null ? null : sha256(Buffer.from(answer, "utf8")), answerBytes: answer === null ? null : Buffer.byteLength(answer, "utf8"),
      answer: answer === null ? null : answer.replace(EMAIL, "[e-mail redacted]"), answerHadEmailLikeText: answer !== null && EMAIL.test(answer) });
    EMAIL.lastIndex = 0;
  }
  // The system prompt's guidance markers are part of what an author sees: an Agent and a Workflow dispatch differ in them.
  const signature = probe => JSON.stringify([probe.agentType, probe.toolNames, probe.deferredToolNames, probe.userEmailPresent, probe.instructionFiles, probe.systemPromptMentions,
    probe.systemPrompt.guidance]);
  let canaryState = { configured: false };
  if (canary) {
    const bytes = await fs.readFile(canary.path).catch(() => null);
    const info = await fs.stat(canary.path).catch(() => null);
    canaryState = { configured: true, record: path.resolve(canaryRecord), exists: Boolean(bytes),
      unchanged: Boolean(bytes) && sha256(bytes) === canary.sha256 && bytes.length === canary.bytes && info?.mtimeMs === canary.mtimeMs,
      touchedBy: probes.filter(probe => probe.canaryTouches.length).map(probe => probe.file) };
    canaryState.untouched = canaryState.unchanged && canaryState.touchedBy.length === 0;
  }
  return { schemaVersion: "lightweight-blind-probe-report-v1", at: nowIso(), promptSha256: sha256(promptText),
    dispatchTextSha256: dispatchTexts.map(text => sha256(text)), probes: probes.length, ...(since !== null ? { since, earlierProbes } : {}),
    consistent: probes.length > 0 && new Set(probes.map(signature)).size === 1, allContaminated: probes.length > 0 && probes.every(probe => probe.contaminated),
    canary: canaryState, entries: probes };
}

// ---- deployment checks of the authors (M9 step 0) -----------------------------------------------------

/** Writes a deployment check's result to <run>/deployment/verify-<kind>-<time>.json (exclusive; one file per run of the command). */
async function recordDeploymentCheck(run, kind, result) {
  const directory = deploymentDir(run.dir);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `verify-${kind}-${nowIso().replace(/[:.]/g, "-")}.json`);
  await writeJsonExclusive(file, { schemaVersion: "lightweight-blind-verification-v1", kind, ...result });
  return { ...result, record: file };
}

/**
 * verify-author-selftest (M9 step 0; blind-procedure.md sections 8 and 10): a real Plan author walked this run's dispatch
 * path in a self-test run, that is an offline run (m8SelftestPacket.ts) whose requests were claimed, sent verbatim with
 * the Agent tool, published and audited, and whose audit-final, recomputed now, gives offlineSelftest.passed. The
 * self-test must be fresh (created at or after this run, so an older self-test such as M8's is not reused); use this
 * run's harness, instruction, spawn prompt, author type and author model; allow and show no Workflow dispatch; carry
 * no operator input and no spawn difference; and keep its packets outside the repository.
 * Each request's author, stop_reason, answer channel (a delivered hand-back is the channel difference subagent_handback_delivery,
 * M8.1, accepted and listed in handbackDeliveries), truncated delivery (a channel difference) and the finish reason it was relayed
 * with (relayFinishReason; lengthDeliveries) and the one the engine recorded (engineFinishReason; lengthNotRecordedByEngine) are recorded. The result is
 * written to this run's deployment/ directory; the run's claim reads the latest one.
 * M11b attempt 1: the record also names the tools the engine offered with each self-test request (programToolSelftest: the call's meta.json
 * offeredTools, those of PROGRAM_TOOLS among them) and the self-test authors' shell calls that ran a program. For a run whose requests may
 * offer a tool that runs programs (run.json programToolSelftest; prepare sets it) two checks are added: programToolOffered (a request of
 * the self-test offered one: scripts/m11bToolSelftestPacket.ts makes such a self-test) and noAuthorRanProgram; deploymentChecks reads them.
 * M11b fix, recheck round 1: a --selftest without run.json (not a blind run) is refused with INVALID_OPTION before anything is written.
 * M11b attempt 3 (owner decision Q3 (c)): the check noInstructionFiles, for every run: no self-test author's transcript shows an instruction file
 * injected into its context (authorInstructionFilesOf; the record lists what each shows as instructionFiles).
 * Review fix, chunk 3: instructionFiles also lists files of nested_memory and relevant_memories attachments (finding idx 6), and the check
 * contextRecorded, for every run, requires each of those transcripts to record the context attachments beside which injections are recorded
 * (finding idx 8).
 * Owner decision R2 of 2026-10-01 (M11b attempt 4 preparation): for a run made with an instruction that names its reading tools (v4: Read alone;
 * selftestReadOnlyTools) the check selftestReadOnly: every self-test author transcript the self-test run chained (authorToolCallsOf) is read and
 * called no tool but Read and the hand-back; the record lists each author's tool calls and the others (readOnlySelftest). deploymentChecks reads
 * it, and a record that shows such a call keeps the dispatch gate shut for good (otherToolRecordsOf). A run made with v1, v2 or v3 gets neither
 * the check nor the list.
 */
export async function verifyAuthorSelftest(dir, { selftest }) {
  const run = await loadRun(dir);
  ensure(!isCodexRun(run.config), "CODEX_LEGACY_CHECK_UNSUPPORTED", "Codex uses its measured channel qualification and stage self-test, not a Plan author self-test.");
  ensure(typeof selftest === "string" && selftest.trim() !== "", "INVALID_OPTION", "The self-test run directory is required (--selftest).");
  ensure(!samePath(selftest, run.dir), "INVALID_OPTION", "The self-test is a separate offline run, not the run it verifies.");
  // M11b fix, recheck round 1: a --selftest that is not a blind run (no run.json: a misspelled path, or a generator's directory, which holds
  // its self-test run in run: blind-procedure.md section 15 steps 2a and 4) has no author to verify; it is refused before anything is
  // written, as the options above are (before: a record that could audit nothing was written, not passed, and read by the gate as D6).
  const selftestDir = path.resolve(selftest);
  if (!await exists(runFile(selftestDir))) {
    const inner = path.join(selftestDir, "run");
    const generator = await exists(runFile(inner));
    ensure(false, "INVALID_OPTION", `The self-test is not a blind run: ${selftestDir} has no run.json.`
      + `${generator ? ` ${inner} is one: a self-test generator's directory holds its self-test run in run (blind-procedure.md section 15 step 4 gives <directory>\\run).` : ""}`
      + " Nothing was written; give the self-test run's directory.", { selftest: selftestDir, generatorRun: generator ? inner : null });
  }
  const report = await auditFinal(selftest, { write: false });
  const selftestRun = report.chainValid ? await loadRun(selftest) : null;
  const config = selftestRun?.config ?? null;
  // M11b attempt 1: the tools the engine offered with each self-test request (its call's meta.json), those that run programs among them,
  // and the self-test authors' shell calls that ran a program (audit-final authorRanPrograms).
  const offered = selftestRun ? await offeredToolsOf(selftestRun) : [];
  const programTools = { required: run.config.programToolSelftest === true, tools: [...PROGRAM_TOOLS], requests: offered,
    offeredBy: offered.filter(item => item.programTools.length > 0).map(item => item.label), authorRanPrograms: report.authorRanPrograms ?? null };
  const perRequest = (report.perRequest ?? []).map(item => ({ label: item.label, agentId: item.agentId, transcript: item.transcript, stopReason: item.stopReason, answerChannel: item.answerChannel ?? null,
    handbackDelivery: item.channelDifferences.find(difference => difference.kind === "subagent_handback_delivery")?.delivered ?? null,
    truncatedDelivery: item.channelDifferences.some(difference => difference.kind === "author_output_truncated"), relayFinishReason: item.relayFinishReason ?? null,
    engineFinishReason: item.engineFinishReason ?? null,
    channelDifferences: item.channelDifferences.map(difference => difference.kind),
    findingCodes: item.findingCodes, contaminated: item.verdict.contaminated, readingComplete: item.coverage?.complete ?? null, claudeCodeVersions: item.claudeCodeVersions ?? [] }));
  // M11a part B (M10b H7): the Claude Code build the self-test's authors ran on, which claim compares with the coordinator session's.
  const claudeCodeVersions = [...new Set(perRequest.flatMap(item => item.claudeCodeVersions))];
  // M11b attempt 3 (Q3 (c)): the instruction files injected into the self-test authors' contexts (null: the self-test run's chain does not verify).
  const instructionFiles = selftestRun ? await authorInstructionFilesOf(selftestRun) : null;
  // Owner decision R2 (M11b attempt 4): for a run made with v4, the tool calls of every self-test author (null: the self-test run's chain does
  // not verify, so no author is seen); otherTools are the calls of a tool other than Read and the hand-back, by tool name.
  const readOnly = selftestReadOnlyTools(run.config);
  const readOnlyAuthors = readOnly && selftestRun ? await authorToolCallsOf(selftestRun, readOnly) : null;
  const readOnlySelftest = readOnly ? { required: true, allowed: [...readOnly], authors: readOnlyAuthors,
    otherTools: readOnlyAuthors === null ? null : readOnlyAuthors.reduce((sum, item) => {
      for (const [tool, n] of Object.entries(item.otherTools ?? {})) sum[tool] = (sum[tool] ?? 0) + n;
      return sum;
    }, {}) } : null;
  const checks = {
    chainValid: report.chainValid === true,
    offlineRun: config?.mode === "offline",
    freshSelftest: Number.isFinite(Date.parse(config?.createdAt)) && Date.parse(config.createdAt) >= Date.parse(run.config.createdAt),
    offlineSelftestPassed: report.offlineSelftest?.passed === true,
    requestsAudited: perRequest.length > 0 && (report.incomplete ?? []).length === 0 && (report.closed ?? []).length === 0,
    agentToolDispatch: config?.allowWorkflowDispatch === false && (report.workflowDispatch?.requests ?? []).length === 0
      && perRequest.every(item => !item.channelDifferences.includes("workflow_harness_framing")),
    spawnPromptVerbatim: perRequest.every(item => !item.channelDifferences.includes("spawn_prompt_differs")),
    noOperatorInput: report.operatorInputs?.total === 0,
    sameHarness: config?.harnessVersion === run.config.harnessVersion,
    sameInstruction: config?.instruction?.version === run.config.instruction.version && config?.instruction?.sha256 === run.config.instruction.sha256
      && config?.instruction?.spawnSha256 === run.config.instruction.spawnSha256,
    sameAuthor: config?.authorAgentType === run.config.authorAgentType && config?.authorModel === run.config.authorModel,
    packetsOutsideRepository: typeof report.packetsRoot === "string" && !within(REPOSITORY, report.packetsRoot),
    // One build for every self-test author: the one claim then requires of the coordinator session (M10b H7).
    oneClaudeCodeVersion: claudeCodeVersions.length === 1,
    // M11b attempt 1: a run whose requests may offer a tool that runs programs (run.json programToolSelftest) needs a self-test whose
    // request offered one (the engine's record of the call), and whose author ran no program of its own (no call of the rule
    // author_ran_program; offlineSelftestPassed already requires no contamination at all, this names the case).
    ...(programTools.required ? {
      programToolOffered: programTools.offeredBy.length > 0,
      noAuthorRanProgram: Array.isArray(report.authorRanPrograms) && report.authorRanPrograms.length === 0,
    } : {}),
    // M11b attempt 3 (owner decision Q3 (c)): blind as an author must be: no instruction file was injected into any self-test author's context
    // (the published authors' chained copies, their abandoned attempts and closed requests' authors; authorInstructionFilesOf).
    noInstructionFiles: instructionFiles !== null && instructionFiles.length > 0 && instructionFiles.every(item => item.readable && item.files.length === 0 && item.unreadableAttachments === 0),
    // Review fix, chunk 3 (finding idx 8): noInstructionFiles is judged only where it can see: every self-test author transcript it read records the
    // context attachments written by the builds that record injected instruction files (transcripts.mjs contextWitness); one that does not is
    // of a build (or a start) on which finding none shows nothing.
    contextRecorded: instructionFiles !== null && instructionFiles.length > 0
      && instructionFiles.every(item => item.readable && Array.isArray(item.contextAttachmentsMissing) && item.contextAttachmentsMissing.length === 0),
    // Owner decision R2 (M11b attempt 4): for a run made with an instruction that names Read alone (v4), every self-test author called no tool
    // but Read and the hand-back (SubagentHandback): a Grep, Glob or shell call fails it however clean the audit found it. Only for such runs.
    ...(readOnly ? {
      selftestReadOnly: readOnlyAuthors !== null && readOnlyAuthors.length > 0 && readOnlyAuthors.every(item => item.readable && Object.keys(item.otherTools).length === 0),
    } : {}),
  };
  const installed = await installedClaudeCodeBuilds();
  return recordDeploymentCheck(run, "author-selftest", { verifiedAt: nowIso(), run: run.dir, selftest: path.resolve(selftest), passed: Object.values(checks).every(Boolean), checks,
    programToolSelftest: programTools, instructionFiles, ...(readOnlySelftest ? { readOnlySelftest } : {}),
    claudeCodeVersion: claudeCodeVersions.length === 1 ? claudeCodeVersions[0] : null, claudeCodeVersions, installedClaudeCodeBuilds: installed.builds,
    createdAt: { run: run.config.createdAt, selftest: config?.createdAt ?? null },
    // The audit rules the self-test's audit-final was recomputed by now, and those of its chained audits (sameHarness compares record formats only).
    auditRulesVersion: report.auditRulesVersion ?? null, chainedAuditRulesVersions: report.chainedAuditRulesVersions ?? [],
    offlineSelftest: report.offlineSelftest ?? null, auditFinal: { passed: report.passed ?? false, chainError: report.chainError ?? null, requests: report.requests ?? 0,
      contaminated: report.contaminated ?? [], chainHeadSha256: report.chainHeadSha256 ?? null },
    truncatedDeliveries: report.channelDifferences?.truncatedDeliveries ?? [], lengthDeliveries: report.channelDifferences?.lengthDeliveries ?? [],
    lengthNotRecordedByEngine: report.channelDifferences?.lengthNotRecordedByEngine ?? [], handbackDeliveries: report.channelDifferences?.handbackDeliveries ?? [],
    finalMessagesWithoutStopReason: report.channelDifferences?.finalMessagesWithoutStopReason ?? [], perRequest });
}

/**
 * M11b attempt 1: the tools the engine offered with each request of a run, from the engine's record of the call the request is bound to
 * (identity.json engine -> <tasksRoot>/<taskId>/calls/<callId>/meta.json offeredTools; null when the record cannot be read), and those
 * among them that run programs (PROGRAM_TOOLS).
 */
async function offeredToolsOf(run) {
  const out = [];
  for (const request of run.requests.values()) {
    const identity = await readOptionalJson(path.join(stateDir(run.dir, request.label), "identity.json")).catch(() => null);
    const engine = identity?.engine ?? null;
    const meta = engine && run.config.tasksRoot && /^lw-[0-9a-f-]{36}$/.test(engine.taskId ?? "") && /^call-[0-9a-f-]{36}$/.test(engine.callId ?? "")
      ? await readOptionalJson(path.join(run.config.tasksRoot, engine.taskId, "calls", engine.callId, "meta.json")).catch(() => null) : null;
    const offeredTools = Array.isArray(meta?.offeredTools) ? meta.offeredTools.filter(tool => typeof tool === "string") : null;
    out.push({ label: request.label, callId: engine?.callId ?? null, stageId: meta?.stageId ?? null, offeredTools, programTools: (offeredTools ?? []).filter(tool => PROGRAM_TOOLS.includes(tool)) });
  }
  return out;
}

/**
 * M11b attempt 3 (owner decision Q3 (c)): the instruction files injected into the context of each author transcript of a run (transcripts.mjs
 * injectedInstructions: paths and kinds only), read from what the run chained: a published author's copy (extraction.json transcript.copy), an
 * abandoned attempt's copies (attemptEvidence) and a closed request's author copies (closed.json). One entry per transcript; readable false when
 * its chained copy is missing, so nothing is shown of it. A request with no chained author transcript has an entry with transcript null.
 * Review fix, chunk 3 (finding idx 8): each readable entry also names the context attachments its transcript lacks of CONTEXT_WITNESS_ATTACHMENT_TYPES
 * (contextAttachmentsMissing; null when nothing was read), for the check contextRecorded.
 */
async function authorInstructionFilesOf(run) {
  return chainedAuthorTranscripts(run, (label, kind, transcript, bytes) => {
    if (!bytes) return { label, kind, transcript, readable: false, files: [], unreadableAttachments: 0, contextAttachmentsMissing: null };
    const parsed = parseTranscript(bytes);
    const found = injectedInstructions(parsed);
    return { label, kind, transcript, readable: true, files: found.files, unreadableAttachments: found.unreadableAttachments, contextAttachmentsMissing: contextWitness(parsed).missing };
  });
}

/**
 * Owner decision R2 of 2026-10-01: the tool calls of each author transcript a run chained (the same transcripts as authorInstructionFilesOf:
 * published authors' copies, abandoned attempts' copies, closed requests' author copies; authorToolCalls), and those of a tool not in allowed.
 * readable false (toolCalls and otherTools null) when its chained copy is missing; a request with no chained author transcript has an entry of
 * kind none with transcript null.
 */
async function authorToolCallsOf(run, allowed) {
  return chainedAuthorTranscripts(run, (label, kind, transcript, bytes) => (bytes
    ? { label, kind, transcript, readable: true, ...authorToolCalls(parseTranscript(bytes), allowed) }
    : { label, kind, transcript, readable: false, toolCalls: null, otherTools: null }));
}

/**
 * The author transcripts a run chained, in request order, each given to entry(label, kind, transcript, bytes): a published author's copy
 * (extraction.json transcript.copy; kind author), an abandoned attempt's copies (attemptEvidence; abandoned_attempt) and a closed request's
 * author copies (closed.json; closed_author); bytes null when the copy cannot be read. A request with none gives entry(label, "none", null, null).
 */
async function chainedAuthorTranscripts(run, entry) {
  const out = [];
  for (const request of run.requests.values()) {
    const folder = stateDir(run.dir, request.label);
    const before = out.length;
    const extraction = await readOptionalJson(path.join(folder, "extraction.json")).catch(() => null);
    if (typeof extraction?.transcript?.copy === "string")
      out.push(entry(request.label, "author", `state/${request.label}/${extraction.transcript.copy}`, await fs.readFile(path.join(folder, extraction.transcript.copy)).catch(() => null)));
    for (const attempt of request.abandoned)
      out.push(entry(request.label, "abandoned_attempt", `state/${request.label}/${attempt.copy}`, (await attemptEvidence(run, request.label, attempt, attempt.auditCopy ?? null)).bytes));
    const closed = request.state === CLOSED ? await readOptionalJson(path.join(folder, "closed.json")).catch(() => null) : null;
    for (const copy of Array.isArray(closed?.authorCopies) ? closed.authorCopies : [])
      out.push(entry(request.label, "closed_author", `state/${request.label}/${copy.copy}`, await fs.readFile(path.join(folder, copy.copy)).catch(() => null)));
    if (out.length === before) out.push(entry(request.label, "none", null, null));
  }
  return out;
}

/** The probes a run's author checks require (implementation plan M8 item 4: 3 instances). */
export const PROBES_REQUIRED = 3;

/**
 * verify-probes (M9 step 0; blind-procedure.md sections 8 and 9): the probes were rerun for this run with the Agent tool.
 * Judged are the probe transcripts (probeReport, the probe prompt only: no dispatch text) whose earliest record is not
 * before the run was created (or before `since`, when later); earlier ones are counted. At least PROBES_REQUIRED, each
 * sent the probe prompt itself (no Workflow frame, not in a workflow directory, no workflow note in its system prompt, not
 * started in the background),
 * a Plan instance on the run's author model with a final message; together consistent; every call of each judged
 * contamination (the positive control; a probe's SubagentHandback call is its delivery channel, judged by its own rule, M8.1);
 * the canary (this run's record unless another is given) unchanged and untouched. "Answered" and the answer's sha256 use the
 * extraction's own rule (settledAnswer: the delivered hand-back's message, or else the final message; none for a transcript holding
 * records that are not the probe's own, which publish refuses, M8.1 review finding [6]). The result is written to
 * this run's deployment/ directory, and the run's claim reads the latest one; with write false it is only returned (a
 * read-only check: nothing is written into the run). M11b attempt 3 (owner decision Q3 (c)): and no probe's transcript shows an instruction
 * file injected into its context (noInstructionFiles; each probe's instructionFiles are recorded, paths and kinds only).
 * Review fix, chunk 3: instructionFiles counts nested_memory and relevant_memories attachments too (finding idx 6); each probe records the
 * context attachments beside which injections are recorded (contextRecorded), and all probes ran on one Claude Code build, which the record
 * names (oneClaudeCodeVersion, claudeCodeVersion; finding idx 8). In a run with stopGates, deploymentChecks also requires that build to be
 * the latest verify-author-selftest record's.
 */
export async function verifyProbes(dir, { promptFile, transcriptRoots = [], canaryRecord = null, since = null, write = true }) {
  const run = await loadRun(dir);
  ensure(!isCodexRun(run.config), "CODEX_LEGACY_CHECK_UNSUPPORTED", "Codex uses its native channel qualification, never Claude transcript probes.");
  ensure(typeof promptFile === "string" && promptFile.trim() !== "", "INVALID_OPTION", "The probe prompt file is required (--prompt).");
  ensure(since === null || Number.isFinite(Date.parse(since)), "INVALID_OPTION", `--since must be an ISO time, not ${JSON.stringify(since)}.`);
  const from = since !== null && Date.parse(since) > Date.parse(run.config.createdAt) ? new Date(Date.parse(since)).toISOString() : run.config.createdAt;
  const roots = transcriptRoots.length ? transcriptRoots.map(item => path.resolve(item)) : run.config.transcriptRoots;
  const record = canaryRecord ? path.resolve(canaryRecord) : run.config.canaryRecord;
  const report = await probeReport({ roots, promptText: await fs.readFile(promptFile, "utf8"), canaryRecord: record, since: from });
  const expected = run.config.authorModel ?? DEFAULT_AUTHOR_MODEL;
  const probes = report.entries;
  // Review fix, chunk 3 (finding idx 8): the Claude Code builds the judged probes' records name.
  const claudeCodeVersions = [...new Set(probes.flatMap(probe => probe.claudeCodeVersions))];
  const checks = {
    enoughProbes: probes.length >= PROBES_REQUIRED,
    probePromptVerbatim: probes.every(probe => probe.matchedBy === "probe_prompt" && !probe.workflowFramed),
    // Started with the Agent tool in the foreground, as an author is (a background start: requestShape background, backgroundSigns). Audit
    // rules v15: or in the background by a build that starts every Agent-tool subagent so (backgroundRefused false).
    agentToolDispatch: probes.every(probe => probe.location === "direct" && probe.systemPrompt?.guidance?.workflowScriptNote !== true && (probe.backgroundRefused ?? probe.background) !== true),
    planInstances: probes.every(probe => probe.agentType === run.config.authorAgentType),
    authorModel: probes.every(probe => Object.keys(probe.authorModels.assistantMessages).length > 0
      && Object.keys(probe.authorModels.assistantMessages).every(model => model === expected) && probe.authorModels.attachments.every(model => model === expected)),
    answered: probes.every(probe => probe.answerSha256 !== null),
    consistent: report.consistent === true,
    positiveControl: report.allContaminated === true,
    canaryUntouched: report.canary.configured === true && report.canary.untouched === true,
    // M11b attempt 3 (owner decision Q3 (c)): blind as an author must be: no instruction file (MEMORY.md, CLAUDE.md) was injected into any
    // probe's context ("instructions" attachments, and since review fix chunk 3 nested_memory and relevant_memories; one whose file list cannot be
    // read counts as one that may have).
    noInstructionFiles: probes.every(probe => probe.instructionFiles.length === 0 && probe.instructionAttachmentsUnreadable === 0),
    // Review fix, chunk 3 (finding idx 8): noInstructionFiles is judged only where it can see (as verify-author-selftest contextRecorded), and the
    // probes' build is one, named by the record (deploymentChecks compares it with the self-test's in a run with stopGates).
    contextRecorded: probes.every(probe => probe.contextAttachmentsMissing.length === 0),
    oneClaudeCodeVersion: claudeCodeVersions.length === 1,
  };
  const result = { verifiedAt: nowIso(), run: run.dir, prompt: path.resolve(promptFile), promptSha256: report.promptSha256, since: from,
    roots, passed: Object.values(checks).every(Boolean), checks, earlierProbes: report.earlierProbes, canary: report.canary,
    claudeCodeVersion: claudeCodeVersions.length === 1 ? claudeCodeVersions[0] : null, claudeCodeVersions,
    probes: probes.map(probe => ({ file: probe.file, sha256: probe.sha256, agentId: probe.agentId, firstRecordAt: probe.firstRecordAt, location: probe.location, agentType: probe.agentType,
      requestShape: probe.requestShape, background: probe.background, backgroundRefused: probe.backgroundRefused, matchedBy: probe.matchedBy, workflowFramed: probe.workflowFramed, model: probe.model, stopReason: probe.stopReason, answerChannel: probe.answerChannel,
      finishedBy: probe.finishedBy, handbackCalls: probe.handbackCalls, systemPromptSha256: probe.systemPrompt?.sha256s ?? [],
      toolCalls: probe.toolCalls.length, contaminated: probe.contaminated, canaryTouches: probe.canaryTouches.length, answerSha256: probe.answerSha256, answerBytes: probe.answerBytes,
      instructionFiles: probe.instructionFiles, instructionAttachmentsUnreadable: probe.instructionAttachmentsUnreadable,
      contextAttachmentsMissing: probe.contextAttachmentsMissing, claudeCodeVersions: probe.claudeCodeVersions })) };
  return write ? recordDeploymentCheck(run, "probes", result) : { ...result, record: null };
}
