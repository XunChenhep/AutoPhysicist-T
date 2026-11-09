// Synthetic offline filesystem/native evidence only: no model process, API, service,
// existing task, scientific packet, real native rollout or account metadata is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const moduleOf = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const h = await moduleOf("run.mjs"), adapter = await moduleOf("codexAuthor.mjs"), channel = await moduleOf("codexChannel.mjs");
const packet = await moduleOf("packet.mjs");
const protocol = await moduleOf("rejectedReconnectContinuation.mjs");
const direct = await moduleOf("codexDirectInput.mjs");
const { DIRECT_INPUT_PROTOCOL: DIRECT } = await moduleOf("codexReadTransport.mjs");
const { CODEX_STDOUT_RECONNECT_POLICY } = await moduleOf("codexStdoutReconnect.mjs");
const cli = await moduleOf("blind.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately adversarial synthetic plain ESM records
type Json = Record<string, any>;
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const jsonl = (records: Json[]) => Buffer.from(records.map(value => JSON.stringify(value) + "\n").join(""));
const write = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const read = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const ref = async (file: string) => { const raw = await fs.readFile(file); return { file, bytes: raw.length, sha256: hash(raw) }; };
const readJson = read;
const writeJson = async (file: string, value: unknown) => { await write(file, value); return { file, sha256: (await ref(file)).sha256 }; };
const at = () => new Date().toISOString();
const label = "req-0001", taskId = "lw-00000000-0000-4000-8000-000000000001";
const callId = "call-00000000-0000-4000-8000-000000000001", successor = "call-00000000-0000-4000-8000-000000000002";
const stageId = "data_intake_validation", authorModel = "synthetic-model-1", relayModel = "blind-relay/synthetic-codex-exec";
const release = "d".repeat(64), window = 258400;
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-12</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function syntheticLaunch(root: string, executable: string, manifestFile: string, recordDir: string, thread: string,
  options: { claimToken?: string; diagnostics?: boolean; policy?: string; extraTool?: boolean; pin?: Json; actualWindow?: number } = {}) {
  const manifest = await readJson(manifestFile), prompt = await channel.codexPromptForManifest(manifest, DIRECT);
  const now = at();
  const answer = `Synthetic independently generated final for ${thread}. Not scientific evidence.\n`, env = environment(manifest.packetDir);
  const actualWindow = options.actualWindow ?? window;
  const records: Json[] = [
    { timestamp: now, type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir,
      cli_version: "synthetic-window-build", base_instructions: { text: "Generic unchanged offline system instruction." } } },
    { type: "turn_context", payload: { turn_id: "11111111-1111-4111-8111-111111111111", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: authorModel } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "11111111-1111-4111-8111-111111111111", model_context_window: actualWindow } },
    message("developer", "Generic unchanged offline catalogue."), message("user", env),
    { type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
      apps_instructions: false, plugins_instructions: false, context_window_guidance: "", model: authorModel, environments: {
        environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-10-12",
        timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)![0],
      } } } },
    message("user", prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "11111111-1111-4111-8111-111111111111", last_agent_message: answer } },
  ];
  if (options.extraTool) records.splice(records.length - 2, 0, { type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "synthetic-forbidden", arguments: "{}" } });
  const diagnosticText = "unexpected status 503 Service Unavailable: An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error persists.";
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: thread }, { type: "turn.started" },
    ...(options.diagnostics ? [2, 3, 4, 5].map(n => ({ type: "error", message: `Reconnecting... ${n}/5 (${diagnosticText})` })) : []),
    { type: "item.completed", item: { id: "synthetic-window-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]);
  const stderr = options.diagnostics ? Buffer.from([1, 2, 3, 4, 5].map(n =>
    `${now}  WARN codex_core::responses_retry: stream disconnected - retrying sampling request (${n}/5 in 250ms)... turn_id=11111111-1111-4111-8111-111111111111 retries=${n} max_retries=5 sampling_error=${diagnosticText}\n`).join("")) : Buffer.alloc(0);
  const nativeDir = path.join(root, "synthetic-sessions", "2026", "10", "12");
  await fs.mkdir(nativeDir, { recursive: true }); await fs.mkdir(recordDir, { recursive: true });
  const nativeFile = path.join(nativeDir, `rollout-synthetic-window-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  const input = direct.directInputObservation(manifest, prompt), inputRef = await writeJson(path.join(recordDir, "direct-input.json"), input);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:authorModel };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable: executable,
    executableSha256: hash(await fs.readFile(executable)), modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT, modelSelection }),
    cwd: manifest.packetDir, manifestFile, manifestSha256: hash(await fs.readFile(manifestFile)), readerTransport: DIRECT,
    promptSha256: hash(prompt), promptBytes: Buffer.byteLength(prompt), input: input.input, directInputSha256: inputRef.sha256,
    requireAllParts: true, timeoutMs: 1000, cleanupGraceMs: 1000, maxOutputBytes: 32 * 1024 * 1024,
    ...(options.claimToken ? { claimToken: options.claimToken } : {}), ...(options.policy ? { stdoutReconnectPolicy: options.policy } : {}) };
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: stderr.length }, capturedBytes: { stdout: stdout.length, stderr: stderr.length },
    observedSha256: { stdout: hash(stdout), stderr: hash(stderr) }, completedAt: now, launchSha256: launchRef.sha256,
    stdoutSha256: hash(stdout), stderrSha256: hash(stderr), ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest,
    expectedPrompt: prompt, readerTransport: DIRECT, requireAllParts: true, pin: options.pin, stderrBytes: stderr, stdoutReconnectPolicy: options.policy ?? null });
  const auditRef = await writeJson(path.join(recordDir, "audit.json"), { ...audit, nativeTranscript: nativeFile, launchSha256: launchRef.sha256, completion });
  return { audit, reference: { record: auditRef.file, sha256: auditRef.sha256 }, manifest, manifestFile, recordDir, answer, nativeFile, records };
}

async function fixture(t: test.TestContext, options: { extraTool?: boolean; actualWindow?: number } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-rejected-reconnect-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const base = Date.now() - 2 * 60 * 60_000;
  t.mock.timers.enable({ apis: ["Date"], now: base });
  const clock = (minutes: number) => { t.mock.timers.setTime(base + minutes * 60_000); return at(); };
  const executable = path.join(root, "synthetic-never-launched.exe"); await fs.writeFile(executable, "Synthetic placeholder; not an executable.\n");
  const instruction = await channel.loadCodexInstruction(), qualification: Json[] = []; let contextPin: Json = {};
  for (let n = 1; n <= 3; n++) {
    const manifest = await packet.writePacket({ packetDir: path.join(root, `qualification-packet-${n}`), requestBytes: Buffer.from("Neutral qualification request.\n"), instruction });
    const manifestFile = path.join(root, `qualification-manifest-${n}.json`); await write(manifestFile, manifest);
    const qualified = await syntheticLaunch(root, executable, manifestFile, path.join(root, `qualification-${n}`), `00000000-0000-4000-8000-00000000000${n}`);
    assert.equal(qualified.audit.passed, true, JSON.stringify(qualified.audit.findings)); contextPin = qualified.audit.context; qualification.push(qualified.reference);
  }
  const profileFile = path.join(root, "profile.json"), profile = { schemaVersion: "lightweight-codex-profile-v1", executable,
    sessionsRoot: path.join(root, "synthetic-sessions"), authorModel, contextPin, observedContextWindow: window, planningInputTokens: 210000, planningReserve: 48400, readerTransport: DIRECT, qualification };
  await write(profileFile, profile); const profileRef = { file: profileFile, sha256: (await ref(profileFile)).sha256 };
  const instance = path.join(root, "instance"), runtime = path.join(instance, "relay"), tasksRoot = path.join(instance, "app-data", "lightweight", "tasks");
  const taskRoot = path.join(tasksRoot, taskId), callRoot = path.join(taskRoot, "calls", callId), events = path.join(taskRoot, "run", "events.jsonl");
  for (const dir of [callRoot, path.dirname(events), ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(events, ""); const request = Buffer.from("Synthetic rejected launch request.\n"), preparedAt = clock(1), sentAt = clock(2);
  const meta: Json = { schemaVersion: 1, taskId, callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: relayModel }, modelRole: "author",
    requestShape: "full", releaseFingerprint: release, plan: { purpose: "stage" }, offeredTools: ["read_file"], wrapUp: null, history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: sentAt }] };
  await write(path.join(callRoot, "meta.json"), meta); await fs.writeFile(path.join(callRoot, "request.md"), request); await write(path.join(callRoot, "inputs.json"), { synthetic: true });
  const stateFile = path.join(taskRoot, "run", "state.json"), controlFile = path.join(taskRoot, "control.json");
  const engineState = { schemaVersion: 1, machine: { kind: "executing", activity: "model_call" }, position: { stageId, delivered: [] }, openCall: { callId, stageId }, requestShape: "full", pendingNotes: [], updatedAt: at() };
  const controlValue = { modelId: relayModel, request: "none", auto: true, requestLimit: 80, roundCap: 8, stopAfterStageId: null, costCurrency: null, writingReserveCostCurrency: null, costLimit: null, timeLimitMs: null,
    writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null, updatedAt: at() };
  await write(stateFile, engineState); await write(controlFile, controlValue);
  const taskFile = path.join(taskRoot, "task.json"); await write(taskFile, { flowId: "synthetic-test-flow", taskId,
    createdDefinitionVersion: "synthetic-1", createdReleaseFingerprint: release, createdAt: preparedAt });
  const timerFile = path.join(taskRoot, "service", "timers", callId + ".json"); await fs.mkdir(path.dirname(timerFile), { recursive: true });
  const timer = { schemaVersion: 1, callId, startedAt: sentAt, deadlineAt: new Date(Date.parse(sentAt) + 90 * 60_000).toISOString(),
    timeoutMs: 90 * 60_000, extensions: [], endedAt: null, ended: null }; await write(timerFile, timer);
  const relayRequest = bytes({ id: "1", receivedAt: sentAt, relayModel, requestedModel: relayModel, request: { messages: [{ role: "user", content: request.toString("utf8") }] } });
  await fs.writeFile(path.join(runtime, "inbox", "req-1.json"), relayRequest);
  const relayOrigin = "http://127.0.0.1:9806";
  // This fixture has no sockets. The only fetch offered is a local synthetic GET response;
  // every model/control/service URL throws instead of reaching any network.
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assert.equal(url, relayOrigin + "/__status", "no API/model/control call is allowed by this synthetic fixture");
    return new Response(JSON.stringify({ mode: "human_in_the_loop", model: relayModel, runtimeRoot: runtime, retention: { enabled: false, dryRun: false, lastRunAt: null, filesDeleted: 0, bytesDeleted: 0, errors: [] },
      pending: await fs.readdir(path.join(runtime, "inbox")), orphaned: [], served: 0, timeouts: 0 }), { status: 200 });
  });
  const runDir = path.join(root, "run"), config = await h.initRun(runDir, { relayRuntime: runtime, relayOrigin, relayModel, tasksRoot, authorChannel: channel.CODEX_CHANNEL,
    codexProfile: profileRef, stopGates: h.STOP_GATES, requireDeploymentChecks: false });
  await h.beginEpoch(runDir, { label: "Synthetic original coordinator" }); await h.intake(runDir, { epoch: 1 });
  clock(3); const claim = await h.claim(runDir, { epoch: 1, req: label }), state = path.join(runDir, "state", label), recordDir = path.join(state, "codex-launch");
  const reservation = await h.recordCodexLaunch(runDir, { epoch: 1, req: label, claimToken: claim.spawn.claimToken, recordDir }); assert.equal(reservation.startAllowed, true);
  clock(4); const launch = await syntheticLaunch(root, executable, claim.spawn.manifestFile, recordDir, "00000000-0000-4000-8000-000000000010",
    { claimToken: claim.spawn.claimToken, diagnostics: true, extraTool: options.extraTool, pin: profile.contextPin, actualWindow: options.actualWindow });
  clock(5); await assert.rejects(h.publish(runDir, { epoch: 1, req: label }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  return { root, instance, runDir, runtime, tasksRoot, taskRoot, state, stateFile, controlFile, engineState, controlValue, callRoot, events,
    meta, config, claim, reservation, recordDir, launch, profile, profileRef, relayRequest, clock, relayOrigin, timerFile, timer, taskFile };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function control(f: Fixture, action: "stop" | "resume" | "exit", minute: number, options: { auto?: boolean; nextCallId?: string; nextStageId?: string } = {}) {
  f.clock(minute);
  return h.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic publicly recorded ${action}; no real API call.`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`,
      requestedAt: at(), engineEventLinesBefore: before, releaseHeader: release, ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) };
    await intend(described);
    const event = { at: at(), class: "user_action", kind: action === "exit" ? "exit" : "user_control", stageId,
      ...(action === "exit" ? { exitId: "retry_after_check", cause: "call_outcome_unknown" } : { control: action }) }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + "\n");
    const auto = options.auto ?? false, nextCallId = options.nextCallId ?? successor, nextStageId = options.nextStageId ?? stageId;
    if (action === "stop") {
      await write(f.controlFile, { ...f.controlValue, request: "stop", auto, updatedAt: at() });
      await write(f.stateFile, { ...f.engineState, machine: { kind: "waiting_user", reason: "user_stopped" }, updatedAt: at() });
      await write(path.join(f.callRoot, "meta.json"), { ...f.meta, status: "sent_after_stop", history: [...f.meta.history, { status: "sent_after_stop", at: at() }], endedAt: at(), outcomeDetail: "The user stopped the run while this call was in flight. Cancellation could not be confirmed; any later answer is saved as received." });
      await write(f.timerFile, { ...f.timer, endedAt: at(), ended: "failed" });
      await fs.rename(path.join(f.runtime, "inbox", "req-1.json"), path.join(f.runtime, "done", "req-1-aborted.json"));
    } else if (action === "resume") {
      await write(f.controlFile, { ...f.controlValue, request: "none", auto });
      await write(f.stateFile, { ...f.engineState, machine: { kind: "technical_pause", cause: "call_outcome_unknown", exits: ["retry_after_check"] } });
    } else {
      const old = await read(path.join(f.callRoot, "meta.json"));
      await write(path.join(f.callRoot, "meta.json"), { ...old, resolution: { exit: "retry_after_check", at: at() } });
      const nextRoot = path.join(f.taskRoot, "calls", nextCallId); await fs.mkdir(nextRoot, { recursive: true });
      const preparedAt = at();
      await write(path.join(nextRoot, "meta.json"), { ...f.meta, callId: nextCallId, stageId: nextStageId, status: "prepared", preparedAt,
        history: [{ status: "prepared", at: preparedAt }] });
      await write(f.stateFile, { ...f.engineState, machine: { kind: "executing", activity: "model_call" }, openCall: { callId: nextCallId, stageId: nextStageId } });
    }
    const response = bytes({ syntheticAccepted: action }), openCall = { callId: action === "exit" ? nextCallId : callId, stageId: action === "exit" ? nextStageId : stageId };
    const budget = Object.fromEntries(["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"].map(k => [k, f.controlValue[k as keyof typeof f.controlValue]]));
    return { control: { ...described, respondedAt: at(), accepted: true, status: action === "exit" ? 202 : 200,
      answer: { bytes: response.length, sha256: hash(response), auto, openCall, budget, ...(action === "stop" ? { machine: { kind: "waiting_user", reason: "user_stopped" } } : {}) }, operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId,
        line: before + 1, kind: event.kind, at: event.at, stageId, ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }), lineSha256: hash(line) }] } };
  } });
}

async function pinsOf(f: Fixture) {
  const files = ["run.json", ...["dispatch.claim.json", "codex.launch.claim.json", "codex.failure.json", "codex-author.jsonl",
    "codex-launch/launch.json", "codex-launch/completion.json", "codex-launch/stdout.jsonl", "codex-launch/stderr.txt", "codex-launch/audit.json"].map(name => `state/${label}/${name}`)];
  return Promise.all(files.map(async name => ({ name, ...await ref(path.join(f.runDir, name)) })));
}

async function assertPins(f: Fixture, pins: Awaited<ReturnType<typeof pinsOf>>) {
  for (const pin of pins) assert.deepEqual(await ref(pin.file), { file: pin.file, bytes: pin.bytes, sha256: pin.sha256 }, pin.name);
  for (const file of [path.join(f.state, "answer.txt"), path.join(f.callRoot, "answer.txt"), path.join(f.runtime, "outbox", "resp-1.txt")])
    await assert.rejects(fs.access(file), { code: "ENOENT" }, file);
}

async function authority(f: Fixture, options: { mutate?: (value: Json) => void } = {}) {
  const snapshots = async (prefix: string) => {
    const pins: Json = {};
    for (const [key, source] of [["metaRef", path.join(f.callRoot, "meta.json")], ["stateRef", f.stateFile], ["controlRef", f.controlFile], ["timerRef", f.timerFile], ["taskRef", f.taskFile]]) {
      const file = path.join(f.root, prefix + "-" + key + ".json"); await fs.copyFile(source, file); pins[key] = await ref(file);
    }
    return pins;
  };
  const preStop = await snapshots("before-stop"); await control(f, "stop", 6); const postStop = await snapshots("after-stop");
  const relayFile = path.join(f.root, "neutral-relay-receipt.json");
  await write(relayFile, { schemaVersion: protocol.RELAY_SCHEMA, source: "original-loopback-get", method: "GET", url: f.relayOrigin + "/__status", status: 200,
    observedAt: f.clock(7), body: { model: relayModel, runtimeRoot: f.runtime,
      retention: { enabled: false, dryRun: false, lastRunAt: null, filesDeleted: 0, bytesDeleted: 0, errors: [] }, pending: [], orphaned: [] } });
  const evidenceRefs = { failureRef: await ref(path.join(f.state, "codex.failure.json")), auditRef: await ref(path.join(f.recordDir, "audit.json")),
    nativeRef: await ref(path.join(f.state, "codex-author.jsonl")), preStop, postStop, relayStatusRef: await ref(relayFile) };
  const value: Json = { schemaVersion: protocol.AUTHORIZATION_SCHEMA, source: "direct-user", authorizationBasis: "direct-user-current-task-repair", authorized: true,
    intent: "continue_same_task_after_rejected_reconnect_diagnostics", verbatimUserReply: "Synthetic standing same-task repair scope; not a new post-Stop reply.",
    userInstructionObservedAt: f.meta.preparedAt, operatorBindingRecordedAt: f.clock(8), runRef: await ref(path.join(f.runDir, "run.json")), label, taskId, callId, evidenceRefs,
    preserveBudgets: true, resetQuotas: false, newScientificTask: false, strictAcceptance: false, oldAnswerNeverPublished: true, reuseRejectedAuthor: false, passedUnattended: false };
  options.mutate?.(value);
  const authorizationFile = path.join(f.root, "explicit-authorization.json"); await write(authorizationFile, value);
  return { authorizationFile, authorization: value, authorizationRef: await ref(authorizationFile), evidenceRefs, relayFile };
}
const prepare = async (f: Fixture, authorizationRef: Json) => protocol.prepareRejectedReconnectContinuation(await h.loadRun(f.runDir), { label, authorizationRef });
const replay = async (f: Fixture) => protocol.replayRejectedReconnectContinuation(await h.loadRun(f.runDir), label);
const register = async (f: Fixture, authorizationRef: Json) => h.recordRejectedReconnectContinuation(f.runDir, { epoch: 1, req: label, authorizationRef });

async function successorIntake(f: Fixture) {
  f.clock(11); const root = path.join(f.taskRoot, "calls", successor), meta = await read(path.join(root, "meta.json"));
  const request = "Synthetic unique same-stage successor request; original rejected answer is not reused.\n";
  await write(path.join(root, "meta.json"), { ...meta, status: "sent", history: [...meta.history, { status: "sent", at: at() }] });
  await fs.writeFile(path.join(root, "request.md"), request); await write(path.join(root, "inputs.json"), { syntheticSuccessor: true });
  await write(path.join(f.runtime, "inbox", "req-2.json"), { id: "2", receivedAt: at(), relayModel, requestedModel: relayModel,
    request: { messages: [{ role: "user", content: request }] } });
  f.clock(12); const result = await h.intake(f.runDir, { epoch: 1 }); assert.equal(result.queued[0].label, "req-0002"); return result;
}

async function successorAutoOn(f: Fixture) {
  f.clock(13);
  return h.recordOperatorControl(f.runDir, { kind: "auto_on", note: "Synthetic separately chained new-call Auto-on.", perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action: "auto-on", task: taskId, req: "req-0002", method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/auto`,
      body: { enabled: true }, requestedAt: at(), engineEventLinesBefore: before, releaseHeader: release };
    await intend(described); const saved = await read(f.controlFile); await write(f.controlFile, { ...saved, auto: true, updatedAt: at() });
    const budget = Object.fromEntries(["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"].map(k => [k, saved[k]]));
    return { control: { ...described, respondedAt: at(), accepted: true, status: 200, operatorEvents: [], engineEvents: [],
      answer: { bytes: 5, sha256: "a".repeat(64), auto: true, openCall: { callId: successor, stageId }, budget } } };
  } });
}

async function runSnapshot(f: Fixture) {
  const result: Json[] = [];
  async function visit(relative: string) {
    for (const item of await fs.readdir(path.join(f.runDir, relative), { withFileTypes: true })) {
      const name = path.join(relative, item.name); if (item.isDirectory()) await visit(name); else result.push({ name, ...await ref(path.join(f.runDir, name)) });
    }
  }
  for (const name of ["state", "chain", "heads"]) await visit(name);
  result.push({ name: "run.json", ...await ref(path.join(f.runDir, "run.json")) });
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

async function assertOperationalStop(f: Fixture, stopped: boolean) {
  for (const observed of [await h.status(f.runDir), await h.next(f.runDir)]) {
    const gates = observed.stopGates;
    assert.equal(gates.stopped, stopped);
    const loss = stopped ? gates.acceptanceLost : gates.historicalAcceptanceLoss;
    assert.equal(loss.stopped, true, "the original permanent strict loss remains visible");
    const old = loss.requests.find((item: Json) => item.label === label);
    assert.ok(old, "the original failed request is never removed from the loss inventory");
    if (!stopped) {
      assert.equal(gates.acceptanceLost.stopped, false);
      assert.equal(old.closed, true);
      assert.ok(old.reasons.some((reason: Json) => reason.code === "audit_findings_permanent"));
      assert.equal(gates.historicalContamination.stopped, true);
      assert.ok(gates.interruptedRecoveries.some((item: Json) => item.label === label
        && item.classification === protocol.CLASSIFICATION && item.eligibleContinuationOnly === true
        && item.passedUnattended === false));
    }
  }
}

test("Reconnect candidate production IO: permanent old failure, truthful Stop close, and unique separately charged new call", async t => {
  const f = await fixture(t), pins = await pinsOf(f), a = await authority(f), prepared = await prepare(f, a.authorizationRef);
  assert.equal(prepared.qualified, true); assert.equal(prepared.eligibleContinuationOnly, false); assert.equal(prepared.proof.abort.originalDeadlinePreserved, true);
  assert.equal(prepared.proof.engineCall.status, "sent_after_stop"); assert.equal(prepared.strictAcceptance, false);
  await assertOperationalStop(f, true);
  assert.equal((await register(f, a.authorizationRef)).registered, true);
  assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "closed");
  assert.equal((await replay(f)).continuationPending, "public_resume");
  await assertOperationalStop(f, true);
  await assert.rejects(h.publish(f.runDir, { epoch: 1, req: label }));
  await control(f, "resume", 9); assert.equal((await replay(f)).continuationPending, "checked_exit");
  await assertOperationalStop(f, true);
  await control(f, "exit", 10); assert.equal((await replay(f)).continuationPending, "successor_intake");
  await assertOperationalStop(f, true);
  await successorIntake(f); const resumed = await replay(f);
  assert.equal(resumed.qualified, true, JSON.stringify(resumed.problems)); assert.equal(resumed.eligibleContinuationOnly, true);
  assert.equal(resumed.passedUnattended, false); assert.equal(resumed.authorMutationAuthorized, false); assert.equal(resumed.strictAcceptance, false);
  assert.equal(resumed.proof.continuation.intake.label, "req-0002"); assert.equal(resumed.proof.continuation.successor.callId, successor);
  await assertOperationalStop(f, false);
  const again = await register(f, a.authorizationRef); assert.equal(again.alreadyRegistered, true);
  await assertPins(f, pins);
});
test("Reconnect candidate denies additional Native tools without registration writes", async t => {
  const f = await fixture(t, { extraTool: true }), a = await authority(f), before = await runSnapshot(f);
  await assert.rejects(register(f, a.authorizationRef)); assert.deepEqual(await runSnapshot(f), before);
});
test("Reconnect candidate replays original v4 nondecreasing window without raising planning or altering old failure", async t => {
  const f = await fixture(t, { actualWindow: 475000 }), a = await authority(f), pins = await pinsOf(f);
  const prepared = await prepare(f, a.authorizationRef); assert.equal(prepared.qualified, true);
  assert.equal(prepared.proof.originalWindowCompatibility.qualifiedWindow, 258400);
  assert.equal(prepared.proof.originalWindowCompatibility.actualWindow, 475000);
  assert.equal(prepared.proof.originalWindowCompatibility.planningInputTokens, 210000);
  assert.equal(prepared.proof.originalWindowCompatibility.planningReserve, 48400);
  await assertPins(f, pins);
});
test("Reconnect candidate rejects redirected immutable snapshots and leaves canonical run untouched", async t => {
  const f = await fixture(t), a = await authority(f), mirror = path.join(f.root, "snapshot-mirror"), link = path.join(f.root, "snapshot-link");
  await fs.mkdir(mirror); await fs.copyFile(a.evidenceRefs.preStop.stateRef.file, path.join(mirror, "state.json")); await fs.symlink(mirror, link, "junction");
  a.evidenceRefs.preStop.stateRef = await ref(path.join(link, "state.json")); await write(a.authorizationFile, a.authorization); a.authorizationRef = await ref(a.authorizationFile);
  const before = await runSnapshot(f); await assert.rejects(register(f, a.authorizationRef)); assert.deepEqual(await runSnapshot(f), before);
});
test("Reconnect candidate rejects a second checked retry even with valid synthetically chained controls", async t => {
  const f = await fixture(t), a = await authority(f); await register(f, a.authorizationRef); await control(f, "resume", 9); await control(f, "exit", 10);
  await successorIntake(f); await control(f, "exit", 13); const proof = await replay(f);
  assert.equal(proof.qualified, false); assert.equal(proof.eligibleContinuationOnly, false); assert.equal(proof.passedUnattended, false);
});
test("Reconnect candidate new v5 answer passes strict new audit, but old rejection keeps final strict/unattended false", async t => {
  const f = await fixture(t), a = await authority(f), pins = await pinsOf(f);
  await register(f, a.authorizationRef); await assertOperationalStop(f, true);
  await control(f, "resume", 9); await assertOperationalStop(f, true);
  await control(f, "exit", 10); await assertOperationalStop(f, true);
  await successorIntake(f); await assertOperationalStop(f, false);
  await successorAutoOn(f); await assertOperationalStop(f, false);
  const checkpoint = await replay(f); assert.equal(checkpoint.qualified, true, JSON.stringify(checkpoint.problems));
  assert.equal(checkpoint.proof.continuation.autoOn.auto, true); assert.equal(checkpoint.eligibleContinuationOnly, true);
  const newClaim = await h.claim(f.runDir, { epoch: 1, req: "req-0002" });
  const recordDir = path.join(f.runDir, "state", "req-0002", "codex-launch");
  await h.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0002", claimToken: newClaim.spawn.claimToken, recordDir });
  f.clock(14); const generated = await syntheticLaunch(f.root, f.profile.executable, newClaim.spawn.manifestFile, recordDir,
    "00000000-0000-4000-8000-000000000011", { claimToken: newClaim.spawn.claimToken, policy: CODEX_STDOUT_RECONNECT_POLICY, pin: f.profile.contextPin });
  const published = await h.publish(f.runDir, { epoch: 1, req: "req-0002" }); assert.equal(published.auditRulesVersion, "codex-formal-v5");
  const extraction = await read(path.join(f.runDir, "state", "req-0002", "extraction.json"));
  assert.equal(extraction.stdoutReconnectPolicy, CODEX_STDOUT_RECONNECT_POLICY); assert.deepEqual(extraction.stdoutReconnect, generated.audit.stdoutReconnect);
  const nextRoot = path.join(f.taskRoot, "calls", successor), saved = await read(path.join(nextRoot, "meta.json"));
  f.clock(15); await fs.writeFile(path.join(nextRoot, "answer.txt"), generated.answer);
  await write(path.join(nextRoot, "meta.json"), { ...saved, status: "received", receipt: { finishReason: "stop", receivedAt: at() },
    history: [...saved.history, { status: "received", at: at() }] });
  await fs.rename(path.join(f.runtime, "inbox", "req-2.json"), path.join(f.runtime, "done", "req-2.json"));
  await fs.rename(path.join(f.runtime, "outbox", "resp-2.txt"), path.join(f.runtime, "done", "resp-2.txt"));
  const audited = await h.audit(f.runDir, { epoch: 1, req: "req-0002" }); assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
  assert.equal(audited.auditRulesVersion, "codex-formal-v5"); assert.deepEqual(audited.stdoutReconnect, extraction.stdoutReconnect);
  await assertOperationalStop(f, false);
  const final = await h.auditFinal(f.runDir, { write: false });
  assert.equal(final.passed, false); assert.equal(final.passedUnattended, false); assert.equal(final.conditions.noFindings, false);
  assert.equal(final.rejectedReconnectContinuationComplete, true, JSON.stringify(final.conditions)); assert.equal(final.operationalContinuationComplete, true);
  assert.equal(final.rejectedLaunches[0].passed, false); assert.deepEqual(final.rejectedLaunches[0].findingCodes, ["unknown_stdout_record"]);
  await assertPins(f, pins);
});
for (const variant of ["authority-hash", "old-answer-permission", "quota-reset", "new-task", "pretend-poststop-reply", "before-missing", "before-budget-drift", "after-deadline-drift", "after-meta-received", "after-task-drift", "relay-response", "relay-retention-active", "relay-deletion"]) {
  test(`Reconnect candidate ${variant} fails before canonical writes`, async t => {
    const f = await fixture(t), a = await authority(f);
    if (variant === "authority-hash") await fs.appendFile(a.authorizationFile, " ");
    else if (variant === "relay-response") await fs.writeFile(path.join(f.runtime, "outbox", "resp-1.txt"), "Synthetic disallowed old response.");
    else if (variant === "before-missing") await fs.rm(a.evidenceRefs.preStop.stateRef.file);
    else {
      if (variant === "old-answer-permission") a.authorization.oldAnswerNeverPublished = false;
      if (variant === "quota-reset") a.authorization.resetQuotas = true;
      if (variant === "new-task") a.authorization.newScientificTask = true;
      if (variant === "pretend-poststop-reply") a.authorization.authorizedAt = at();
      if (variant === "before-budget-drift") {
        const p = a.evidenceRefs.preStop.controlRef.file, v = await read(p); v.requestLimit++; await write(p, v); a.evidenceRefs.preStop.controlRef = await ref(p);
      }
      if (variant === "after-deadline-drift") {
        const p = a.evidenceRefs.postStop.timerRef.file, v = await read(p); v.deadlineAt = new Date(Date.parse(v.deadlineAt) + 1000).toISOString();
        await write(p, v); a.evidenceRefs.postStop.timerRef = await ref(p); await write(f.timerFile, v);
      }
      if (variant === "after-meta-received") {
        const p = a.evidenceRefs.postStop.metaRef.file, v = await read(p); v.status = "received"; await write(p, v);
        a.evidenceRefs.postStop.metaRef = await ref(p); await write(path.join(f.callRoot, "meta.json"), v);
      }
      if (variant === "after-task-drift") {
        const p = a.evidenceRefs.postStop.taskRef.file, v = await read(p); v.createdReleaseFingerprint = "e".repeat(64); await write(p, v);
        a.evidenceRefs.postStop.taskRef = await ref(p); await write(f.taskFile, v);
      }
      if (variant.startsWith("relay-")) {
        const v = await read(a.relayFile); if (variant === "relay-retention-active") v.body.retention.enabled = true;
        if (variant === "relay-deletion") v.body.retention.filesDeleted = 1; await write(a.relayFile, v); a.evidenceRefs.relayStatusRef = await ref(a.relayFile);
      }
      await write(a.authorizationFile, a.authorization); a.authorizationRef = await ref(a.authorizationFile);
    }
    const before = await runSnapshot(f); await assert.rejects(register(f, a.authorizationRef)); assert.deepEqual(await runSnapshot(f), before);
  });
}
test("Reconnect registration CLI rejects unknown fields before any write", async t => {
  const f = await fixture(t), a = await authority(f), refFile = path.join(f.root, "authority-ref.json"); await write(refFile, a.authorizationRef);
  const before = await runSnapshot(f);
  await assert.rejects(cli.main(["record-rejected-reconnect-continuation", "--run", f.runDir, "--epoch", "1", "--req", label, "--authorization-ref", refFile, "--unknown", "bad"]), { code: "INVALID_OPTION" });
  assert.deepEqual(await runSnapshot(f), before);
});
test("Formal v5 is opt-in only and cannot upgrade old partial extraction", () => {
  assert.equal(h.codexPublicationAuditRules({ readerTransport: DIRECT }), "codex-formal-v4");
  assert.equal(h.codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: CODEX_STDOUT_RECONNECT_POLICY }), "codex-formal-v5");
  assert.equal(h.codexPublicationAuditRules({ readerTransport: DIRECT, previousExtraction: {} }), "codex-formal-v3");
  for (const version of ["codex-formal-v3", "codex-formal-v4"]) assert.throws(() => h.codexPublicationAuditRules({
    readerTransport: DIRECT, stdoutReconnectPolicy: CODEX_STDOUT_RECONNECT_POLICY, previousExtraction: { auditRulesVersion: version } }));
  assert.throws(() => h.codexPublicationAuditRules({ readerTransport: DIRECT, stdoutReconnectPolicy: "unknown" }));
  assert.throws(() => h.codexPublicationAuditRules({ readerTransport: DIRECT, previousExtraction: { auditRulesVersion: "codex-formal-v5" } }));
});

function finalCandidate(): Json {
  const recovery = { qualified: true, eligibleContinuationOnly: true, classification: protocol.CLASSIFICATION, passedUnattended: false,
    authorMutationAuthorized: false, strictAcceptance: false, registered: { seq: 3 }, originalClose: { seq: 4 },
    proof: { engineCall: { taskId, callId }, continuation: { resume: { seq: 5 }, exit: { seq: 6 }, successor: { callId: successor },
      intake: { seq: 7, label: "req-0002" }, autoOn: { seq: 8 } } } };
  const conditions = Object.fromEntries(Object.keys(adapter.codexFinalConditions({})).map(k => [k, !["noClosed", "noFindings", "noContaminated"].includes(k)]));
  return { rejectedLaunches: [{ label, state: "closed", passed: false, oldAnswerNeverPublished: true, findingCodes: ["unknown_stdout_record"], recovery }],
    closedRequests: [{ label, rejectedReconnectContinuation: recovery }],
    perRequest: [{ label: "req-0002", identityKey: `${taskId}:${successor}:${"a".repeat(64)}`, verdict: { clean: true, delivered: true }, findingCodes: [], findings: [] }], conditions };
}
test("Pure reconnect final DTO predicate is an operational classification, never strict old acceptance", () => {
  assert.equal(h.codexRejectedReconnectOperationalComplete(finalCandidate()), true);
  assert.equal(adapter.codexFinalConditions({ perRequest: [], rejectedLaunches: [{ label, passed: false }] }).noFindings, false);
});
for (const variant of ["new-not-clean", "new-not-delivered", "new-finding", "duplicate-new", "extra-close", "extra-rejection", "different-old-finding", "old-not-closed", "unregistered", "second-intake", "wrong-successor", "missing-autoon", "wrong-order", "other-guard-failed"]) {
  test(`Pure reconnect final DTO rejects ${variant}`, () => {
    const v = finalCandidate(), r = v.closedRequests[0].rejectedReconnectContinuation;
    if (variant === "new-not-clean") v.perRequest[0].verdict.clean = false;
    if (variant === "new-not-delivered") v.perRequest[0].verdict.delivered = false;
    if (variant === "new-finding") v.perRequest[0].findingCodes = ["unknown_stdout_record"];
    if (variant === "duplicate-new") v.perRequest.push(structuredClone(v.perRequest[0]));
    if (variant === "extra-close") v.closedRequests.push({ label: "req-0003" });
    if (variant === "extra-rejection") v.rejectedLaunches.push({ label: "req-0003" });
    if (variant === "different-old-finding") v.rejectedLaunches[0].findingCodes.push("native_context_compacted");
    if (variant === "old-not-closed") v.rejectedLaunches[0].state = "audited";
    if (variant === "unregistered") r.registered = null;
    if (variant === "second-intake") r.proof.continuation.intake.label = "req-0003";
    if (variant === "wrong-successor") r.proof.continuation.successor.callId = callId;
    if (variant === "missing-autoon") r.proof.continuation.autoOn = null;
    if (variant === "wrong-order") r.proof.continuation.autoOn.seq = 6;
    if (variant === "other-guard-failed") v.conditions.authorsDistinct = false;
    assert.equal(h.codexRejectedReconnectOperationalComplete(v), false);
  });
}
