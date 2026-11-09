// Entirely synthetic offline formal-channel fixtures: no model process, API, service,
// private native transcript, historic task, scientific record or account metadata.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const moduleOf = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const harness = await moduleOf("run.mjs"), adapter = await moduleOf("codexAuthor.mjs"), channel = await moduleOf("codexChannel.mjs");
const packet = await moduleOf("packet.mjs"), reader = await moduleOf("codexPacketRead.mjs");
const transport = await moduleOf("codexReadTransport.mjs"), capacity = await moduleOf("codexCapacity.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- synthetic JSON deliberately exercises varied plain ESM harness records
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const jsonl = (value: Json[]) => Buffer.from(value.map(item => JSON.stringify(item) + "\n").join(""));
const writeJson = (file: string, value: unknown) => fs.writeFile(file, bytes(value));
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));
const env = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>UTC</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const model = "synthetic-model-1", window = 258400, relayModel = "blind-relay/synthetic-codex-exec";
const syntheticBase = "Generic offline synthetic system instruction.";
const taskId = "lw-00000000-0000-4000-8000-000000000001", callId = "call-00000000-0000-4000-8000-000000000001";
type LaunchOptions = { root: string; recordDir: string; manifestFile: string; executable: string; thread: string; claimToken?: string;
  partial?: boolean; readerTransport?: string; baseInstructions?: Json; baseText?: string; pin?: Json; change?: (records: Json[]) => void };

async function syntheticLaunch(options: LaunchOptions) {
  const manifest = await readJson(options.manifestFile), read = await reader.packetReader(manifest);
  const protocol = options.readerTransport ?? transport.LEGACY_READ_PROTOCOL, prompt = channel.codexSpawnForTransport(protocol);
  const answer = "Synthetic unchanged final answer.\nNot a scientific quality finding.\n", now = new Date().toISOString();
  const records: Json[] = [
    { timestamp: now, type: "session_meta", payload: { id: options.thread, source: "exec", cwd: manifest.packetDir,
      cli_version: "synthetic-cli-1", base_instructions: { text: options.baseText ?? syntheticBase } } },
    { type: "turn_context", payload: { turn_id: "synthetic-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-turn", model_context_window: window } },
    message("developer", "Generic synthetic catalogue; no project instructions."), message("user", env(manifest.packetDir)), message("user", prompt),
  ];
  for (const [index, file_name] of ["INSTRUCTION.txt", "INDEX.txt", ...(options.partial ? [] : manifest.parts.map((part: Json) => part.file))].entries()) {
    const call_id = `synthetic-read-${index}`;
    if (protocol === transport.TEXT_READ_PROTOCOL) records.push(
      { type: "response_item", payload: { type: "custom_tool_call", name: "exec", status: "completed", call_id, input: transport.readBridgeCode(file_name, protocol) } },
      { type: "response_item", payload: { type: "custom_tool_call_output", call_id, output: [
        { type: "input_text", text: "Script completed\nWall time 0.01 seconds\nOutput:\n" },
        { type: "input_text", text: transport.serializeReadBody(await read({ file_name }), protocol) } ] } });
    else records.push({ type: "response_item", payload: { type: "function_call", name: reader.CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) } },
      { type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await read({ file_name })) }] }) } });
  }
  records.push(message("assistant", answer, "final_answer"), { type: "event_msg", payload: { type: "task_complete", turn_id: "synthetic-turn", last_agent_message: answer } });
  options.change?.(records);
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: options.thread },
    { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]);
  const stderr = Buffer.alloc(0), manifestBytes = await fs.readFile(options.manifestFile);
  await fs.mkdir(options.recordDir, { recursive: true });
  const baseInstructionsFile = options.baseInstructions ? path.join(options.recordDir, "base-instructions.txt") : null;
  if (baseInstructionsFile) await fs.writeFile(baseInstructionsFile, await fs.readFile(options.baseInstructions!.file));
  const readCost = protocol === transport.TEXT_READ_PROTOCOL ? capacity.inspectCodexReadCapacity({
    requestBytes: await fs.readFile(path.join(manifest.packetDir, "request.txt")), instruction: await channel.loadCodexInstruction(), protocol }) : null;
  if (readCost) await writeJson(path.join(options.recordDir, "capacity.json"), readCost);
  const nativeDirectory = path.join(options.root, "synthetic-sessions", "2026", "10", "04");
  await fs.mkdir(nativeDirectory, { recursive: true });
  const nativeFile = path.join(nativeDirectory, `rollout-synthetic-${options.thread}.jsonl`);
  await fs.writeFile(nativeFile, native);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable: options.executable, executableSha256: hash(await fs.readFile(options.executable)),
    modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile: options.manifestFile, readerFile: path.join(blindRoot, "codexPacketRead.mjs"), modelSelection, baseInstructionsFile }),
    ...(baseInstructionsFile ? { baseInstructions: { ...options.baseInstructions, file:baseInstructionsFile, source:options.baseInstructions } } : {}),
    cwd: manifest.packetDir, manifestSha256: hash(manifestBytes), promptSha256: hash(prompt), timeoutMs: 1000,
    ...(readCost ? { readerTransport: protocol, capacitySha256: hash(await fs.readFile(path.join(options.recordDir, "capacity.json"))) } : {}),
    ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  await writeJson(path.join(options.recordDir, "launch.json"), launch);
  const launchSha256 = hash(await fs.readFile(path.join(options.recordDir, "launch.json")));
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024, observedBytes: { stdout: stdout.length, stderr: 0 },
    capturedBytes: { stdout: stdout.length, stderr: 0 }, observedSha256: { stdout: hash(stdout), stderr: hash(stderr) },
    completedAt: now, launchSha256, stdoutSha256: hash(stdout), stderrSha256: hash(stderr), ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  await fs.writeFile(path.join(options.recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(options.recordDir, "stderr.txt"), stderr);
  await writeJson(path.join(options.recordDir, "completion.json"), completion);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest, expectedPrompt: prompt,
    requireAllParts: !options.partial, pin: options.pin ?? null, baseInstructions: options.baseInstructions ?? null });
  const auditFile = path.join(options.recordDir, "audit.json");
  await writeJson(auditFile, { ...audit, nativeTranscript: nativeFile, launchSha256, completion });
  return { audit, reference: { record: auditFile, sha256: hash(await fs.readFile(auditFile)) }, answer, nativeFile, records, launch, completion };
}

async function fixture(t: test.TestContext, options: { stopGates?: boolean; deployment?: boolean; readerTransport?: string; frozenBase?: boolean;
  baseText?: string; basePolicy?: string } = {}) {
  const root = await tempDirectory(t), executable = path.join(root, "synthetic-never-launched.exe");
  await fs.writeFile(executable, "Synthetic placeholder, not an executable.\n");
  const instruction = await channel.loadCodexInstruction(), qualification: Json[] = [];
  let contextPin: Json = {};
  for (let n = 1; n <= 3; n++) {
    const manifest = await packet.writePacket({ packetDir: path.join(root, `qualification-packet-${n}`), requestBytes: Buffer.from("Synthetic qualification request.\n"), instruction });
    const manifestFile = path.join(root, `qualification-manifest-${n}.json`); await writeJson(manifestFile, manifest);
    const result = await syntheticLaunch({ root, recordDir: path.join(root, `qualification-${n}`), manifestFile, executable,
      thread: `00000000-0000-4000-8000-00000000000${n}`, readerTransport: options.readerTransport, baseText: options.baseText });
    assert.equal(result.audit.passed, true, JSON.stringify(result.audit.findings)); contextPin = result.audit.context; qualification.push(result.reference);
  }
  const baseFile = path.join(root, "qualified-base-instructions.txt");
  const qualifiedBase = options.baseText ?? syntheticBase;
  if (options.frozenBase) await fs.writeFile(baseFile, qualifiedBase);
  const profile = { schemaVersion: "lightweight-codex-profile-v1", executable, sessionsRoot: path.join(root, "synthetic-sessions"), authorModel: model, contextPin,
    ...(options.frozenBase ? { baseInstructions: { policy:options.basePolicy ?? "codex-exact-qualified-base-instructions-v1", file:baseFile,
      bytes:Buffer.byteLength(qualifiedBase), sha256:hash(qualifiedBase) } } : {}),
    observedContextWindow: window, planningInputTokens: 210000, planningReserve: 48400, qualification,
    ...(options.readerTransport ? { readerTransport: options.readerTransport } : {}) };
  const profileFile = path.join(root, "profile.json"); await writeJson(profileFile, profile);
  const profileRef = { file: profileFile, sha256: hash(await fs.readFile(profileFile)) };
  const runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks"), engineCall = path.join(tasksRoot, taskId, "calls", callId);
  await fs.mkdir(path.join(runtime, "inbox"), { recursive: true }); await fs.mkdir(engineCall, { recursive: true });
  const request = "Synthetic formal engine request.\n";
  await fs.writeFile(path.join(engineCall, "request.md"), request);
  const meta = { stageId: "manuscript_draft", status: "sent", preparedAt: new Date().toISOString(), model: { id: relayModel }, channel: "api" };
  await writeJson(path.join(engineCall, "meta.json"), meta);
  await writeJson(path.join(runtime, "inbox", "req-1.json"), { id: "1", receivedAt: new Date().toISOString(), relayModel, requestedModel: relayModel,
    request: { messages: [{ role: "user", content: request }] } });
  const runDir = path.join(root, "run");
  const config = await harness.initRun(runDir, { relayRuntime: runtime, relayModel, tasksRoot, authorChannel: channel.CODEX_CHANNEL,
    codexProfile: profileRef, ...(options.stopGates ? { stopGates: harness.STOP_GATES } : {}), requireDeploymentChecks: options.deployment });
  await harness.beginEpoch(runDir, { label: "synthetic-coordinator" }); await harness.intake(runDir, { epoch: 1 });
  return { root, executable, profile, profileRef, runtime, tasksRoot, engineCall, runDir, config, meta, qualifiedBase };
}

async function author(f: Awaited<ReturnType<typeof fixture>>, options: { partial?: boolean; omitBaseInstructions?: boolean; change?: (records: Json[]) => void } = {}) {
  const claim = await harness.claim(f.runDir, { epoch: 1, req: "req-0001" }), recordDir = path.join(f.runDir, "state", "req-0001", "codex-launch");
  const reservation = await harness.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0001", claimToken: claim.spawn.claimToken, recordDir });
  assert.equal(reservation.startAllowed, true);
  const { omitBaseInstructions = false, ...launchOptions } = options;
  const launch = await syntheticLaunch({ root: f.root, recordDir, manifestFile: claim.spawn.manifestFile, executable: f.executable,
    thread: "00000000-0000-4000-8000-000000000010", claimToken: claim.spawn.claimToken, readerTransport: f.profile.readerTransport,
    baseText: f.qualifiedBase,
    ...(!omitBaseInstructions && f.profile.baseInstructions ? { baseInstructions:f.profile.baseInstructions } : {}),
    ...(f.profile.baseInstructions?.policy === channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY ? { pin:f.profile.contextPin } : {}),
    ...launchOptions });
  return { claim, recordDir, ...launch };
}

async function received(f: Awaited<ReturnType<typeof fixture>>, answer: string) {
  await fs.writeFile(path.join(f.engineCall, "answer.txt"), answer);
  await writeJson(path.join(f.engineCall, "meta.json"), { ...f.meta, status: "received", receipt: { finishReason: "stop" } });
}

test("Formal Codex: qualified immutable profile, single claim/launch, native copy, exact relay+engine answer and independent audits", async t => {
  const f = await fixture(t, { stopGates: true }), a = await author(f);
  assert.equal(f.config.authorChannel, channel.CODEX_CHANNEL); assert.equal(f.config.authorModel, model); assert.equal(Object.hasOwn(f.config, "authorAgentType"), false);
  assert.equal(f.config.codexModelSelectionPolicy, "codex-explicit-model-selection-v1");
  assert.equal(Object.hasOwn(a.claim.spawn, "subagent_type"), false);
  const published = await harness.publish(f.runDir, { epoch: 1, req: "req-0001", codexRecordDir: a.recordDir });
  assert.equal(published.published, true); assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
  await received(f, a.answer);
  const audited = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audited.schemaVersion, adapter.CODEX_AUDIT_SCHEMA); assert.equal(audited.verdict.clean, true, JSON.stringify(audited.findings));
  assert.equal(audited.auditRulesVersion, "codex-formal-v2");
  const final = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(final.schemaVersion, adapter.CODEX_AUDIT_FINAL_SCHEMA); assert.equal(final.passed, true, JSON.stringify(final));
  assert.deepEqual(final.conditions, adapter.codexAuditFinalConditions(final)); assert.equal(final.engineCalls.matched, true);
  assert.equal(Object.hasOwn(final, "claudeCodeVersions"), false); assert.equal(Object.hasOwn(final, "workflowDispatch"), false);
  const chain = (await harness.loadRun(f.runDir)).chain, publication = chain.find((record: Json) => record.to === "published");
  for (const file of ["codex-author.jsonl", "codex-launch/launch.json", "codex-launch/completion.json", "codex-launch/stdout.jsonl", "codex-launch/stderr.txt", "codex-launch/audit.json"])
    assert.match(publication.evidence[`state/req-0001/${file}`], /^[0-9a-f]{64}$/);
  assert.equal((await harness.publish(f.runDir, { epoch: 1, req: "req-0001" })).alreadyPublished, true);
});

test("Formal Codex: explicit frozen base replays only its original three qualifications and chains the new owned copy", async t => {
  const f = await fixture(t, { frozenBase:true }), profile = await adapter.loadCodexProfile(f.profileRef);
  assert.deepEqual(profile.baseInstructions, f.profile.baseInstructions);
  for (const reference of f.profile.qualification) {
    assert.equal(hash(await fs.readFile(reference.record)), reference.sha256);
    const original = await readJson(path.join(path.dirname(reference.record), "launch.json"));
    assert.equal(Object.hasOwn(original, "baseInstructions"), false);
    assert.equal(original.args.some((arg: string) => arg.startsWith("model_instructions_file=")), false);
  }
  const a = await author(f);
  assert.ok(a.launch.baseInstructions);
  assert.deepEqual(a.launch.baseInstructions.source, profile.baseInstructions);
  assert.ok((await fs.readFile(path.join(a.recordDir, "base-instructions.txt"))).equals(Buffer.from(syntheticBase)));
  assert.equal(a.launch.args.filter((arg: string) => arg.startsWith("model_instructions_file=")).length, 1);
  await harness.publish(f.runDir, { epoch:1, req:"req-0001" });
  await received(f, a.answer);
  assert.equal((await harness.audit(f.runDir, { epoch:1, req:"req-0001" })).verdict.clean, true);
  const publication = (await harness.loadRun(f.runDir)).chain.find((item: Json) => item.to === "published");
  assert.equal(publication.evidence["state/req-0001/codex-launch/base-instructions.txt"], hash(syntheticBase));
  assert.equal((await harness.auditFinal(f.runDir, { write:false })).passed, true);
});

test("Formal Codex: terminal-empty-line policy replays the actual producer proof, retains raw fingerprints and preserves strict historical probes", async t => {
  for (const baseText of [syntheticBase + "\n\n", "A different neutral source with unicode α.\r\n\r\n"]) await t.test(baseText.endsWith("\r\n") ? "CRLF" : "LF", async t => {
    const f = await fixture(t, { frozenBase:true, baseText, basePolicy:channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY });
    const profile = await adapter.loadCodexProfile(f.profileRef);
    for (const reference of f.profile.qualification) {
      const historical = await readJson(reference.record);
      assert.equal(Object.hasOwn(historical, "contextCompatibility"), false);
      assert.equal(hash(await fs.readFile(reference.record)), reference.sha256);
    }
    const a = await author(f, { change:records => { records[0].payload.base_instructions.text = baseText.replace(/(?:\r?\n)+$/, ""); } });
    assert.equal(a.audit.passed, true, JSON.stringify(a.audit.findings));
    assert.notDeepEqual(a.audit.context.base, profile.contextPin.base);
    assert.deepEqual(a.audit.context.base, { bytes:Buffer.byteLength(baseText.replace(/(?:\r?\n)+$/, "")), sha256:hash(baseText.replace(/(?:\r?\n)+$/, "")) });
    assert.equal(a.audit.contextCompatibility.compatible, true);
    assert.equal(a.audit.contextCompatibility.nonBaseExact, true);
    assert.deepEqual(a.audit.contextCompatibility.expectedRawBase, profile.contextPin.base);
    const replay = await adapter.replayCodexQualification(a.reference, profile.contextPin, window, { qualifiedProfile:profile });
    assert.equal(replay.passed, true);
    assert.deepEqual(replay.contextCompatibility, a.audit.contextCompatibility);
    await harness.publish(f.runDir, { epoch:1, req:"req-0001" }); await received(f, a.answer);
    assert.equal((await harness.audit(f.runDir, { epoch:1, req:"req-0001" })).verdict.clean, true);
    assert.equal((await harness.auditFinal(f.runDir, { write:false })).passed, true);
    assert.ok((await fs.readFile(path.join(a.recordDir, "base-instructions.txt"))).equals(Buffer.from(baseText)));
    for (const reference of f.profile.qualification) assert.equal(hash(await fs.readFile(reference.record)), reference.sha256);
  });
});

test("Formal Codex: terminal-empty-line policy never normalizes content, spaces, pollution, developer/world, model or scientific input", async t => {
  const baseText = syntheticBase + "\n\n";
  const cases: { name:string; change:(records:Json[]) => void }[] = [
    { name:"base content", change:records => { records[0].payload.base_instructions.text = "Different neutral instructions."; } },
    { name:"terminal space", change:records => { records[0].payload.base_instructions.text = syntheticBase + " "; } },
    { name:"terminal bare CR", change:records => { records[0].payload.base_instructions.text = syntheticBase + "\r"; } },
    { name:"leading empty line", change:records => { records[0].payload.base_instructions.text = "\n" + syntheticBase; } },
    { name:"project memory", change:records => { records[0].payload.base_instructions.text = syntheticBase + " MEMORY_SUMMARY"; } },
    { name:"developer newline", change:records => { records.find(row => row.payload?.role === "developer")!.payload.content[0].text += "\n"; } },
    { name:"model identity", change:records => { records.find(row => row.type === "turn_context")!.payload.model = "different-model"; } },
    { name:"scientific input newline", change:records => { records.find(row => row.payload?.role === "user" && row.payload.content[0].text === channel.CODEX_SPAWN)!.payload.content[0].text += "\n"; } },
    { name:"world identity", change:records => {
      const cwd = records[0].payload.cwd;
      records.splice(1, 0, { type:"world_state", payload:{ full:true, state:{ agents_md:{}, managed_developer_instructions:{}, persistent_mode:{},
        apps_instructions:false, plugins_instructions:false, context_window_guidance:"", model,
        environments:{ environments:{ local:{ cwd, status:"available", shell:"powershell" } }, current_date:"2026-10-04", timezone:"UTC", filesystem:{} } } } });
    } },
  ];
  for (const entry of cases) await t.test(entry.name, async t => {
    const f = await fixture(t, { frozenBase:true, baseText, basePolicy:channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY });
    const a = await author(f, { change:entry.change });
    assert.equal(a.audit.passed, false);
    await assert.rejects(adapter.replayCodexQualification(a.reference, f.profile.contextPin, window, { qualifiedProfile:f.profile }));
    await assert.rejects(harness.publish(f.runDir, { epoch:1, req:"req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  });
});

test("Formal Codex: missing, altered or extra compatibility proof cannot authorize qualification or publication", async t => {
  for (const changed of ["missing", "canonical", "nonBase", "extra"]) await t.test(changed, async t => {
    const f = await fixture(t, { frozenBase:true, baseText:syntheticBase + "\n\n", basePolicy:channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY });
    const a = await author(f, { change:records => { records[0].payload.base_instructions.text = syntheticBase; } });
    assert.equal(a.audit.passed, true);
    const stored = await readJson(a.reference.record);
    if (changed === "missing") delete stored.contextCompatibility;
    if (changed === "canonical") stored.contextCompatibility.expectedCanonicalBase.sha256 = "f".repeat(64);
    if (changed === "nonBase") stored.contextCompatibility.nonBaseExact = false;
    if (changed === "extra") stored.contextCompatibility.extra = true;
    await writeJson(a.reference.record, stored);
    const ref = { ...a.reference, sha256:hash(await fs.readFile(a.reference.record)) };
    await assert.rejects(adapter.replayCodexQualification(ref, f.profile.contextPin, window, { qualifiedProfile:f.profile }), { code:"CODEX_CONTEXT_COMPATIBILITY_UNBOUND" });
    await assert.rejects(harness.publish(f.runDir, { epoch:1, req:"req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  });
});

test("Formal Codex: v1 remains strict and old audit records cannot be upgraded by fabricated compatibility metadata", async t => {
  const f = await fixture(t, { frozenBase:true, baseText:syntheticBase + "\n\n" });
  const a = await author(f, { change:records => { records[0].payload.base_instructions.text = syntheticBase; } });
  assert.equal(Object.hasOwn(a.audit, "contextCompatibility"), false);
  await assert.rejects(adapter.replayCodexQualification(a.reference, f.profile.contextPin, window, { qualifiedProfile:f.profile }), { code:"CODEX_QUALIFICATION_INVALID" });
  await assert.rejects(harness.publish(f.runDir, { epoch:1, req:"req-0001" }));
  const historical = f.profile.qualification[0], stored = await readJson(historical.record);
  stored.contextCompatibility = { policy:channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY, compatible:true, nonBaseExact:true };
  await writeJson(historical.record, stored);
  // The historical reference is deliberately repinned only in this synthetic
  // negative fixture. Even then, an old launch cannot acquire new semantics.
  f.profile.qualification[0] = { ...historical, sha256:hash(await fs.readFile(historical.record)) };
  await writeJson(f.profileRef.file, f.profile);
  await assert.rejects(adapter.loadCodexProfile({ ...f.profileRef, sha256:hash(await fs.readFile(f.profileRef.file)) }), { code:"CODEX_CONTEXT_COMPATIBILITY_UNBOUND" });
});

test("Formal Codex: historical replay cannot excuse a new arbitrary launch missing its frozen-base envelope", async t => {
  const f = await fixture(t, { frozenBase:true }), a = await author(f, { omitBaseInstructions:true });
  const profile = await adapter.loadCodexProfile(f.profileRef);
  await assert.rejects(adapter.replayCodexQualification(a.reference, profile.contextPin, window,
    { qualifiedProfile:profile, historicalReplay:true }), { code:"CODEX_BASE_INSTRUCTIONS_MISSING" });
  await assert.rejects(harness.publish(f.runDir, { epoch:1, req:"req-0001" }));
  assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
});

test("Formal Codex: optional profile base refuses null, unknown fields/policy and every mismatch without rewriting old probes", async t => {
  const f = await fixture(t, { frozenBase:true }), ref = f.profile.baseInstructions!;
  for (const baseInstructions of [null, { ...ref, policy:"unknown" }, { ...ref, extra:true },
    { ...ref, bytes:ref.bytes + 1 }, { ...ref, sha256:"0".repeat(64) }, { ...ref, file:"relative.txt" }]) {
    await writeJson(f.profileRef.file, { ...f.profile, baseInstructions });
    await assert.rejects(adapter.loadCodexProfile({ ...f.profileRef, sha256:hash(await fs.readFile(f.profileRef.file)) }),
      { code:"CODEX_BASE_INSTRUCTIONS_INVALID" });
  }
  for (const reference of f.profile.qualification) assert.equal(hash(await fs.readFile(reference.record)), reference.sha256);
});

test("Formal Codex: source/copy mutation and extra argv stay rejected before any answer publication", async t => {
  for (const changed of ["source", "copy", "argv"]) await t.test(changed, async t => {
    const f = await fixture(t, { frozenBase:true }), a = await author(f);
    if (changed === "source") await fs.appendFile(f.profile.baseInstructions!.file, "changed");
    if (changed === "copy") await fs.appendFile(path.join(a.recordDir, "base-instructions.txt"), "changed");
    if (changed === "argv") {
      const launch = await readJson(path.join(a.recordDir, "launch.json"));
      launch.args.splice(-1, 0, "-c", 'model_instructions_file="other.txt"');
      await writeJson(path.join(a.recordDir, "launch.json"), launch);
    }
    await assert.rejects(harness.publish(f.runDir, { epoch:1, req:"req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  });
});

test("Formal Codex: opt-in text transport needs three matching qualifications and binds its exact read costs and unchanged answer", async t => {
  const f = await fixture(t, { stopGates: true, readerTransport: transport.TEXT_READ_PROTOCOL }), a = await author(f);
  assert.equal(a.claim.spawn.prompt, channel.CODEX_TEXT_SPAWN);
  assert.equal(f.config.instruction.spawnSha256, hash(channel.CODEX_TEXT_SPAWN));
  assert.equal(a.audit.auditRulesVersion, "codex-channel-v3");
  assert.equal(a.audit.reads.allParts, true);
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
  await received(f, a.answer); await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  const chain = (await harness.loadRun(f.runDir)).chain;
  assert.match(chain.find((record: Json) => record.to === "published").evidence["state/req-0001/codex-launch/capacity.json"], /^[0-9a-f]{64}$/);
  assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, true);
});

test("Formal Codex: legacy qualifications cannot be relabeled as text transport and neither protocol permits compaction", async t => {
  const f = await fixture(t);
  await writeJson(f.profileRef.file, { ...f.profile, readerTransport: transport.TEXT_READ_PROTOCOL });
  await assert.rejects(adapter.loadCodexProfile({ ...f.profileRef, sha256: hash(await fs.readFile(f.profileRef.file)) }), { code: "CODEX_PROFILE_INVALID" });
  const current = await fixture(t, { stopGates: true, readerTransport: transport.TEXT_READ_PROTOCOL });
  await author(current, { change: records => records.splice(3, 0, { type: "compacted", payload: { message: "Synthetic compacted state, not science." } }) });
  await assert.rejects(harness.publish(current.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  assert.equal((await harness.status(current.runDir)).stopGates.contamination.stopped, true);
  assert.equal(await fs.stat(path.join(current.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
});

test("Formal Codex: altered or absent new transport read-cost evidence is refused without provider publication", async t => {
  for (const missing of [false, true]) await t.test(String(missing), async t => {
    const f = await fixture(t, { readerTransport: transport.TEXT_READ_PROTOCOL }), a = await author(f);
    const file = path.join(a.recordDir, "capacity.json");
    if (missing) await fs.unlink(file); else await fs.appendFile(file, " ");
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  });
});

test("Formal Codex: text qualification rejects a redirected packet root before reading poison for capacity or writing an answer", async t => {
  const f = await fixture(t, { readerTransport: transport.TEXT_READ_PROTOCOL });
  const qualification = f.profile.qualification[0], packetRoot = path.join(f.root, "qualification-packet-1");
  const retainedRoot = path.join(f.root, "retained-neutral-packet"), poisonRoot = path.join(f.root, "poison-neutral-packet");
  const capacityFile = path.join(path.dirname(qualification.record), "capacity.json");
  const capacityBefore = await fs.readFile(capacityFile), auditBefore = await fs.readFile(qualification.record);
  const poison = Buffer.from([0xff, 0x0a]);
  await fs.mkdir(poisonRoot);
  await fs.writeFile(path.join(poisonRoot, "request.txt"), poison);
  await fs.writeFile(path.join(poisonRoot, "INSTRUCTION.txt"), await fs.readFile(path.join(packetRoot, "INSTRUCTION.txt")));
  await fs.rename(packetRoot, retainedRoot);
  await fs.symlink(poisonRoot, packetRoot, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(adapter.replayCodexQualification(qualification, f.profile.contextPin, f.profile.observedContextWindow),
      { code: "CODEX_PACKET_LINK" }, "the root must be rejected before the redirected invalid UTF-8 can reach capacity inspection");
    assert.ok((await fs.readFile(capacityFile)).equals(capacityBefore));
    assert.ok((await fs.readFile(qualification.record)).equals(auditBefore));
    assert.ok((await fs.readFile(path.join(poisonRoot, "request.txt"))).equals(poison));
    assert.deepEqual((await fs.readdir(poisonRoot)).sort(), ["INSTRUCTION.txt", "request.txt"]);
    for (const file of [path.join(f.runtime, "outbox", "resp-1.txt"), path.join(f.runDir, "state", "req-0001", "answer.txt"),
      path.join(f.runDir, "state", "req-0001", "extraction.json")]) assert.equal(await fs.stat(file).then(() => true, () => false), false);
  } finally {
    await fs.unlink(packetRoot).catch(() => fs.rmdir(packetRoot));
    await fs.rename(retainedRoot, packetRoot);
  }
});

test("Formal Codex: no whole read is disclosed as a channel difference, without fabricating full coverage or an extra scientific gate", async t => {
  const f = await fixture(t), a = await author(f, { partial: true });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  const result = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([result.verdict.clean, result.coverage.complete, result.coverage.evidenceOfWholeReading], [true, false, false]);
  assert.ok(result.channelDifferences.some((item: Json) => item.kind === "incomplete_reading"));
  const final = await harness.auditFinal(f.runDir, { write: false }); assert.equal(final.passed, true); assert.deepEqual(final.channelDifferences.incompleteReading, ["req-0001"]);
});

test("Formal Codex: launch reservation binds token/path once and never permits duplicate spawn or unsupported author recovery", async t => {
  const f = await fixture(t), a = await author(f);
  const retry = await harness.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0001", claimToken: a.claim.spawn.claimToken, recordDir: a.recordDir });
  assert.deepEqual([retry.startAllowed, retry.alreadyReserved], [false, true]);
  for (const options of [{ claimToken: "wrong-token", recordDir: a.recordDir }, { claimToken: a.claim.spawn.claimToken, recordDir: f.root }])
    await assert.rejects(harness.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0001", ...options }), { code: "CODEX_LAUNCH_UNBOUND" });
  await assert.rejects(harness.redispatch(f.runDir, { epoch: 1, req: "req-0001", reason: "synthetic" }), { code: "CODEX_RECOVERY_UNSUPPORTED" });
  await assert.rejects(harness.abandonAuthor(f.runDir, { epoch: 1, req: "req-0001", transcript: a.nativeFile, reason: "synthetic" }), { code: "CODEX_RECOVERY_UNSUPPORTED" });
  await assert.rejects(harness.closeRequest(f.runDir, { epoch: 1, req: "req-0001", reason: "synthetic" }), { code: "CODEX_RECOVERY_UNSUPPORTED" });
  await assert.rejects(harness.currentClaudeCode(await harness.loadRun(f.runDir)), { code: "CODEX_LEGACY_CHECK_UNSUPPORTED" });
  await assert.rejects(harness.verifyAuthorSelftest(f.runDir, { selftest: f.root }), { code: "CODEX_LEGACY_CHECK_UNSUPPORTED" });
  await assert.rejects(harness.verifyProbes(f.runDir, { promptFile: f.root }), { code: "CODEX_LEGACY_CHECK_UNSUPPORTED" });
  assert.ok((await harness.next(f.runDir)).actions.some((item: Json) => item.action === "publish"));
});

test("Formal Codex: disallowed tools are retained as failed launch evidence and stop D7; unknown compaction never passes", async t => {
  for (const mode of ["tool", "compaction"] as const) await t.test(mode, async t => {
    const f = await fixture(t, { stopGates: true });
    await author(f, { change: records => {
      if (mode === "tool") records.find(record => record.payload?.type === "function_call")!.payload.name = "synthetic_other_tool";
      else records.splice(3, 0, { type: "event_msg", payload: { type: "context_compacted" } });
    } });
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
    const state = await harness.status(f.runDir); assert.equal(state.stopGates.contamination.stopped, true);
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
    assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
  });
});

test("Formal Codex: engine acceptance bytes/finish reason remain authoritative, and permanent mismatch stops D8", async t => {
  const f = await fixture(t, { stopGates: true }), a = await author(f);
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer + "Different.");
  const result = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.ok(result.findingCodes.includes("engine_answer_differs"));
  assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, true);
  await received(f, a.answer); // Repairing mutable engine bytes cannot erase an immutable chained finding.
  const final = await harness.auditFinal(f.runDir, { write: false }); assert.equal(final.passed, false);
  assert.ok(final.perRequest[0].findingCodes.includes("engine_answer_differs"));
});

test("Formal Codex: a retained rejection permanently refuses publication even when current launch evidence is clean", async t => {
  const f = await fixture(t), a = await author(f);
  const file = path.join(f.runDir, "state", "req-0001", "codex.failure.json");
  const rejected = bytes({ schemaVersion: adapter.CODEX_AUDIT_SCHEMA, auditRulesVersion: "codex-formal-v1",
    label: "req-0001", findingCodes: ["unknown_transcript_record"], verdict: { contaminated: true },
    detail: "Synthetic retained historical rejection; never rehabilitate its consumed author." });
  await fs.writeFile(file, rejected);
  for (let n = 0; n < 2; n++) {
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001", codexRecordDir: a.recordDir }),
      { code: "CODEX_AUTHOR_UNQUALIFIED" });
    assert.ok((await fs.readFile(file)).equals(rejected));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
    assert.equal(await fs.stat(path.join(f.runDir, "state", "req-0001", "extraction.json")).then(() => true, () => false), false);
  }
});

test("Formal Codex v2: v1 and v2 immutable findings remain permanent through the shared routing helper", async t => {
  assert.equal(adapter.CODEX_AUDIT_RULES, "codex-formal-v2");
  for (const version of ["codex-formal-v1", "codex-formal-v2"]) await t.test(version, () => {
    const stored = { schemaVersion: adapter.CODEX_AUDIT_SCHEMA, auditRulesVersion: version,
      findingCodes: ["unexpected_environment_context", "operator_input_or_spawn_difference", "engine_answer_differs",
        "unexpected_environment_context", "engine_answer_missing", "relay_record_missing", "relay_response_differs", "author_copy_missing"] };
    const expected = ["unexpected_environment_context", "operator_input_or_spawn_difference", "engine_answer_differs"];
    assert.equal(adapter.isCodexAuditRules(version), true);
    assert.deepEqual(adapter.codexPermanentAuditFindings(stored), expected);
    assert.deepEqual(harness.permanentAuditFindings(stored), expected);
    assert.deepEqual(adapter.codexPermanentAuditFindings({ ...stored, findingCodes: [] }), []);
  });
  assert.equal(adapter.isCodexAuditRules("codex-formal-unrecognized"), false, "only the two explicitly known versions are compatible");
});

test("Formal Codex v2: replay accepts an old clean v1 record but never erases old permanent findings or contamination", async t => {
  const f = await fixture(t, { stopGates: true }), a = await author(f);
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  const fresh = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(fresh.verdict.clean, true);
  const auditFile = path.join(f.runDir, "state", "req-0001", "audit.json"), auditBefore = await fs.readFile(auditFile);
  const chainBefore = await harness.loadRun(f.runDir);
  for (const version of ["codex-formal-v1", "codex-formal-v2"]) {
    await t.test(`${version}: clean compatibility`, async () => {
      const stored = { ...fresh, auditRulesVersion: version }, replay = await harness.auditRequest(f.runDir, "req-0001", { stored });
      assert.equal(replay.auditRulesVersion, "codex-formal-v2");
      assert.deepEqual(replay.findingCodes, []); assert.equal(replay.verdict.clean, true);
    });
    await t.test(`${version}: permanent finding cannot disappear after fresh native replay`, async () => {
      const stored = { ...fresh, auditRulesVersion: version, findingCodes: ["unexpected_environment_context", "operator_input_or_spawn_difference"] };
      const replay = await harness.auditRequest(f.runDir, "req-0001", { stored });
      assert.ok(replay.findingCodes.includes("unexpected_environment_context"));
      assert.ok(replay.findingCodes.includes("operator_input_or_spawn_difference"));
      assert.equal(replay.verdict.clean, false);
    });
    await t.test(`${version}: contamination without a finding code still cannot become clean`, async () => {
      const stored = { ...fresh, auditRulesVersion: version, verdict: { ...fresh.verdict, contaminated: true, clean: false } };
      const replay = await harness.auditRequest(f.runDir, "req-0001", { stored });
      assert.ok(replay.findingCodes.includes("chained_audit_contaminated"));
      assert.equal(replay.verdict.contaminated, true); assert.equal(replay.verdict.clean, false);
    });
  }
  assert.deepEqual(await fs.readFile(auditFile), auditBefore, "the stored audit is never overwritten by diagnostic replays");
  assert.equal((await harness.loadRun(f.runDir)).lastSha256, chainBefore.lastSha256, "diagnostic version replay makes no chain transition");
});

test("Formal Codex: immutable evidence mutation breaks the shared anchored chain; later native growth fails independently", async t => {
  for (const mode of ["copy", "stdout", "original"] as const) await t.test(mode, async t => {
    const f = await fixture(t), a = await author(f); await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
    await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
    const file = mode === "copy" ? path.join(f.runDir, "state", "req-0001", "codex-author.jsonl") : mode === "stdout" ? path.join(a.recordDir, "stdout.jsonl") : a.nativeFile;
    await fs.appendFile(file, "Synthetic later growth.\n");
    const final = await harness.auditFinal(f.runDir, { write: false }); assert.equal(final.schemaVersion, adapter.CODEX_AUDIT_FINAL_SCHEMA); assert.equal(final.passed, false);
    if (mode === "original") assert.ok(final.perRequest[0].findingCodes.includes("codex_original_changed"));
    else assert.equal(final.chainValid, false);
  });
});

test("Formal Codex: profile hash, qualified executable, distinct threads and measured-window reserve cannot be substituted", async t => {
  for (const mode of ["hash", "executable", "duplicate", "window"] as const) await t.test(mode, async t => {
    const f = await fixture(t);
    let reference = f.profileRef;
    if (mode === "hash") reference = { ...reference, sha256: "0".repeat(64) };
    else if (mode === "executable") await fs.appendFile(f.executable, "Changed.\n");
    else {
      const profile = structuredClone(f.profile);
      if (mode === "duplicate") profile.qualification[2] = profile.qualification[0]; else profile.planningReserve += 1;
      await writeJson(f.profileRef.file, profile); reference = { ...reference, sha256: hash(await fs.readFile(reference.file)) };
    }
    await assert.rejects(adapter.loadCodexProfile(reference));
  });
});

test("Formal Codex: bounded completion cleanup and claim pin are checked before publication, not summary passed flags", async t => {
  for (const mode of ["cleanup", "token", "stdout", "model"] as const) await t.test(mode, async t => {
    const f = await fixture(t, { stopGates: true }), a = await author(f);
    if (mode === "cleanup") { const completion = await readJson(path.join(a.recordDir, "completion.json")); completion.cleanupConfirmed = false; await writeJson(path.join(a.recordDir, "completion.json"), completion); }
    else if (mode === "token") { const launch = await readJson(path.join(a.recordDir, "launch.json")); launch.claimToken = "wrong-token"; await writeJson(path.join(a.recordDir, "launch.json"), launch); }
    else if (mode === "stdout") await fs.appendFile(path.join(a.recordDir, "stdout.jsonl"), "{}\n");
    else { a.records[1].payload.model = "synthetic-unqualified-model"; await fs.writeFile(a.nativeFile, jsonl(a.records)); }
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
    assert.equal((await harness.status(f.runDir)).stopGates.acceptanceLost.stopped, true, "one failed launch is retained and cannot be replaced");
  });
});

test("Formal Codex: missing four channel deployment records refuse claim before dispatch writes", async t => {
  const f = await fixture(t, { deployment: true, stopGates: true });
  await assert.rejects(harness.claim(f.runDir, { epoch: 1, req: "req-0001" }), { code: "DEPLOYMENT_UNVERIFIED" });
  assert.equal(await fs.stat(path.join(f.runDir, "state", "req-0001", "dispatch.claim.json")).then(() => true, () => false), false);
});

test("Formal Codex: historical unbound checks remain read-only facts, never qualify a new claim; failed stage records remain permanent", async t => {
  const f = await fixture(t, { deployment: true, stopGates: true }), directory = path.join(f.runDir, "deployment");
  await fs.mkdir(directory, { recursive: true });
  const records: Json = {
    instance: { passed: true, checks: { runStopGates: true } },
    "first-call": { passed: true, checks: { executionInterpreterInInstance: true } },
    "codex-qualification": { passed: true, profile: f.profileRef, checks: { profilePinned: true, qualificationReplayed: true } },
    "codex-stage-selftest": { passed: true, profile: f.profileRef, evidence: f.profile.qualification[0], modelSelectionPolicy: "codex-explicit-model-selection-v1", checks: { profilePinned: true, stagePacket: true, channelReplayed: true } },
  };
  for (const [kind, value] of Object.entries(records)) await writeJson(path.join(directory, `verify-${kind}-001.json`), value);
  const checks = await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir));
  assert.deepEqual(Object.keys(checks), adapter.CODEX_DEPLOYMENT_CHECKS);
  assert.ok(Object.values(checks).every(value => (value as Json).passed === true));
  const stageFile = path.join(directory, "verify-codex-stage-selftest-001.json");
  for (const modelSelectionPolicy of [undefined, "unknown-policy"]) {
    const malformed: Json = { ...records["codex-stage-selftest"] };
    if (modelSelectionPolicy === undefined) delete malformed.modelSelectionPolicy; else malformed.modelSelectionPolicy = modelSelectionPolicy;
    await writeJson(stageFile, malformed);
    assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false,
      "a new run cannot accept a missing or unknown stage model-selection policy");
  }
  await writeJson(stageFile, records["codex-stage-selftest"]);
  assert.equal(checks["codex-stage-selftest"].binding, "legacy/unbound");
  assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir), { requireBound: true }))["codex-stage-selftest"].passed, false);
  const historic = await harness.loadRun(f.runDir), explicitV2 = { ...historic, config: { ...historic.config, codexStageBinding: "codex-first-request-capture-v2" } };
  assert.equal((await adapter.codexDeploymentChecks(explicitV2))["codex-stage-selftest"].passed, false, "declaring v2 cannot upgrade a legacy self-attestation into bound evidence");
  await assert.rejects(harness.claim(f.runDir, { epoch: 1, req: "req-0001" }), { code: "DEPLOYMENT_UNVERIFIED" });
  await writeJson(path.join(directory, "verify-codex-stage-selftest-002.json"), { ...records["codex-stage-selftest"], passed: false });
  await writeJson(path.join(directory, "verify-codex-stage-selftest-003.json"), records["codex-stage-selftest"]);
  assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false);
});

async function boundDeploymentLookupFixture(t: test.TestContext, relativeRoot: string) {
  const f = await fixture(t, { deployment: true, stopGates: true }), target = path.join(f.root, "prepared-instance");
  const tasksRoot = path.join(target, ...relativeRoot.split("/")), directory = path.join(f.runDir, "deployment");
  await fs.mkdir(directory, { recursive: true });
  const schemaVersion = "lightweight-codex-stage-binding-v2";
  const records: Json = {
    instance: { passed: true, checks: { runStopGates: true } },
    "first-call": { passed: true, task: taskId, checks: { executionInterpreterInInstance: true, codexFirstRequestBound: true },
      codexStageBinding: { passed: true, schemaVersion } },
    "codex-qualification": { passed: true, profile: f.profileRef, checks: { profilePinned: true, qualificationReplayed: true } },
    "codex-stage-selftest": { passed: true, profile: f.profileRef, evidence: f.profile.qualification[0],
      modelSelectionPolicy: "codex-explicit-model-selection-v1", bindingSchema: schemaVersion, binding: { schemaVersion },
      checks: { profilePinned: true, stagePacket: true, channelReplayed: true } },
  };
  for (const [kind, value] of Object.entries(records)) await writeJson(path.join(directory, `verify-${kind}-001.json`), value);
  const preparedFile = path.join(target, ".lightweight-instance/blind-prepare-record.json");
  const run = await harness.loadRun(f.runDir);
  run.config = { ...run.config, tasksRoot, codexStageBinding: "codex-first-request-capture-v2" };
  const prepared = { target, blindRun: f.runDir, run: { config: run.config } };
  await fs.mkdir(path.dirname(preparedFile), { recursive: true }); await writeJson(preparedFile, prepared);
  // Observe the real disk lookup inside deployment replay. Deliberately incomplete
  // downstream capture evidence must stay false; locating a file cannot mint qualification.
  const opened: string[] = [], originalOpen = fs.open;
  t.mock.method(fs, "open", (...args: Parameters<typeof fs.open>) => {
    if (typeof args[0] === "string") opened.push(path.resolve(args[0]));
    return originalOpen(...args);
  });
  return { ...f, target, tasksRoot, preparedFile, prepared, run, opened };
}

for (const relativeRoot of ["app-data/lightweight/tasks", "output/runs"]) test(`Formal Codex: bound deployment reads its own prepared instance for ${relativeRoot}`, async t => {
  const f = await boundDeploymentLookupFixture(t, relativeRoot), checks = await adapter.codexDeploymentChecks(f.run, { requireBound: true });
  assert.ok(f.opened.includes(path.resolve(f.preparedFile)), "the bound deployment must read the instance named by its supported task-root layout");
  assert.deepEqual(f.opened.filter(file => file.endsWith(path.normalize(".lightweight-instance/blind-prepare-record.json"))), [path.resolve(f.preparedFile)]);
  assert.equal(checks["codex-stage-selftest"].passed, false, "a correct root cannot upgrade incomplete capture evidence into qualification");
});

test("Formal Codex: bound deployment refuses an unsupported explicit task root without reading a parent instance", async t => {
  const f = await boundDeploymentLookupFixture(t, "output/not-runs"), checks = await adapter.codexDeploymentChecks(f.run, { requireBound: true });
  assert.equal(checks["codex-stage-selftest"].passed, false);
  assert.deepEqual(f.opened.filter(file => file.endsWith(path.normalize(".lightweight-instance/blind-prepare-record.json"))), []);
});

test("Formal Codex: bound deployment refuses a foreign preparation at the correct output/runs location", async t => {
  const f = await boundDeploymentLookupFixture(t, "output/runs");
  await writeJson(f.preparedFile, { ...f.prepared, target: path.join(f.root, "foreign-instance") });
  const checks = await adapter.codexDeploymentChecks(f.run, { requireBound: true });
  assert.ok(f.opened.includes(path.resolve(f.preparedFile)));
  assert.equal(checks["codex-stage-selftest"].passed, false);
});

test("Formal Codex: explicit v2 init/load/reinit preserve the binding discriminator without migrating historical records", async t => {
  const f = await fixture(t), configRoot = path.join(f.root, "new-v2-run"), packetsRoot = path.join(f.root, "new-v2-packets");
  const options = { relayRuntime: f.runtime, relayModel, tasksRoot: f.tasksRoot, authorChannel: channel.CODEX_CHANNEL, codexProfile: f.profileRef,
    codexStageBinding: "codex-first-request-capture-v2", packetsRoot, requireDeploymentChecks: true };
  const config = await harness.initRun(configRoot, options);
  assert.equal(config.codexStageBinding, options.codexStageBinding);
  assert.equal((await harness.loadRun(configRoot)).config.codexStageBinding, options.codexStageBinding);
  assert.equal((await harness.loadRun(f.runDir)).config.codexStageBinding, undefined, "historical run.json is not migrated");
  const target = path.join(f.root, "synthetic-prepared-v2"), records = path.join(target, ".lightweight-instance");
  await fs.mkdir(records, { recursive: true });
  const preparedFile = path.join(records, "blind-prepare-record.json");
  await writeJson(preparedFile, { target, blindRun: configRoot, dryRun: false, run: { config } });
  const original = await fs.readFile(preparedFile);
  const preparing = await moduleOf("prepare-run.mjs");
  const result = await preparing.reinitBlindRun({ target, reason: "Synthetic untouched-v2 configuration preservation only; no deployment success claimed." });
  assert.equal(result.instancePrepareRecord.untouched, true);
  assert.ok((await fs.readFile(preparedFile)).equals(original));
  assert.equal((await harness.loadRun(configRoot)).config.codexStageBinding, options.codexStageBinding);
  const changed = await readJson(path.join(configRoot, "run.json")); changed.codexStageBinding = "incorrect-schema";
  await writeJson(path.join(configRoot, "run.json"), changed);
  await assert.rejects(harness.loadRun(configRoot), { code: "RUN_INVALID" });
});

test("Formal Codex: external relay responses and unbound engine calls still fail the shared whole-run reconciliation", async t => {
  const f = await fixture(t), a = await author(f);
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  await fs.writeFile(path.join(f.runtime, "outbox", "resp-999.txt"), "Synthetic response outside the harness.\n");
  const foreign = path.join(f.tasksRoot, taskId, "calls", "call-00000000-0000-4000-8000-000000000002");
  await fs.mkdir(foreign); await writeJson(path.join(foreign, "meta.json"), { ...f.meta, status: "received" });
  const report = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(report.passed, false); assert.equal(report.relayRecords.matched, false); assert.equal(report.engineCalls.matched, false);
  assert.deepEqual(report.relayRecords.answeredOutsideHarness.map((item: Json) => item.id), ["999"]);
  assert.equal(report.engineCalls.unmatched.length, 1);
});

test("Formal Codex: operator controls retain intent/outcome attribution in the same shared chain without an API call", async t => {
  const f = await fixture(t), a = await author(f);
  const input = await harness.recordOperatorControl(f.runDir, { kind: "config", note: "Synthetic local-only control fixture.",
    perform: async (_run: Json, { intend }: Json) => {
      await intend({ action: "synthetic-local-control", requestedAt: new Date().toISOString(), method: "NONE", path: "synthetic-only", body: {}, engineEventLinesBefore: null });
      return { control: { action: "synthetic-local-control", accepted: true, operatorEvents: [] } };
    } });
  assert.equal(input.recorded, true);
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer); await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  const report = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(report.passed, true); assert.equal(report.operatorInputs.recorded, 1); assert.equal(report.operatorInputs.engineReconciliation.matched, true);
  const chain = (await harness.loadRun(f.runDir)).chain, record = chain.find((item: Json) => item.kind === "operator_input");
  assert.equal(record.inputKind, "config");
  assert.ok(Object.keys(record.evidence).some(file => file.startsWith("control-intents/intent-")));
});

test("Formal Codex additive branch: an unspecified channel retains the exact legacy default and rejects unknown channels", async t => {
  const root = await tempDirectory(t), options = { relayRuntime: path.join(root, "runtime"), relayModel: "synthetic-legacy", transcriptRoots: [path.join(root, "claude")] };
  const config = await harness.initRun(path.join(root, "legacy"), options);
  assert.equal(config.authorAgentType, "Plan"); assert.equal(Object.hasOwn(config, "authorChannel"), false); assert.equal(Object.hasOwn(config, "codexProfile"), false);
  await assert.rejects(harness.checkRunOptions(path.join(root, "unknown"), { ...options, authorChannel: "unknown" }), { code: "INVALID_OPTION" });
});
