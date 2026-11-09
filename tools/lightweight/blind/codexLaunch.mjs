// Fresh Codex exec, temporary options only. Capture actual stdout and inspect the native
// rollout; no keys, persistent config edits, scientific response edits or relay publication.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensure, jsonBytes, readRegular, samePath, sha256, within, writeExclusive, writeJsonExclusive } from "./common.mjs";
import { auditCodexChannel, codexSpawnForTransport, codexArguments, codexPromptForManifest, codexCollaborationModeInstructions,
  readCodexBaseInstructions, validateCodexLaunchBaseInstructions } from "./codexChannel.mjs";
import { LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";
import { directInputObservation } from "./codexDirectInput.mjs";
import { inspectCodexReadCapacity } from "./codexCapacity.mjs";
import { packetReader } from "./codexPacketRead.mjs";
import { runCodexProcess } from "./codexProcess.mjs";
import { isCodexStdoutReconnectPolicy } from "./codexStdoutReconnect.mjs";
import { codexLiveModelSelection } from "./codexModelSelection.mjs";
import { codexTechnicalContextIdentity, codexTechnicalFailureSummary, createCodexTechnicalFailureObserver, notifyCodexTechnicalFailure,
  validateCodexTechnicalDiagnosticPolicy } from "./codexTechnicalDiagnostic.mjs";

async function rejectRedirectedParent(target) {
  let parent = path.dirname(path.resolve(target));
  for (;;) {
    const info = await fs.lstat(parent).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (info) {
      ensure(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(parent), parent), "CODEX_RECORD_PARENT_REDIRECTED", "Launch-record ancestors must not redirect writes into a packet or protected tree.");
      return;
    }
    const next = path.dirname(parent);
    ensure(next !== parent, "CODEX_RECORD_PARENT_MISSING", "No real record-directory ancestor was found.");
    parent = next;
  }
}

async function rolloutOf(sessionsRoot, id) {
  // Native sessions hierarchy only: year/month/day/rollout-...jsonl. Never search contents
  // of unrelated sessions and never follow links or copy account identity metadata.
  for (const year of await fs.readdir(sessionsRoot, { withFileTypes: true })) {
    if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue;
    const yearDir = path.join(sessionsRoot, year.name);
    for (const month of await fs.readdir(yearDir, { withFileTypes: true })) {
      if (!month.isDirectory() || !/^\d{2}$/.test(month.name)) continue;
      const monthDir = path.join(yearDir, month.name);
      for (const day of await fs.readdir(monthDir, { withFileTypes: true })) {
        if (!day.isDirectory() || !/^\d{2}$/.test(day.name)) continue;
        const dayDir = path.join(monthDir, day.name);
        for (const entry of await fs.readdir(dayDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith(`-${id}.jsonl`)) return path.join(dayDir, entry.name);
        }
      }
    }
  }
  return null;
}

export async function launchCodex({ executable, manifestFile, recordDir, sessionsRoot, authorModel, pin = null, timeoutMs = 90 * 60_000,
  cleanupGraceMs = 15_000, maxOutputBytes = 32 * 1024 * 1024, claimToken, expectedPrompt = null,
  readerTransport = LEGACY_READ_PROTOCOL, requireAllParts = true, stdoutReconnectPolicy = null, technicalDiagnosticPolicy = null,
  includeCollaborationModeInstructions = null, baseInstructions = null, signal }) {
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError("Invalid Codex abort signal.");
  validateCodexTechnicalDiagnosticPolicy(technicalDiagnosticPolicy); // Unknown opt-ins refuse before any filesystem effect.
  const modelSelection = codexLiveModelSelection(authorModel, pin); // Before every filesystem/process effect.
  codexCollaborationModeInstructions(includeCollaborationModeInstructions);
  const frozenBase = await readCodexBaseInstructions(baseInstructions, pin);
  const manifestBytes = await readRegular(manifestFile), manifest = JSON.parse(manifestBytes.toString("utf8"));
  const packetDir = path.resolve(manifest.packetDir), output = path.resolve(recordDir);
  ensure(!within(packetDir, output) && !within(output, packetDir), "CODEX_RECORDS_OVERLAP", "The launch record directory must be separate from the author packet.");
  ensure(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 90 * 60_000, "CODEX_TIMEOUT", "The author timeout must be between 1 ms and 90 minutes.");
  ensure(readerTransport === LEGACY_READ_PROTOCOL || readerTransport === TEXT_READ_PROTOCOL || readerTransport === DIRECT_INPUT_PROTOCOL, "CODEX_PROMPT", "Unknown packet-read transport.");
  const direct = readerTransport === DIRECT_INPUT_PROTOCOL;
  ensure(stdoutReconnectPolicy === null || direct && isCodexStdoutReconnectPolicy(stdoutReconnectPolicy),
    "CODEX_STDOUT_DIAGNOSTIC_POLICY_INVALID", "Only explicitly pinned DIRECT launches may use the bounded reconnect diagnostic policy.");
  ensure(!direct || samePath(await fs.realpath(manifestFile), manifestFile), "CODEX_DIRECT_INPUT_CHANGED", "A direct launch manifest path cannot redirect its binding.");
  const canonicalPrompt = direct ? await codexPromptForManifest(manifest, readerTransport) : codexSpawnForTransport(readerTransport);
  expectedPrompt ??= canonicalPrompt;
  ensure(expectedPrompt === canonicalPrompt && typeof requireAllParts === "boolean", "CODEX_PROMPT", "Only the exact registered input for this transport is accepted.");
  ensure(!direct || requireAllParts === true, "CODEX_PROMPT", "Direct input requires the complete original request.");
  ensure(claimToken === undefined || (typeof claimToken === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(claimToken)), "CODEX_CLAIM_TOKEN", "A supplied claim token must be an opaque nonempty identifier.");
  ensure(Number.isSafeInteger(cleanupGraceMs) && cleanupGraceMs > 0 && cleanupGraceMs <= 15_000 && Number.isSafeInteger(maxOutputBytes) && maxOutputBytes > 0 && maxOutputBytes <= 256 * 1024 * 1024,
    "CODEX_PROCESS_LIMIT", "Cleanup grace and output limits must be explicitly bounded.");
  await rejectRedirectedParent(output);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.mkdir(output); // Fail rather than overwrite an earlier launch.
  // Versioned diagnostics are written before the new transport starts. Byte costs
  // are not tokens and never silently truncate or reject a scientific request.
  let capacity = null;
  if (readerTransport === TEXT_READ_PROTOCOL) {
    // Validate the whole registered path tree before reading even diagnostic data.
    // Use the same checked reader again so a late redirect is refused, not followed.
    const read = await packetReader(manifest);
    const request = await read({ file_name: "request.txt" });
    const instruction = await read({ file_name: "INSTRUCTION.txt" });
    capacity = inspectCodexReadCapacity({ requestBytes: Buffer.from(request.text, "utf8"),
      instruction: { text: Buffer.from(instruction.text, "utf8") }, protocol: readerTransport });
  }
  if (capacity) await writeJsonExclusive(path.join(output, "capacity.json"), capacity);
  if (direct) await writeJsonExclusive(path.join(output, "direct-input.json"), directInputObservation(manifest, expectedPrompt));
  let baseCopy = null;
  if (frozenBase) {
    const file = path.join(output, "base-instructions.txt");
    await writeExclusive(file, frozenBase.bytes);
    baseCopy = { ...frozenBase.reference, file, source: frozenBase.reference };
    await validateCodexLaunchBaseInstructions({ launch: { baseInstructions: baseCopy }, recordDir: output, pin, expected: baseInstructions });
  }
  const args = codexArguments({ packetDir, manifestFile: path.resolve(manifestFile), readerFile: fileURLToPath(new URL("codexPacketRead.mjs", import.meta.url)), readerTransport, modelSelection, includeCollaborationModeInstructions,
    baseInstructionsFile: baseCopy?.file ?? null });
  const executablePath = path.resolve(executable);
  let executableSha256 = null, executableReadError = null;
  try { executableSha256 = sha256(await readRegular(executablePath)); } catch (error) { executableReadError = error.code ?? "executable_unreadable"; }
  const claim = claimToken === undefined ? {} : { claimToken };
  const envelope = { schemaVersion: "lightweight-codex-launch-v1", startedAt: new Date().toISOString(), executable: executablePath, executableSha256, executableReadError,
    modelSelection,
    ...(baseCopy ? { baseInstructions: baseCopy } : {}),
    ...(includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions } : {}),
    args, cwd: packetDir, manifestSha256: sha256(await readRegular(manifestFile)), promptSha256: sha256(expectedPrompt), timeoutMs, cleanupGraceMs, maxOutputBytes, requireAllParts,
    ...(capacity ? { readerTransport, capacitySha256: sha256(await readRegular(path.join(output, "capacity.json"))) } : {}),
    ...(direct ? { readerTransport, manifestFile: path.resolve(manifestFile), promptBytes: Buffer.byteLength(expectedPrompt, "utf8"),
      input: { bytes: Buffer.byteLength(expectedPrompt, "utf8"), sha256: sha256(expectedPrompt) },
      directInputSha256: sha256(await readRegular(path.join(output, "direct-input.json"))) } : {}),
    ...(stdoutReconnectPolicy === null ? {} : { stdoutReconnectPolicy }),
    ...(technicalDiagnosticPolicy === null ? {} : { technicalDiagnosticPolicy }), ...claim };
  await writeJsonExclusive(path.join(output, "launch.json"), envelope);
  const launchSha256 = sha256(await readRegular(path.join(output, "launch.json")));
  // An unreadable/nonregular executable is refused before spawning, with the same
  // durable failure receipt as a runtime startup error (no guessed executable).
  // Reconstruct once more immediately before spawning. A changed source packet or
  // newly pinned instruction cannot be silently launched using a stale string.
  if (direct) ensure(sha256(await readRegular(manifestFile)) === sha256(manifestBytes)
    && await codexPromptForManifest(manifest, readerTransport) === expectedPrompt,
    "CODEX_DIRECT_INPUT_CHANGED", "The complete direct input changed before the native launch.");
  await validateCodexLaunchBaseInstructions({ launch: envelope, recordDir: output, pin, expected: baseInstructions });
  const run = executableReadError ? { stdoutBytes: Buffer.alloc(0), stderrBytes: Buffer.alloc(0), receipt: {
    schemaVersion: "lightweight-codex-process-v1", passed: false, pid: null, exitCode: null, signal: null, startupError: executableReadError,
    timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: ["startup_error"], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [],
  } } : await runCodexProcess({ executable: executablePath, args, cwd: packetDir, input: expectedPrompt, timeoutMs, cleanupGraceMs, maxOutputBytes, signal });
  const { stdoutBytes, stderrBytes, receipt } = run;
  await writeExclusive(path.join(output, "stdout.jsonl"), stdoutBytes);
  await writeExclusive(path.join(output, "stderr.txt"), stderrBytes);
  const completion = { ...receipt, ...claim, launchSha256, completedAt: new Date().toISOString(), stdoutSha256: sha256(stdoutBytes), stderrSha256: sha256(stderrBytes) };
  const completionBytes = jsonBytes(completion), completionSha256 = sha256(completionBytes);
  await writeExclusive(path.join(output, "completion.json"), completionBytes);
  await validateCodexLaunchBaseInstructions({ launch: envelope, recordDir: output, pin, expected: baseInstructions });
  const transport = direct ? "direct" : readerTransport === TEXT_READ_PROTOCOL ? "text" : "legacy";
  // Stock launches preserve their exact file set. Only an explicit NEW-attempt
  // opt-in creates a sidecar-writing capability; default/historical paths cannot.
  const observer = technicalDiagnosticPolicy === null ? null : createCodexTechnicalFailureObserver(launchSha256, async seedFactory => {
    let summary;
    try { summary = codexTechnicalFailureSummary(seedFactory()); }
    catch { summary = codexTechnicalFailureSummary({ phase:"technical_projection", transport, launchSha256, completionSha256,
      findingCodes:["diagnostic_unknown_input_rejected"], expected:null, observed:null, wholeInitialInputObserved:null }); }
    const bytes = jsonBytes(summary);
    ensure(bytes.length <= 65536, "CODEX_TECHNICAL_DIAGNOSTIC_INVALID", "Technical diagnostic exceeds its fixed bound.");
    const file = path.join(output, "failure-technical-summary.json");
    await rejectRedirectedParent(file);
    await writeExclusive(file, bytes); // Exclusive sidecar in this newly created attempt only.
  });
  const notify = (phase, findingCodes, context = null, wholeInitialInputObserved = null) => notifyCodexTechnicalFailure(observer,
    () => ({ phase, transport, launchSha256, completionSha256, findingCodes,
      expected:codexTechnicalContextIdentity(pin), observed:codexTechnicalContextIdentity(context), wholeInitialInputObserved }), launchSha256);
  if (!receipt.passed) {
    await notify("process_completion", ["codex_launch_not_normally_completed"]);
    const failed = { schemaVersion: "lightweight-codex-launch-failed-v1", passed: false, findings: ["codex_launch_not_normally_completed"], completion,
      launchSha256, nativeTranscript: null, stdout: { sha256: sha256(stdoutBytes), exitCode: receipt.exitCode }, recordDir: output };
    await writeJsonExclusive(path.join(output, "audit.json"), failed);
    if (observer !== null) Object.defineProperty(failed, "technicalFailureObserver", { value: observer });
    return failed;
  }
  let diagnosticPhase = "native_thread_identity";
  try {
  const ids = [];
  for (const line of stdoutBytes.toString("utf8").split("\n")) {
    try { const value = JSON.parse(line); if (value.type === "thread.started") ids.push(value.thread_id); } catch { /* Audit will reject malformed output. */ }
  }
  const id = ids[0];
  ensure(ids.length === 1 && typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id), "CODEX_NO_NATIVE_THREAD", "Exactly one canonical native Codex thread is required; launch logs are retained, no answer published.");
  diagnosticPhase = "native_transcript_locator";
  const transcript = await rolloutOf(sessionsRoot, id);
  ensure(transcript !== null, "CODEX_NATIVE_TRANSCRIPT_MISSING", "The native transcript could not be located; no answer published.");
  const transcriptBytes = await readRegular(transcript);
  diagnosticPhase = "channel_audit";
  const audit = await auditCodexChannel({ transcriptBytes, stdoutBytes, stderrBytes, stdoutReconnectPolicy,
    exitCode: receipt.exitCode, manifest, pin, expectedPrompt, requireAllParts, readerTransport, includeCollaborationModeInstructions, baseInstructions });
  if (audit.passed !== true) await notify("channel_audit", audit.findings, audit.context, direct ? audit.wholeInitialInputObserved : null);
  await validateCodexLaunchBaseInstructions({ launch: envelope, recordDir: output, pin, expected: baseInstructions });
  // Only fingerprints and mechanical facts go into the repository's evidence. Native
  // rollouts remain in Codex's own store; do not copy personal/account identifiers.
  await writeJsonExclusive(path.join(output, "audit.json"), { ...audit, nativeTranscript: transcript, launchSha256, completion });
  await validateCodexLaunchBaseInstructions({ launch: envelope, recordDir: output, pin, expected: baseInstructions });
  const result = { ...audit, nativeTranscript: transcript, recordDir: output };
  // Opt-in NEW-attempt capability; never serialized, never minted by historical replay.
  if (observer !== null) Object.defineProperty(result, "technicalFailureObserver", { value: observer });
  return result;
  } catch (error) {
    const reason = diagnosticPhase === "native_thread_identity" ? "native_thread_identity_rejected"
      : diagnosticPhase === "native_transcript_locator" ? "native_transcript_unavailable" : "channel_audit_unavailable";
    await notify(diagnosticPhase, [reason]);
    throw error; // Preserve the original code/message, verdict and no-retry boundary.
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  const [executable, manifestFile, recordDir, sessionsRoot, pinFile, readerTransport] = process.argv.slice(2);
  const pin = pinFile ? JSON.parse((await readRegular(pinFile)).toString("utf8")).context : null;
  launchCodex({ executable, manifestFile, recordDir, sessionsRoot, authorModel: pin?.model, pin, ...(readerTransport === undefined ? {} : { readerTransport }) }).then(value => {
    process.stdout.write(`${JSON.stringify({ passed: value.passed, findings: value.findings, recordDir: value.recordDir, context: value.context, observedContextWindow: value.observedContextWindow })}\n`);
    if (!value.passed) process.exitCode = 1;
  }).catch(error => { process.stderr.write(`${JSON.stringify({ stopped: true, code: error.code ?? "CODEX_LAUNCH_FAILED", error: error.message })}\n`); process.exitCode = 1; });
}
