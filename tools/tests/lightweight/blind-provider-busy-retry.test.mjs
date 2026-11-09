// Synthetic bytes only: no Native, process inventory, network, services or research files.
// Synthetic process identities/qualification DTOs are NOT actual Native qualification.
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import os from "node:os";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { codexArguments, CODEX_CHANNEL } from "../../lightweight/blind/codexChannel.mjs";
import { composeCodexDirectInput, directInputObservation, DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA } from "../../lightweight/blind/codexDirectInput.mjs";
import { DIRECT_INPUT_PROTOCOL } from "../../lightweight/blind/codexReadTransport.mjs";
import { validateCodexProviderBusyRetry, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY, CODEX_PROVIDER_BUSY_CAPACITY_MESSAGE as CAPACITY } from "../../lightweight/blind/codexProviderBusyRetry.mjs";

const instruction = await readFile(new URL("../../lightweight/blind/instruction-codex-direct-v1.txt", import.meta.url));
const sha = v => createHash("sha256").update(v).digest("hex"), raw = v => Buffer.from(JSON.stringify(v) + "\n");
const json = v => JSON.parse(v.toString("utf8")), lines = v => Buffer.from(v.map(row => JSON.stringify(row)).join("\n") + "\n");
const ident = value => ({ bytes: Buffer.byteLength(value), sha256: sha(Buffer.from(value)) });
const THREAD = "11111111-1111-4111-8111-111111111111", TURN = "22222222-2222-4222-8222-222222222222";
const CLAIM = "33333333-3333-4333-8333-333333333333", RETRY = "44444444-4444-4444-8444-444444444444";
const CALL = "call-55555555-5555-4555-8555-555555555555", TASK = "lw-66666666-6666-4666-8666-666666666666";
const ROOT = path.join(os.tmpdir(), "provider-busy-neutral-not-created"), stamp = seconds => `2026-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;

function fixture({ includeCollaborationModeInstructions = null } = {}) {
  const packetDir = path.join(ROOT, "packet", "req-0002"), folder = path.join(ROOT, "run", "state", "req-0002");
  const manifestFile = path.join(folder, "packet-manifest.json"), originalRecordDir = path.join(folder, "codex-launch");
  const request = Buffer.from("Pure synthetic request; no scientific evidence or answer.\n"), prompt = composeCodexDirectInput({ requestBytes: request, instructionBytes: instruction });
  const manifest = { schemaVersion: "lightweight-blind-packet-v1", packetDir, instruction: { version: DIRECT_INSTRUCTION_VERSION, sha256: DIRECT_INSTRUCTION_SHA },
    request: { file: "request.txt", bytes: request.length, sha256: sha(request) }, files: { "request.txt": { bytes: request.length, sha256: sha(request) },
      "INSTRUCTION.txt": { bytes: instruction.length, sha256: sha(instruction) } } };
  const filesystem = `<filesystem><workspace_roots><root>${packetDir}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>`;
  const env = `<environment_context>\n  <cwd>${packetDir}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-01-01</current_date>\n  <timezone>UTC</timezone>\n  ${filesystem}\n</environment_context>`;
  const world = { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false, plugins_instructions: false,
    context_window_guidance: "", model: "synthetic-model", environments: { environments: { local: { cwd: packetDir, status: "available", shell: "powershell" } },
      current_date: "2026-01-01", timezone: "UTC", filesystem } };
  const stable = { ...world }; delete stable.environments;
  const contextPin = { cliVersion: "synthetic-cli", model: "synthetic-model", base: ident("Synthetic base"),
    developers: [ident("Synthetic developer")], world: ident(JSON.stringify(stable)) };
  const profile = { schemaVersion: "lightweight-codex-profile-v1", executable: path.join(ROOT, "synthetic-executable"), sessionsRoot: path.join(ROOT, "sessions"),
    ...(includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions } : {}),
    authorModel: "synthetic-model", readerTransport: DIRECT_INPUT_PROTOCOL, observedContextWindow: 258400, planningInputTokens: 210000,
    planningReserve: 48400, contextPin };
  const profileBytes = raw(profile), qualifiedProfile = { ...profile, reference: { file: path.join(ROOT, "profile.json"), sha256: sha(profileBytes) },
    profileTransition: null, executableSha256: "a".repeat(64), qualificationThreadIds: ["77777777-7777-4777-8777-777777777777",
      "88888888-8888-4888-8888-888888888888", "99999999-9999-4999-8999-999999999999"] };
  const claim = { schemaVersion: "lightweight-blind-claim-v1", authorChannel: CODEX_CHANNEL, label: "req-0002", epoch: 1, token: CLAIM,
    packetDir, manifestFile, prompt, promptSha256: ident(prompt).sha256, claimedAt: stamp(4), packetAtClaim: { intact: true, files: 2 } };
  const reservation = { schemaVersion: "lightweight-codex-launch-claim-v1", req: claim.label, claimToken: CLAIM, recordDir: originalRecordDir,
    epoch: 1, reservedAt: stamp(5), promptSha256: claim.promptSha256, profileSha256: sha(profileBytes) };
  const directInput = raw(directInputObservation(manifest, prompt)), manifestBytes = raw(manifest);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:profile.authorModel };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", executable: profile.executable, executableSha256: qualifiedProfile.executableSha256, modelSelection,
    ...(includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions } : {}),
    executableReadError: null, startedAt: stamp(6), claimToken: CLAIM, args: codexArguments({ packetDir, manifestFile, readerTransport: DIRECT_INPUT_PROTOCOL, modelSelection, includeCollaborationModeInstructions }),
    cwd: packetDir, manifestFile, manifestSha256: sha(manifestBytes), promptSha256: claim.promptSha256, promptBytes: ident(prompt).bytes,
    input: ident(prompt), directInputSha256: sha(directInput), readerTransport: DIRECT_INPUT_PROTOCOL, requireAllParts: true,
    timeoutMs: 5_000_000, cleanupGraceMs: 10_000, maxOutputBytes: 1024 * 1024 };
  const stdout = lines([{ type: "thread.started", thread_id: THREAD }, { type: "turn.started" }, { type: "error", message: CAPACITY }, { type: "turn.failed", error: { message: CAPACITY } }]);
  const stderr = Buffer.from("Synthetic CLI refresh timeout only.\n");
  const completion = { schemaVersion: "lightweight-codex-process-v1", pid: 100, rootIdentity: { pid: 100, parentPid: 99, creationTime: "134000000000000001" },
    exitCode: 1, signal: null, startupError: null, startedAt: stamp(6), completedAt: stamp(35), elapsedMs: 29000, passed: false,
    timedOut: false, interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    remainingOwned: [], unverifiedDescendantPids: [], cleanupErrors: [], timeoutMs: launch.timeoutMs, cleanupGraceMs: launch.cleanupGraceMs,
    maxOutputBytes: launch.maxOutputBytes, claimToken: CLAIM, launchSha256: sha(raw(launch)), stdoutSha256: sha(stdout), stderrSha256: sha(stderr),
    capturedBytes: { stdout: stdout.length, stderr: stderr.length }, observedBytes: { stdout: stdout.length, stderr: stderr.length },
    observedSha256: { stdout: sha(stdout), stderr: sha(stderr) } };
  const audit = { schemaVersion: "lightweight-codex-launch-failed-v1", passed: false, findings: ["codex_launch_not_normally_completed"], completion,
    launchSha256: completion.launchSha256, nativeTranscript: null, stdout: { sha256: sha(stdout), exitCode: 1 }, recordDir: originalRecordDir };
  const message = (role, value) => ({ type: "message", role, content: [{ type: "input_text", text: value }], internal_chat_message_metadata_passthrough: { turn_id: TURN } });
  const native = lines([{ timestamp: stamp(6), type: "session_meta", payload: { id: THREAD, source: "exec", cwd: packetDir,
    cli_version: contextPin.cliVersion, base_instructions: { text: "Synthetic base" } } },
  { timestamp: stamp(7), type: "event_msg", payload: { type: "task_started", turn_id: TURN, model_context_window: 475000 } },
  { timestamp: stamp(8), type: "response_item", payload: message("developer", "Synthetic developer") },
  { timestamp: stamp(9), type: "response_item", payload: message("user", env) },
  { timestamp: stamp(10), type: "world_state", payload: { full: true, state: world } },
  { timestamp: stamp(11), type: "turn_context", payload: { turn_id: TURN, cwd: packetDir, model: profile.authorModel,
    approval_policy: "never", sandbox_policy: { type: "read-only" }, summary: "none" } },
  { timestamp: stamp(12), type: "response_item", payload: message("user", prompt) },
  { timestamp: stamp(13), type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "synthetic-input", content: [{ type: "text", text: prompt, text_elements: [] }] } } },
  { timestamp: stamp(29), type: "event_msg", payload: { type: "token_count", info: null } },
  { timestamp: stamp(30), type: "event_msg", payload: { type: "task_complete", turn_id: TURN, last_agent_message: null,
    error: { message: CAPACITY, codex_error_info: "server_overloaded" } } }]);
  const meta = { schemaVersion: 1, callId: CALL, stageId: "programming_plan", status: "sent", channel: "api", model: { id: "blind-relay/synthetic-model" },
    releaseFingerprint: "b".repeat(64), sentWith: { at: stamp(1), releaseFingerprint: "b".repeat(64) }, receipt: null };
  const timer = { schemaVersion: 1, callId: CALL, startedAt: stamp(2), deadlineAt: "2026-01-01T01:30:02.000Z", timeoutMs: 5400000,
    endedAt: null, ended: null, extensions: [] };
  return { bytes: { launch: raw(launch), completion: raw(completion), stdout, stderr, audit: raw(audit), native, directInput,
    manifest: manifestBytes, request, instruction, profile: profileBytes, claim: raw(claim), reservation: raw(reservation), meta: raw(meta), timer: raw(timer),
    failure: raw({ schemaVersion: "lightweight-codex-author-audit-v1", auditRulesVersion: "codex-formal-v4", label: claim.label,
      findingCodes: ["CODEX_LAUNCH_NOT_COMPLETED"], verdict: { contaminated: false } }),
    identity: raw({ label: claim.label, engine: { taskId: TASK, callId: CALL, stageId: meta.stageId, modelId: meta.model.id },
      modelIdentity: { truthful: true }, prompt: { bytes: request.length, sha256: sha(request) } }) }, qualifiedProfile, manifestFile, originalRecordDir,
    retryRecordDir: path.join(folder, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY), retryClaimToken: RETRY, retryCount: 0, now: Date.parse(stamp(45)) };
}
function change(f, name, edit) { const value = json(f.bytes[name]); edit(value); f.bytes[name] = raw(value); }
function logs(f) {
  change(f, "completion", c => { c.stdoutSha256 = sha(f.bytes.stdout); c.stderrSha256 = sha(f.bytes.stderr);
    c.capturedBytes = { stdout: f.bytes.stdout.length, stderr: f.bytes.stderr.length }; c.observedBytes = { ...c.capturedBytes };
    c.observedSha256 = { stdout: c.stdoutSha256, stderr: c.stderrSha256 }; });
  change(f, "audit", a => { a.completion = json(f.bytes.completion); a.stdout.sha256 = sha(f.bytes.stdout); });
}
function native(f, edit) { const rows = f.bytes.native.toString().trimEnd().split("\n").map(JSON.parse); edit(rows); f.bytes.native = lines(rows); }
const rejects = (f, code) => assert.throws(() => validateCodexProviderBusyRetry(f), e => e.code === `CODEX_PROVIDER_BUSY_RETRY_${code}`);

test("explicit capacity failure proves one separate retry, not a repaired pass or zero cost", () => {
  const f = fixture(), before = Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value)]));
  const p = validateCodexProviderBusyRetry(f);
  assert.equal(p.eligibleRetryProof, true); assert.equal(p.maxRetries, 1); assert.equal(p.originalLaunchPassed, false);
  assert.equal(p.originalFailureRetained, true); assert.equal(p.passedUnattended, false); assert.equal(p.authorMutationAuthorized, false);
  assert.equal(p.callId, CALL); assert.equal(p.taskId, TASK); assert.equal(p.originalThreadId, THREAD);
  assert.equal(p.wholeInitialInputObserved, true); assert.equal(p.windowCompatibility.expanded, true);
  assert.equal(p.windowCompatibility.planningInputTokens, 210000); assert.equal(p.deadlineExtended, false);
  assert.equal(p.accounting.physicalLaunchesIfRetryStarts, 2); assert.equal(p.accounting.providerUsage, null); assert.equal(p.accounting.providerCost, null);
  assert.equal(p.accounting.retryPhysicalLaunchesReserved, 0); assert.equal(p.accounting.retryPhysicalLaunchesToReserve, 1);
  assert.deepEqual(Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value)])), before);
  assert.equal(JSON.stringify(p).includes("Pure synthetic request"), false);
});

test("frozen-base launches explicitly refuse the old pure retry proof while historical mode remains unchanged", () => {
  assert.equal(validateCodexProviderBusyRetry(fixture()).eligibleRetryProof, true);
  for (const location of ["launch", "profile", "qualifiedProfile"]) {
    const f = fixture();
    if (location === "qualifiedProfile") f.qualifiedProfile.baseInstructions = null;
    else { const value = json(f.bytes[location]); value.baseInstructions = null; f.bytes[location] = raw(value); }
    assert.throws(() => validateCodexProviderBusyRetry(f), { code:"CODEX_PROVIDER_BUSY_RETRY_BASE_INSTRUCTIONS_UNSUPPORTED" });
  }
});

test("provider-only proof retains one qualified Native runtime mode and never drops its exact argv", () => {
  const fixed = fixture({ includeCollaborationModeInstructions: false });
  assert.equal(validateCodexProviderBusyRetry(fixed).eligibleRetryProof, true);
  const lostProfile = fixture({ includeCollaborationModeInstructions: false }); delete lostProfile.qualifiedProfile.includeCollaborationModeInstructions;
  rejects(lostProfile, "PROFILE");
  const lostLaunch = fixture({ includeCollaborationModeInstructions: false }); change(lostLaunch, "launch", value => { delete value.includeCollaborationModeInstructions; });
  rejects(lostLaunch, "PROFILE");
  const lostArgument = fixture({ includeCollaborationModeInstructions: false }); change(lostArgument, "launch", value => {
    const at = value.args.indexOf("include_collaboration_mode_instructions=false"); value.args.splice(at - 1, 2);
  }); rejects(lostArgument, "LAUNCH");
});
test("known CLI warning and zero-response unavailable token_count do not become model usage", () => {
  const f = fixture(), rows = f.bytes.stdout.toString().trimEnd().split("\n").map(JSON.parse);
  rows.splice(1, 0, { type: "item.completed", item: { id: "item_0", type: "error", message: "Under-development features enabled: skip_host_skill_discovery. Synthetic warning." } });
  f.bytes.stdout = lines(rows); logs(f); assert.equal(validateCodexProviderBusyRetry(f).zeroResponse.modelUsageEstablished, false);
});
test("known Native ordinal/client metadata preserves complete:false without weakening full input", () => {
  const f = fixture(); native(f, rows => {
    rows.forEach((row, index) => { row.ordinal = index; });
    rows[2].metadata = { client_authored: false, mcp_attribution: { status: "none" } };
    rows[6].metadata = { client_authored: false, mcp_attribution: { status: "none" }, user_input_order: 0,
      retained_source: { id: { message_id: "msg_synthetic", turn_id: TURN, role: "user" },
        revision: "retained_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", complete: false } };
  });
  assert.equal(validateCodexProviderBusyRetry(f).wholeInitialInputObserved, true);
  const wrongOrdinal = fixture(); native(wrongOrdinal, rows => { rows[0].ordinal = 0; }); rejects(wrongOrdinal, "NATIVE_RECORD");
  const hidden = fixture(); native(hidden, rows => { rows[2].metadata = { client_authored: false, mcp_attribution: { status: "none" }, output: "hidden" }; }); rejects(hidden, "NATIVE_RECORD");
});
test("second retry, omitted retry count, same token and other output directory are refused", () => {
  for (const edit of [f => { f.retryCount = 1; }, f => { delete f.retryCount; }, f => { f.retryClaimToken = CLAIM; },
    f => { f.retryRecordDir = f.originalRecordDir; }, f => { f.retryRecordDir = path.join(ROOT, "replacement"); }]) {
    const f = fixture(); edit(f); assert.throws(() => validateCodexProviderBusyRetry(f), /proof was refused/);
  }
});
test("CLI model-authored items, usage, success, malformed and incomplete stdout cannot retry", () => {
  for (const extra of [{ type: "item.completed", item: { id: "x", type: "agent_message", text: "No final answer required" } },
    { type: "item.started", item: { id: "x", type: "reasoning", text: "partial" } }, { type: "turn.completed", usage: { input_tokens: 0, output_tokens: 0 } },
    { type: "turn.failed", error: { message: "Unknown provider error" } }]) {
    const f = fixture(), rows = f.bytes.stdout.toString().trimEnd().split("\n").map(JSON.parse); rows.splice(2, 0, extra); f.bytes.stdout = lines(rows); logs(f); rejects(f, "CAPACITY_STDOUT");
  }
  const cut = fixture(); cut.bytes.stdout = cut.bytes.stdout.subarray(0, cut.bytes.stdout.length - 1); logs(cut); rejects(cut, "INCOMPLETE_LOG");
  const bad = fixture(); bad.bytes.stdout = Buffer.from("{malformed}\n"); logs(bad); rejects(bad, "JSON");
});
test("native assistant, reasoning, tool, unknown event and token usage all refuse", () => {
  // Payload-schema refusal precedes model-output refusal for non-message fields.
  for (const [payload, code] of [[{ type: "message", role: "assistant", content: [{ type: "output_text", text: "partial" }] }, "MODEL_OUTPUT"],
    [{ type: "reasoning", summary: [] }, "NATIVE_RECORD"], [{ type: "function_call", name: "read_file", arguments: "{}" }, "NATIVE_RECORD"],
    [{ type: "unknown" }, "MODEL_OUTPUT"]]) {
    const f = fixture(); native(f, rows => rows.splice(8, 0, { timestamp: stamp(20), type: "response_item", payload })); rejects(f, code);
  }
  const event = fixture(); native(event, rows => { rows[8].payload.type = "agent_message"; }); rejects(event, "NATIVE_EVENT");
  const usage = fixture(); native(usage, rows => { rows[8].payload.info = { total_token_usage: { input_tokens: 0, output_tokens: 1 } }; }); rejects(usage, "MODEL_USAGE");
  const completed = fixture(); native(completed, rows => { rows.at(-1).payload.last_agent_message = "anything"; }); rejects(completed, "NATIVE_CAPACITY_FAILURE");
});
test("different exact input, context, CLI, model, world or reused qualified thread refuses", () => {
  const changed = fixture(); native(changed, rows => { rows[6].payload.content[0].text += " extra"; }); rejects(changed, "FULL_INITIAL_INPUT");
  const base = fixture(); native(base, rows => { rows[0].payload.base_instructions.text += " extra"; }); rejects(base, "PROFILE_CONTEXT");
  const cli = fixture(); native(cli, rows => { rows[0].payload.cli_version = "different-cli"; }); rejects(cli, "PROFILE_CONTEXT");
  const model = fixture(); native(model, rows => { rows[5].payload.model = "fallback-model"; }); rejects(model, "PROFILE_CONTEXT");
  const world = fixture(); native(world, rows => { rows[4].payload.state.skills = "extra"; }); rejects(world, "PROFILE_CONTEXT");
  const reuse = fixture(); reuse.qualifiedProfile.qualificationThreadIds[0] = THREAD; rejects(reuse, "FRESH_CONTEXT");
});
test("unknown or unsettled native transcript is refused", () => {
  const malformed = fixture(); malformed.bytes.native = Buffer.from("not json\n"); rejects(malformed, "JSON");
  const partial = fixture(); partial.bytes.native = partial.bytes.native.subarray(0, partial.bytes.native.length - 1); rejects(partial, "INCOMPLETE_LOG");
  const unknown = fixture(); native(unknown, rows => { rows[8].type = "token_usage_record"; }); rejects(unknown, "NATIVE_RECORD");
});
test("hidden usage/output fields and foreign event identifiers cannot qualify", () => {
  for (const index of [0, 2, 5]) {
    const f = fixture(); native(f, rows => { rows[index].payload.usage = { output_tokens: 1 }; }); rejects(f, "NATIVE_RECORD");
  }
  for (const index of [1, 7, 8, 9]) {
    const f = fixture(); native(f, rows => { rows[index].payload.usage = { output_tokens: 1 }; }); rejects(f, "NATIVE_EVENT");
  }
  const foreignTurn = fixture(); native(foreignTurn, rows => { rows[7].payload.turn_id = THREAD; }); rejects(foreignTurn, "NATIVE_EVENT");
  const foreignThread = fixture(); native(foreignThread, rows => { rows[7].payload.thread_id = TURN; }); rejects(foreignThread, "NATIVE_EVENT");
  const hiddenFinal = fixture(); native(hiddenFinal, rows => { rows.at(-1).payload.output = "synthetic adversarial metadata"; }); rejects(hiddenFinal, "NATIVE_EVENT");
  const hiddenTop = fixture(); native(hiddenTop, rows => { rows.at(-1).output = "synthetic adversarial metadata"; }); rejects(hiddenTop, "NATIVE_RECORD");
  const rateLimits = fixture(); native(rateLimits, rows => { rows[8].payload.rate_limits = { limit_id: "synthetic-limit", used_percent: 5 }; });
  assert.equal(validateCodexProviderBusyRetry(rateLimits).accounting.providerUsage, null);
});
test("CLI failure must follow the single turn start, not a malformed event order", () => {
  const f = fixture(), rows = f.bytes.stdout.toString().trimEnd().split("\n").map(JSON.parse);
  [rows[1], rows[2]] = [rows[2], rows[1]]; f.bytes.stdout = lines(rows); logs(f); rejects(f, "CAPACITY_STDOUT");
});
test("unsafe or incomplete lifecycle cannot be mistaken for provider-only failure", () => {
  for (const [field, value] of [["exitCode", 0], ["passed", true], ["timedOut", true], ["interrupted", "SIGINT"], ["startupError", "spawn failed"],
    ["outputLimitExceeded", true], ["closeConfirmed", false], ["cleanupConfirmed", false], ["logsComplete", false], ["cleanupErrors", ["inventory_failed"]],
    ["remainingOwned", [{ pid: 100 }]], ["unverifiedDescendantPids", [100]], ["rootIdentity", null], ["stopReasons", ["abort"]]]) {
    const f = fixture(); change(f, "completion", c => { c[field] = value; }); rejects(f, "COMPLETION");
  }
});
test("observed/captured hash or byte mismatch cannot qualify truncated output", () => {
  for (const edit of [c => { c.stdoutSha256 = "c".repeat(64); }, c => { c.observedBytes.stdout -= 1; }, c => { c.capturedBytes.stderr += 1; },
    c => { c.observedSha256.stderr = "d".repeat(64); }]) { const f = fixture(); change(f, "completion", edit); rejects(f, "LOG_HASH"); }
});
test("profile, executable, manifest, claim, reservation and failure remain byte-bound", () => {
  const profile = fixture(); profile.qualifiedProfile.reference.sha256 = "e".repeat(64); rejects(profile, "PROFILE");
  const exe = fixture(); change(exe, "launch", l => { l.executableSha256 = "e".repeat(64); }); rejects(exe, "LAUNCH");
  const request = fixture(); request.bytes.request = Buffer.from("different request\n"); rejects(request, "INPUT");
  const claim = fixture(); change(claim, "claim", c => { c.prompt += " operator answer"; }); rejects(claim, "CLAIM");
  const reserved = fixture(); change(reserved, "reservation", r => { r.claimToken = RETRY; }); rejects(reserved, "RESERVATION");
  const failed = fixture(); change(failed, "failure", f => { f.verdict.contaminated = true; }); rejects(failed, "FAILED_RECEIPT");
  const oldRule = fixture(); change(oldRule, "failure", f => { f.auditRulesVersion = "codex-formal-v3"; }); rejects(oldRule, "FAILED_RECEIPT");
});
test("changed API call, any saved receipt, unknown status, retry or resolved call refuses", () => {
  for (const edit of [m => { m.callId = "call-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; }, m => { m.status = "unknown"; }, m => { m.status = "received"; },
    m => { m.receipt = { finishReason: "stop" }; }, m => { m.plan = { resendOf: { callId: CALL } }; }, m => { m.resolution = { exit: "retry_after_check" }; }]) {
    const f = fixture(); change(f, "meta", edit); rejects(f, "APP_CALL");
  }
});
test("original app deadline cannot be ended, extended, replaced or exhausted", () => {
  for (const edit of [t => { t.ended = "answered"; }, t => { t.endedAt = stamp(35); }, t => { t.extensions = [{ ms: 1 }]; },
    t => { t.timeoutMs += 1; }, t => { t.deadlineAt = "2026-01-01T01:31:02.000Z"; }]) {
    const f = fixture(); change(f, "timer", edit); rejects(f, "APP_DEADLINE");
  }
  const exhausted = fixture(); exhausted.now = Date.parse("2026-01-01T01:28:01.000Z"); rejects(exhausted, "DEADLINE_EXHAUSTED");
});
