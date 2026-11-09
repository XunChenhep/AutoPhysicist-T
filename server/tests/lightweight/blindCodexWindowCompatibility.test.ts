// Entirely synthetic offline channel fixtures. No Native process, API, service,
// scientific Python, real task, private transcript or qualification is accessed.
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
const packet = await moduleOf("packet.mjs"), direct = await moduleOf("codexDirectInput.mjs"), prepare = await moduleOf("prepare-run.mjs");
const { DIRECT_INPUT_PROTOCOL: DIRECT, LEGACY_READ_PROTOCOL: LEGACY } = await moduleOf("codexReadTransport.mjs");
const compatibility = await moduleOf("codexWindowCompatibility.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- varied synthetic ESM records intentionally include malformed JSON
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const jsonl = (records: Json[]) => Buffer.from(records.map(value => JSON.stringify(value) + "\n").join(""));
const readJson = async (file: string): Promise<Json> => JSON.parse(await fs.readFile(file, "utf8"));
const writeJson = async (file: string, value: unknown) => {
  const bytes = jsonBytes(value); await fs.writeFile(file, bytes); return { file, sha256: hash(bytes) };
};
const message = (role: string, text: string, phase?: string): Json => ({ type: "response_item", payload: { type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const model = "synthetic-window-model", qualifiedWindow = 258400, planningInputTokens = 210000, planningReserve = 48400;
const policy = compatibility.CODEX_WINDOW_COMPATIBILITY_POLICY;
const taskId = "lw-00000000-0000-4000-8000-000000000091", callId = "call-00000000-0000-4000-8000-000000000091";
const relayModel = "blind-relay/synthetic-window-model";
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-12</current_date>\n  <timezone>Europe/Berlin</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;
type LaunchOptions = { actualWindow?: unknown; change?: (records: Json[]) => void; claimToken?: string;
  includeCollaborationModeInstructions?: false | null; completionChange?: (completion: Json) => void };
type FixtureOptions = { workingFloor?: boolean; request?: string };

async function syntheticLaunch(f: { root: string; executable: string }, manifestFile: string, recordDir: string, number: number, options: LaunchOptions = {}) {
  const manifest = await readJson(manifestFile), prompt = await channel.codexPromptForManifest(manifest, DIRECT);
  const thread = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`, now = new Date().toISOString();
  const answer = "Unchanged synthetic answer. Not a scientific finding.\n", env = environment(manifest.packetDir);
  const actualWindow = Object.hasOwn(options, "actualWindow") ? options.actualWindow : qualifiedWindow;
  const includeCollaborationModeInstructions = options.includeCollaborationModeInstructions ?? null;
  const records: Json[] = [
    { timestamp: now, type: "session_meta", payload: { id: thread, source: "exec", cwd: manifest.packetDir,
      cli_version: "synthetic-window-build", base_instructions: { text: "Generic unchanged offline system instruction." } } },
    { type: "turn_context", payload: { turn_id: "synthetic-window-turn", approval_policy: "never", sandbox_policy: { type: "read-only" }, model } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-window-turn", model_context_window: actualWindow } },
    message("developer", "Generic unchanged offline catalogue."), message("user", env),
    { type: "world_state", payload: { full: true, state: { agents_md: {}, managed_developer_instructions: {}, persistent_mode: {},
      apps_instructions: false, plugins_instructions: false, context_window_guidance: "", model, environments: {
        environments: { local: { cwd: manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-10-12",
        timezone: "Europe/Berlin", filesystem: /<filesystem>.*<\/filesystem>/.exec(env)![0],
      } } } },
    message("user", prompt), message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "synthetic-window-turn", last_agent_message: answer } },
  ];
  options.change?.(records);
  const native = jsonl(records), stdout = jsonl([{ type: "thread.started", thread_id: thread },
    { type: "item.completed", item: { id: "synthetic-window-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]), stderr = Buffer.alloc(0);
  const nativeDir = path.join(f.root, "synthetic-sessions", "2026", "10", "12");
  await fs.mkdir(nativeDir, { recursive: true }); await fs.mkdir(recordDir, { recursive: true });
  const nativeFile = path.join(nativeDir, `rollout-synthetic-window-${thread}.jsonl`); await fs.writeFile(nativeFile, native);
  await fs.writeFile(path.join(recordDir, "stdout.jsonl"), stdout); await fs.writeFile(path.join(recordDir, "stderr.txt"), stderr);
  const input = direct.directInputObservation(manifest, prompt), inputRef = await writeJson(path.join(recordDir, "direct-input.json"), input);
  const modelSelection = { policy:"codex-explicit-model-selection-v1", model };
  const launch = { schemaVersion: "lightweight-codex-launch-v1", startedAt: now, executable: f.executable,
    executableSha256: hash(await fs.readFile(f.executable)), modelSelection, args: channel.codexArguments({ packetDir: manifest.packetDir, manifestFile, readerTransport: DIRECT, modelSelection,
      includeCollaborationModeInstructions }),
    cwd: manifest.packetDir, manifestFile, manifestSha256: hash(await fs.readFile(manifestFile)), readerTransport: DIRECT,
    promptSha256: hash(prompt), promptBytes: Buffer.byteLength(prompt), input: input.input, directInputSha256: inputRef.sha256,
    requireAllParts: true, timeoutMs: 1000, cleanupGraceMs: 1000, maxOutputBytes: 32 * 1024 * 1024,
    ...(includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions: false } : {}),
    ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  const launchRef = await writeJson(path.join(recordDir, "launch.json"), launch);
  const completion = { schemaVersion: "lightweight-codex-process-v1", passed: true, exitCode: 0, signal: null, startupError: null, timedOut: false,
    interrupted: null, outputLimitExceeded: false, stopReasons: [], closeConfirmed: true, cleanupConfirmed: true, logsComplete: true,
    cleanupErrors: [], remainingOwned: [], unverifiedDescendantPids: [], pid: 777, rootIdentity: { pid: 777, parentPid: 1, creationTime: "123456" },
    timeoutMs: 1000, cleanupGraceMs: 1000, elapsedMs: 1, maxOutputBytes: 32 * 1024 * 1024,
    observedBytes: { stdout: stdout.length, stderr: 0 }, capturedBytes: { stdout: stdout.length, stderr: 0 },
    observedSha256: { stdout: hash(stdout), stderr: hash(stderr) }, completedAt: now, launchSha256: launchRef.sha256,
    stdoutSha256: hash(stdout), stderrSha256: hash(stderr), ...(options.claimToken ? { claimToken: options.claimToken } : {}) };
  options.completionChange?.(completion);
  await writeJson(path.join(recordDir, "completion.json"), completion);
  const audit = await channel.auditCodexChannel({ transcriptBytes: native, stdoutBytes: stdout, exitCode: 0, manifest,
    expectedPrompt: prompt, readerTransport: DIRECT, requireAllParts: true, includeCollaborationModeInstructions });
  const auditRef = await writeJson(path.join(recordDir, "audit.json"), { ...audit, nativeTranscript: nativeFile, launchSha256: launchRef.sha256, completion });
  return { audit, reference: { record: auditRef.file, sha256: auditRef.sha256 }, manifest, manifestFile, recordDir, answer, nativeFile, records };
}

async function fixture(t: test.TestContext, options: FixtureOptions = {}) {
  const root = await tempDirectory(t), executable = path.join(root, "synthetic-placeholder-never-executed.bin");
  await fs.writeFile(executable, "Synthetic placeholder only. Never executed.\n");
  const instruction = await channel.loadCodexInstruction(), qualifications = [];
  for (let number = 1; number <= 3; number++) {
    const manifest = await packet.writePacket({ packetDir: path.join(root, `qualification-packet-${number}`),
      requestBytes: Buffer.from("Neutral synthetic qualification request.\n"), instruction });
    const manifestFile = path.join(root, `qualification-manifest-${number}.json`); await writeJson(manifestFile, manifest);
    const q = await syntheticLaunch({ root, executable }, manifestFile, path.join(root, `qualification-${number}`), number,
      options.workingFloor ? { actualWindow: 475000, includeCollaborationModeInstructions: false } : {});
    assert.equal(q.audit.passed, true, JSON.stringify(q.audit.findings)); qualifications.push(q);
  }
  const profile = { schemaVersion: options.workingFloor ? "lightweight-codex-profile-v2" : "lightweight-codex-profile-v1", executable,
    sessionsRoot: path.join(root, "synthetic-sessions"), authorModel: model,
    contextPin: qualifications[0].audit.context, observedContextWindow: options.workingFloor ? 475000 : qualifiedWindow, planningInputTokens, planningReserve,
    readerTransport: DIRECT, qualification: qualifications.map(q => q.reference),
    ...(options.workingFloor ? { windowPolicy: "codex-frozen-working-floor-v1", workingContextFloor: qualifiedWindow,
      includeCollaborationModeInstructions: false } : {}) };
  const profileRef = await writeJson(path.join(root, "profile.json"), profile);
  const runtime = path.join(root, "relay"), tasksRoot = path.join(root, "tasks"), engineCall = path.join(tasksRoot, taskId, "calls", callId);
  await fs.mkdir(path.join(runtime, "inbox"), { recursive: true }); await fs.mkdir(engineCall, { recursive: true });
  const request = options.request ?? "Neutral synthetic formal engine request.\n", meta = { stageId: "manuscript_draft", status: "sent",
    preparedAt: new Date().toISOString(), model: { id: relayModel }, channel: "api" };
  await fs.writeFile(path.join(engineCall, "request.md"), request); await writeJson(path.join(engineCall, "meta.json"), meta);
  await writeJson(path.join(runtime, "inbox", "req-1.json"), { id: "1", receivedAt: new Date().toISOString(), relayModel, requestedModel: relayModel,
    request: { messages: [{ role: "user", content: request }] } });
  const runDir = path.join(root, "run"), config = await harness.initRun(runDir, { relayRuntime: runtime, relayModel, tasksRoot,
    authorChannel: channel.CODEX_CHANNEL, codexProfile: profileRef });
  await harness.beginEpoch(runDir, { label: "synthetic-window-only" }); await harness.intake(runDir, { epoch: 1 });
  return { root, executable, qualifications, profile, profileRef, runtime, tasksRoot, engineCall, meta, runDir, config };
}
async function author(f: Awaited<ReturnType<typeof fixture>>, options: LaunchOptions = {}) {
  const claim = await harness.claim(f.runDir, { epoch: 1, req: "req-0001" }), recordDir = path.join(f.runDir, "state", "req-0001", "codex-launch");
  const reservation = await harness.recordCodexLaunch(f.runDir, { epoch: 1, req: "req-0001", claimToken: claim.spawn.claimToken, recordDir });
  assert.equal(reservation.startAllowed, true);
  return { claim, ...await syntheticLaunch(f, claim.spawn.manifestFile, recordDir, 10, {
    ...(f.profile.includeCollaborationModeInstructions === false ? { includeCollaborationModeInstructions: false as const } : {}),
    ...options, claimToken: claim.spawn.claimToken }) };
}
async function received(f: Awaited<ReturnType<typeof fixture>>, answer: string) {
  await fs.writeFile(path.join(f.engineCall, "answer.txt"), answer);
  await writeJson(path.join(f.engineCall, "meta.json"), { ...f.meta, status: "received", receipt: { finishReason: "stop" } });
}
const assessment = (actualWindow: unknown, extra: Json = {}) => compatibility.codexWindowCompatibility({
  qualifiedWindow, actualWindow, planningInputTokens, planningReserve, policy, ...extra });
async function interruptedExtraction(f: Awaited<ReturnType<typeof fixture>>, a: Awaited<ReturnType<typeof author>>, windowCompatibility: Json) {
  const file = path.join(f.runDir, "state", "req-0001", "extraction.json");
  await writeJson(file, { schemaVersion: "lightweight-codex-extraction-v1", label: "req-0001", extractedAt: new Date().toISOString(),
    authorChannel: channel.CODEX_CHANNEL, auditRulesVersion: "codex-formal-v4", windowCompatibility,
    claimToken: a.claim.spawn.claimToken, launchClaim: "codex.launch.claim.json", recordDir: a.recordDir, profile: f.profileRef,
    transcript: { file: a.nativeFile, copy: "codex-author.jsonl", sha256: a.audit.transcript.sha256,
      bytes: a.audit.transcript.bytes, threadId: a.audit.transcript.threadId }, stdout: a.audit.stdout,
    context: a.audit.context, observedContextWindow: a.audit.observedContextWindow, answerChannel: a.audit.answer.channel,
    answer: { sha256: hash(a.answer), bytes: Buffer.byteLength(a.answer) }, reads: a.audit.reads,
    evidenceOfWholeReading: null, wholeInitialInputObserved: true, channelDifferences: [], packetAtPublish: { intact: true },
    relayFinishReason: { finishReason: "stop", rule: "codex_final_plus_native_and_cli_completion" }, authorStartedAt: a.records[0].timestamp });
  return { file, bytes: await fs.readFile(file) };
}

test("synthetic window policy accepts same/increased safe windows without expanding planning", () => {
  assert.equal(policy, "codex-qualified-window-nondecreasing-v1");
  assert.equal(compatibility.CODEX_WINDOW_COMPATIBILITY_SCHEMA, "lightweight-codex-window-compatibility-v1");
  for (const actualWindow of [qualifiedWindow, 475000]) {
    const result = assessment(actualWindow);
    assert.equal(result.schemaVersion, compatibility.CODEX_WINDOW_COMPATIBILITY_SCHEMA); assert.equal(result.policy, policy);
    assert.equal(result.compatible, true); assert.equal(result.expanded, actualWindow > qualifiedWindow);
    assert.equal(result.planningUnchanged, true); assert.equal(result.planningInputTokens, 210000); assert.equal(result.planningReserve, 48400);
    assert.equal(result.qualifiedWindow, qualifiedWindow); assert.equal(result.actualWindow, actualWindow);
  }
  assert.equal(assessment(qualifiedWindow, { policy: null }).compatible, true);
  assert.equal(assessment(475000, { policy: null }).compatible, false, "historical/default policy remains exact");
  assert.equal(compatibility.codexWindowCompatibility({ qualifiedWindow, actualWindow: 475000, planningInputTokens, planningReserve }).compatible, false);
  assert.equal(assessment(475000, { policy: "unknown-window-policy" }).compatible, false);
});

test("synthetic legacy exact partial profile needs no new planning fields while explicit v4 remains strict", () => {
  const historical = compatibility.codexWindowCompatibility({ qualifiedWindow, actualWindow: qualifiedWindow });
  assert.equal(historical.policy, null); assert.equal(historical.compatible, true);
  assert.equal(historical.expanded, false); assert.equal(historical.planningUnchanged, false);
  assert.equal(compatibility.codexWindowCompatibility({ qualifiedWindow, actualWindow: 475000 }).compatible, false);
  const explicit = compatibility.codexWindowCompatibility({ qualifiedWindow, actualWindow: qualifiedWindow, policy });
  assert.equal(explicit.compatible, false); assert.equal(explicit.planningUnchanged, false);
});

const invalidWindows: [string, unknown][] = [["decreased", qualifiedWindow - 1], ["missing", undefined], ["null", null], ["zero", 0],
  ["negative", -1], ["fraction", 475000.5], ["NaN", NaN], ["infinite", Infinity], ["unsafe", Number.MAX_SAFE_INTEGER + 1], ["string", "475000"]];
for (const [name, actualWindow] of invalidWindows) test(`synthetic window policy refuses ${name}`, () => assert.equal(assessment(actualWindow).compatible, false));
for (const [name, extra] of [
  ["invalid qualified window", { qualifiedWindow: NaN }], ["fractional qualified window", { qualifiedWindow: 258400.5 }],
  ["planning expands to actual window", { planningInputTokens: 426600 }], ["reserve expands to actual window", { planningReserve: 265000 }],
  ["planning missing", { planningInputTokens: undefined }], ["reserve zero", { planningReserve: 0 }],
  ["unsafe planning sum", { qualifiedWindow: Number.MAX_SAFE_INTEGER, planningInputTokens: Number.MAX_SAFE_INTEGER, planningReserve: 1 }],
] as [string, Json][]) test(`synthetic window policy refuses ${name}`, () => assert.equal(assessment(475000, extra).compatible, false));

for (const actualWindow of [qualifiedWindow, 475000]) test(`synthetic DIRECT ${actualWindow} publication and independent audit agree on v4`, async t => {
  const f = await fixture(t), profileBytes = await fs.readFile(f.profileRef.file), a = await author(f, { actualWindow });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
  const extraction = await readJson(path.join(f.runDir, "state", "req-0001", "extraction.json"));
  assert.equal(extraction.auditRulesVersion, "codex-formal-v4"); assert.deepEqual(extraction.windowCompatibility, assessment(actualWindow));
  assert.equal(extraction.wholeInitialInputObserved, true); assert.equal(extraction.evidenceOfWholeReading, null);
  await received(f, a.answer);
  const audit = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audit.auditRulesVersion, "codex-formal-v4"); assert.equal(audit.verdict.clean, true, JSON.stringify(audit.findings));
  assert.deepEqual(audit.windowCompatibility, extraction.windowCompatibility);
  const final = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(final.auditRulesVersion, "codex-formal-v4"); assert.equal(final.passed, true, JSON.stringify(final));
  assert.deepEqual(final.conditions, adapter.codexAuditFinalConditions(final));
  assert.ok((await fs.readFile(f.profileRef.file)).equals(profileBytes), "immutable measured profile is not upgraded");
  const loaded = await adapter.loadCodexProfile(f.profileRef);
  assert.equal(loaded.observedContextWindow, qualifiedWindow); assert.equal(loaded.planningInputTokens, 210000); assert.equal(loaded.planningReserve, 48400);
});

test("synthetic interrupted DIRECT v4 extraction publishes only its unchanged freshly replayed window DTO", async t => {
  const f = await fixture(t), a = await author(f, { actualWindow: 475000 });
  const interrupted = await interruptedExtraction(f, a, assessment(475000));
  await harness.loadRun(f.runDir); // An unchained extraction is a supported interrupted publication, not a chain bypass.
  const published = await harness.publish(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(published.published, true); assert.equal(published.auditRulesVersion, "codex-formal-v4");
  assert.deepEqual(published.windowCompatibility, assessment(475000));
  assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
  assert.ok((await fs.readFile(interrupted.file)).equals(interrupted.bytes), "interrupted evidence is retained verbatim");
  await received(f, a.answer);
  assert.equal((await harness.audit(f.runDir, { epoch: 1, req: "req-0001" })).verdict.clean, true);
});

test("synthetic interrupted DIRECT v4 extraction refuses same-policy DTO changes before any relay publication", async t => {
  for (const [name, change] of [
    ["actual window", { actualWindow: 475001 }],
    ["planning and reserve", { planningInputTokens: 210001, planningReserve: 48399 }],
  ] as [string, Json][]) await t.test(name, async t => {
    const f = await fixture(t), a = await author(f, { actualWindow: 475000 }), altered = { ...assessment(475000), ...change };
    assert.equal(compatibility.codexWindowCompatibility(altered).compatible, true, "capacity compatibility alone cannot authenticate a changed witness");
    const interrupted = await interruptedExtraction(f, a, altered), before = await harness.loadRun(f.runDir);
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_WINDOW_POLICY_INVALID" });
    for (const file of [path.join(f.runtime, "outbox", "resp-1.txt"), path.join(f.runDir, "state", "req-0001", "answer.txt"),
      path.join(f.runDir, "state", "req-0001", "codex-author.jsonl"), path.join(f.runDir, "state", "req-0001", "publish.claim.json")])
      assert.equal(await fs.stat(file).then(() => true, () => false), false, "the guard must reject before publication side effects");
    assert.ok((await fs.readFile(interrupted.file)).equals(interrupted.bytes));
    assert.equal((await harness.loadRun(f.runDir)).chain.length, before.chain.length);
  });
});

const badAuthors: [string, LaunchOptions][] = [
  ["decreased window", { actualWindow: qualifiedWindow - 1 }], ["missing window", { actualWindow: undefined }],
  ["fractional window", { actualWindow: 475000.5 }], ["NaN encoded as null", { actualWindow: NaN }],
  ["changed model", { actualWindow: 475000, change: records => {
    records[1].payload.model = "different-synthetic-model"; records[5].payload.state.model = "different-synthetic-model";
  } }],
  ["changed base instruction", { actualWindow: 475000, change: records => { records[0].payload.base_instructions.text += " Changed."; } }],
  ["changed developer instruction", { actualWindow: 475000, change: records => { records[3].payload.content[0].text += " Changed."; } }],
  ["compaction", { actualWindow: 475000, change: records => { records.splice(7, 0, { type: "compacted", payload: { message: "Synthetic reduced context." } }); } }],
  ["registered tool call", { actualWindow: 475000, change: records => { records.splice(7, 0,
    { type: "response_item", payload: { type: "function_call", name: "synthetic-forbidden-tool", call_id: "synthetic-tool", arguments: "{}" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "synthetic-tool", output: "Synthetic output." } }); } }],
  ["incomplete exact initial input", { actualWindow: 475000, change: records => { records[6].payload.content[0].text = records[6].payload.content[0].text.slice(0, -1); } }],
];
for (const [name, options] of badAuthors) test(`synthetic DIRECT expanded-window policy still rejects ${name}`, async t => {
  const f = await fixture(t); await author(f, options);
  await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  const failed = await readJson(path.join(f.runDir, "state", "req-0001", "codex.failure.json"));
  assert.ok(failed.findingCodes.length > 0); assert.equal(failed.auditRulesVersion, "codex-formal-v4");
  const final = await harness.auditFinal(f.runDir, { write: false }); assert.equal(final.passed, false);
});

test("synthetic old qualifications stay exact while a distinct DIRECT stage probe opts into the new policy", async t => {
  const f = await fixture(t), loaded = await adapter.loadCodexProfile(f.profileRef);
  assert.equal(loaded.qualificationThreadIds.length, 3);
  const q = await syntheticLaunch(f, f.qualifications[0].manifestFile, path.join(f.root, "fresh-expanded-stage"), 20, { actualWindow: 475000 });
  assert.equal(q.audit.passed, true); assert.equal(loaded.qualificationThreadIds.includes(q.audit.transcript.threadId), false);
  const sourceFile = path.join(q.manifest.packetDir, "request.txt"), request = await fs.readFile(sourceFile);
  const options = { evidence: q.reference, profile: loaded, binding: { request: { bytes: request.length, sha256: hash(request) } }, sourceFile };
  await assert.rejects(prepare.codexStageSelftestPacket(options), { code: "CODEX_QUALIFICATION_INVALID" });
  const verified = await prepare.codexStageSelftestPacket({ ...options, windowPolicy: policy });
  assert.equal(verified.stagePacket, true); assert.equal(verified.replay.passed, true);
  assert.equal(verified.replay.observedContextWindow, 475000);
  assert.deepEqual(verified.replay.windowCompatibility, assessment(475000));
  assert.equal(loaded.planningInputTokens, 210000); assert.equal(loaded.observedContextWindow, qualifiedWindow);
  const borrowed = await writeJson(path.join(f.root, "profile-borrowed-expanded-qualification.json"), {
    ...f.profile, qualification: [q.reference, f.qualifications[1].reference, f.qualifications[2].reference] });
  await assert.rejects(adapter.loadCodexProfile(borrowed), { code: "CODEX_QUALIFICATION_INVALID" });

  // The versioned DTO is bound to a freshly replayed stage probe, never an
  // unchecked declaration that silently upgrades the three old qualifications.
  const deployment = path.join(f.runDir, "deployment"); await fs.mkdir(deployment);
  const stage = { passed: true, profile: f.profileRef, evidence: q.reference, modelSelectionPolicy: "codex-explicit-model-selection-v1",
    checks: { profilePinned: true, stagePacket: true, channelReplayed: true }, windowCompatibility: verified.replay.windowCompatibility };
  for (const [kind, value] of Object.entries({
    instance: { passed: true }, "first-call": { passed: true },
    "codex-qualification": { passed: true, profile: f.profileRef, checks: { profilePinned: true, qualificationReplayed: true } },
    "codex-stage-selftest": stage,
  })) await writeJson(path.join(deployment, `verify-${kind}-001.json`), value);
  assert.ok(Object.values(await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir))).every(value => (value as Json).passed === true));
  const stageFile = path.join(deployment, "verify-codex-stage-selftest-001.json");
  for (const modelSelectionPolicy of [undefined, "unknown-policy"]) {
    const malformed: Json = { ...stage };
    if (modelSelectionPolicy === undefined) delete malformed.modelSelectionPolicy; else malformed.modelSelectionPolicy = modelSelectionPolicy;
    await writeJson(stageFile, malformed);
    assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false,
      "expanded-window compatibility cannot bypass the exact new-run stage model-selection policy");
  }
  await writeJson(stageFile, stage);
  await writeJson(stageFile, { ...stage, windowCompatibility: { ...stage.windowCompatibility, planningInputTokens: 475000 } });
  assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false);
  const historicalStage: Json = { ...stage }; delete historicalStage.windowCompatibility;
  await writeJson(stageFile, historicalStage);
  assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false, "an absent policy remains exact");
  await writeJson(stageFile, stage);
  await writeJson(path.join(deployment, "verify-codex-stage-selftest-002.json"), { ...stage, passed: false });
  await writeJson(path.join(deployment, "verify-codex-stage-selftest-003.json"), stage);
  assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false, "a later v4 probe cannot erase a failed deployment check");
});

test("synthetic v4 audit preserves every historical permanent failure without rehabilitating its launch", async t => {
  const f = await fixture(t), a = await author(f, { actualWindow: 475000 });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  for (const version of ["codex-formal-v1", "codex-formal-v2", "codex-formal-v3", "codex-formal-v4"]) {
    const stored = { auditRulesVersion: version, findingCodes: ["codex_context_window_changed", "engine_answer_missing"], verdict: { contaminated: true } };
    assert.equal(adapter.isCodexAuditRules(version), true);
    assert.deepEqual(adapter.codexPermanentAuditFindings(stored), ["codex_context_window_changed"]);
    const fresh = await harness.auditRequest(f.runDir, "req-0001", { stored });
    assert.equal(fresh.auditRulesVersion, "codex-formal-v4"); assert.equal(fresh.verdict.clean, false);
    assert.equal(fresh.verdict.contaminated, true); assert.ok(fresh.findingCodes.includes("codex_context_window_changed"));
  }
  const rejected = await fixture(t); await author(rejected, { actualWindow: 475000 });
  const failureFile = path.join(rejected.runDir, "state", "req-0001", "codex.failure.json");
  await writeJson(failureFile, { schemaVersion: adapter.CODEX_AUDIT_SCHEMA, auditRulesVersion: "codex-formal-v3", label: "req-0001",
    findingCodes: ["codex_context_window_changed"], verdict: { contaminated: true }, detail: "Synthetic historical permanent failure." });
  const original = await fs.readFile(failureFile);
  await assert.rejects(harness.publish(rejected.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  assert.ok((await fs.readFile(failureFile)).equals(original));
  assert.equal(await fs.stat(path.join(rejected.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
});

test("synthetic DIRECT live admission permits the profile's approved sessions-root junction", async t => {
  const f = await fixture(t), a = await author(f, { actualWindow: 475000 });
  const retained = path.join(f.root, "approved-session-storage");
  await fs.rename(f.profile.sessionsRoot, retained);
  await fs.symlink(retained, f.profile.sessionsRoot, process.platform === "win32" ? "junction" : "dir");
  const result = await harness.publish(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(result.published, true); assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
});

test("synthetic DIRECT live admission rejects a child junction escaping the approved sessions root", async t => {
  const f = await fixture(t); await author(f, { actualWindow: 475000 });
  const originalYear = path.join(f.profile.sessionsRoot, "2026"), retained = path.join(f.root, "retained-synthetic-year");
  const escaped = path.join(f.root, "foreign-synthetic-year");
  await fs.cp(originalYear, escaped, { recursive: true });
  await fs.rename(originalYear, retained);
  await fs.symlink(escaped, originalYear, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_NATIVE_UNBOUND" });
  assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
});

test("synthetic DIRECT historical audit replays the immutable copy without requiring the old native file", async t => {
  const f = await fixture(t), a = await author(f, { actualWindow: 475000 });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  const copied = await fs.readFile(path.join(f.runDir, "state", "req-0001", "codex-author.jsonl"));
  await fs.unlink(a.nativeFile);
  const audit = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audit.verdict.clean, true, JSON.stringify(audit.findings)); assert.equal(audit.auditRulesVersion, "codex-formal-v4");
  assert.ok((await fs.readFile(path.join(f.runDir, "state", "req-0001", "codex-author.jsonl"))).equals(copied));
  assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, true);
});

test("synthetic DIRECT missing author evidence returns an unclean audit instead of claiming complete input or throwing", async t => {
  const f = await fixture(t), a = await author(f, { actualWindow: 475000 });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  const registered = await harness.loadRun(f.runDir);
  // Exercise the read-only auditor with one unavailable synthetic witness. The
  // registered chain remains immutable; no operational recovery is requested.
  await fs.unlink(path.join(f.runDir, "state", "req-0001", "codex-author.jsonl"));
  const audit = await harness.auditRequest(registered, "req-0001");
  assert.equal(audit.auditRulesVersion, "codex-formal-v4"); assert.equal(audit.verdict.clean, false);
  assert.equal(audit.coverage.complete, false); assert.equal(audit.coverage.wholeInitialInputObserved, false);
  assert.ok(audit.findingCodes.length > 0);
});

// NEW v2 profiles retain the actual 475000 measurement and its three exact
// qualifications. Only their separately frozen work budget uses 258400.
const floorPolicy = compatibility.CODEX_FROZEN_WORKING_FLOOR_POLICY;
const floorSchema = compatibility.CODEX_FROZEN_WORKING_FLOOR_SCHEMA;
const lowerReportedWindowWarning = "reported_window_below_qualified_above_frozen_floor";
const floorAssessment = (actualWindow: unknown, extra: Json = {}) => compatibility.codexWindowCompatibility({
  qualifiedWindow: 475000, actualWindow, planningInputTokens, planningReserve,
  policy: floorPolicy, workingContextFloor: qualifiedWindow, ...extra });

test("synthetic v2 floor keeps measurement, work budget and warnings distinct; old DTOs stay unchanged", () => {
  assert.equal(floorPolicy, "codex-frozen-working-floor-v1");
  assert.equal(floorSchema, "lightweight-codex-frozen-working-floor-compatibility-v1");
  for (const actualWindow of [qualifiedWindow, 300000, 475000, 600000]) {
    const result = floorAssessment(actualWindow);
    assert.equal(result.schemaVersion, floorSchema); assert.equal(result.policy, floorPolicy);
    assert.equal(result.compatible, true); assert.equal(result.planningUnchanged, true);
    assert.equal(result.qualifiedWindow, 475000); assert.equal(result.actualWindow, actualWindow);
    assert.equal(result.workingContextFloor, qualifiedWindow);
    assert.equal(result.planningInputTokens, 210000); assert.equal(result.planningReserve, 48400);
    assert.equal(result.expanded, actualWindow > 475000);
    assert.deepEqual(result.warningCodes, actualWindow < 475000 ? [lowerReportedWindowWarning] : []);
  }
  for (const old of [assessment(qualifiedWindow), assessment(475000), assessment(qualifiedWindow, { policy: null })]) {
    assert.equal(Object.hasOwn(old, "workingContextFloor"), false);
    assert.equal(Object.hasOwn(old, "warningCodes"), false);
  }
  assert.equal(compatibility.codexWindowCompatibility({ qualifiedWindow: 475000, actualWindow: qualifiedWindow,
    planningInputTokens, planningReserve: 265000, policy }).compatible, false,
  "old nondecreasing policy is not silently rewritten into the new floor policy");
});

for (const [name, actualWindow] of [
  ["below frozen floor", qualifiedWindow - 1], ["missing", undefined], ["null", null], ["zero", 0], ["negative", -1],
  ["fraction", 258400.5], ["NaN", NaN], ["infinite", Infinity], ["unsafe integer", Number.MAX_SAFE_INTEGER + 1], ["string", "258400"],
] as [string, unknown][]) test(`synthetic v2 floor refuses ${name}`, () => {
  const result = floorAssessment(actualWindow); assert.equal(result.compatible, false);
  assert.deepEqual(result.warningCodes, [], "a rejected capacity is not a warning-only success");
});
for (const [name, extra] of [
  ["floor missing", { workingContextFloor: undefined }], ["floor null", { workingContextFloor: null }],
  ["floor zero", { workingContextFloor: 0 }], ["floor fractional", { workingContextFloor: 258400.5 }],
  ["floor string", { workingContextFloor: "258400" }], ["floor above measured window", { workingContextFloor: 475001, planningReserve: 265001 }],
  ["planning missing", { planningInputTokens: undefined }], ["reserve missing", { planningReserve: undefined }],
  ["reserve zero", { planningReserve: 0 }], ["planning no longer matches floor", { planningInputTokens: 210001 }],
  ["reserve reset from measured window", { planningReserve: 265000 }],
  ["unsafe work sum", { qualifiedWindow: Number.MAX_SAFE_INTEGER, workingContextFloor: Number.MAX_SAFE_INTEGER,
    planningInputTokens: Number.MAX_SAFE_INTEGER, planningReserve: 1 }],
] as [string, Json][]) test(`synthetic v2 floor refuses ${name}`, () => assert.equal(floorAssessment(475000, extra).compatible, false));

for (const [actualWindow, request] of [
  [qualifiedWindow, "Directed graph fixture: inspect only the registered A -> B edge.\n"],
  [300000, "Warehouse fixture: inspect only the registered neutral stock labels.\n"],
  [475000, "Directed graph fixture: inspect only the registered B -> C edge.\n"],
  [600000, "Warehouse fixture: inspect only the registered neutral shelf labels.\n"],
] as [number, string][]) test(`synthetic v2 DIRECT ${actualWindow} publishes and replays without upgrading qualifications`, async t => {
  const f = await fixture(t, { workingFloor: true, request }), profileBytes = await fs.readFile(f.profileRef.file);
  const oldQualificationBytes = await Promise.all(f.qualifications.map(q => fs.readFile(q.reference.record)));
  assert.ok(f.qualifications.every(q => q.audit.observedContextWindow === 475000));
  assert.ok(f.qualifications.every(q => q.audit.collaborationModeInstructionsOff?.worldSectionAbsent === true
    && q.audit.collaborationModeInstructionsOff?.developerBlockAbsent === true));
  const loaded = await adapter.loadCodexProfile(f.profileRef);
  assert.equal(loaded.qualificationThreadIds.length, 3);
  assert.equal(compatibility.codexWindowPolicyForProfile(loaded), floorPolicy);
  assert.equal(loaded.observedContextWindow, 475000); assert.equal(loaded.workingContextFloor, qualifiedWindow);
  assert.equal(loaded.planningInputTokens, 210000); assert.equal(loaded.planningReserve, 48400);
  const a = await author(f, { actualWindow }); assert.equal(a.audit.passed, true, JSON.stringify(a.audit.findings));
  const published = await harness.publish(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(published.published, true); assert.deepEqual(published.windowCompatibility, floorAssessment(actualWindow));
  assert.equal(await fs.readFile(path.join(f.runtime, "outbox", "resp-1.txt"), "utf8"), a.answer);
  const extraction = await readJson(path.join(f.runDir, "state", "req-0001", "extraction.json"));
  assert.equal(extraction.auditRulesVersion, "codex-formal-v4"); assert.equal(extraction.observedContextWindow, actualWindow);
  assert.equal(extraction.wholeInitialInputObserved, true); assert.equal(extraction.evidenceOfWholeReading, null);
  assert.deepEqual(extraction.windowCompatibility, floorAssessment(actualWindow));
  await received(f, a.answer);
  const saved = await harness.audit(f.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(saved.verdict.clean, true, JSON.stringify(saved.findings));
  const independent = await harness.auditRequest(f.runDir, "req-0001", { stored: saved });
  assert.equal(independent.verdict.clean, true, JSON.stringify(independent.findings));
  assert.deepEqual(independent.windowCompatibility, extraction.windowCompatibility);
  assert.equal(independent.observedContextWindow, actualWindow);
  assert.equal(independent.findingCodes.includes("codex_context_window_changed"), false);
  const final = await harness.auditFinal(f.runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final)); assert.deepEqual(final.conditions, adapter.codexAuditFinalConditions(final));
  assert.deepEqual(final.observedContextWindows, [{ label: "req-0001", window: actualWindow }]);
  assert.ok((await fs.readFile(f.profileRef.file)).equals(profileBytes));
  for (const [index, q] of f.qualifications.entries())
    assert.ok((await fs.readFile(q.reference.record)).equals(oldQualificationBytes[index]), "actual measured qualification bytes are immutable");
  assert.equal((await adapter.loadCodexProfile(f.profileRef)).observedContextWindow, 475000);
});

test("synthetic v2 fresh stage qualification may use floor policy but its three historical qualifications stay exact", async t => {
  const f = await fixture(t, { workingFloor: true }), loaded = await adapter.loadCodexProfile(f.profileRef);
  const q = await syntheticLaunch(f, f.qualifications[0].manifestFile, path.join(f.root, "fresh-floor-stage"), 20,
    { actualWindow: 300000, includeCollaborationModeInstructions: false });
  assert.equal(q.audit.passed, true); assert.equal(loaded.qualificationThreadIds.includes(q.audit.transcript.threadId), false);
  const sourceFile = path.join(q.manifest.packetDir, "request.txt"), request = await fs.readFile(sourceFile);
  const options = { evidence: q.reference, profile: loaded, binding: { request: { bytes: request.length, sha256: hash(request) } }, sourceFile };
  await assert.rejects(prepare.codexStageSelftestPacket(options), { code: "CODEX_STAGE_SELFTEST_INVALID" });
  await assert.rejects(prepare.codexStageSelftestPacket({ ...options, windowPolicy: policy }), { code: "CODEX_STAGE_SELFTEST_INVALID" });
  const verified = await prepare.codexStageSelftestPacket({ ...options, windowPolicy: floorPolicy });
  assert.equal(verified.stagePacket, true); assert.equal(verified.replay.passed, true);
  assert.equal(verified.replay.observedContextWindow, 300000); assert.deepEqual(verified.replay.windowCompatibility, floorAssessment(300000));
  const borrowed = await writeJson(path.join(f.root, "borrowed-floor-stage-as-historical-profile.json"), {
    ...f.profile, qualification: [q.reference, f.qualifications[1].reference, f.qualifications[2].reference] });
  await assert.rejects(adapter.loadCodexProfile(borrowed), { code: "CODEX_QUALIFICATION_INVALID" });
  const deployment = path.join(f.runDir, "deployment"); await fs.mkdir(deployment);
  const stage = { passed: true, profile: f.profileRef, evidence: q.reference, modelSelectionPolicy: "codex-explicit-model-selection-v1",
    checks: { profilePinned: true, stagePacket: true, channelReplayed: true }, windowCompatibility: verified.replay.windowCompatibility };
  for (const [kind, value] of Object.entries({
    instance: { passed: true }, "first-call": { passed: true },
    "codex-qualification": { passed: true, profile: f.profileRef, checks: { profilePinned: true, qualificationReplayed: true } },
    "codex-stage-selftest": stage,
  })) await writeJson(path.join(deployment, `verify-${kind}-001.json`), value);
  assert.ok(Object.values(await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir))).every(value => (value as Json).passed === true));
  const stageFile = path.join(deployment, "verify-codex-stage-selftest-001.json");
  for (const change of [{ policy }, { workingContextFloor: 258399, planningReserve: 48399 }, { warningCodes: [] }]) {
    await writeJson(stageFile, { ...stage, windowCompatibility: { ...stage.windowCompatibility, ...change } });
    assert.equal((await adapter.codexDeploymentChecks(await harness.loadRun(f.runDir)))["codex-stage-selftest"].passed, false,
      "a stage probe cannot invent another policy, frozen work budget or warning witness");
  }
});

for (const [name, options] of badAuthors) test(`synthetic v2 floor does not forgive ${name}`, async t => {
  const f = await fixture(t, { workingFloor: true }); await adapter.loadCodexProfile(f.profileRef); await author(f, options);
  await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  const failed = await readJson(path.join(f.runDir, "state", "req-0001", "codex.failure.json"));
  assert.ok(failed.findingCodes.length > 0);
  assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
});

test("synthetic v2 floor cannot substitute for the real explicit-off observation or launch mode", async t => {
  for (const [name, options] of [
    ["world section present", { actualWindow: 300000, change: (records: Json[]) => { records[5].payload.state.collaboration_mode = { mode: "default" }; } }],
    ["developer block present", { actualWindow: 300000, change: (records: Json[]) => { records[3].payload.content[0].text += "\n<collaboration_mode>Neutral forbidden block.</collaboration_mode>"; } }],
    ["launch option removed", { actualWindow: 300000, includeCollaborationModeInstructions: null }],
  ] as [string, LaunchOptions][]) await t.test(name, async t => {
    const f = await fixture(t, { workingFloor: true }); await adapter.loadCodexProfile(f.profileRef);
    const a = await author(f, options);
    if (name !== "launch option removed") assert.ok(a.audit.findings.includes("collaboration_mode_instructions_not_disabled"));
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }));
    assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
    assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
  });
});

test("synthetic v2 capacity compatibility cannot license unknown close or cleanup", async t => {
  for (const field of ["closeConfirmed", "cleanupConfirmed", "logsComplete"])
    await t.test(field, async t => {
      const f = await fixture(t, { workingFloor: true }); await adapter.loadCodexProfile(f.profileRef);
      const a = await author(f, { actualWindow: 300000, completionChange: completion => { completion[field] = false; } });
      assert.equal(a.audit.passed, true, "channel structure alone does not establish the physical process lifecycle");
      assert.equal(floorAssessment(a.audit.observedContextWindow).compatible, true);
      await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), (error: unknown) =>
        ["CODEX_LAUNCH_NOT_COMPLETED", "CODEX_AUTHOR_UNQUALIFIED"].includes((error as { code?: string }).code ?? ""));
      assert.equal(await fs.stat(path.join(f.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
      assert.equal((await harness.auditFinal(f.runDir, { write: false })).passed, false);
    });
});

test("synthetic v2 profile rejects malformed work policy and ambiguous historical downgrade", async t => {
  const f = await fixture(t, { workingFloor: true }); await adapter.loadCodexProfile(f.profileRef);
  const changes: [string, Json][] = [
    ["unknown policy", { windowPolicy: "unknown-working-policy" }], ["missing policy", { windowPolicy: undefined }],
    ["missing floor", { workingContextFloor: undefined }], ["fractional floor", { workingContextFloor: 258400.5 }],
    ["floor above measured capacity", { workingContextFloor: 475001, planningReserve: 265001 }],
    ["reserve silently restored to measurement", { planningReserve: 265000 }],
    ["measured window overwritten by floor", { observedContextWindow: qualifiedWindow }],
    ["v1 schema retaining v2 policy", { schemaVersion: "lightweight-codex-profile-v1" }],
    ["floor policy on legacy transport", { readerTransport: LEGACY }],
  ];
  for (const [index, [name, change]] of changes.entries()) await t.test(name, async () => {
    const ref = await writeJson(path.join(f.root, `malformed-floor-profile-${index}.json`), { ...f.profile, ...change });
    await assert.rejects(adapter.loadCodexProfile(ref), (error: unknown) => /^CODEX_(PROFILE|WINDOW|QUALIFICATION)/.test((error as { code?: string }).code ?? ""));
  });
  const original = await fs.readFile(f.profileRef.file);
  await writeJson(f.profileRef.file, { ...f.profile, workingContextFloor: 258399, planningReserve: 48399 });
  await assert.rejects(adapter.loadCodexProfile(f.profileRef), { code: "CODEX_PROFILE_CHANGED" });
  assert.notDeepEqual(await fs.readFile(f.profileRef.file), original, "this negative fixture really altered the registered profile bytes");
});

test("synthetic v2 publication cannot reinterpret an old or changed interrupted extraction", async t => {
  const historical = compatibility.codexWindowCompatibility({ qualifiedWindow: 475000, actualWindow: qualifiedWindow,
    planningInputTokens, planningReserve: 265000, policy });
  const missingFloor = { ...floorAssessment(qualifiedWindow) }; delete missingFloor.workingContextFloor;
  for (const [name, dto] of [
    ["old policy", historical], ["missing frozen floor", missingFloor],
    ["changed actual witness", { ...floorAssessment(qualifiedWindow), actualWindow: 258401 }],
    ["lowered but algebraically valid frozen budget", floorAssessment(qualifiedWindow, { workingContextFloor: 258399, planningReserve: 48399 })],
    ["suppressed warning", { ...floorAssessment(qualifiedWindow), warningCodes: [] }],
  ] as [string, Json][]) await t.test(name, async t => {
    const f = await fixture(t, { workingFloor: true }), a = await author(f, { actualWindow: qualifiedWindow });
    const interrupted = await interruptedExtraction(f, a, dto), before = await harness.loadRun(f.runDir);
    await assert.rejects(harness.publish(f.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_WINDOW_POLICY_INVALID" });
    assert.ok((await fs.readFile(interrupted.file)).equals(interrupted.bytes));
    assert.equal((await harness.loadRun(f.runDir)).chain.length, before.chain.length);
    for (const file of [path.join(f.runtime, "outbox", "resp-1.txt"), path.join(f.runDir, "state", "req-0001", "answer.txt"),
      path.join(f.runDir, "state", "req-0001", "publish.claim.json")])
      assert.equal(await fs.stat(file).then(() => true, () => false), false);
  });
});

test("synthetic v2 floor never rehabilitates old permanent failures", async t => {
  const f = await fixture(t, { workingFloor: true }), a = await author(f, { actualWindow: qualifiedWindow });
  await harness.publish(f.runDir, { epoch: 1, req: "req-0001" }); await received(f, a.answer);
  const stored = { auditRulesVersion: "codex-formal-v4", findingCodes: ["codex_context_window_changed"], verdict: { contaminated: true } };
  assert.deepEqual(adapter.codexPermanentAuditFindings(stored), ["codex_context_window_changed"]);
  const replay = await harness.auditRequest(f.runDir, "req-0001", { stored });
  assert.equal(replay.verdict.clean, false); assert.ok(replay.findingCodes.includes("codex_context_window_changed"));
  const rejected = await fixture(t, { workingFloor: true }); await author(rejected, { actualWindow: qualifiedWindow });
  const failureFile = path.join(rejected.runDir, "state", "req-0001", "codex.failure.json");
  await writeJson(failureFile, { schemaVersion: adapter.CODEX_AUDIT_SCHEMA, auditRulesVersion: "codex-formal-v4", label: "req-0001",
    findingCodes: ["codex_context_window_changed"], verdict: { contaminated: true }, detail: "Synthetic retained old-policy rejection." });
  const original = await fs.readFile(failureFile);
  await assert.rejects(harness.publish(rejected.runDir, { epoch: 1, req: "req-0001" }), { code: "CODEX_AUTHOR_UNQUALIFIED" });
  assert.ok((await fs.readFile(failureFile)).equals(original));
  assert.equal(await fs.stat(path.join(rejected.runtime, "outbox", "resp-1.txt")).then(() => true, () => false), false);
  assert.equal((await harness.auditFinal(rejected.runDir, { write: false })).passed, false);
});
