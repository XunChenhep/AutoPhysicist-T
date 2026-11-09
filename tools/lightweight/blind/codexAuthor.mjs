// Formal Codex author adapter. A new channel, never a fabricated Claude/Plan record.
// Scientific answer bytes are extracted verbatim; all checks below concern evidence.
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensure, instanceForTasksRoot, readRegular, samePath, sha256, within, writeExclusive } from "./common.mjs";
import { auditCodexChannel, CODEX_CHANNEL, codexArguments, codexPromptForManifest, parseCodexTranscript,
  codexCollaborationModeInstructions, CODEX_COLLABORATION_MODE_OFF_OBSERVATION,
  readCodexBaseInstructions, validateCodexLaunchBaseInstructions,
  CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY } from "./codexChannel.mjs";
import { LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";
import { directInputObservation } from "./codexDirectInput.mjs";
import { inspectCodexReadCapacity } from "./codexCapacity.mjs";
import { packetReader } from "./codexPacketRead.mjs";
import { codexCompletionFindings, inventoryVerificationFindings } from "./codexProcess.mjs";
import { CODEX_CAPTURE_SCHEMA, CODEX_STAGE_BINDING_SCHEMA, replayCodexFirstCallBinding } from "./codexStageBinding.mjs";
import { readCodexProfileTransition, validateCodexProfileTransition } from "./codexProfileTransition.mjs";
import { opaqueExecutableDigest, withOpaqueDigestWindow } from "./opaqueDigestWindow.mjs";
import { CODEX_WINDOW_COMPATIBILITY_POLICY, codexWindowCompatibility, codexWindowPolicyForProfile } from "./codexWindowCompatibility.mjs";
import { CODEX_STDOUT_RECONNECT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_TRANSPORT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_NETWORK_AUDIT_RULES, CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES,
  isCodexStdoutReconnectPolicy, codexStdoutReconnectAuditRules } from "./codexStdoutReconnect.mjs";
import { CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY, replayCodexInstructionSource } from "./codexInstructionSourceReplay.mjs";
import { CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY, loadCodexSavedCaptureFirstQualification } from "./codexSavedCaptureFirstQualification.mjs";
import { readRegularBound } from "./readRegularBound.mjs";
import { CODEX_MODEL_SELECTION_POLICY, codexReplayModelSelection } from "./codexModelSelection.mjs";
import { codexTechnicalContextIdentity, notifyCodexTechnicalFailure } from "./codexTechnicalDiagnostic.mjs";

export const CODEX_AUDIT_SCHEMA = "lightweight-codex-author-audit-v1";
export const CODEX_AUDIT_FINAL_SCHEMA = "lightweight-codex-audit-final-v1";
export const CODEX_AUDIT_RULES = "codex-formal-v2";
export const CODEX_LEGACY_DIRECT_AUDIT_RULES = "codex-formal-v3";
export const CODEX_DIRECT_AUDIT_RULES = "codex-formal-v4";
export const CODEX_RECONNECT_DIRECT_AUDIT_RULES = "codex-formal-v5";
export const CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES = "codex-formal-v6";
export const CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES = "codex-formal-v7";
export const CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES = "codex-formal-v8";
// Old immutable findings remain permanent when a newer mechanical rule is introduced.
export const isCodexAuditRules = version => version === "codex-formal-v1" || version === CODEX_AUDIT_RULES
  || version === CODEX_LEGACY_DIRECT_AUDIT_RULES || version === CODEX_DIRECT_AUDIT_RULES || version === CODEX_RECONNECT_DIRECT_AUDIT_RULES
  || version === CODEX_RECOVERED_TRANSPORT_DIRECT_AUDIT_RULES || version === CODEX_RECOVERED_NETWORK_DIRECT_AUDIT_RULES
  || version === CODEX_RECOVERED_HTTP_DIRECT_AUDIT_RULES;
export const CODEX_DEPLOYMENT_CHECKS = Object.freeze(["instance", "first-call", "codex-qualification", "codex-stage-selftest"]);
export const isCodexRun = config => config?.authorChannel === CODEX_CHANNEL;
const json = bytes => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

function profileBaseInstructions(profile) {
  if (!profile || !Object.hasOwn(profile, "baseInstructions")) return null;
  ensure(profile.baseInstructions !== null && profile.baseInstructions !== undefined, "CODEX_BASE_INSTRUCTIONS_INVALID", "An explicit profile base-instructions reference cannot be null or undefined.");
  return profile.baseInstructions;
}
function isPinnedProfileQualification(reference, profile) {
  return Object.keys(reference).length === 2 && Array.isArray(profile?.qualification)
    && profile.qualification.some(item => item && Object.keys(item).length === 2
      && item.record === reference.record && item.sha256 === reference.sha256);
}
async function replayLaunchBaseInstructions(launch, recordDir, profile, files = null) {
  const file = await validateCodexLaunchBaseInstructions({ launch, recordDir, pin:profile.contextPin,
    expected:profileBaseInstructions(profile), allowHistoricalUnpinned:false });
  if (file && files) files.set("base-instructions.txt", await readRegular(file));
  return file;
}

function replayCollaborationModeInstructions(launch, profile = null) {
  const value = codexCollaborationModeInstructions(launch.includeCollaborationModeInstructions);
  ensure(profile === null || value === codexCollaborationModeInstructions(profile.includeCollaborationModeInstructions),
    "CODEX_COLLABORATION_MODE_OPTION_UNBOUND", "Every launch must use the exact runtime option witnessed by its profile's qualifications.");
  return value;
}
function replayCollaborationModeObservation(recorded, fresh, value) {
  const expected = { schemaVersion: CODEX_COLLABORATION_MODE_OFF_OBSERVATION, worldSectionAbsent: true, developerBlockAbsent: true };
  ensure(value === false
    ? JSON.stringify(recorded.collaborationModeInstructionsOff) === JSON.stringify(expected)
      && JSON.stringify(fresh.collaborationModeInstructionsOff) === JSON.stringify(expected)
    : !Object.hasOwn(recorded, "collaborationModeInstructionsOff") && !Object.hasOwn(fresh, "collaborationModeInstructionsOff"),
  "CODEX_COLLABORATION_MODE_OPTION_UNBOUND", "An explicit Native runtime option needs its original successful structural observation, not an upgraded old audit.");
}

// The raw context remains immutable evidence. Only the explicitly bound base-file
// policy may compare terminal empty lines, and its freshly recomputed proof must
// match the original audit. Historical audits cannot acquire this new observation.
function replayContextCompatibilityObservation(recorded, fresh, baseInstructions) {
  const enabled = baseInstructions?.policy === CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY;
  ensure(enabled
    ? Object.hasOwn(recorded, "contextCompatibility") && Object.hasOwn(fresh, "contextCompatibility")
      && fresh.contextCompatibility?.policy === CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY
      && JSON.stringify(recorded.contextCompatibility) === JSON.stringify(fresh.contextCompatibility)
    : !Object.hasOwn(recorded, "contextCompatibility") && !Object.hasOwn(fresh, "contextCompatibility"),
  "CODEX_CONTEXT_COMPATIBILITY_UNBOUND", "The original context-format observation must replay under its exact bound base policy.");
}
function replayContextMatchesPin(audit, pin, baseInstructions) {
  if (baseInstructions?.policy !== CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY)
    return JSON.stringify(audit.context) === JSON.stringify(pin);
  const comparison = audit.contextCompatibility;
  return comparison?.policy === CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY
    && comparison.compatible === true && comparison.nonBaseExact === true
    && JSON.stringify(comparison.expectedRawBase) === JSON.stringify(pin?.base)
    && JSON.stringify(comparison.observedRawBase) === JSON.stringify(audit.context?.base)
    && JSON.stringify(comparison.expectedCanonicalBase) === JSON.stringify(comparison.observedCanonicalBase);
}

async function assertDirectManifestPath(file) {
  ensure(typeof file === "string" && path.isAbsolute(file) && samePath(await fs.realpath(file), file),
    "CODEX_DIRECT_INPUT_CHANGED", "A direct manifest path cannot redirect its explicit launch binding.");
}
async function fenceDirectManifest(file, bytes) {
  await assertDirectManifestPath(file);
  ensure((await readRegular(file)).equals(bytes), "CODEX_DIRECT_INPUT_CHANGED", "The direct manifest changed during evidence replay.");
}

async function verifyReadCapacity(root, launch, manifest, { sourceReferencePolicy = null } = {}) {
  if ((launch.readerTransport ?? LEGACY_READ_PROTOCOL) === LEGACY_READ_PROTOCOL) return null;
  if (launch.readerTransport === DIRECT_INPUT_PROTOCOL) {
    const prompt = await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL);
    const bytes = await readRegular(path.join(root, "direct-input.json"));
    // Bind the unchanged original observation BEFORE following its single
    // neutral-instruction locator. This never changes a launch or profile.
    ensure(digest(launch.directInputSha256) && sha256(bytes) === launch.directInputSha256,
      "CODEX_DIRECT_INPUT_CHANGED", "The original direct-input observation no longer matches its launch hash.");
    const observed = json(bytes);
    const expected = directInputObservation(manifest, prompt);
    if (sourceReferencePolicy !== null) {
      const source = await replayCodexInstructionSource({ recordedInstruction: observed.instruction,
        currentInstruction: expected.instruction, policy: sourceReferencePolicy });
      // Only the real, independently checked original source locator is
      // retained. All other observation fields remain byte-bound and exact.
      expected.instruction.sourceFile = source.sourceFile;
    }
    ensure(JSON.stringify(observed) === JSON.stringify(expected)
      && launch.promptBytes === Buffer.byteLength(prompt, "utf8") && launch.input?.bytes === launch.promptBytes
      && launch.input?.sha256 === sha256(prompt) && launch.promptSha256 === launch.input.sha256,
    "CODEX_DIRECT_INPUT_CHANGED", "The direct-input observation and complete stdin must match the unchanged packet and pinned instruction.");
    return bytes;
  }
  const read = await packetReader(manifest);
  const bytes = await readRegular(path.join(root, "capacity.json"));
  const request = await read({ file_name: "request.txt" });
  const instruction = await read({ file_name: "INSTRUCTION.txt" });
  const expected = inspectCodexReadCapacity({ requestBytes: Buffer.from(request.text, "utf8"),
    instruction: { text: Buffer.from(instruction.text, "utf8") }, protocol: launch.readerTransport });
  ensure(digest(launch.capacitySha256) && sha256(bytes) === launch.capacitySha256 && JSON.stringify(json(bytes)) === JSON.stringify(expected),
    "CODEX_CAPACITY_CHANGED", "The versioned prelaunch read-cost observation must match the whole unchanged packet; it is not a token limit or admission proof.");
  return bytes;
}

/** Direct launches bind their manifest explicitly because they register no MCP
 * reader. Historical reader launches retain their exact argument-derived path. */
export function codexQualificationManifestFile(launch) {
  if (launch?.readerTransport === DIRECT_INPUT_PROTOCOL) {
    ensure(typeof launch.manifestFile === "string" && path.isAbsolute(launch.manifestFile), "CODEX_QUALIFICATION_INVALID", "A direct qualification needs its explicit absolute manifest path.");
    return launch.manifestFile;
  }
  const spec = launch?.args?.find(value => typeof value === "string" && value.startsWith("mcp_servers.ap_packet.args="));
  let file;
  try { [, file] = JSON.parse(spec.slice("mcp_servers.ap_packet.args=".length)); } catch { /* refused below */ }
  ensure(typeof file === "string" && path.isAbsolute(file), "CODEX_QUALIFICATION_INVALID", "The qualification records no packet manifest.");
  return file;
}

/** Only the named qualification, never a scan of private sessions. Recompute its facts. */
export async function replayCodexQualification(reference, pin, window, { windowPolicy = null, qualifiedProfile = null,
  historicalReplay = false, technicalFailureObserver = null } = {}) {
  ensure(typeof historicalReplay === "boolean" && (!historicalReplay || technicalFailureObserver === null),
    "CODEX_MODEL_SELECTION_INVALID", "Historical replay cannot create new diagnostic output.");
  ensure(reference && path.isAbsolute(reference.record ?? "") && digest(reference.sha256), "CODEX_QUALIFICATION_INVALID", "A qualification names an absolute audit record and its sha256.");
  const bytes = await readRegular(reference.record);
  ensure(sha256(bytes) === reference.sha256, "CODEX_QUALIFICATION_CHANGED", "The recorded qualification changed.");
  const recorded = json(bytes), root = path.dirname(reference.record);
  const launchBytes = await readRegular(path.join(root, "launch.json")), launch = json(launchBytes);
  const baseInstructionsReplay = { launch, recordDir:root, pin, expected:profileBaseInstructions(qualifiedProfile),
    allowHistoricalUnpinned:historicalReplay && isPinnedProfileQualification(reference, qualifiedProfile) };
  const baseInstructionsFile = await validateCodexLaunchBaseInstructions(baseInstructionsReplay);
  // Only an original launch carrying the profile-bound file may use its policy.
  // The profile's exact historical unpinned probes keep their old strict meaning.
  const auditBaseInstructions = Object.hasOwn(launch, "baseInstructions") ? profileBaseInstructions(qualifiedProfile) : null;
  const includeCollaborationModeInstructions = replayCollaborationModeInstructions(launch, qualifiedProfile);
  const modelSelection = codexReplayModelSelection(launch, { expectedModel: pin?.model ?? null, historicalReplay });
  let diagnosticPhase = "replay_artifact_binding", completionSha256 = null, fresh = null, diagnosticNotified = false;
  const notify = async findingCodes => {
    diagnosticNotified = true;
    await notifyCodexTechnicalFailure(technicalFailureObserver, () => ({ phase:diagnosticPhase,
      transport:launch.readerTransport === DIRECT_INPUT_PROTOCOL ? "direct" : launch.readerTransport === TEXT_READ_PROTOCOL ? "text" : "legacy",
      launchSha256:sha256(launchBytes), completionSha256, findingCodes,
      expected:codexTechnicalContextIdentity(pin), observed:codexTechnicalContextIdentity(fresh?.context ?? null),
      wholeInitialInputObserved:launch.readerTransport === DIRECT_INPUT_PROTOCOL && fresh ? fresh.wholeInitialInputObserved : null }), sha256(launchBytes));
  };
  try {
  const stdoutBytes = await readRegular(path.join(root, "stdout.jsonl"));
  const transcriptBytes = await readRegular(recorded.nativeTranscript);
  const spec = launch.args?.find(value => typeof value === "string" && value.startsWith("mcp_servers.ap_packet.args="));
  let readerFile;
  try { [readerFile] = JSON.parse(spec.slice("mcp_servers.ap_packet.args=".length)); } catch { /* direct input has no MCP reader */ }
  const manifestFile = codexQualificationManifestFile(launch);
  const readerTransport = launch.readerTransport ?? LEGACY_READ_PROTOCOL;
  ensure(readerTransport === LEGACY_READ_PROTOCOL || readerTransport === TEXT_READ_PROTOCOL || readerTransport === DIRECT_INPUT_PROTOCOL,
    "CODEX_QUALIFICATION_INVALID", "Unknown qualified packet-read transport.");
  const direct = readerTransport === DIRECT_INPUT_PROTOCOL;
  const stderrBytes = direct ? await readRegular(path.join(root, "stderr.txt")) : null;
  const stdoutReconnectPolicy = launch.stdoutReconnectPolicy ?? null;
  ensure(stdoutReconnectPolicy === null || direct && isCodexStdoutReconnectPolicy(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID", "Only an explicit known DIRECT diagnostic policy can qualify.");
  ensure(stdoutReconnectPolicy === null
    ? ![CODEX_STDOUT_RECONNECT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_TRANSPORT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_NETWORK_AUDIT_RULES, CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES].includes(recorded.auditRulesVersion)
    : recorded.auditRulesVersion === codexStdoutReconnectAuditRules(stdoutReconnectPolicy),
  "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND", "The original qualification version must match its unchanged launch policy.");
  if (direct) await assertDirectManifestPath(manifestFile);
  const manifestBytes = await readRegular(manifestFile), manifest = json(manifestBytes);
  const expectedPrompt = await codexPromptForManifest(manifest, readerTransport);
  await verifyReadCapacity(root, launch, manifest, { sourceReferencePolicy: CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY });
  ensure((direct || typeof readerFile === "string" && path.isAbsolute(readerFile) && sha256(await readRegular(readerFile)) === sha256(await readRegular(fileURLToPath(new URL("codexPacketRead.mjs", import.meta.url)))))
    && JSON.stringify(launch.args) === JSON.stringify(codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile, readerTransport, modelSelection, includeCollaborationModeInstructions, baseInstructionsFile }))
    && launch.promptSha256 === sha256(expectedPrompt) && samePath(launch.cwd, manifest.packetDir), "CODEX_QUALIFICATION_INVALID", "The qualification did not use the exact neutral launch and packet reader.");
  ensure(recorded.passed === true && recorded.launchSha256 === sha256(launchBytes) && launch.manifestSha256 === sha256(manifestBytes)
    && recorded.transcript?.sha256 === sha256(transcriptBytes) && recorded.stdout?.sha256 === sha256(stdoutBytes)
    && recorded.completion?.exitCode === 0 && recorded.completion?.signal === null && recorded.completion?.startupError === null && recorded.completion?.timedOut === false,
  "CODEX_QUALIFICATION_INVALID", "The qualification's complete launch evidence is not intact or did not complete normally.");
  if (direct) {
    diagnosticPhase = "replay_native_completion";
    const completionBytes = await readRegular(path.join(root, "completion.json")), completion = json(completionBytes);
    completionSha256 = sha256(completionBytes);
    ensure(JSON.stringify(completion) === JSON.stringify(recorded.completion)
      && codexCompletionFindings(completion, { launchSha256: sha256(launchBytes), stdoutBytes, stderrBytes }).length === 0,
    "CODEX_QUALIFICATION_INVALID", "The direct qualification requires complete native exit, logs and descendant cleanup evidence.");
    ensure(launch.requireAllParts === true, "CODEX_QUALIFICATION_INVALID", "A direct qualification cannot omit any initial request bytes.");
  }
  diagnosticPhase = "replay_channel_audit";
  fresh = await auditCodexChannel({ transcriptBytes, stdoutBytes, exitCode: 0, manifest, pin, expectedPrompt, requireAllParts: true, readerTransport,
    stdoutReconnectPolicy, stderrBytes, includeCollaborationModeInstructions, baseInstructions: auditBaseInstructions });
  replayContextCompatibilityObservation(recorded, fresh, auditBaseInstructions);
  replayCollaborationModeObservation(recorded, fresh, includeCollaborationModeInstructions);
  ensure(stdoutReconnectPolicy === null || JSON.stringify(recorded.stdoutReconnect) === JSON.stringify(fresh.stdoutReconnect),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "A qualification must replay its exact original diagnostic proof, never upgrade a failed record.");
  // Profile probes explicitly replay immutable historical evidence. Only a newly recorded
  // DIRECT stage self-test may explicitly use the versioned capacity policy.
  let windowCompatibility = null;
  if (windowPolicy !== null) {
    ensure(direct && windowPolicy === (qualifiedProfile?.schemaVersion === "lightweight-codex-profile-v2"
      ? codexWindowPolicyForProfile(qualifiedProfile) : CODEX_WINDOW_COMPATIBILITY_POLICY) && qualifiedProfile?.observedContextWindow === window
      && JSON.stringify(qualifiedProfile.contextPin) === JSON.stringify(pin)
      && samePath(launch.executable, qualifiedProfile.executable ?? "") && launch.executableSha256 === qualifiedProfile.executableSha256,
    "CODEX_QUALIFICATION_INVALID", "Window compatibility requires the same qualified DIRECT context and executable, not a new qualification.");
    windowCompatibility = codexWindowCompatibility({ qualifiedWindow: window, actualWindow: fresh.observedContextWindow,
      planningInputTokens: qualifiedProfile.planningInputTokens, planningReserve: qualifiedProfile.planningReserve,
      workingContextFloor: qualifiedProfile.workingContextFloor, policy: windowPolicy });
  }
  diagnosticPhase = "replay_window_context";
  const technicalReasons = [];
  if (!fresh.passed) technicalReasons.push("replay_fresh_audit_rejected");
  if (!(windowCompatibility ? windowCompatibility.compatible : fresh.observedContextWindow === window)) technicalReasons.push("replay_window_mismatch");
  if (!replayContextMatchesPin(fresh, pin, auditBaseInstructions)) technicalReasons.push("replay_context_pin_mismatch");
  if (technicalReasons.length) await notify(technicalReasons);
  ensure(fresh.passed && (windowCompatibility ? windowCompatibility.compatible : fresh.observedContextWindow === window)
    && replayContextMatchesPin(fresh, pin, auditBaseInstructions), "CODEX_QUALIFICATION_INVALID", "The qualification does not replay on the pinned context and permitted observed window.");
  diagnosticPhase = "replay_whole_initial_input";
  if (direct && fresh.wholeInitialInputObserved !== true) await notify(["replay_whole_initial_input_rejected"]);
  ensure(!direct || fresh.wholeInitialInputObserved === true, "CODEX_QUALIFICATION_INVALID", "The native direct qualification does not show the whole exact initial input.");
  diagnosticPhase = "replay_artifact_binding";
  if (direct) {
    await fenceDirectManifest(manifestFile, manifestBytes);
    ensure((await readRegular(path.join(root, "stderr.txt"))).equals(stderrBytes),
      "CODEX_QUALIFICATION_CHANGED", "The original stderr bytes changed during qualification replay.");
  }
  await validateCodexLaunchBaseInstructions(baseInstructionsReplay);
  return { ...fresh, ...(windowCompatibility ? { windowCompatibility } : {}), readerTransport, launch,
    completion: recorded.completion, nativeTranscript: recorded.nativeTranscript, record: reference.record, sha256: reference.sha256 };
  } catch (error) {
    if (!diagnosticNotified) await notify([diagnosticPhase === "replay_native_completion" ? "replay_native_completion_rejected"
      : diagnosticPhase === "replay_channel_audit" ? "replay_fresh_audit_rejected"
      : diagnosticPhase === "replay_whole_initial_input" ? "replay_whole_initial_input_rejected" : "replay_artifact_binding_rejected"]);
    throw error;
  }
}

/** The profile is immutable and describes the measured channel, not an 800k inheritance. */
export async function loadCodexProfile(reference, { authorModel } = {}) {
  return withOpaqueDigestWindow(() => replayProfile(reference, { authorModel, requireExecutable: true }));
}

// This is deliberately private: only a completely authorized migration may replay an absent OLD
// executable from the hashes witnessed by its qualifications. Future launches never use this path.
async function replayProfile(reference, { authorModel, requireExecutable }) {
  ensure(reference && path.isAbsolute(reference.file ?? "") && digest(reference.sha256), "CODEX_PROFILE_INVALID", "codexProfile is an absolute file and its sha256.");
  const bytes = await readRegular(reference.file);
  ensure(sha256(bytes) === reference.sha256, "CODEX_PROFILE_CHANGED", "The Codex profile changed after registration.");
  const profile = json(bytes);
  if (Object.hasOwn(profile, "baseInstructions")) {
    ensure(profile.baseInstructions !== null, "CODEX_BASE_INSTRUCTIONS_INVALID", "An explicit profile base-instructions reference cannot be null.");
    await readCodexBaseInstructions(profile.baseInstructions, profile.contextPin);
  }
  const includeCollaborationModeInstructions = codexCollaborationModeInstructions(profile.includeCollaborationModeInstructions);
  const floorProfile = profile.schemaVersion === "lightweight-codex-profile-v2";
  ensure((profile.schemaVersion === "lightweight-codex-profile-v1" || floorProfile) && path.isAbsolute(profile.executable ?? "") && path.isAbsolute(profile.sessionsRoot ?? "")
    && typeof profile.authorModel === "string" && /^[A-Za-z0-9._:/-]+$/.test(profile.authorModel) && profile.contextPin?.model === profile.authorModel
    && (!authorModel || authorModel === profile.authorModel), "CODEX_PROFILE_INVALID", "The profile's measured model, executable, sessions root and context pin must agree.");
  ensure(Number.isSafeInteger(profile.observedContextWindow) && profile.observedContextWindow > 0 && Number.isSafeInteger(profile.planningInputTokens)
    && profile.planningInputTokens > 0 && Number.isSafeInteger(profile.planningReserve) && profile.planningReserve > 0
    && profile.planningInputTokens + profile.planningReserve === (floorProfile ? profile.workingContextFloor : profile.observedContextWindow),
  "CODEX_PROFILE_INVALID", "The planning input and reserve must equal the profile's explicitly versioned planning window.");
  const readerTransport = profile.readerTransport ?? LEGACY_READ_PROTOCOL;
  ensure(readerTransport === LEGACY_READ_PROTOCOL || readerTransport === TEXT_READ_PROTOCOL || readerTransport === DIRECT_INPUT_PROTOCOL,
    "CODEX_PROFILE_INVALID", "Unknown profile packet-read transport.");
  try { codexWindowPolicyForProfile(profile); } catch {
    ensure(false, "CODEX_PROFILE_INVALID", "The profile must retain its explicit DIRECT working floor or its unchanged historical window policy.");
  }
  ensure(Array.isArray(profile.qualification) && profile.qualification.length >= 3, "CODEX_PROFILE_INVALID", "The profile needs at least three distinct full-read qualifications.");
  const qualifications = [];
  for (const reference of profile.qualification) qualifications.push(await replayCodexQualification(reference, profile.contextPin, profile.observedContextWindow, { historicalReplay: true, qualifiedProfile: profile }));
  ensure(qualifications.every(item => codexCollaborationModeInstructions(item.launch.includeCollaborationModeInstructions) === includeCollaborationModeInstructions),
    "CODEX_PROFILE_INVALID", "Every qualification must witness the profile's same Native collaboration-instruction option.");
  ensure(qualifications.every(item => item.readerTransport === readerTransport), "CODEX_PROFILE_INVALID",
    "Every distinct qualification must use the profile's exact packet-read transport; old qualifications cannot authorize a new transport.");
  ensure(new Set(qualifications.map(item => item.transcript.threadId)).size === qualifications.length && new Set(profile.qualification.map(item => item.sha256)).size === qualifications.length,
    "CODEX_PROFILE_INVALID", "Qualifications must be distinct native threads and records.");
  const recordedExecutableSha256 = qualifications[0]?.launch.executableSha256;
  ensure(digest(recordedExecutableSha256), "CODEX_PROFILE_INVALID", "The qualifications must record the original executable hash.");
  const executableSha256 = requireExecutable ? await opaqueExecutableDigest(profile.executable) : recordedExecutableSha256;
  ensure(qualifications.every(item => samePath(item.launch.executable, profile.executable) && item.launch.executableSha256 === executableSha256), "CODEX_EXECUTABLE_CHANGED", "The executable is not the one the qualifications witnessed.");
  ensure(qualifications.every(item => within(profile.sessionsRoot, item.nativeTranscript)), "CODEX_PROFILE_INVALID", "Qualifications must name native records in the profile's sessions root.");
  if (Object.hasOwn(profile, "baseInstructions")) await readCodexBaseInstructions(profile.baseInstructions, profile.contextPin);
  return { ...profile, readerTransport, executableSha256, qualificationThreadIds: qualifications.map(item => item.transcript.threadId) };
}

export async function validateRunCodexProfileTransition(run, record, { chainRecord = null } = {}) {
  return validateCodexProfileTransition(run, record, { chainRecord, loadStrictProfile: loadCodexProfile,
    loadHistoricalProfile: (reference, options) => replayProfile(reference, { ...options, requireExecutable: false }),
    replayQualification: replayCodexQualification });
}

export async function replayRunCodexProfileTransition(run) {
  const found = await readCodexProfileTransition(run);
  return found ? validateRunCodexProfileTransition(run, found.record, { chainRecord: found.chainRecord }) : null;
}

/** Select author evidence by its immutable request boundary, never by mutating run.config. */
export async function loadRunCodexProfile(run, { label = null, historical = false } = {}) {
  return withOpaqueDigestWindow(() => readRunCodexProfile(run, { label, historical }));
}
async function readRunCodexProfile(run, { label, historical }) {
  const transition = await replayRunCodexProfileTransition(run);
  if (!transition) return { ...await loadCodexProfile(run.config.codexProfile, { authorModel: run.config.authorModel }),
    reference: run.config.codexProfile, profileTransition: null };
  const boundary = Number(transition.record.boundary.label.slice(4));
  const number = label === null ? null : /^req-[0-9]{4,}$/.test(label) ? Number(label.slice(4)) : NaN;
  ensure(number === null || Number.isSafeInteger(number), "CODEX_PROFILE_TRANSITION_INVALID", "Author profile selection needs an exact request label.");
  const old = historical && (number === null || number < boundary);
  ensure(old || number === null || number >= boundary, "CODEX_PROFILE_TRANSITION_OLD_AUTHOR_REFUSED", "The old historical profile cannot authorize a future launch before the migration boundary.");
  return { ...(old ? transition.oldProfile : transition.newProfile), reference: old ? transition.record.oldProfile : transition.record.newProfile,
    profileTransition: { reference: transition.reference, recordSha256: transition.reference.sha256,
      boundary: transition.record.boundary.label, boundaryLabel: transition.record.boundary.label,
      oldProfile: transition.record.oldProfile, newProfile: transition.record.newProfile,
      qualified: transition.qualified, stageQualified: transition.stageQualified, historical: old, firstCallRequalified: false } };
}

export async function codexDeploymentChecks(run, { requireBound = false } = {}) {
  return withOpaqueDigestWindow(() => readCodexDeploymentChecks(run, { requireBound }));
}
async function readCodexDeploymentChecks(run, { requireBound }) {
  const transition = await replayRunCodexProfileTransition(run);
  const profile = transition?.oldProfile ?? await loadCodexProfile(run.config.codexProfile, { authorModel: run.config.authorModel });
  const boundRequired = requireBound || run.config.codexStageBinding === CODEX_CAPTURE_SCHEMA;
  const root = path.join(run.dir, "deployment"), names = (await fs.readdir(root).catch(() => [])).sort(), out = {};
  for (const kind of CODEX_DEPLOYMENT_CHECKS) {
    const files = names.filter(name => name.startsWith(`verify-${kind}-`) && name.endsWith(".json"));
    const name = files.at(-1), value = name ? await readRegular(path.join(root, name)).then(json, () => null) : null;
    let passed = value?.passed === true;
    if (kind === "instance" && run.config.stopGates) passed &&= value?.checks?.runStopGates === true;
    if (kind === "first-call" && run.config.stopGates) passed &&= value?.checks?.executionInterpreterInInstance === true;
    if (kind.startsWith("codex-")) {
      passed &&= value?.profile?.sha256 === run.config.codexProfile.sha256 && samePath(value?.profile?.file ?? "", run.config.codexProfile.file);
      // A later verification cannot erase a failed channel qualification of this run.
      for (const file of files) {
        const earlier = await readRegular(path.join(root, file)).then(json, () => null);
        if (earlier?.passed !== true) passed = false;
      }
      if (kind === "codex-qualification") passed &&= value?.checks?.profilePinned === true && value?.checks?.qualificationReplayed === true;
      else {
        passed &&= value?.checks?.profilePinned === true && value?.checks?.stagePacket === true && value?.checks?.channelReplayed === true;
        if (passed) try {
          const windowPolicy = value.windowCompatibility?.policy ?? null;
          const stage = await replayCodexQualification(value.evidence, profile.contextPin, profile.observedContextWindow,
            { windowPolicy, qualifiedProfile: profile, historicalReplay: run.config.codexModelSelectionPolicy === undefined });
          if (run.config.codexModelSelectionPolicy !== undefined) passed &&= value.modelSelectionPolicy === CODEX_MODEL_SELECTION_POLICY;
          if (profile.schemaVersion === "lightweight-codex-profile-v2") passed &&= windowPolicy === codexWindowPolicyForProfile(profile);
          if (value.windowCompatibility) passed &&= windowPolicy === codexWindowPolicyForProfile(profile)
            && JSON.stringify(value.windowCompatibility) === JSON.stringify(stage.windowCompatibility);
          const stageDir = path.dirname(value.evidence.record);
          passed &&= stage.readerTransport === profile.readerTransport && codexCompletionFindings(stage.completion, { launchSha256: sha256(await readRegular(path.join(stageDir, "launch.json"))),
            stdoutBytes: await readRegular(path.join(stageDir, "stdout.jsonl")), stderrBytes: await readRegular(path.join(stageDir, "stderr.txt")) }).length === 0;
          if (boundRequired) {
            const firstName = names.filter(name => name.startsWith("verify-first-call-") && name.endsWith(".json")).at(-1);
            const firstFile = firstName ? path.join(root, firstName) : null;
            const firstRaw = firstFile ? await readRegular(firstFile) : null;
            const first = firstRaw ? json(firstRaw) : null;
            const firstKey = firstName ? `deployment/${firstName}` : null;
            const historicalBinding = firstRaw && first?.passed === true && Array.isArray(run.chain) && run.chain.some(row => row.kind === "recovery"
              && row.action === "codex_historical_first_binding_anchor" && row.evidence?.[firstKey] === sha256(firstRaw))
              ? { raw: firstRaw, reference: { file: firstFile, sha256: sha256(firstRaw) }, chain: run.chain } : null;
            ensure(run.config.codexStageBinding === CODEX_CAPTURE_SCHEMA && value.bindingSchema === CODEX_STAGE_BINDING_SCHEMA && first?.checks?.codexFirstRequestBound === true && first.codexStageBinding?.passed === true,
              "CODEX_STAGE_BINDING_REQUIRED", "A new author needs a v2 capture bound to the real first engine call.");
            const { target } = instanceForTasksRoot(run.config.tasksRoot);
            const prepared = json(await readRegular(path.join(target, ".lightweight-instance/blind-prepare-record.json")));
            ensure(samePath(prepared.target, target) && samePath(prepared.blindRun, run.dir) && prepared.run?.config?.codexStageBinding === CODEX_CAPTURE_SCHEMA
              && equalProfile(prepared.run.config.codexProfile, run.config.codexProfile), "CODEX_STAGE_BINDING_REQUIRED", "The run and its preparation/profile do not agree.");
            const savedCaptureWitness = historicalBinding === null ? await loadCodexSavedCaptureFirstQualification({ runDir: run.dir, prepared,
              firstReference: { file: firstFile, sha256: sha256(firstRaw) }, firstRaw, policy: CODEX_SAVED_CAPTURE_FIRST_QUALIFICATION_POLICY }) : null;
            const freshBinding = await replayCodexFirstCallBinding({ prepared, taskId: first.task, firstCall: first.first, stageVerification: first.codexStageBinding.stageVerification,
              historicalBinding, savedCaptureWitness, firstVerificationRaw: savedCaptureWitness ? firstRaw : null });
            ensure(first.codexStageBinding.actual?.taskId === freshBinding.actual.taskId && first.codexStageBinding.actual?.callId === freshBinding.actual.callId
              && first.codexStageBinding.actual?.actual?.sha256 === freshBinding.actual.actual.sha256, "CODEX_STAGE_BINDING_CHANGED", "The actual first request changed after verification.");
            const packetManifest = json(await readRegular(codexQualificationManifestFile(stage.launch)));
            const request = await readRegular(path.join(packetManifest.packetDir, "request.txt"));
            passed &&= sha256(request) === freshBinding.request.sha256 && request.length === freshBinding.request.bytes;
          }
        } catch { passed = false; }
      }
    }
    if (boundRequired && ["first-call", "codex-stage-selftest"].includes(kind)) passed &&= run.config.codexStageBinding === CODEX_CAPTURE_SCHEMA
      && (kind === "first-call" ? value?.checks?.codexFirstRequestBound === true && value?.codexStageBinding?.schemaVersion === CODEX_STAGE_BINDING_SCHEMA : value?.bindingSchema === CODEX_STAGE_BINDING_SCHEMA);
    if (transition) passed &&= transition.qualified === true && transition.stageQualified === true;
    out[kind] = { file: name ?? null, passed, ...(["first-call", "codex-stage-selftest"].includes(kind) ? { binding: boundRequired ? "v2-required" : "legacy/unbound" } : {}),
      ...(kind === "codex-stage-selftest" && value?.windowCompatibility ? { windowCompatibility: value.windowCompatibility } : {}),
      ...(transition ? { profileTransition: { reference: transition.reference, boundary: transition.record.boundary.label,
        qualified: transition.qualified, stageQualified: transition.stageQualified, originalProfileHistoricalReplay: true, firstCallRequalified: false } } : {}) };
  }
  if (boundRequired && !out["codex-stage-selftest"].passed) out["first-call"].passed = false;
  return out;
}
const equalProfile = (a, b) => a?.sha256 === b?.sha256 && samePath(a?.file ?? "", b?.file ?? "");

// A registered sessions root may itself be a junction. Only this named live
// transcript is resolved; child redirection must not escape its canonical root.
async function readLiveCodexNative(profile, file) {
  const rootBefore = await fs.realpath(profile.sessionsRoot), fileBefore = await fs.realpath(file);
  ensure(within(rootBefore, fileBefore), "CODEX_NATIVE_UNBOUND", "The named live native source escapes the registered canonical sessions root.");
  const bytes = await readRegular(file);
  ensure(samePath(await fs.realpath(profile.sessionsRoot), rootBefore) && samePath(await fs.realpath(file), fileBefore),
    "CODEX_NATIVE_CHANGED", "The named live native source or registered sessions root redirected during capture.");
  return bytes;
}

/** Failure notifications have no scientific answer or native-audit authority.
 * Require canonical, single-link evidence and recheck every captured leaf. */
async function readFailedEvidenceFile(file, maxBytes = null) {
  ensure(typeof file === "string" && path.isAbsolute(file), "CODEX_FAILED_EVIDENCE_UNSAFE", "Failure evidence needs an absolute file path.");
  const before = await fs.lstat(file, { bigint: true }), canonical = await fs.realpath(file);
  ensure(maxBytes === null || before.size <= BigInt(maxBytes), "CODEX_FAILED_EVIDENCE_UNSAFE", "Technical metadata exceeds its bounded size.");
  const fields = ["dev", "ino", "mode", "nlink", "size", "birthtimeNs", "mtimeNs", "ctimeNs"];
  const matchesBefore = actual => actual.isFile() && !actual.isSymbolicLink() && actual.nlink === 1n
    && fields.every(field => typeof before[field] === "bigint" && actual[field] === before[field]);
  ensure(matchesBefore(before) && samePath(canonical, file),
    "CODEX_FAILED_EVIDENCE_UNSAFE", "Failure evidence must be a canonical single-link regular file.");
  // The shared reader binds its actual read FD to this exact BigInt before-face.
  // Keep a second FD to the same inode through that read so its after-face can
  // also be checked without changing the shared reader's existing contract.
  // This witnesses capture endpoints, not continuous OS monitoring or a lease.
  const witness = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    ensure(matchesBefore(await witness.stat({ bigint: true })), "CODEX_FAILED_EVIDENCE_CHANGED", "The failure witness FD differs from its named before-stat.");
    const bytes = await readRegularBound(file, before);
    const afterFd = await witness.stat({ bigint: true }), afterPath = await fs.lstat(file, { bigint: true });
    const afterCanonical = await fs.realpath(file);
    ensure(matchesBefore(afterFd) && matchesBefore(afterPath) && before.size === BigInt(bytes.length)
      && samePath(afterCanonical, canonical) && samePath(afterCanonical, file),
    "CODEX_FAILED_EVIDENCE_CHANGED", "Failure evidence identity, links, size, timestamps or canonical path changed during capture.");
    return bytes;
  } finally { await witness.close(); }
}

/** A negative transport witness, NOT a process/cleanup certificate. Only the
 * exact reserved attempt's metadata is read: no stdout, answer, native session,
 * packet body or native-channel audit is opened. A rejected attempt may leave
 * process integrity unverified; ending its pending HTTP call as UNKNOWN neither
 * accepts that attempt nor grants another one. The strict readers below remain
 * the only routes to their respective successful/confirmed-failure verdicts. */
export async function readCodexRejectedTransportEvidence({ recordDir, manifestFile, profile, claim, reservation, retainedRejection, historicalReplay = false }) {
  ensure(typeof recordDir === "string" && path.isAbsolute(recordDir) && typeof reservation?.recordDir === "string"
    && path.isAbsolute(reservation.recordDir) && samePath(recordDir, reservation.recordDir)
    && reservation.schemaVersion === "lightweight-codex-launch-claim-v1"
    && /^req-[0-9]{4,}$/.test(reservation.req ?? "") && Number.isSafeInteger(reservation.epoch) && reservation.epoch > 0
    && typeof claim?.token === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(claim.token)
    && reservation.claimToken === claim.token && typeof claim.prompt === "string"
    && reservation.promptSha256 === sha256(claim.prompt) && digest(profile?.reference?.sha256)
    && reservation.profileSha256 === profile.reference.sha256,
  "CODEX_LAUNCH_UNBOUND", "Unknown transport notification requires this exact reserved single attempt.");
  const directory = await fs.lstat(recordDir);
  ensure(directory.isDirectory() && !directory.isSymbolicLink() && samePath(await fs.realpath(recordDir), recordDir),
    "CODEX_LAUNCH_REDIRECTED", "Unknown transport metadata must not redirect reads.");
  const files = new Map();
  for (const name of ["launch.json", "completion.json"]) files.set(name, await readFailedEvidenceFile(path.join(recordDir, name), 1024 * 1024));
  ensure(retainedRejection && typeof retainedRejection.file === "string"
    && samePath(retainedRejection.file, path.join(path.dirname(recordDir), "codex.failure.json"))
    && /^req-[0-9]{4,}$/.test(retainedRejection.label ?? "") && retainedRejection.label === reservation.req
    && ["sha256", "launchSha256", "completionSha256"].every(key => digest(retainedRejection[key]))
    && retainedRejection.launchSha256 === sha256(files.get("launch.json"))
    && retainedRejection.completionSha256 === sha256(files.get("completion.json")),
  "CODEX_REJECTION_UNBOUND", "Unknown notification must bind the original chained rejection and its exact launch/completion bytes.");
  const rejectionBytes = await readFailedEvidenceFile(retainedRejection.file, 1024 * 1024), rejected = json(rejectionBytes);
  ensure(sha256(rejectionBytes) === retainedRejection.sha256 && rejected.schemaVersion === CODEX_AUDIT_SCHEMA
    && rejected.label === retainedRejection.label && Array.isArray(rejected.findingCodes) && rejected.findingCodes.length > 0
    && rejected.findingCodes.length <= 100 && rejected.findingCodes.every(code => typeof code === "string" && /^[A-Za-z0-9_:-]{1,120}$/.test(code)),
  "CODEX_REJECTION_UNBOUND", "The original negative author audit must remain hash-bound metadata for this request.");
  const manifestBytes = await readFailedEvidenceFile(manifestFile, 1024 * 1024), manifest = json(manifestBytes);
  const launch = json(files.get("launch.json")), completion = json(files.get("completion.json"));
  const baseInstructionsFile = await replayLaunchBaseInstructions(launch, recordDir, profile, files);
  const includeCollaborationModeInstructions = replayCollaborationModeInstructions(launch, profile);
  const modelSelection = codexReplayModelSelection(launch, { expectedModel: profile.authorModel ?? profile.contextPin?.model ?? null, historicalReplay });
  const readerTransport = profile.readerTransport ?? LEGACY_READ_PROTOCOL;
  const reservedAt = Date.parse(reservation.reservedAt), launchedAt = Date.parse(launch.startedAt), startedAt = Date.parse(completion.startedAt), completedAt = Date.parse(completion.completedAt);
  ensure([LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, DIRECT_INPUT_PROTOCOL].includes(readerTransport)
    && launch.schemaVersion === "lightweight-codex-launch-v1" && launch.claimToken === claim.token
    && (launch.readerTransport ?? LEGACY_READ_PROTOCOL) === readerTransport
    && typeof profile.executable === "string" && path.isAbsolute(profile.executable) && digest(profile.executableSha256)
    && typeof launch.executable === "string" && samePath(launch.executable, profile.executable)
    && launch.executableSha256 === profile.executableSha256 && launch.executableReadError === null
    && JSON.stringify(launch.args) === JSON.stringify(codexArguments({ packetDir:manifest.packetDir, manifestFile,
      readerTransport:profile.readerTransport ?? LEGACY_READ_PROTOCOL,
      readerFile:fileURLToPath(new URL("codexPacketRead.mjs",import.meta.url)), modelSelection, includeCollaborationModeInstructions, baseInstructionsFile }))
    && typeof manifest.packetDir === "string" && path.isAbsolute(manifest.packetDir) && samePath(launch.cwd, manifest.packetDir)
    && !within(manifest.packetDir, recordDir) && !within(recordDir, manifest.packetDir)
    && launch.manifestSha256 === sha256(manifestBytes) && launch.promptSha256 === sha256(claim.prompt)
    && (readerTransport !== DIRECT_INPUT_PROTOCOL || typeof launch.manifestFile === "string" && samePath(launch.manifestFile, manifestFile))
    && Number.isFinite(reservedAt) && Number.isFinite(launchedAt) && launchedAt >= reservedAt,
  "CODEX_LAUNCH_UNBOUND", "Unknown notification metadata differs from the reserved executable, manifest, prompt or time.");
  ensure(completion.schemaVersion === "lightweight-codex-process-v1" && typeof completion.passed === "boolean"
    && completion.launchSha256 === sha256(files.get("launch.json")) && completion.claimToken === claim.token
    && Number.isFinite(startedAt) && startedAt >= launchedAt && Number.isFinite(completedAt) && completedAt >= startedAt
    && Number.isSafeInteger(completion.elapsedMs) && completion.elapsedMs >= 0 && completion.elapsedMs <= launch.timeoutMs + launch.cleanupGraceMs
    && ["timeoutMs", "cleanupGraceMs", "maxOutputBytes"].every(key => Number.isSafeInteger(launch[key]) && launch[key] > 0 && completion[key] === launch[key])
    && launch.timeoutMs <= 90 * 60_000 && launch.cleanupGraceMs <= 15_000 && launch.maxOutputBytes <= 256 * 1024 * 1024,
  "CODEX_UNKNOWN_COMPLETION_UNBOUND", "Only the exact completion of the rejected attempt can close this transport as unknown.");
  for (const [name, bytes] of files) ensure((await readFailedEvidenceFile(path.join(recordDir, name), 1024 * 1024)).equals(bytes),
    "CODEX_FAILED_EVIDENCE_CHANGED", "Unknown transport metadata changed during acquisition.");
  ensure((await readFailedEvidenceFile(manifestFile, 1024 * 1024)).equals(manifestBytes),
    "CODEX_FAILED_EVIDENCE_CHANGED", "Unknown transport manifest changed during acquisition.");
  ensure((await readFailedEvidenceFile(retainedRejection.file, 1024 * 1024)).equals(rejectionBytes),
    "CODEX_FAILED_EVIDENCE_CHANGED", "The original rejection changed during metadata acquisition.");
  await replayLaunchBaseInstructions(launch, recordDir, profile);
  return { failureKind: "rejected_author_outcome_unknown", files, launch, completion,
    normalCompletionEstablished: false, cleanupEstablished: false, providerNonProcessingEstablished: false, answerMayBePublished: false };
}

/** A narrow terminal-failure proof, NOT a successful author audit or evidence
 * that a remote provider processed nothing. It never locates/reads a native
 * transcript and never parses stdout (which may contain internal partial text).
 * Unhashable executable refusals, stops, deadlines, signals, output truncation,
 * and uncertain process ownership/cleanup remain ineligible for notification. */
export async function readCodexFailedAuthorEvidence({ recordDir, manifestFile, profile, claim, reservation, historicalReplay = false }) {
  ensure(typeof recordDir === "string" && path.isAbsolute(recordDir) && typeof reservation?.recordDir === "string"
    && path.isAbsolute(reservation.recordDir) && samePath(recordDir, reservation.recordDir)
    && typeof claim?.token === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(claim.token) && reservation.claimToken === claim.token,
  "CODEX_LAUNCH_UNBOUND", "The failure is not this request's reserved single launch.");
  const directory = await fs.lstat(recordDir);
  ensure(directory.isDirectory() && !directory.isSymbolicLink() && samePath(await fs.realpath(recordDir), recordDir),
    "CODEX_LAUNCH_REDIRECTED", "The failed launch evidence directory must not redirect reads.");
  const files = new Map();
  for (const name of ["launch.json", "completion.json", "stdout.jsonl", "stderr.txt", "audit.json"])
    files.set(name, await readFailedEvidenceFile(path.join(recordDir, name)));
  const launchBytes = files.get("launch.json"), launch = json(launchBytes), completion = json(files.get("completion.json")), recorded = json(files.get("audit.json"));
  const baseInstructionsFile = await replayLaunchBaseInstructions(launch, recordDir, profile, files);
  const modelSelection = codexReplayModelSelection(launch, { expectedModel:profile.authorModel ?? profile.contextPin?.model ?? null, historicalReplay });
  const readerTransport = profile?.readerTransport ?? LEGACY_READ_PROTOCOL, direct = readerTransport === DIRECT_INPUT_PROTOCOL;
  ensure([LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, DIRECT_INPUT_PROTOCOL].includes(readerTransport),
    "CODEX_LAUNCH_UNBOUND", "The failed launch uses an unknown packet-read transport.");
  const stdoutReconnectPolicy = launch.stdoutReconnectPolicy ?? null;
  ensure(stdoutReconnectPolicy === null || direct && isCodexStdoutReconnectPolicy(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID", "The failed launch names an unknown or unqualified stdout diagnostic policy.");
  const manifestBytes = await readFailedEvidenceFile(manifestFile), manifest = json(manifestBytes);
  ensure(typeof manifest.packetDir === "string" && path.isAbsolute(manifest.packetDir)
    && !within(manifest.packetDir, recordDir) && !within(recordDir, manifest.packetDir),
  "CODEX_LAUNCH_UNBOUND", "The failure record must be separate from its exact packet.");
  if (direct) await assertDirectManifestPath(manifestFile);
  const spec = launch.args?.find(value => typeof value === "string" && value.startsWith("mcp_servers.ap_packet.args="));
  let readerFile;
  try { readerFile = JSON.parse(spec.slice("mcp_servers.ap_packet.args=".length))[0]; } catch { /* refused below */ }
  if (!direct) ensure(typeof readerFile === "string" && path.isAbsolute(readerFile)
    && sha256(await readFailedEvidenceFile(readerFile)) === sha256(await readFailedEvidenceFile(fileURLToPath(new URL("codexPacketRead.mjs", import.meta.url)))),
  "CODEX_LAUNCH_UNBOUND", "The failed launch used a different packet reader.");
  ensure(!direct || samePath(codexQualificationManifestFile(launch), manifestFile), "CODEX_LAUNCH_UNBOUND", "The failed direct launch names a different manifest.");
  const includeCollaborationModeInstructions = replayCollaborationModeInstructions(launch, profile);
  const expectedArgs = codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile, readerTransport, modelSelection, includeCollaborationModeInstructions, baseInstructionsFile });
  const expectedPrompt = await codexPromptForManifest(manifest, readerTransport);
  const reservedAt = Date.parse(reservation.reservedAt), launchedAt = Date.parse(launch.startedAt), completedAt = Date.parse(completion.completedAt);
  ensure(typeof profile?.executable === "string" && path.isAbsolute(profile.executable) && digest(profile.executableSha256)
    && launch.schemaVersion === "lightweight-codex-launch-v1" && launch.claimToken === claim.token
    && typeof launch.executable === "string" && path.isAbsolute(launch.executable) && samePath(launch.executable, profile.executable)
    && launch.executableSha256 === profile.executableSha256 && launch.executableReadError === null
    && JSON.stringify(launch.args) === JSON.stringify(expectedArgs) && (launch.readerTransport ?? LEGACY_READ_PROTOCOL) === readerTransport
    && launch.manifestSha256 === sha256(manifestBytes) && typeof claim.prompt === "string"
    && launch.promptSha256 === sha256(claim.prompt) && claim.prompt === expectedPrompt && (!direct || launch.requireAllParts === true)
    && samePath(launch.cwd, manifest.packetDir) && Number.isFinite(reservedAt) && Number.isFinite(launchedAt) && launchedAt >= reservedAt,
  "CODEX_LAUNCH_UNBOUND", "The failure envelope must match its claim, pinned executable, arguments, prompt, packet and reservation time.");
  const executableBytes = await readFailedEvidenceFile(profile.executable);
  ensure(sha256(executableBytes) === profile.executableSha256, "CODEX_EXECUTABLE_CHANGED", "The failed launch executable no longer matches its pinned hash.");
  const capacityName = direct ? "direct-input.json" : readerTransport === TEXT_READ_PROTOCOL ? "capacity.json" : null;
  if (capacityName) await readFailedEvidenceFile(path.join(recordDir, capacityName));
  const capacityBytes = await verifyReadCapacity(recordDir, launch, manifest, { sourceReferencePolicy: CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY });
  if (capacityBytes) files.set(capacityName, capacityBytes);
  const empty = value => Array.isArray(value) && value.length === 0;
  const bounded = value => Number.isSafeInteger(value) && value > 0;
  const lifetime = bounded(launch.timeoutMs) && launch.timeoutMs <= 90 * 60_000
    && bounded(launch.cleanupGraceMs) && launch.cleanupGraceMs <= 15_000 && bounded(launch.maxOutputBytes) && launch.maxOutputBytes <= 256 * 1024 * 1024
    && completion.timeoutMs === launch.timeoutMs && completion.cleanupGraceMs === launch.cleanupGraceMs && completion.maxOutputBytes === launch.maxOutputBytes
    && Number.isSafeInteger(completion.elapsedMs) && completion.elapsedMs >= 0 && completion.elapsedMs <= completion.timeoutMs + completion.cleanupGraceMs
    && Number.isFinite(Date.parse(completion.startedAt)) && Date.parse(completion.startedAt) >= launchedAt
    && Number.isFinite(completedAt) && completedAt >= Date.parse(completion.startedAt);
  ensure(completion.schemaVersion === "lightweight-codex-process-v1" && completion.passed === false && lifetime
    && completion.launchSha256 === sha256(launchBytes) && completion.claimToken === claim.token,
  "CODEX_FAILED_PROCESS_UNCONFIRMED", "A failed flag alone does not establish a bound terminal process.");
  ensure(completion.closeConfirmed === true && completion.cleanupConfirmed === true && completion.logsComplete === true
    && empty(completion.cleanupErrors) && empty(completion.remainingOwned) && empty(completion.unverifiedDescendantPids),
  "CODEX_FAILED_PROCESS_UNCONFIRMED", "Failure notification requires confirmed close, descendant cleanup and complete logs.");
  const stdoutBytes = files.get("stdout.jsonl"), stderrBytes = files.get("stderr.txt");
  ensure(stdoutBytes.length + stderrBytes.length <= completion.maxOutputBytes
    && completion.capturedBytes?.stdout === stdoutBytes.length && completion.capturedBytes?.stderr === stderrBytes.length
    && completion.observedBytes?.stdout === stdoutBytes.length && completion.observedBytes?.stderr === stderrBytes.length
    && completion.stdoutSha256 === sha256(stdoutBytes) && completion.stderrSha256 === sha256(stderrBytes)
    && completion.observedSha256?.stdout === sha256(stdoutBytes) && completion.observedSha256?.stderr === sha256(stderrBytes),
  "CODEX_FAILED_LOGS_CHANGED", "Failure logs must match complete captured and observed byte counts and hashes.");
  ensure(completion.signal === null && completion.timedOut === false && completion.interrupted === null && completion.outputLimitExceeded === false,
    "CODEX_FAILED_PROCESS_UNCONFIRMED", "Stops, deadlines, signals and truncated output cannot authorize this failure notification.");
  const preSpawn = completion.pid === null && completion.rootIdentity === null
    && (completion.exitCode === null || Number.isSafeInteger(completion.exitCode) && completion.exitCode < 0)
    && typeof completion.startupError === "string" && /^[A-Za-z0-9_:-]{1,100}$/.test(completion.startupError)
    && JSON.stringify(completion.stopReasons) === JSON.stringify(["startup_error"]) && stdoutBytes.length === 0 && stderrBytes.length === 0;
  const root = completion.rootIdentity;
  const spawned = Number.isSafeInteger(completion.pid) && completion.pid > 0 && root && root.pid === completion.pid
    && Number.isSafeInteger(root.parentPid) && root.parentPid > 0 && typeof root.creationTime === "string" && /^[1-9]\d*$/.test(root.creationTime)
    && Number.isSafeInteger(completion.exitCode) && completion.exitCode > 0 && completion.exitCode <= 0xffffffff
    && completion.startupError === null && empty(completion.stopReasons);
  ensure(preSpawn || spawned, "CODEX_FAILED_PROCESS_UNCONFIRMED", "Only a witnessed rootless startup failure or a fully owned nonzero process exit is eligible.");
  ensure(completion.inventoryVerification !== undefined && inventoryVerificationFindings(completion.inventoryVerification, completion).length === 0,
    "CODEX_FAILED_PROCESS_UNCONFIRMED", "The failed launch needs valid post-close inventory and recovery evidence.");
  ensure(recorded.schemaVersion === "lightweight-codex-launch-failed-v1" && recorded.passed === false && recorded.nativeTranscript === null
    && recorded.launchSha256 === sha256(launchBytes) && JSON.stringify(recorded.completion) === JSON.stringify(completion)
    && typeof recorded.recordDir === "string" && samePath(recorded.recordDir, recordDir)
    && recorded.stdout?.sha256 === sha256(stdoutBytes) && recorded.stdout?.exitCode === completion.exitCode
    && JSON.stringify(recorded.findings) === JSON.stringify(["codex_launch_not_normally_completed"]),
  "CODEX_FAILED_AUDIT_UNBOUND", "The failed launch record must bind the exact completion and raw logs without a native answer source.");
  for (const [name, bytes] of files) ensure((await readFailedEvidenceFile(path.join(recordDir, name))).equals(bytes),
    "CODEX_FAILED_EVIDENCE_CHANGED", "Failed launch evidence changed before notification.");
  ensure((await readFailedEvidenceFile(manifestFile)).equals(manifestBytes)
    && (await readFailedEvidenceFile(profile.executable)).equals(executableBytes)
    && samePath(await fs.realpath(recordDir), recordDir), "CODEX_FAILED_EVIDENCE_CHANGED", "Failure bindings changed before notification.");
  await replayLaunchBaseInstructions(launch, recordDir, profile);
  return { failureKind: preSpawn ? "pre_spawn_startup_failure" : "spawned_process_exit_failure", files, launch, completion, recorded };
}

/** Reads only this claim's launch. Caller stores the returned bytes as chain evidence. */
export async function readCodexAuthorEvidence({ recordDir, manifestFile, profile, claim, reservation, nativeBytes = null, windowPolicy = null, historicalReplay = false }) {
  ensure(samePath(recordDir, reservation.recordDir) && reservation.claimToken === claim.token, "CODEX_LAUNCH_UNBOUND", "The launch is not this request's reserved single launch.");
  const info = await fs.lstat(recordDir);
  ensure(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(recordDir), recordDir), "CODEX_LAUNCH_REDIRECTED", "The launch evidence directory must not redirect reads.");
  const files = new Map();
  for (const name of ["launch.json", "completion.json", "stdout.jsonl", "stderr.txt", "audit.json"]) files.set(name, await readRegular(path.join(recordDir, name)));
  const launch = json(files.get("launch.json")), completion = json(files.get("completion.json")), recorded = json(files.get("audit.json"));
  const baseInstructionsFile = await replayLaunchBaseInstructions(launch, recordDir, profile, files);
  const includeCollaborationModeInstructions = replayCollaborationModeInstructions(launch, profile);
  const modelSelection = codexReplayModelSelection(launch, { expectedModel:profile.authorModel ?? profile.contextPin?.model ?? null, historicalReplay });
  const readerTransport = profile.readerTransport ?? LEGACY_READ_PROTOCOL, direct = readerTransport === DIRECT_INPUT_PROTOCOL;
  const stdoutReconnectPolicy = launch.stdoutReconnectPolicy ?? null;
  ensure(stdoutReconnectPolicy === null || direct && isCodexStdoutReconnectPolicy(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID", "A launch names an unknown or unqualified stdout diagnostic policy.");
  ensure(windowPolicy === null && profile.schemaVersion !== "lightweight-codex-profile-v2"
    || direct && windowPolicy === codexWindowPolicyForProfile(profile),
  "CODEX_WINDOW_POLICY_INVALID", "A DIRECT audit must retain the exact window policy bound by its profile.");
  if (direct) await assertDirectManifestPath(manifestFile);
  const manifestBytes = await readRegular(manifestFile), manifest = json(manifestBytes);
  const spec = launch.args?.find(value => typeof value === "string" && value.startsWith("mcp_servers.ap_packet.args="));
  let readerFile;
  try { readerFile = JSON.parse(spec.slice("mcp_servers.ap_packet.args=".length))[0]; } catch { /* refused below */ }
  ensure(direct || typeof readerFile === "string" && path.isAbsolute(readerFile) && sha256(await readRegular(readerFile)) === sha256(await readRegular(fileURLToPath(new URL("codexPacketRead.mjs", import.meta.url)))),
    "CODEX_LAUNCH_UNBOUND", "The launch used a different packet reader.");
  ensure(!direct || samePath(codexQualificationManifestFile(launch), manifestFile), "CODEX_LAUNCH_UNBOUND", "The direct launch names a different explicit manifest.");
  const expectedArgs = codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile, readerTransport, modelSelection, includeCollaborationModeInstructions, baseInstructionsFile });
  const expectedPrompt = await codexPromptForManifest(manifest, readerTransport);
  ensure(launch.schemaVersion === "lightweight-codex-launch-v1" && launch.claimToken === claim.token && samePath(launch.executable, profile.executable)
    && launch.executableSha256 === profile.executableSha256 && JSON.stringify(launch.args) === JSON.stringify(expectedArgs)
    && (launch.readerTransport ?? LEGACY_READ_PROTOCOL) === readerTransport
    && launch.manifestSha256 === sha256(manifestBytes) && launch.promptSha256 === sha256(claim.prompt) && claim.prompt === expectedPrompt
    && (!direct || launch.requireAllParts === true)
    && samePath(launch.cwd, manifest.packetDir) && Date.parse(launch.startedAt) >= Date.parse(reservation.reservedAt),
  "CODEX_LAUNCH_UNBOUND", "The launch envelope does not match its reserved claim, executable, arguments, prompt and packet.");
  const capacityBytes = await verifyReadCapacity(recordDir, launch, manifest, { sourceReferencePolicy: CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY });
  if (capacityBytes) files.set(direct ? "direct-input.json" : "capacity.json", capacityBytes);
  const lifecycle = codexCompletionFindings(completion, { launchSha256: sha256(files.get("launch.json")), claimToken: claim.token,
    stdoutBytes: files.get("stdout.jsonl"), stderrBytes: files.get("stderr.txt") });
  ensure(lifecycle.length === 0, "CODEX_LAUNCH_NOT_COMPLETED", "The bounded launch, logs and descendant cleanup are not witnessed.", { findings: lifecycle });
  // A failed bounded process has no successful channel audit/version to replay.
  // Diagnose its bound lifecycle first, without reading or importing an answer;
  // a normally completed process still needs the exact explicit policy/version.
  ensure(stdoutReconnectPolicy === null
    ? ![CODEX_STDOUT_RECONNECT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_TRANSPORT_AUDIT_RULES, CODEX_STDOUT_RECOVERED_NETWORK_AUDIT_RULES, CODEX_STDOUT_RECOVERED_HTTP_AUDIT_RULES].includes(recorded.auditRulesVersion)
    : recorded.auditRulesVersion === codexStdoutReconnectAuditRules(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_UNBOUND", "Recorded channel diagnostics must use the exact SHA-bound launch policy, never a new default for an old launch.");
  ensure(typeof recorded.nativeTranscript === "string" && within(profile.sessionsRoot, recorded.nativeTranscript), "CODEX_NATIVE_UNBOUND", "The native source is outside the registered sessions root.");
  const native = nativeBytes ?? await readLiveCodexNative(profile, recorded.nativeTranscript);
  ensure(recorded.launchSha256 === sha256(files.get("launch.json")) && recorded.transcript?.sha256 === sha256(native), "CODEX_NATIVE_CHANGED", "The native evidence changed after launch capture.");
  const audit = await auditCodexChannel({ transcriptBytes: native, stdoutBytes: files.get("stdout.jsonl"), exitCode: completion.exitCode, manifest, expectedPrompt: claim.prompt,
    pin: profile.contextPin, requireAllParts: direct, readerTransport, stdoutReconnectPolicy, stderrBytes: files.get("stderr.txt"), includeCollaborationModeInstructions,
    baseInstructions: profileBaseInstructions(profile) });
  replayContextCompatibilityObservation(recorded, audit, profileBaseInstructions(profile));
  replayCollaborationModeObservation(recorded, audit, includeCollaborationModeInstructions);
  ensure(stdoutReconnectPolicy === null || JSON.stringify(recorded.stdoutReconnect) === JSON.stringify(audit.stdoutReconnect),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_CHANGED", "The recorded bounded stdout diagnostic proof does not replay byte-for-byte.");
  if (direct) await fenceDirectManifest(manifestFile, manifestBytes);
  const relativeNative = path.relative(profile.sessionsRoot, recorded.nativeTranscript).split(path.sep).join("/");
  ensure(/^\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl$/.test(relativeNative) && path.basename(recorded.nativeTranscript).endsWith(`-${audit.transcript.threadId}.jsonl`),
    "CODEX_NATIVE_UNBOUND", "The source is not the claimed native thread's rollout.");
  const windowCompatibility = codexWindowCompatibility({ qualifiedWindow: profile.observedContextWindow,
    actualWindow: audit.observedContextWindow, planningInputTokens: profile.planningInputTokens,
    planningReserve: profile.planningReserve, workingContextFloor: profile.workingContextFloor, policy: windowPolicy });
  if (!windowCompatibility.compatible) { audit.findings.push("codex_context_window_changed"); audit.passed = false; }
  if (direct) audit.windowCompatibility = windowCompatibility;
  const full = direct ? audit.wholeInitialInputObserved === true
    : audit.reads.allParts || audit.reads.files.includes("request.txt") || audit.reads.files.includes("request.wrapped.txt");
  const channelDifferences = [...audit.channelDifferences, { kind: "codex_exec_channel", detail: "Fresh Codex exec with a pinned native context and CLI completion; not a Claude Plan or handback." }];
  if (direct) channelDifferences.push({ kind: "codex_direct_initial_input", wholeInitialInputObserved: full, evidenceOfWholeReading: null,
    detail: "The complete canonical request and pinned neutral instruction are delivered in the exact native initial input. Delivery does not establish semantic reading or scientific quality." });
  else if (!full) channelDifferences.push({ kind: "incomplete_reading", filesRead: audit.reads.files, evidenceOfWholeReading: false, detail: "The native read evidence does not show the request was read whole; this is a channel difference, not a scientific quality gate." });
  const parsed = parseCodexTranscript(native);
  const startedAt = parsed.records.find(record => record.type === "session_meta")?.timestamp ?? launch.startedAt;
  await replayLaunchBaseInstructions(launch, recordDir, profile);
  return { audit, files, native, nativeFile: recorded.nativeTranscript, launch, completion, channelDifferences, full, startedAt };
}

export async function saveCodexAuthorCopy(folder, evidence) {
  const file = path.join(folder, "codex-author.jsonl");
  try { await writeExclusive(file, evidence.native); } catch (error) { if (error.code !== "EEXIST") throw error; ensure((await readRegular(file)).equals(evidence.native), "CODEX_NATIVE_CHANGED", "An earlier native copy contains different bytes."); }
  return "codex-author.jsonl";
}

export function codexPermanentAuditFindings(audit) {
  return isCodexAuditRules(audit?.auditRulesVersion) && Array.isArray(audit.findingCodes)
    ? [...new Set(audit.findingCodes.filter(code => !["engine_answer_missing", "relay_record_missing", "relay_response_differs", "author_copy_missing"].includes(code)))] : [];
}

export function codexFinalConditions(report) {
  const empty = value => Array.isArray(value) && value.length === 0;
  return { chainValid: report.chainValid === true, allAudited: empty(report.incomplete), noClosed: empty(report.closed), noContaminated: empty(report.contaminated),
    exactlyOneAuthorEach: report.exactlyOneAuthorEach === true, authorsDistinct: report.authorsDistinct === true, promptShaConsistent: report.promptShaConsistent === true,
    modelIdentityTruthful: report.modelIdentityTruthful === true, canary: report.canary?.configured !== true || report.canary.untouched === true,
    deploymentChecks: !report.deploymentChecks || CODEX_DEPLOYMENT_CHECKS.every(kind => report.deploymentChecks[kind]?.passed === true),
    relayIdle: report.mode !== "live" || report.relay?.idle === true, noIntakeSkipped: empty(report.intakeSkipped), relayRecords: report.relayRecords?.matched === true,
    engineCalls: !report.engineCalls || report.engineCalls.matched === true, noUnchainedRecords: report.unchainedRecords?.none === true,
    operatorInputsRecorded: report.mode !== "live" || report.operatorInputs?.engineReconciliation?.matched === true,
    // A rejected native launch is retained even after an operational close. It
    // cannot disappear from strict acceptance merely because closed requests
    // are omitted from perRequest. Recovery never rehabilitates that author.
    noFindings: (!Object.hasOwn(report, "rejectedLaunches") || empty(report.rejectedLaunches))
      && Array.isArray(report.perRequest) && report.perRequest.every(item => empty(item.findings)) };
}
export const codexAuditFinalConditions = codexFinalConditions;
