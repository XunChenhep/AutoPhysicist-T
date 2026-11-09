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
const packet = await moduleOf("packet.mjs"), reader = await moduleOf("codexPacketRead.mjs");
const protocol = await moduleOf("rejectedCompactionContinuation.mjs");
const cli = await moduleOf("blind.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately adversarial synthetic plain ESM records
type Json = Record<string, any>;
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const jsonl = (records: Json[]) => Buffer.from(records.map(value => JSON.stringify(value) + "\n").join(""));
const write = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const read = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const ref = async (file: string) => { const raw = await fs.readFile(file); return { file, bytes: raw.length, sha256: hash(raw) }; };
const at = () => new Date().toISOString();
const label = "req-0001", taskId = "lw-00000000-0000-4000-8000-000000000001";
const callId = "call-00000000-0000-4000-8000-000000000001", successor = "call-00000000-0000-4000-8000-000000000002";
const stageId = "data_intake_validation", authorModel = "synthetic-model-1", relayModel = "blind-relay/synthetic-codex-exec";
const release = "d".repeat(64), window = 258400;
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>UTC</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function syntheticLaunch(root: string, executable: string, manifestFile: string, recordDir: string, thread: string,
  options: { claimToken?: string; compaction?: boolean; extraTool?: boolean; pin?: Json } = {}) {
  const manifest = await read(manifestFile), packetRead = await reader.packetReader(manifest), answer = "Synthetic retained final answer; never scientific evidence.\n";
  const named = (role: string, text: string, id: string, phase?: string) => { const value = message(role, text, phase); value.payload.id = id; return value; };
  const env = named("user", environment(manifest.packetDir), "synthetic-environment"), now = at();
  const settings = { model: authorModel, model_provider_id: "openai", approval_policy: "never", approvals_reviewer: "user",
    permission_profile: { type: "managed", file_system: { type: "restricted", entries: [{ access: "read", path: ":root" }] } },
    cwd: manifest.packetDir, runtime_workspace_roots: [manifest.packetDir], collaboration_mode: { mode: "default" }, disabled_plugin_ids: [] };
  const turn = { type: "turn_context", payload: { turn_id: "synthetic-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: authorModel,
    approvals_reviewer: settings.approvals_reviewer, permission_profile: structuredClone(settings.permission_profile), cwd: manifest.packetDir,
    workspace_roots: [manifest.packetDir], collaboration_mode: structuredClone(settings.collaboration_mode), disabled_plugin_ids: [],
    multi_agent_version: "synthetic-multi-agent", comp_hash: "synthetic-context-hash", realtime_active: false } };
  const world = { type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
    apps_instructions: false, plugins_instructions: false, context_window_guidance: "", model: authorModel,
    environments: { environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-10-04", timezone: "UTC",
      filesystem: /<filesystem>.*<\/filesystem>/.exec(env.payload.content[0].text)![0] } } } };
  const developers = [1, 2, 3].map(n => named("developer", `Generic synthetic developer catalogue ${n}; no project instructions.`, `synthetic-developer-${n}`));
  const requestMessage = named("user", channel.CODEX_SPAWN, "synthetic-request");
  const analyses = [1, 2, 3].map(n => named("assistant", `SYNTHETIC_RETAINED_ANALYSIS_${n}`, `synthetic-analysis-${n}`, "analysis"));
  for (const record of [requestMessage, ...analyses]) record.metadata = { client_authored: false, user_input_order: 0, retained_source: {
    id: { turn_id: "synthetic-turn", message_id: record.payload.id, role: record.payload.role }, revision: "synthetic-revision", complete: true } };
  const records: Json[] = [{ type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir, cli_version: "synthetic-cli-1",
    base_instructions: { text: "Generic offline synthetic system instruction." } } }, turn,
  { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-turn", model_context_window: window } },
  ...developers, env, world, requestMessage, ...analyses];
  for (const [i, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...manifest.parts.map((part: Json) => part.file)].entries()) {
    const call_id = `synthetic-read-${i}`;
    records.push({ type: "response_item", payload: { type: "function_call", name: reader.CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) } },
      { type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await packetRead({ file_name })) }] }) } });
  }
  if (options.compaction) {
    const counters = { input_tokens: 20, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 2, total_tokens: 23 };
    const usage = { thread_id: thread, turn_id: "synthetic-turn", session_id: thread, root_turn_id: "synthetic-turn", response_id: "synthetic-compaction-response",
      usage: structuredClone(counters), turn_token_usage: structuredClone(counters), thread_token_usage: structuredClone(counters) };
    records.push({ type: "token_usage_record", payload: structuredClone(usage) });
    const retained = (item: Json, order: number) => ({ revision: "synthetic-revision", order, turn_id: "synthetic-turn", message_id: item.id,
      text: item.content[0].text, complete: true, ...(item.role === "assistant" ? { phase: item.phase } : {}) });
    const compactAt = new Date(Date.parse(now) + 1).toISOString();
    records.push({ type: "compacted", timestamp: compactAt, payload: { message: "", replacement_history: [...developers, env, requestMessage].map(record => structuredClone(record.payload))
      .concat({ type: "compaction", id: "synthetic-encrypted-item", encrypted_content: "SYNTHETIC_ENCRYPTED_COMPACTION_DO_NOT_EXPORT",
        internal_chat_message_metadata_passthrough: { turn_id: "synthetic-turn" } }),
      replacement_history_metadata: Array.from({ length: 6 }, () => ({ client_authored: false })), retained_context: { verified_answers: [], incomplete: false,
        user_messages: [retained(requestMessage.payload, 0)], user_messages_incomplete: false, assistant_messages: analyses.map((record, i) => retained(record.payload, i + 1)),
        assistant_messages_incomplete: false, next_order: 4 }, window_number: 1, first_window_id: "synthetic-first-window", previous_window_id: "synthetic-previous-window",
      window_id: "synthetic-current-window", compaction_response_id: usage.response_id, latest_token_usage_record: usage,
      resume_metadata: { multi_agent_version: turn.payload.multi_agent_version, last_started_turn_id: "synthetic-turn",
        previous_turn_settings: { model: authorModel, comp_hash: turn.payload.comp_hash, realtime_active: false } } } },
    { ...structuredClone(world), timestamp: compactAt }, { ...structuredClone(turn), timestamp: compactAt },
    { type: "event_msg", timestamp: compactAt, payload: { type: "thread_settings_applied", thread_id: thread, thread_settings: settings } });
  }
  if (options.extraTool) records.push({ type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "forbidden-tool", arguments: "{}" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "forbidden-tool", output: "Synthetic disallowed tool output." } });
  const completedAt = new Date(Date.parse(now) + 2).toISOString();
  records.push({ ...message("assistant", answer, "final_answer"), timestamp: completedAt },
    { type: "event_msg", timestamp: completedAt, payload: { type: "task_complete", turn_id: "synthetic-turn", last_agent_message: answer } });
  for (const record of records) record.timestamp ??= now;
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: thread },
    { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]);
  const stderr = Buffer.alloc(0), nativeRoot = path.join(root, "synthetic-sessions", "2026", "10", "04");
  await fs.mkdir(nativeRoot, { recursive: true }); await fs.mkdir(recordDir, { recursive: true });
  const nativeFile = path.join(nativeRoot, `rollout-synthetic-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model:authorModel };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable, executableSha256: hash(await fs.readFile(executable)),
    modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerFile: path.join(blindRoot, "codexPacketRead.mjs"), modelSelection }),
    cwd: manifest.packetDir, manifestSha256: hash(await fs.readFile(manifestFile)), promptSha256: hash(channel.CODEX_SPAWN), timeoutMs: 1000,
    ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  await write(path.join(recordDir, "launch.json"), launch); const launchSha256 = (await ref(path.join(recordDir, "launch.json"))).sha256;
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024, observedBytes: { stdout: stdout.length, stderr: 0 },
    capturedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: hash(stdout), stderr: hash(stderr) },
    completedAt, launchSha256, stdoutSha256: hash(stdout), stderrSha256: hash(stderr), ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  await write(path.join(recordDir, "completion.json"), completion);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, expectedPrompt: channel.CODEX_SPAWN,
    requireAllParts: true, ...(options.pin ? { pin: options.pin } : {}) });
  const auditFile = path.join(recordDir, "audit.json"); await write(auditFile, { ...audit, nativeTranscript: nativeFile, launchSha256, completion });
  return { nativeFile, records, audit, launch, completion, answer, reference: { record: auditFile, sha256: (await ref(auditFile)).sha256 } };
}

async function fixture(t: test.TestContext, options: { extraTool?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-rejected-compaction-"));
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
    sessionsRoot: path.join(root, "synthetic-sessions"), authorModel, contextPin, observedContextWindow: window, planningInputTokens: 210000, planningReserve: 48400, qualification };
  await write(profileFile, profile); const profileRef = { file: profileFile, sha256: (await ref(profileFile)).sha256 };
  const instance = path.join(root, "instance"), runtime = path.join(instance, "relay"), tasksRoot = path.join(instance, "app-data", "lightweight", "tasks");
  const taskRoot = path.join(tasksRoot, taskId), callRoot = path.join(taskRoot, "calls", callId), events = path.join(taskRoot, "run", "events.jsonl");
  for (const dir of [callRoot, path.dirname(events), ...["inbox", "done", "outbox"].map(name => path.join(runtime, name))]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(events, ""); const request = Buffer.from("Synthetic rejected launch request.\n"), preparedAt = clock(1), sentAt = clock(2);
  const meta: Json = { schemaVersion: 1, taskId, callId, stageId, status: "sent", preparedAt, channel: "api", model: { id: relayModel }, modelRole: "author",
    requestShape: "full", releaseFingerprint: release, plan: { purpose: "main" }, history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: sentAt }] };
  await write(path.join(callRoot, "meta.json"), meta); await fs.writeFile(path.join(callRoot, "request.md"), request); await write(path.join(callRoot, "inputs.json"), { synthetic: true });
  const stateFile = path.join(taskRoot, "run", "state.json"), controlFile = path.join(taskRoot, "control.json");
  const engineState = { machine: { kind: "executing", activity: "model_call" }, position: { stageId, delivered: ["synthetic_accepted_stage"] }, openCall: { callId, stageId } };
  const controlValue = { modelId: relayModel, request: "none", auto: false, requestLimit: 80, costLimit: null, timeLimitMs: null,
    writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null, updatedAt: at() };
  await write(stateFile, engineState); await write(controlFile, controlValue);
  const deliveredDir = path.join(taskRoot, "stages", "01-synthetic_accepted_stage"); await fs.mkdir(deliveredDir, { recursive: true });
  const acceptedCallId = "call-00000000-0000-4000-8000-000000000099", acceptedRoot = path.join(taskRoot, "calls", acceptedCallId); await fs.mkdir(acceptedRoot);
  await fs.writeFile(path.join(acceptedRoot, "answer.txt"), "Synthetic already accepted answer; never regenerate.\n");
  await write(path.join(acceptedRoot, "meta.json"), { ...meta, callId: acceptedCallId, stageId: "synthetic_accepted_stage", status: "received", preparedAt: new Date(base - 1000).toISOString(),
    history: [{ status: "prepared", at: new Date(base - 1000).toISOString() }, { status: "sent", at: new Date(base - 1000).toISOString() }, { status: "received", at: preparedAt }] });
  await fs.writeFile(path.join(deliveredDir, "body.md"), "Synthetic accepted stage body; unchanged.\n");
  await fs.writeFile(path.join(deliveredDir, "research-note.md"), "Synthetic accepted note; unchanged.\n");
  await write(path.join(deliveredDir, "delivery.json"), { schemaVersion: 1, stageId: "synthetic_accepted_stage", stageNumber: 1, deliveredAt: preparedAt,
    callIds: [acceptedCallId], rawAnswerPaths: [`calls/${acceptedCallId}/answer.txt`], bodyPath: "stages/01-synthetic_accepted_stage/body.md",
    researchNote: { path: "stages/01-synthetic_accepted_stage/research-note.md" }, files: [] });
  const relayRequest = bytes({ id: "1", receivedAt: sentAt, relayModel, requestedModel: relayModel, request: { messages: [{ role: "user", content: request.toString("utf8") }] } });
  await fs.writeFile(path.join(runtime, "inbox", "req-1.json"), relayRequest);
  const relayOrigin = "http://127.0.0.1:9806";
  // This fixture has no sockets. The only fetch offered is a local synthetic GET response;
  // every model/control/service URL throws instead of reaching any network.
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assert.equal(url, relayOrigin + "/__status", "no API/model/control call is allowed by this synthetic fixture");
    return new Response(JSON.stringify({ mode: "human_in_the_loop", model: relayModel, runtimeRoot: runtime, retention: { enabled: false },
      pending: await fs.readdir(path.join(runtime, "inbox")), orphaned: [], served: 0, timeouts: 0 }), { status: 200 });
  });
  const runDir = path.join(root, "run"), config = await h.initRun(runDir, { relayRuntime: runtime, relayOrigin, relayModel, tasksRoot, authorChannel: channel.CODEX_CHANNEL,
    codexProfile: profileRef, stopGates: h.STOP_GATES, requireDeploymentChecks: false });
  await h.beginEpoch(runDir, { label: "Synthetic original coordinator" }); await h.intake(runDir, { epoch: 1 });
  clock(3); const claim = await h.claim(runDir, { epoch: 1, req: label }), state = path.join(runDir, "state", label), recordDir = path.join(state, "codex-launch");
  const reservation = await h.recordCodexLaunch(runDir, { epoch: 1, req: label, claimToken: claim.spawn.claimToken, recordDir }); assert.equal(reservation.startAllowed, true);
  clock(4); const launch = await syntheticLaunch(root, executable, claim.spawn.manifestFile, recordDir, "00000000-0000-4000-8000-000000000010",
    { claimToken: claim.spawn.claimToken, compaction: true, extraTool: options.extraTool, pin: profile.contextPin });
  clock(5); await assert.rejects(h.publish(runDir, { epoch: 1, req: label }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  return { root, instance, runDir, runtime, tasksRoot, taskRoot, state, stateFile, controlFile, engineState, controlValue, callRoot, events,
    meta, config, claim, reservation, recordDir, launch, profile, profileRef, relayRequest, clock, deliveredDir, relayOrigin };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function control(f: Fixture, action: "pause" | "resume" | "exit", minute: number, options: { auto?: boolean; nextCallId?: string; nextStageId?: string } = {}) {
  f.clock(minute);
  return h.recordOperatorControl(f.runDir, { kind: action, note: `Synthetic publicly recorded ${action}; no real API call.`, perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action, task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/${action}`,
      requestedAt: at(), engineEventLinesBefore: before, ...(action === "exit" ? { body: { exitId: "retry_after_check" } } : {}) };
    await intend(described);
    const event = { at: at(), class: "user_action", kind: action === "exit" ? "exit" : "user_control", stageId,
      ...(action === "exit" ? { exitId: "retry_after_check", cause: "call_outcome_unknown" } : { control: action }) }, line = JSON.stringify(event);
    await fs.appendFile(f.events, line + "\n");
    const auto = options.auto ?? false, nextCallId = options.nextCallId ?? successor, nextStageId = options.nextStageId ?? stageId;
    if (action === "pause") {
      await write(f.controlFile, { ...f.controlValue, request: "pause", auto });
      await write(f.stateFile, { ...f.engineState, machine: { kind: "waiting_user", reason: "user_paused" } });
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
      answer: { bytes: response.length, sha256: hash(response), auto, openCall, budget }, operatorEvents: [{ ref: `${taskId}#${before + 1}`, task: taskId,
        line: before + 1, kind: event.kind, at: event.at, stageId, ...(action === "exit" ? { exitId: "retry_after_check" } : { control: action }), lineSha256: hash(line) }] } };
  } });
}

async function endUnknown(f: Fixture) {
  f.clock(5.5);
  await h.recordOperatorControl(f.runDir, { kind: "auto_off", note: "Synthetic actual Auto off; original budgets retained.", perform: async (_run: Json, { intend }: Json) => {
    const before = (await fs.readFile(f.events, "utf8")).split("\n").filter(Boolean).length;
    const described = { action: "auto-off", task: taskId, req: label, method: "POST", path: `/api/v4/lightweight/tasks/${taskId}/auto`,
      body: { enabled: false }, requestedAt: at(), engineEventLinesBefore: before };
    await intend(described); await write(f.controlFile, { ...f.controlValue, auto: false });
    const budget = Object.fromEntries(["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"].map(k => [k, f.controlValue[k as keyof typeof f.controlValue]]));
    return { control: { ...described, respondedAt: at(), accepted: true, status: 200, operatorEvents: [], answer: { bytes: 5, sha256: "a".repeat(64),
      auto: false, openCall: { callId, stageId }, budget } } };
  } });
  await control(f, "pause", 6); const endedAt = f.clock(93);
  const unknown = { ...f.meta, status: "unknown", endedAt, outcomeDetail: "Synthetic exact configured timeout elapsed; no answer received.",
    history: [...f.meta.history, { status: "unknown", at: endedAt }] };
  await write(path.join(f.callRoot, "meta.json"), unknown);
  await write(f.stateFile, { ...f.engineState, machine: { kind: "technical_pause", cause: "call_outcome_unknown", exits: ["retry_after_check"] } });
  const archiveFile = path.join(f.runtime, "done", "req-1-aborted.json");
  await fs.rename(path.join(f.runtime, "inbox", "req-1.json"), archiveFile);
  const timerFile = path.join(f.taskRoot, "service", "timers", `${callId}.json`); await fs.mkdir(path.dirname(timerFile), { recursive: true });
  const startedAt = f.meta.history[1].at, timeoutMs = 90 * 60_000;
  const timer = { schemaVersion: 1, callId, startedAt, deadlineAt: new Date(Date.parse(startedAt) + timeoutMs).toISOString(), timeoutMs, extensions: [], endedAt, ended: "deadline" };
  await write(timerFile, timer);
  return { unknown, archiveFile, timerFile, timer };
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
  const ended = await endUnknown(f), preRetry: Json = {};
  for (const [key, source] of [["metaRef", path.join(f.callRoot, "meta.json")], ["stateRef", f.stateFile], ["controlRef", f.controlFile]]) {
    const file = path.join(f.root, `pre-retry-${key}.json`); await fs.writeFile(file, await fs.readFile(source)); preRetry[key] = await ref(file);
  }
  const relayFile = path.join(f.root, "neutral-relay-receipt.json");
  await write(relayFile, { schemaVersion: protocol.RELAY_SCHEMA, source: "original-loopback-get", method: "GET", url: f.relayOrigin + "/__status", status: 200,
    observedAt: f.clock(94), body: { model: relayModel, runtimeRoot: f.runtime, retention: { enabled: false }, pending: [], orphaned: [] } });
  const evidenceRefs = { failureRef: await ref(path.join(f.state, "codex.failure.json")), auditRef: await ref(path.join(f.recordDir, "audit.json")),
    nativeRef: await ref(path.join(f.state, "codex-author.jsonl")), preRetry, timerRef: await ref(ended.timerFile), relayStatusRef: await ref(relayFile) };
  const value: Json = { schemaVersion: protocol.AUTHORIZATION_SCHEMA, source: "direct-user", authorized: true, intent: "continue_same_task_after_rejected_compaction",
    verbatimUserReply: "Preserve the failed author and budgets; continue this same task with a separately accounted new call after explicit checked recovery.",
    authorizedAt: f.clock(95), recordedAt: at(), runRef: await ref(path.join(f.runDir, "run.json")), label, taskId, callId, evidenceRefs,
    preserveBudgets: true, resetQuotas: false, newScientificTask: false, strictAcceptance: false, oldAnswerNeverPublished: true, reuseRejectedAuthor: false, passedUnattended: false };
  options.mutate?.(value);
  const authorizationFile = path.join(f.root, "explicit-authorization.json"); await write(authorizationFile, value);
  return { authorizationFile, authorization: value, authorizationRef: await ref(authorizationFile), evidenceRefs, ...ended, relayFile };
}
const prepare = async (f: Fixture, authorizationRef: Json) => protocol.prepareRejectedCompactionContinuation(await h.loadRun(f.runDir), { label, authorizationRef });
const replay = async (f: Fixture) => protocol.replayRejectedCompactionContinuation(await h.loadRun(f.runDir), label);
const register = async (f: Fixture, authorizationRef: Json) => h.recordRejectedCompactionContinuation(f.runDir, { epoch: 1, req: label, authorizationRef });

async function successorIntake(f: Fixture) {
  f.clock(99); const root = path.join(f.taskRoot, "calls", successor), meta = await read(path.join(root, "meta.json"));
  const request = "Synthetic unique same-stage successor request; original rejected answer is not reused.\n";
  await write(path.join(root, "meta.json"), { ...meta, status: "sent", history: [...meta.history, { status: "sent", at: at() }] });
  await fs.writeFile(path.join(root, "request.md"), request); await write(path.join(root, "inputs.json"), { syntheticSuccessor: true });
  await write(path.join(f.runtime, "inbox", "req-2.json"), { id: "2", receivedAt: at(), relayModel, requestedModel: relayModel,
    request: { messages: [{ role: "user", content: request }] } });
  f.clock(100); const result = await h.intake(f.runDir, { epoch: 1 }); assert.equal(result.queued[0].label, "req-0002"); return result;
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

test("Rejected compaction: retained rejection independently forces noFindings false", () => {
  const clean = { perRequest: [], rejectedLaunches: [] };
  assert.equal(adapter.codexFinalConditions(clean).noFindings, true);
  assert.equal(adapter.codexFinalConditions({ ...clean, rejectedLaunches: [{ label, rejected: true, findings: [] }] }).noFindings, false);
  assert.equal(adapter.codexFinalConditions({ ...clean, rejectedLaunches: null }).noFindings, false);
});

test("Rejected compaction: exact failure is retained and only separately controlled fresh same-stage intake unlocks continuation", async t => {
  const f = await fixture(t), pins = await pinsOf(f), a = await authority(f);
  const initial = await h.status(f.runDir); assert.equal(initial.stopGates.contamination.stopped, true);
  const prepared = await prepare(f, a.authorizationRef);
  assert.equal(prepared.qualified, true); assert.equal(prepared.eligibleContinuationOnly, false); assert.equal(prepared.authorMutationAuthorized, false);
  assert.equal(prepared.record.strictAcceptance, false); assert.equal(prepared.record.proof.normalExitCleanupConfirmed, true);
  assert.equal(prepared.record.proof.deliveredPrefix.stages[0], "synthetic_accepted_stage");
  const registered = await register(f, a.authorizationRef); assert.equal(registered.registered, true); assert.equal(registered.passedUnattended, false);
  assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "closed");
  let checkpoint = await replay(f); assert.equal(checkpoint.qualified, true, JSON.stringify(checkpoint.problems)); assert.equal(checkpoint.eligibleContinuationOnly, false);
  assert.equal(checkpoint.continuationPending, "public_resume");
  await assert.rejects(h.claim(f.runDir, { epoch: 1, req: label })); await assert.rejects(h.publish(f.runDir, { epoch: 1, req: label }));
  await control(f, "resume", 97); checkpoint = await replay(f); assert.equal(checkpoint.continuationPending, "checked_exit");
  await control(f, "exit", 98); checkpoint = await replay(f); assert.equal(checkpoint.continuationPending, "successor_intake");
  assert.equal(checkpoint.eligibleContinuationOnly, false); await successorIntake(f);
  checkpoint = await replay(f); assert.equal(checkpoint.qualified, true, JSON.stringify(checkpoint.problems)); assert.equal(checkpoint.eligibleContinuationOnly, true);
  assert.equal(checkpoint.passedUnattended, false); assert.equal(checkpoint.authorMutationAuthorized, false); assert.equal(checkpoint.strictAcceptance, false);
  assert.equal(checkpoint.record.accounting.originalUnansweredRequestStillCharged, true); assert.equal(checkpoint.record.budget.resetQuotas, false);
  assert.equal(checkpoint.record.budget.runRotation, f.config.rotation); assert.equal(checkpoint.record.budget.engine.requestLimit, 80);
  const next = await h.next(f.runDir); assert.equal(next.stopGates.stopped, false);
  assert.equal(next.stopGates.historicalContamination.stopped, true); assert.equal(next.stopGates.historicalAcceptanceLoss.stopped, true);
  const newClaim = await h.claim(f.runDir, { epoch: 1, req: "req-0002" }); assert.equal(newClaim.claimed, true);
  assert.notEqual(newClaim.spawn.claimToken, f.claim.spawn.claimToken); assert.notEqual(newClaim.spawn.manifestFile, f.claim.spawn.manifestFile);
  const newRecordDir = path.join(f.runDir, "state", "req-0002", "codex-launch");
  const newReservation = await h.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0002", claimToken: newClaim.spawn.claimToken, recordDir: newRecordDir });
  assert.equal(newReservation.startAllowed, true); assert.notEqual(newReservation.claimToken, f.reservation.claimToken);
  assert.notEqual(newReservation.recordDir, f.reservation.recordDir);
  const final = await h.auditFinal(f.runDir, { write: false }); assert.equal(final.passed, false); assert.equal(final.passedExceptClosed, false);
  assert.equal(final.conditions.noFindings, false); assert.equal(final.rejectedLaunches[0].label, label); assert.equal(final.rejectedLaunches[0].rejected, true);
  await assertPins(f, pins); const run = await h.loadRun(f.runDir);
  assert.equal(run.requests.size, 2); assert.equal(run.requests.get(label).claims, 1); assert.equal(run.requests.get("req-0002").claims, 1);
  const before = run.chain.length, again = await register(f, a.authorizationRef); assert.equal(again.alreadyRegistered, true);
  assert.equal((await h.loadRun(f.runDir)).chain.length, before); await assertPins(f, pins);
});

test("Rejected compaction: an additional disallowed tool has no recovery eligibility and registration writes no new state", async t => {
  const f = await fixture(t, { extraTool: true }), a = await authority(f), before = await runSnapshot(f);
  await assert.rejects(prepare(f, a.authorizationRef), { code: "REJECTED_COMPACTION_CONTINUATION_INVALID" });
  await assert.rejects(register(f, a.authorizationRef)); assert.deepEqual(await runSnapshot(f), before);
  assert.equal((await replay(f)).eligibleContinuationOnly, false); assert.equal((await h.status(f.runDir)).stopGates.contamination.stopped, true);
});

for (const variant of ["not_authorized", "reset_quotas", "new_task", "strict_acceptance", "reuse_author", "wrong_task", "authority_hash",
  "timer_not_ended", "timer_extended", "archive_wrong", "archive_duplicate", "baseline_sent", "receipt", "live_budget", "old_answer"] as const) {
  test(`Rejected compaction: ${variant} cannot register or write new canonical recovery/close/history`, async t => {
    const f = await fixture(t), a = await authority(f, { mutate: value => {
      if (variant === "not_authorized") value.authorized = false;
      if (variant === "reset_quotas") value.resetQuotas = true;
      if (variant === "new_task") value.newScientificTask = true;
      if (variant === "strict_acceptance") value.strictAcceptance = true;
      if (variant === "reuse_author") value.reuseRejectedAuthor = true;
      if (variant === "wrong_task") value.taskId = "lw-00000000-0000-4000-8000-000000000099";
    } });
    if (variant === "authority_hash") await fs.appendFile(a.authorizationFile, " ");
    if (variant === "timer_not_ended" || variant === "timer_extended") {
      const timer = await read(a.timerFile);
      if (variant === "timer_not_ended") { timer.ended = null; timer.endedAt = null; } else timer.extensions = [{ synthetic: true }];
      await write(a.timerFile, timer); a.authorization.evidenceRefs.timerRef = await ref(a.timerFile); await write(a.authorizationFile, a.authorization);
      a.authorizationRef = await ref(a.authorizationFile);
    }
    if (variant === "archive_wrong") await fs.writeFile(a.archiveFile, "Synthetic nonmatching archived request.\n");
    if (variant === "archive_duplicate") await fs.copyFile(a.archiveFile, path.join(f.runtime, "done", "req-1-timeout.json"));
    if (variant === "baseline_sent" || variant === "receipt") {
      const meta = await read(a.evidenceRefs.preRetry.metaRef.file);
      if (variant === "baseline_sent") meta.status = "sent"; else meta.receipt = { finishReason: "stop", bytes: 1, sha256: "b".repeat(64) };
      await write(a.evidenceRefs.preRetry.metaRef.file, meta); await write(path.join(f.callRoot, "meta.json"), meta);
      a.authorization.evidenceRefs.preRetry.metaRef = await ref(a.evidenceRefs.preRetry.metaRef.file); await write(a.authorizationFile, a.authorization);
      a.authorizationRef = await ref(a.authorizationFile);
    }
    if (variant === "live_budget") await write(f.controlFile, { ...await read(f.controlFile), requestLimit: 81 });
    if (variant === "old_answer") await fs.writeFile(path.join(f.callRoot, "answer.txt"), "Synthetic forbidden old answer.\n");
    const before = await runSnapshot(f);
    await assert.rejects(register(f, a.authorizationRef)); assert.deepEqual(await runSnapshot(f), before);
    for (const name of [protocol.RECORD_NAME, protocol.META_NAME, "closed.json"]) await assert.rejects(fs.access(path.join(f.state, name)), { code: "ENOENT" });
    assert.equal((await replay(f)).qualified, false); assert.equal((await h.loadRun(f.runDir)).requests.get(label).claims, 1);
  });
}

for (const partial of ["meta_only", "meta_and_record", "close_without_chain"] as const) {
  test(`Rejected compaction: exact ${partial} is completed append-only and repeated registration is idempotent`, async t => {
    const f = await fixture(t), a = await authority(f), p = await prepare(f, a.authorizationRef);
    const metaFile = path.join(f.state, protocol.META_NAME), recordFile = path.join(f.state, protocol.RECORD_NAME), closeFile = path.join(f.state, "closed.json");
    let retainedClose: Buffer | null = null;
    if (partial === "close_without_chain") {
      const before = await h.loadRun(f.runDir), target = path.join(f.runDir, "chain", `${String(before.chain.length + 2).padStart(6, "0")}.json`);
      const originalLink = fs.link.bind(fs); let interrupted = false;
      const mocked = t.mock.method(fs, "link", async (source: string, destination: string) => {
        if (!interrupted && path.resolve(destination) === path.resolve(target)) { interrupted = true; throw Object.assign(new Error("Synthetic interrupted close-chain write"), { code: "EIO" }); }
        return originalLink(source, destination);
      });
      try { await assert.rejects(register(f, a.authorizationRef)); } finally { mocked.mock.restore(); }
      assert.equal(interrupted, true); retainedClose = await fs.readFile(closeFile);
      assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "dispatched");
      assert.equal((await replay(f)).eligibleContinuationOnly, false);
    } else {
      await fs.writeFile(metaFile, p.registration.metaBytes);
      if (partial === "meta_and_record") await fs.writeFile(recordFile, p.registration.recordBytes);
    }
    const metaBefore = await fs.readFile(metaFile), recordBefore = await fs.readFile(recordFile).catch(() => null);
    await register(f, a.authorizationRef); assert.equal((await replay(f)).qualified, true); assert.equal((await replay(f)).eligibleContinuationOnly, false);
    assert.deepEqual(await fs.readFile(metaFile), metaBefore); if (recordBefore) assert.deepEqual(await fs.readFile(recordFile), recordBefore);
    if (retainedClose) assert.deepEqual(await fs.readFile(closeFile), retainedClose);
    const before = (await h.loadRun(f.runDir)).chain.length, again = await register(f, a.authorizationRef); assert.equal(again.alreadyRegistered, true);
    assert.equal((await h.loadRun(f.runDir)).chain.length, before); assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "closed");
  });
}

test("Rejected compaction: unrelated queued claimant cannot borrow the handoff allowance before successor audit", async t => {
  const f = await fixture(t), a = await authority(f); await register(f, a.authorizationRef);
  await control(f, "resume", 97); await control(f, "exit", 98); await successorIntake(f);
  const otherCallId = "call-00000000-0000-4000-8000-000000000003", root = path.join(f.taskRoot, "calls", otherCallId); await fs.mkdir(root);
  const preparedAt = f.clock(101), request = "Synthetic unrelated queued stage; never an implicit recovery author.\n";
  await write(path.join(root, "meta.json"), { ...f.meta, callId: otherCallId, stageId: "computation_review", preparedAt, status: "sent",
    history: [{ status: "prepared", at: preparedAt }, { status: "sent", at: preparedAt }] });
  await fs.writeFile(path.join(root, "request.md"), request); await write(path.join(root, "inputs.json"), { syntheticUnrelated: true });
  await write(path.join(f.runtime, "inbox", "req-3.json"), { id: "3", relayModel, requestedModel: relayModel, receivedAt: at(), request: { messages: [{ role: "user", content: request }] } });
  f.clock(102); await h.intake(f.runDir, { epoch: 1 }); const before = await runSnapshot(f);
  await assert.rejects(h.claim(f.runDir, { epoch: 1, req: "req-0003" }), { code: "CODEX_REJECTED_COMPACTION_CONTINUATION_SCOPE" });
  assert.deepEqual(await runSnapshot(f), before); assert.equal((await h.loadRun(f.runDir)).requests.get("req-0003").claims, 0);
  assert.equal((await h.claim(f.runDir, { epoch: 1, req: "req-0002" })).claimed, true);
});

for (const variant of ["resume_auto_on", "wrong_successor_stage", "accepted_stage_changed"] as const) {
  test(`Rejected compaction: ${variant} invalidates replay instead of opening an author gate`, async t => {
    const f = await fixture(t), a = await authority(f); await register(f, a.authorizationRef);
    if (variant === "accepted_stage_changed") await fs.appendFile(path.join(f.deliveredDir, "body.md"), "Synthetic drift after recovery registration.\n");
    else {
      await control(f, "resume", 97, { auto: variant === "resume_auto_on" });
      if (variant === "wrong_successor_stage") await control(f, "exit", 98, { nextStageId: "computation_review" });
    }
    const result = await replay(f); assert.equal(result.eligibleContinuationOnly, false); assert.equal(result.qualified, false);
    assert.equal((await h.status(f.runDir)).stopGates.stopped, true);
  });
}

for (const cutpoint of ["initial_read", "final_refence"] as const) {
  test(`Rejected compaction: ${cutpoint} parent replacement with identical leaf bytes/inodes fails the proof window without writes`, async t => {
    const f = await fixture(t), a = await authority(f), parent = path.join(f.root, "external-proof"), retired = path.join(f.root, "retired-external-proof");
    await fs.mkdir(parent);
    for (const item of Object.values(a.authorization.evidenceRefs.preRetry) as Json[]) {
      const destination = path.join(parent, path.basename(item.file)); await fs.rename(item.file, destination);
      Object.assign(item, await ref(destination));
    }
    await write(a.authorizationFile, a.authorization); a.authorizationRef = await ref(a.authorizationFile);
    assert.equal((await prepare(f, a.authorizationRef)).qualified, true, "unmodified synthetic authority must qualify before the race");
    const leaves = Object.values(a.authorization.evidenceRefs.preRetry) as Json[], originalLstat = fs.lstat.bind(fs), originalOpen = fs.open.bind(fs);
    const faces = new Map(await Promise.all(leaves.map(async item => [path.resolve(item.file), await originalLstat(item.file, { bigint: true })] as const)));
    const parentBefore = await originalLstat(parent, { bigint: true }), before = await runSnapshot(f);
    const trigger = path.resolve(a.authorization.evidenceRefs.preRetry.controlRef.file), requiredReads = cutpoint === "initial_read" ? 1 : 2;
    let reads = 0, replaced = false;
    // A rename can alter ctime on Windows. Model that irrelevant leaf-only signal
    // as unchanged so rejection must come from the replaced ancestor, not a hash,
    // inode or timestamp difference of the original leaf objects moved back below.
    const stableLeafFace = (file: string, stat: Json) => {
      const old = faces.get(path.resolve(file));
      return replaced && old ? Object.assign(Object.create(Object.getPrototypeOf(stat)), stat,
        { ctimeNs: old.ctimeNs, ctimeMs: old.ctimeMs, ctime: old.ctime }) : stat;
    };
    const lstatMock = t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) =>
      stableLeafFace(String(args[0]), await originalLstat(...args)));
    const openMock = t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const handle = await originalOpen(...args), file = path.resolve(String(args[0]));
      if (faces.has(file)) {
        const originalStat = handle.stat.bind(handle), originalClose = handle.close.bind(handle);
        t.mock.method(handle, "stat", async (...statArgs: Parameters<typeof handle.stat>) => stableLeafFace(file, await originalStat(...statArgs)));
        t.mock.method(handle, "close", async () => {
          await originalClose();
          if (file === trigger && ++reads === requiredReads) {
            await fs.rename(parent, retired); await fs.mkdir(parent);
            for (const leaf of leaves) await fs.rename(path.join(retired, path.basename(leaf.file)), leaf.file);
            replaced = true;
          }
        });
      }
      return handle;
    });
    try {
      await assert.rejects(register(f, a.authorizationRef), (error: Json) => {
        assert.equal(error.code, "REJECTED_COMPACTION_CONTINUATION_INVALID");
        assert.match(error.message, /ancestor identity|path identity\/canonicality/i); return true;
      });
    } finally { openMock.mock.restore(); lstatMock.mock.restore(); }
    assert.equal(replaced, true, "the intended synthetic race must actually happen");
    const parentAfter = await originalLstat(parent, { bigint: true }); assert.notEqual(parentAfter.ino, parentBefore.ino);
    for (const leaf of leaves) {
      assert.deepEqual(await ref(leaf.file), leaf); const actual = await originalLstat(leaf.file, { bigint: true }), old = faces.get(path.resolve(leaf.file))!;
      assert.equal(actual.dev, old.dev); assert.equal(actual.ino, old.ino, "original leaf objects, not replacement copies, must survive");
    }
    assert.deepEqual(await runSnapshot(f), before); assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "dispatched");
    for (const name of [protocol.RECORD_NAME, protocol.META_NAME, "closed.json"]) await assert.rejects(fs.access(path.join(f.state, name)), { code: "ENOENT" });
  });
}

test("Rejected compaction CLI: unknown/duplicate options and mismatching immutable refs fail before any canonical write", async t => {
  const f = await fixture(t), a = await authority(f), before = await runSnapshot(f), referenceFile = path.join(f.root, "authorization-ref.json");
  const args = (file = referenceFile) => ["record-rejected-compaction-continuation", "--run", f.runDir, "--epoch", "1", "--req", label, "--authorization-ref", file];
  // Missing reference files prove bad options are rejected before even reading the
  // reference config, not just before recovery registration happens to fail.
  const missing = path.join(f.root, "never-written-authorization-ref.json");
  for (const extra of [["--unknown-option", "value"], ["--transcripts", "synthetic-transcript"], ["--stop-gates"], ["--authorization-ref", missing]]) {
    await assert.rejects(cli.main([...args(missing), ...extra]), { code: "INVALID_OPTION" });
    assert.deepEqual(await runSnapshot(f), before);
  }
  for (const reference of [{ ...a.authorizationRef, sha256: "0".repeat(64) }, { ...a.authorizationRef, bytes: a.authorizationRef.bytes + 1 },
    { ...a.authorizationRef, file: path.join(f.state, "codex.failure.json") }, { ...a.authorizationRef, extra: true }]) {
    await write(referenceFile, reference);
    await assert.rejects(cli.main(args()), { code: "REJECTED_COMPACTION_CONTINUATION_INVALID" });
    assert.deepEqual(await runSnapshot(f), before);
  }
  for (const name of [protocol.RECORD_NAME, protocol.META_NAME, "closed.json"]) await assert.rejects(fs.access(path.join(f.state, name)), { code: "ENOENT" });
  await write(referenceFile, a.authorizationRef); assert.equal((await cli.main(args())).registered, true, "the CLI must accept the valid exact immutable reference");
  assert.equal((await h.loadRun(f.runDir)).requests.get(label).state, "closed"); assert.equal((await replay(f)).passedUnattended, false);
});

test("Rejected compaction: both strict stop gates are mandatory before proof capture and no invalid caller writes", async t => {
  const f = await fixture(t), a = await authority(f), before = await runSnapshot(f);
  for (const stopGates of [undefined, { contamination: false, acceptanceLost: false }, { contamination: false, acceptanceLost: true }, { contamination: true, acceptanceLost: false }]) {
    const run = await h.loadRun(f.runDir); run.config = { ...run.config, stopGates };
    await assert.rejects(protocol.prepareRejectedCompactionContinuation(run, { label, authorizationRef: a.authorizationRef }),
      (error: Json) => { assert.equal(error.code, "REJECTED_COMPACTION_CONTINUATION_INVALID"); assert.match(error.message, /both strict stop gates/); return true; });
    assert.deepEqual(await runSnapshot(f), before);
  }
});

