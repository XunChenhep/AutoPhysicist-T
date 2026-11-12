// Distinct Codex channel preflight only. Every transcript, answer, model/build identity and packet below is synthetic;
// no Codex process, model, relay, service, personal transcript or project history is used by this test file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const moduleOf = (name: string) => import(pathToFileURL(path.join(blindRoot, name)).href);
const channel = await moduleOf("codexChannel.mjs");
const readerModule = await moduleOf("codexPacketRead.mjs");
const packetModule = await moduleOf("packet.mjs");
const launcherModule = await moduleOf("codexLaunch.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the plain ESM harness consumes synthetic JSON fixtures of deliberately varied shapes
type Json = Record<string, any>;
type Fixture = { root: string; manifest: Json; records: Json[]; stdout: Json[]; answer: string };
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const jsonl = (records: Json[]) => Buffer.from(records.map(record => JSON.stringify(record) + "\n").join(""));
const copy = <T>(value: T): T => structuredClone(value);

test("Codex exact base: owned copies retain original bytes, source identity and historical argv", async t => {
  const root = await tempDirectory(t), bytes = Buffer.from("Synthetic qualified base.\r\nNo scientific answer.\n");
  const file = path.join(root, "基础 prompt.txt"), recordDir = path.join(root, "launch");
  await fs.writeFile(file, bytes); await fs.mkdir(recordDir);
  const pin = { base: { bytes: bytes.length, sha256: hash(bytes) } };
  const expected = { policy: channel.CODEX_EXACT_BASE_INSTRUCTIONS_POLICY, file, ...pin.base };
  assert.deepEqual((await channel.readCodexBaseInstructions(expected, pin)).bytes, bytes);
  const localFile = path.join(recordDir, "base-instructions.txt"); await fs.writeFile(localFile, bytes);
  const launch = { baseInstructions: { ...expected, file: localFile, source: expected } };
  assert.equal(await channel.validateCodexLaunchBaseInstructions({ launch, recordDir, pin, expected }), localFile);
  const args = { packetDir: root, manifestFile: path.join(root, "manifest.json"), readerFile: path.join(root, "reader.mjs") };
  const historical = channel.codexArguments(args), added = channel.codexArguments({ ...args, baseInstructionsFile: localFile });
  const override = added.indexOf(`model_instructions_file=${JSON.stringify(localFile.replaceAll("\\", "/"))}`);
  assert(override > 0); assert.equal(added[override - 1], "-c");
  assert.deepEqual([...added.slice(0, override - 1), ...added.slice(override + 1)], historical);
  assert.equal(await channel.validateCodexLaunchBaseInstructions({ launch: {}, recordDir, pin }), null);
  await assert.rejects(channel.validateCodexLaunchBaseInstructions({ launch: {}, recordDir, pin, expected }), { code: "CODEX_BASE_INSTRUCTIONS_MISSING" });
  assert.equal(await channel.validateCodexLaunchBaseInstructions({ launch: {}, recordDir, pin, expected, allowHistoricalUnpinned: true }), null);
  await fs.appendFile(localFile, "changed");
  await assert.rejects(channel.validateCodexLaunchBaseInstructions({ launch, recordDir, pin, expected }), { code: "CODEX_BASE_INSTRUCTIONS_CHANGED" });
});

test("Codex exact base: invalid policy, bytes, source, copies and links never authorize a replacement context", async t => {
  const root = await tempDirectory(t), bytes = Buffer.from("Synthetic base\n"), file = path.join(root, "base.txt");
  await fs.writeFile(file, bytes);
  const pin = { base: { bytes: bytes.length, sha256: hash(bytes) } }, expected = { policy: channel.CODEX_EXACT_BASE_INSTRUCTIONS_POLICY, file, ...pin.base };
  for (const reference of [undefined, {}, { ...expected, policy: "unknown" }, { ...expected, bytes: bytes.length + 1 },
    { ...expected, sha256: "f".repeat(64) }, { ...expected, extra: true }, { ...expected, file: "relative.txt" }])
    await assert.rejects(channel.readCodexBaseInstructions(reference, pin), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  for (const file of ["relative.txt", path.join(root, "x\nmodel=other"), path.join(root, "x\0")])
    assert.throws(() => channel.codexArguments({ packetDir: root, readerFile: file, manifestFile: file, baseInstructionsFile: file }), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  const recordDir = path.join(root, "launch"); await fs.mkdir(recordDir);
  const localFile = path.join(recordDir, "base-instructions.txt"); await fs.writeFile(localFile, bytes);
  for (const value of [null, {}, { ...expected, file: localFile, source: { ...expected, file: path.join(root, "foreign") } },
    { ...expected, source: expected }, { ...expected, file: localFile, source: expected, extra: true },
    { ...expected, file: localFile, source: expected, policy: channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY }])
    await assert.rejects(channel.validateCodexLaunchBaseInstructions({ launch: { baseInstructions: value }, recordDir, pin, expected }), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  await fs.writeFile(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]));
  await assert.rejects(channel.readCodexBaseInstructions(expected, pin), { code: "CODEX_BASE_INSTRUCTIONS_CHANGED" });
  await fs.writeFile(file, bytes); await fs.link(file, path.join(root, "hardlinked.txt"));
  await assert.rejects(channel.readCodexBaseInstructions(expected, pin), { code: "CODEX_BASE_INSTRUCTIONS_REDIRECTED" });
  const actual = path.join(root, "actual"); await fs.mkdir(actual); await fs.writeFile(path.join(actual, "base.txt"), bytes);
  const redirect = path.join(root, "redirect"); await fs.symlink(actual, redirect, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(channel.readCodexBaseInstructions({ ...expected, file: path.join(redirect, "base.txt") }, pin), { code: "CODEX_BASE_INSTRUCTIONS_REDIRECTED" });
});

test("Codex exact base: launch binds its owned copy even when a synthetic executable is missing; invalid source stops before effects", async t => {
  const f = await fixture(t), bytes = Buffer.from("Synthetic base instructions only.\n"), file = path.join(f.root, "base.txt");
  await fs.writeFile(file, bytes);
  const pin = { model: "neutral-model", base: { bytes: bytes.length, sha256: hash(bytes) } };
  const reference = { policy: channel.CODEX_EXACT_BASE_INSTRUCTIONS_POLICY, file, ...pin.base };
  const manifestFile = path.join(f.root, "manifest.json"); await fs.writeFile(manifestFile, JSON.stringify(f.manifest));
  const recordDir = path.join(f.root, "owned-launch");
  const result = await launcherModule.launchCodex({ executable: path.join(f.root, "nonexistent-MUST-NOT-LAUNCH.exe"), manifestFile, recordDir,
    sessionsRoot: path.join(f.root, "unused-sessions"), authorModel: "neutral-model", pin, baseInstructions: reference });
  assert.equal(result.passed, false); assert.equal(result.completion.pid, null);
  assert.deepEqual(await fs.readFile(path.join(recordDir, "base-instructions.txt")), bytes);
  const launch = JSON.parse(await fs.readFile(path.join(recordDir, "launch.json"), "utf8"));
  assert.deepEqual(launch.baseInstructions.source, reference);
  assert(launch.args.some((v: string) => v.startsWith("model_instructions_file=")));
  const refused = path.join(f.root, "refused-launch");
  await assert.rejects(launcherModule.launchCodex({ executable: path.join(f.root, "nonexistent-MUST-NOT-LAUNCH.exe"), manifestFile, recordDir: refused,
    sessionsRoot: path.join(f.root, "unused-sessions"), authorModel: "neutral-model", pin, baseInstructions: { ...reference, sha256: "f".repeat(64) } }), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  await assert.rejects(fs.lstat(refused), { code: "ENOENT" });
});
const response = (payload: Json): Json => ({ type: "response_item", payload });
const message = (role: string, text: string, phase?: string): Json => response({ type: "message", role,
  ...(phase ? { phase } : {}), content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
const environment = (cwd: string) => `<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-10-04</current_date>\n  <timezone>UTC</timezone>\n  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>`;

async function fixture(t: test.TestContext, options: { wrapped?: boolean; route?: "parts" | "request" | "wrapped" | "none" } = {}): Promise<Fixture> {
  const root = await tempDirectory(t);
  const request = options.wrapped ? `Synthetic request only.\n${"界x".repeat(1001)}\nEnd of synthetic request.\n`
    : Array.from({ length: 100 }, (_, n) => `Synthetic line ${n}: ${"plain synthetic input; ".repeat(12)}\n`).join("");
  const instruction = await channel.loadCodexInstruction();
  const manifest = await packetModule.writePacket({ packetDir: path.join(root, "packet"), requestBytes: Buffer.from(request), instruction });
  const read = await readerModule.packetReader(manifest);
  const answer = "Synthetic final answer.\nNothing here is research or a scientific pass.\n";
  const records: Json[] = [
    { type: "session_meta", payload: { id: "synthetic-codex-thread", source: "exec", cwd: manifest.packetDir,
      cli_version: "synthetic-cli-build-1", base_instructions: { text: "Generic system instruction for an offline synthetic fixture." } } },
    { type: "turn_context", payload: { turn_id: "synthetic-turn-1", approval_policy: "never", sandbox_policy: { type: "read-only" }, model: "synthetic-model-1" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "synthetic-turn-1", model_context_window: 123456 } },
    message("developer", "Generic skill catalogue for the synthetic fixture; no project instructions."),
    message("user", environment(manifest.packetDir)), message("user", channel.CODEX_SPAWN),
    response({ type: "reasoning", summary: [{ type: "summary_text", text: "Synthetic plain reasoning summary." }] }),
  ];
  const route = options.route ?? "parts";
  const names = ["INSTRUCTION.txt", "INDEX.txt", ...(route === "parts" ? manifest.parts.map((part: Json) => part.file)
    : route === "request" ? ["request.txt"] : route === "wrapped" ? ["request.wrapped.txt"] : [])];
  for (const [n, file_name] of names.entries()) {
    const call_id = `synthetic-read-${n + 1}`;
    records.push(response({ type: "function_call", name: readerModule.CODEX_READ_TOOL, call_id, arguments: JSON.stringify({ file_name }) }));
    records.push(response({ type: "function_call_output", call_id,
      output: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(await read({ file_name })) }] }) }));
  }
  records.push(message("assistant", answer, "final_answer"),
    { type: "event_msg", payload: { type: "task_complete", turn_id: "synthetic-turn-1", last_agent_message: answer } },
    { type: "token_usage_record", payload: { input_tokens: 1, output_tokens: 1 } });
  const stdout = [{ type: "thread.started", thread_id: "synthetic-codex-thread" },
    { type: "item.completed", item: { id: "synthetic-final", type: "agent_message", text: answer } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  return { root, manifest, records, stdout, answer };
}

const audit = (f: Fixture, overrides: Json = {}) => channel.auditCodexChannel({ transcriptBytes: jsonl(f.records), stdoutBytes: jsonl(f.stdout),
  exitCode: 0, manifest: f.manifest, ...overrides });
const items = (f: Fixture, kind: string) => f.records.filter(record => record.type === "response_item" && record.payload.type === kind);
const changedOutput = (f: Fixture, change: (shown: Json) => void) => {
  const output = items(f, "function_call_output")[0].payload;
  const outer = JSON.parse(output.output), shown = JSON.parse(outer.content[0].text);
  change(shown); outer.content[0].text = JSON.stringify(shown); output.output = JSON.stringify(outer);
};
function removeReads(f: Fixture, names: string[]) {
  const ids = new Set(items(f, "function_call").filter(record => names.includes(JSON.parse(record.payload.arguments).file_name)).map(record => record.payload.call_id));
  f.records = f.records.filter(record => !ids.has(record.payload?.call_id));
}
function withReadBridge(f: Fixture): Fixture {
  for (const record of f.records) {
    if (record.type !== "response_item") continue;
    const item = record.payload;
    if (item.type === "function_call") record.payload = { type: "custom_tool_call", name: "exec", status: "completed", call_id: item.call_id,
      input: `text(await tools.mcp__ap_packet__read_packet({file_name:${JSON.stringify(JSON.parse(item.arguments).file_name)}}));` };
    else if (item.type === "function_call_output") record.payload = { type: "custom_tool_call_output", call_id: item.call_id, output: [
      { type: "input_text", text: "Script completed\nWall time 0.01 seconds\nOutput:\n" }, { type: "input_text", text: item.output },
    ] };
  }
  return f;
}
function withMidnight(f: Fixture, dates = { from: "2026-10-04", to: "2026-10-05", timezone: "Europe/Berlin",
  initialAt: "2026-10-04T21:59:29.858Z", updateAt: "2026-10-04T22:00:01.048Z" }): Fixture {
  for (const record of f.records) record.timestamp = dates.initialAt;
  const initial = items(f, "message").find(record => record.payload.role === "user" && record.payload.content[0].text.startsWith("<environment_context>"))!;
  initial.payload.content[0].text = environment(f.manifest.packetDir).replace("2026-10-04", dates.from).replace("<timezone>UTC</timezone>", `<timezone>${dates.timezone}</timezone>`);
  const filesystem = /<filesystem>.*<\/filesystem>/.exec(initial.payload.content[0].text)![0];
  f.records.splice(f.records.indexOf(initial) + 1, 0, { timestamp: dates.initialAt, type: "world_state", payload: { full: true, state: {
    agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false, plugins_instructions: false,
    context_window_guidance: "", model: "synthetic-model-1", environments: {
      environments: { local: { cwd: f.manifest.packetDir, status: "available", shell: "powershell" } }, current_date: dates.from, timezone: dates.timezone, filesystem,
    },
  } } });
  const update = message("user", `<environment_context>\n  <current_date>${dates.to}</current_date>\n  <timezone>${dates.timezone}</timezone>\n  ${filesystem}\n</environment_context>`);
  update.timestamp = new Date(Date.parse(dates.updateAt) - 5).toISOString();
  const delta = { timestamp: dates.updateAt, type: "world_state", payload: { full: false, state: { environments: { current_date: dates.to } } } };
  f.records.splice(f.records.indexOf(items(f, "function_call")[0]), 0, update, delta);
  for (const record of f.records) if (record.payload?.phase === "final_answer" || record.payload?.type === "task_complete") record.timestamp = dates.updateAt;
  return f;
}
async function refused(f: Fixture, code?: string, overrides: Json = {}) {
  const result = await audit(f, overrides);
  assert.equal(result.passed, false, JSON.stringify(result));
  if (code) assert.ok(result.findings.includes(code), `${code}: ${JSON.stringify(result.findings)}`);
}

test("Codex channel: synthetic exec, whole registered MCP reads and final plus CLI completion pass; context is explicitly enrolled then pinned", async t => {
  const f = await fixture(t);
  assert.ok(f.manifest.parts.length >= 2, "coverage includes multiple packet parts");
  const first = await audit(f);
  assert.deepEqual([first.passed, first.findings, first.contextPinned, first.reads.allParts], [true, [], false, true]);
  assert.equal(first.schemaVersion, channel.CODEX_CHANNEL);
  assert.equal(first.auditRulesVersion, "codex-channel-v2");
  assert.deepEqual(first.environmentUpdates, []);
  assert.deepEqual(first.context, { cliVersion: "synthetic-cli-build-1", model: "synthetic-model-1",
    base: { bytes: Buffer.byteLength(f.records[0].payload.base_instructions.text), sha256: hash(f.records[0].payload.base_instructions.text) },
    developers: [{ bytes: Buffer.byteLength(items(f, "message")[0].payload.content[0].text), sha256: hash(items(f, "message")[0].payload.content[0].text) }] });
  assert.deepEqual(first.answer, { bytes: Buffer.byteLength(f.answer), sha256: hash(f.answer), channel: "codex_final_answer_plus_cli_completion", text: f.answer });
  assert.deepEqual(first.transcript, { sha256: hash(jsonl(f.records)), bytes: jsonl(f.records).length, threadId: "synthetic-codex-thread" });
  assert.equal(first.instruction.version, "lightweight-codex-instruction-v1");
  assert.equal(first.observedContextWindow, 123456, "an observed synthetic window is disclosed, never replaced with a desired capacity");
  assert.ok(first.limitations.some((text: string) => /not a Claude/i.test(text)));
  assert.ok(first.limitations.some((text: string) => /does not authorize publication/i.test(text)));
  const pinned = await audit(f, { pin: first.context });
  assert.deepEqual([pinned.passed, pinned.contextPinned, pinned.context], [true, true, first.context]);
});

test("Codex channel: one whole request or its registered wrapped view is sufficient; partial parts are not a full request", async t => {
  for (const route of ["request", "wrapped"] as const) await t.test(route, async t => {
    const f = await fixture(t, { wrapped: route === "wrapped", route });
    const result = await audit(f);
    assert.deepEqual([result.passed, result.reads.allParts], [true, false], JSON.stringify(result.findings));
    assert.ok(result.reads.files.includes(route === "request" ? "request.txt" : "request.wrapped.txt"));
  });
  await t.test("missing one part", async t => {
    const f = await fixture(t); removeReads(f, [f.manifest.parts.at(-1).file]);
    await refused(f, "request_not_read_whole");
  });
  await t.test("explicit non-full-read preflight mode does not imply full request read", async t => {
    const f = await fixture(t, { route: "none" });
    await refused(f, "request_not_read_whole");
    const result = await audit(f, { requireAllParts: false });
    assert.deepEqual([result.passed, result.reads.allParts], [true, false]);
  });
});

test("Codex base format policy: only explicitly bound terminal empty lines are compatible; raw context stays unchanged", async t => {
  const f = await fixture(t), original = "Synthetic qualified base.\nInterior line.\n\n";
  f.records[0].payload.base_instructions.text = original;
  const enrolled = await audit(f), pin = enrolled.context;
  const file = path.join(f.root, "qualified-base.txt"); await fs.writeFile(file, original);
  const reference = { policy: channel.CODEX_TERMINAL_EMPTY_LINES_BASE_INSTRUCTIONS_POLICY, file, ...pin.base };
  const recordDir = path.join(f.root, "format-launch"); await fs.mkdir(recordDir);
  const localFile = path.join(recordDir, "base-instructions.txt"); await fs.writeFile(localFile, original);
  const owned = { ...reference, file: localFile, source: reference };
  assert.equal(await channel.validateCodexLaunchBaseInstructions({ launch: { baseInstructions: owned }, recordDir, pin, expected: reference }), localFile);
  await assert.rejects(channel.validateCodexLaunchBaseInstructions({ launch: { baseInstructions: { ...owned,
    policy: channel.CODEX_EXACT_BASE_INSTRUCTIONS_POLICY } }, recordDir, pin, expected: reference }), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  for (const tail of ["", "\n", "\n\n\n", "\r\n", "\n\r\n\n"]) await t.test(`terminal ${JSON.stringify(tail)}`, async () => {
    const text = "Synthetic qualified base.\nInterior line." + tail;
    f.records[0].payload.base_instructions.text = text;
    const result = await audit(f, { pin, baseInstructions: reference });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.deepEqual(result.context.base, { bytes: Buffer.byteLength(text), sha256: hash(text) });
    assert.deepEqual(result.contextCompatibility, { policy: reference.policy, expectedRawBase: pin.base,
      observedRawBase: result.context.base, expectedCanonicalBase: { bytes: Buffer.byteLength("Synthetic qualified base.\nInterior line."), sha256: hash("Synthetic qualified base.\nInterior line.") },
      observedCanonicalBase: { bytes: Buffer.byteLength("Synthetic qualified base.\nInterior line."), sha256: hash("Synthetic qualified base.\nInterior line.") }, nonBaseExact: true, compatible: true });
  });
  f.records[0].payload.base_instructions.text = "Synthetic qualified base.\nInterior line.";
  for (const baseInstructions of [undefined, { ...reference, policy: channel.CODEX_EXACT_BASE_INSTRUCTIONS_POLICY }]) {
    const result = await audit(f, { pin, ...(baseInstructions ? { baseInstructions } : {}) });
    assert.equal(result.passed, false); assert(result.findings.includes("untested_codex_context"));
    assert.equal(Object.hasOwn(result, "contextCompatibility"), false, "old policy/absence retains strict shape and semantics");
  }
  for (const text of ["Synthetic qualified base.\nInterior line. ", "Synthetic qualified base.\r\nInterior line.",
    "Synthetic qualified base.\nInterior line.\r", " Synthetic qualified base.\nInterior line.",
    "Synthetic changed base.\nInterior line.", "Synthetic qualified base.\nInterior line.\nMEMORY_SUMMARY"]) {
    f.records[0].payload.base_instructions.text = text;
    await refused(f, "untested_codex_context", { pin, baseInstructions: reference });
  }
  f.records[0].payload.base_instructions.text = original;
  const developer = items(f, "message").find(r => r.payload.role === "developer")!;
  developer.payload.content[0].text += "\n";
  const changedDeveloper = await audit(f, { pin, baseInstructions: reference });
  assert.equal(changedDeveloper.contextCompatibility.nonBaseExact, false);
  assert.equal(changedDeveloper.passed, false); assert(changedDeveloper.findings.includes("untested_codex_context"));
  developer.payload.content[0].text = developer.payload.content[0].text.slice(0, -1);
  await assert.rejects(audit(f, { pin, baseInstructions: { ...reference, sha256: "f".repeat(64) } }), { code: "CODEX_BASE_INSTRUCTIONS_INVALID" });
  await fs.appendFile(file, "\n");
  await assert.rejects(audit(f, { pin, baseInstructions: reference }), { code: "CODEX_BASE_INSTRUCTIONS_CHANGED" });
});

test("Codex channel parser: only complete UTF-8 JSONL is settled, without silently discarding partial records", () => {
  const records = [{ type: "session_meta", payload: { source: "exec" } }];
  const bytes = jsonl(records), parsed = channel.parseCodexTranscript(bytes);
  assert.deepEqual([parsed.records, parsed.errors, parsed.sha256], [records, [], hash(bytes)]);
  assert.ok(channel.parseCodexTranscript(bytes.subarray(0, -1)).errors.includes("transcript_unsettled"));
  assert.ok(channel.parseCodexTranscript(Buffer.concat([bytes, Buffer.from('{"type":')])).errors.includes("malformed_line_2"));
  assert.ok(channel.parseCodexTranscript(Buffer.from([0xff, 0x0a])).errors.includes("transcript_not_utf8"));
});

test("Codex channel: isolated negative transcript mutations refuse desktop/encrypted dispatch, injected memory, unknown records, spawn edits and unpinned context changes", async t => {
  const original = await fixture(t), pin = (await audit(original)).context;
  const cases: { name: string; code: string; change: (f: Fixture) => void }[] = [
    { name: "desktop source", code: "not_fresh_codex_exec", change: f => { f.records[0].payload.source = "desktop"; } },
    { name: "parent thread", code: "not_fresh_codex_exec", change: f => { f.records[0].payload.parent_thread_id = "synthetic-parent"; } },
    { name: "encrypted task item", code: "unverifiable_agent_dispatch", change: f => { f.records.push(response({ type: "agent_message", encrypted_content: "synthetic-not-private" })); } },
    { name: "encrypted user message", code: "unverifiable_agent_dispatch", change: f => { items(f, "message").find(record => record.payload.role === "user")!.payload.content.push({ type: "encrypted_content", data: "synthetic" }); } },
    { name: "inherited memory in base", code: "injected_project_context", change: f => { f.records[0].payload.base_instructions.text += " MEMORY_SUMMARY synthetic memory"; } },
    { name: "project developer instruction", code: "injected_project_context", change: f => { items(f, "message")[0].payload.content[0].text += " <user_instructions>synthetic</user_instructions>"; } },
    { name: "unknown record", code: "unknown_transcript_record", change: f => { f.records.push({ type: "synthetic_unknown_record", payload: {} }); } },
    { name: "unknown context event", code: "unknown_context_event", change: f => { f.records.push({ type: "event_msg", payload: { type: "synthetic_unknown_event" } }); } },
    { name: "unknown response item", code: "unknown_response_item", change: f => { f.records.push(response({ type: "synthetic_unknown_item" })); } },
    { name: "unknown message role", code: "unknown_message_role", change: f => { f.records.push(message("system", "Unexpected synthetic role.")); } },
    { name: "spawn extra user message", code: "operator_input_or_spawn_difference", change: f => { f.records.push(message("user", "An extra synthetic operator instruction.")); } },
    { name: "spawn text changed", code: "operator_input_or_spawn_difference", change: f => { items(f, "message").find(record => record.payload.content[0].text === channel.CODEX_SPAWN)!.payload.content[0].text += " Extra."; } },
    { name: "wrong packet cwd", code: "author_cwd_not_packet", change: f => { f.records[0].payload.cwd = path.dirname(f.manifest.packetDir); } },
    { name: "environment grants write", code: "unexpected_environment_context", change: f => { items(f, "message").find(record => record.payload.content[0].text.startsWith("<environment_context>"))!.payload.content[0].text = environment(f.manifest.packetDir).replace('access="read"', 'access="write"'); } },
    { name: "writable sandbox", code: "context_not_read_only_single_turn", change: f => { f.records[1].payload.sandbox_policy.type = "workspace-write"; } },
    { name: "second turn context", code: "context_not_read_only_single_turn", change: f => { f.records.push(copy(f.records[1])); } },
    { name: "wrong model pin", code: "untested_codex_context", change: f => { f.records[1].payload.model = "synthetic-other-model"; } },
    { name: "wrong CLI build pin", code: "untested_codex_context", change: f => { f.records[0].payload.cli_version = "synthetic-other-build"; } },
    { name: "generic base instruction changed", code: "untested_codex_context", change: f => { f.records[0].payload.base_instructions.text += " Different generic instruction."; } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => { const f = copy(original); entry.change(f); await refused(f, entry.code, { pin }); });
});

test("Codex channel: malformed, duplicate, missing, truncated or foreign MCP reads do not witness a whole registered file", async t => {
  const original = await fixture(t);
  const cases: { name: string; code: string; change: (f: Fixture) => void }[] = [
    { name: "missing output", code: "tool_result_missing_or_duplicate", change: f => { f.records.splice(f.records.indexOf(items(f, "function_call_output")[0]), 1); } },
    { name: "duplicate output", code: "tool_result_missing_or_duplicate", change: f => { f.records.push(copy(items(f, "function_call_output")[0])); } },
    { name: "duplicate call id", code: "tool_result_missing_or_duplicate", change: f => { f.records.push(copy(items(f, "function_call")[0])); } },
    { name: "unpaired output", code: "unpaired_tool_result", change: f => { const extra = copy(items(f, "function_call_output")[0]); extra.payload.call_id = "synthetic-unpaired"; f.records.push(extra); } },
    { name: "other tool", code: "author_called_other_tool", change: f => { items(f, "function_call")[0].payload.name = "synthetic_shell_tool"; } },
    { name: "malformed arguments", code: "read_outside_registered_packet", change: f => { items(f, "function_call")[0].payload.arguments = "{"; } },
    { name: "arguments carry an extra query", code: "read_outside_registered_packet", change: f => { items(f, "function_call")[0].payload.arguments = JSON.stringify({ file_name: "INSTRUCTION.txt", query: "synthetic" }); } },
    { name: "traversal argument", code: "read_outside_registered_packet", change: f => { items(f, "function_call")[0].payload.arguments = JSON.stringify({ file_name: "../request.txt" }); } },
    { name: "absolute argument", code: "read_outside_registered_packet", change: f => { items(f, "function_call")[0].payload.arguments = JSON.stringify({ file_name: path.join(f.manifest.packetDir, "INSTRUCTION.txt") }); } },
    { name: "wrong reported file", code: "read_result_not_registered_whole_file", change: f => { changedOutput(f, shown => { shown.file_name = "request.txt"; }); } },
    { name: "wrong hash", code: "read_result_not_registered_whole_file", change: f => { changedOutput(f, shown => { shown.sha256 = "0".repeat(64); }); } },
    { name: "wrong byte count", code: "read_result_not_registered_whole_file", change: f => { changedOutput(f, shown => { shown.bytes++; }); } },
    { name: "truncated shown text", code: "read_result_not_registered_whole_file", change: f => { changedOutput(f, shown => { shown.text = shown.text.slice(0, -1); }); } },
    { name: "malformed output", code: "read_result_not_registered_whole_file", change: f => { items(f, "function_call_output")[0].payload.output = "{"; } },
    { name: "tool error", code: "read_result_not_registered_whole_file", change: f => { const item = items(f, "function_call_output")[0].payload; const output = JSON.parse(item.output); output.isError = true; item.output = JSON.stringify(output); } },
    { name: "extra MCP outer fields", code: "read_result_not_registered_whole_file", change: f => { const item = items(f, "function_call_output")[0].payload; const output = JSON.parse(item.output); output.synthetic_extra = "Not the registered reader result."; item.output = JSON.stringify(output); } },
    { name: "extra MCP content block fields", code: "read_result_not_registered_whole_file", change: f => { const item = items(f, "function_call_output")[0].payload; const output = JSON.parse(item.output); output.content[0].synthetic_extra = "Not the registered reader result."; item.output = JSON.stringify(output); } },
    { name: "extra whole-file result fields", code: "read_result_not_registered_whole_file", change: f => { changedOutput(f, shown => { shown.synthetic_extra = "Not the registered reader result."; }); } },
    { name: "no instruction read", code: "instruction_or_index_not_read", change: f => { removeReads(f, ["INSTRUCTION.txt"]); } },
    { name: "no index read", code: "instruction_or_index_not_read", change: f => { removeReads(f, ["INDEX.txt"]); } },
    { name: "whole reads inserted after final", code: "tool_read_after_final_delivery", change: f => {
      const reads = f.records.filter(record => record.type === "response_item" && ["function_call", "function_call_output"].includes(record.payload.type));
      f.records = [...f.records.filter(record => !reads.includes(record)), ...reads];
    } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => { const f = copy(original); entry.change(f); await refused(f, entry.code); });
});

test("Codex channel: incomplete/mismatched final deliveries, interruptions, multiple turns and nonzero CLI exit are not completed answers", async t => {
  const original = await fixture(t);
  const cases: { name: string; code: string; change: (f: Fixture) => void; overrides?: Json }[] = [
    { name: "task complete has different answer", code: "final_delivery_mismatch", change: f => { f.records.find(record => record.payload?.type === "task_complete")!.payload.last_agent_message = "Different synthetic answer."; } },
    { name: "final not in final phase", code: "final_delivery_mismatch", change: f => { items(f, "message").find(record => record.payload.role === "assistant")!.payload.phase = "commentary"; } },
    { name: "duplicate final", code: "final_delivery_mismatch", change: f => { f.records.push(copy(items(f, "message").find(record => record.payload.role === "assistant")!)); } },
    { name: "complete belongs to another turn", code: "completion_unsettled_or_multiple_turns", change: f => { f.records.find(record => record.payload?.type === "task_complete")!.payload.turn_id = "synthetic-other-turn"; } },
    { name: "record carries another turn identity", code: "foreign_turn_record", change: f => { items(f, "message")[0].payload.internal_chat_message_metadata_passthrough = { turn_id: "synthetic-other-turn" }; } },
    { name: "duplicate task completion", code: "completion_unsettled_or_multiple_turns", change: f => { f.records.push(copy(f.records.find(record => record.payload?.type === "task_complete")!)); } },
    { name: "interruption", code: "interruption_error_or_compaction", change: f => { f.records.push({ type: "event_msg", payload: { type: "turn_aborted" } }); } },
    { name: "compaction", code: "interruption_error_or_compaction", change: f => { f.records.push({ type: "event_msg", payload: { type: "context_compacted" } }); } },
    { name: "CLI final differs", code: "stdout_final_mismatch", change: f => { f.stdout[1].item.text = "Different synthetic CLI final."; } },
    { name: "CLI thread differs", code: "cli_completion_not_confirmed", change: f => { f.stdout[0].thread_id = "synthetic-other-thread"; } },
    { name: "CLI extra different thread", code: "cli_completion_not_confirmed", change: f => { f.stdout.push({ type: "thread.started", thread_id: "synthetic-other-thread" }); } },
    { name: "CLI missing completion", code: "cli_completion_not_confirmed", change: f => { f.stdout.pop(); } },
    { name: "CLI turn failed", code: "cli_completion_not_confirmed", change: f => { f.stdout.push({ type: "turn.failed", error: { message: "Synthetic failure." } }); } },
    { name: "CLI duplicate completion", code: "cli_completion_not_confirmed", change: f => { f.stdout.push(copy(f.stdout.at(-1)!)); } },
    { name: "unknown CLI event", code: "unknown_stdout_record", change: f => { f.stdout.push({ type: "synthetic_unknown_cli_event" }); } },
    { name: "CLI error item", code: "cli_item_error", change: f => { f.stdout.push({ type: "item.completed", item: { type: "error", message: "Synthetic unexpected CLI error." } }); } },
    { name: "nonzero exit", code: "cli_completion_not_confirmed", change: () => {}, overrides: { exitCode: 1 } },
    { name: "partial transcript", code: "transcript_unsettled", change: () => {}, overrides: { transcriptBytes: jsonl(original.records).subarray(0, -1) } },
    { name: "partial stdout JSON", code: "stdout_unreadable", change: () => {}, overrides: { stdoutBytes: Buffer.from('{"type":"turn.completed"') } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => { const f = copy(original); entry.change(f); await refused(f, entry.code, entry.overrides); });
});

test("Codex channel: the registered packet identity and its files are recomputed, not trusted from author results or mutable manifest metadata", async t => {
  await t.test("equivalent metadata property order", async t => {
    const f = await fixture(t);
    f.manifest.files = Object.fromEntries(Object.entries(f.manifest.files).reverse().map(([name, identity]) => [name, { bytes: (identity as Json).bytes, sha256: (identity as Json).sha256 }]));
    assert.equal((await audit(f)).passed, true, "JSON property order is not an identity change");
  });
  await t.test("instruction identity changed", async t => { const f = await fixture(t); f.manifest.instruction.sha256 = "0".repeat(64); await refused(f, "packet_identity_changed"); });
  await t.test("manifest file identity changed", async t => { const f = await fixture(t); f.manifest.files["INDEX.txt"].bytes++; await refused(f, "packet_manifest_changed"); });
  await t.test("empty parts cannot manufacture full coverage", async t => {
    const f = await fixture(t, { route: "none" }); f.manifest.parts = [];
    await refused(f, "packet_parts_changed"); await refused(f, "request_not_read_whole");
  });
  await t.test("parts reordered", async t => { const f = await fixture(t); f.manifest.parts.reverse(); await refused(f, "packet_parts_changed"); });
  await t.test("part reassigned to already-read instruction", async t => { const f = await fixture(t); f.manifest.parts[0].file = "INSTRUCTION.txt"; await refused(f, "packet_parts_changed"); });
  await t.test("part byte count changed", async t => { const f = await fixture(t); f.manifest.parts[0].bytes++; await refused(f, "packet_parts_changed"); });
  await t.test("part hash changed", async t => { const f = await fixture(t); f.manifest.parts[0].sha256 = "0".repeat(64); await refused(f, "packet_parts_changed"); });
  await t.test("packet file changed after reads", async t => { const f = await fixture(t); await fs.appendFile(path.join(f.manifest.packetDir, "INDEX.txt"), "Synthetic mutation.\n"); await refused(f, "packet_file_changed:INDEX.txt"); });
  await t.test("request changed after reads", async t => { const f = await fixture(t); await fs.appendFile(path.join(f.manifest.packetDir, "request.txt"), "Synthetic mutation.\n"); await refused(f, "packet_identity_changed"); });
});

test("Codex packet reader: serves exact whole bytes and refuses queries, aliases, traversal and files not in its manifest", async t => {
  const f = await fixture(t), read = await readerModule.packetReader(f.manifest);
  for (const file_name of Object.keys(f.manifest.files)) {
    const bytes = await fs.readFile(path.join(f.manifest.packetDir, ...file_name.split("/")));
    assert.deepEqual(await read({ file_name }), { file_name, bytes: bytes.length, sha256: hash(bytes), text: bytes.toString("utf8") });
  }
  for (const input of [{}, { file_name: "not-registered.txt" }, { file_name: "../request.txt" }, { file_name: "parts/../../request.txt" },
    { file_name: "./request.txt" }, { file_name: "parts\\part-001.txt" }, { file_name: path.join(f.manifest.packetDir, "request.txt") },
    { file_name: "request.txt", offset: 0 }, { file_name: 7 }]) await assert.rejects(read(input), { code: "CODEX_UNREGISTERED_READ" });
});

test("Codex packet reader: mutation, incomplete registration, invalid registered paths and non-UTF-8 bytes fail closed", async t => {
  await t.test("mutation before startup", async t => { const f = await fixture(t); await fs.appendFile(path.join(f.manifest.packetDir, "request.txt"), "x"); await assert.rejects(readerModule.packetReader(f.manifest), { code: "CODEX_PACKET_CHANGED" }); });
  await t.test("mutation after startup", async t => { const f = await fixture(t), read = await readerModule.packetReader(f.manifest); await fs.appendFile(path.join(f.manifest.packetDir, "INDEX.txt"), "x"); await assert.rejects(read({ file_name: "INDEX.txt" }), { code: "CODEX_PACKET_CHANGED" }); });
  await t.test("incomplete manifest", async t => { const f = await fixture(t); delete f.manifest.files["request.txt"]; await assert.rejects(readerModule.packetReader(f.manifest), { code: "CODEX_PACKET_INCOMPLETE" }); });
  await t.test("invalid registered traversal", async t => { const f = await fixture(t); f.manifest.files["../request.txt"] = f.manifest.files["request.txt"]; await assert.rejects(readerModule.packetReader(f.manifest), { code: "CODEX_PACKET_NAME" }); });
  await t.test("invalid registered absolute path", async t => { const f = await fixture(t); f.manifest.files[path.join(f.manifest.packetDir, "request.txt")] = f.manifest.files["request.txt"]; await assert.rejects(readerModule.packetReader(f.manifest), { code: "CODEX_PACKET_NAME" }); });
  await t.test("non UTF-8 registered file", async t => {
    const f = await fixture(t), bytes = Buffer.from([0xff, 0x0a]); await fs.writeFile(path.join(f.manifest.packetDir, "request.txt"), bytes);
    f.manifest.files["request.txt"] = { sha256: hash(bytes), bytes: bytes.length };
    await assert.rejects(readerModule.packetReader(f.manifest), { code: "CODEX_PACKET_CHANGED" });
  });
});

test("Codex packet reader: refuses directory links at startup and when a registered parent is redirected after startup", async t => {
  await t.test("packet root junction", async t => {
    const f = await fixture(t), link = path.join(f.root, "packet-link");
    await fs.symlink(f.manifest.packetDir, link, process.platform === "win32" ? "junction" : "dir");
    try { await assert.rejects(readerModule.packetReader({ ...f.manifest, packetDir: link }), { code: "CODEX_PACKET_LINK" }); }
    finally { await fs.unlink(link).catch(() => fs.rmdir(link)); }
  });
  await t.test("parts parent redirected after startup", async t => {
    const f = await fixture(t), read = await readerModule.packetReader(f.manifest), parts = path.join(f.manifest.packetDir, "parts"), target = path.join(f.root, "moved-parts");
    await fs.rename(parts, target); await fs.symlink(target, parts, process.platform === "win32" ? "junction" : "dir");
    try {
      await assert.rejects(read({ file_name: f.manifest.parts[0].file }), { code: "CODEX_PACKET_LINK" });
      await refused(f, "packet_path_or_bytes_unsafe");
    }
    finally { await fs.unlink(parts).catch(() => fs.rmdir(parts)); }
  });
});

test("Codex packet stdio JSON-RPC exposes only one whole-file read tool and returns protocol/tool errors without performing other actions", async t => {
  const f = await fixture(t), manifestFile = path.join(f.root, "manifest.json");
  await fs.writeFile(manifestFile, JSON.stringify(f.manifest));
  const requests = [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_packet", arguments: { file_name: "request.txt" } } }),
    JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "read_packet", arguments: { file_name: "../request.txt" } } }),
    JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "shell", arguments: {} } }),
    JSON.stringify({ jsonrpc: "2.0", id: 6, method: "resources/list" }),
    JSON.stringify({ jsonrpc: "2.0", id: 7, method: "resources/templates/list" }),
    JSON.stringify({ jsonrpc: "2.0", id: 8, method: "prompts/list" }),
    JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }),
    JSON.stringify({ jsonrpc: "2.0", id: 10, method: "synthetic/unknown" }), "{invalid JSON"];
  let text = "";
  const output = new Writable({ write(chunk, _encoding, done) { text += chunk.toString("utf8"); done(); } });
  await readerModule.servePacket(manifestFile, Readable.from(requests.map(line => line + "\n")), output); output.end();
  const replies = text.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(replies.length, 11, "the notification has no reply");
  const byId = (id: number | null) => replies.find(reply => reply.id === id)!;
  assert.equal(byId(1).result.serverInfo.name, "ap_packet");
  assert.deepEqual(byId(2).result.tools.map((tool: Json) => tool.name), ["read_packet"]);
  assert.equal(byId(2).result.tools[0].inputSchema.additionalProperties, false);
  assert.deepEqual(byId(2).result.tools[0].annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  const shown = JSON.parse(byId(3).result.content[0].text), bytes = await fs.readFile(path.join(f.manifest.packetDir, "request.txt"));
  assert.deepEqual(shown, { file_name: "request.txt", sha256: hash(bytes), bytes: bytes.length, text: bytes.toString("utf8") });
  assert.deepEqual([byId(4).result.isError, byId(4).result.content[0].text], [true, "CODEX_UNREGISTERED_READ"]);
  assert.deepEqual([byId(5).result.isError, byId(5).result.content[0].text], [true, "CODEX_UNKNOWN_TOOL"]);
  assert.deepEqual([byId(6).result, byId(7).result, byId(8).result, byId(9).result], [{ resources: [] }, { resourceTemplates: [] }, { prompts: [] }, {}]);
  assert.equal(byId(10).error.code, -32601); assert.equal(byId(null).error.code, -32700);
});

test("Codex launch arguments are a fresh read-only exec with only the registered reader; no resume, model override or config-file writes", () => {
  const packetDir = path.resolve("synthetic-packet"), manifestFile = path.resolve("synthetic-manifest.json"), readerFile = path.join(blindRoot, "codexPacketRead.mjs");
  const args: string[] = channel.codexArguments({ packetDir, manifestFile, readerFile, node: "C:/synthetic/node.exe" });
  assert.equal(args[0], "exec"); assert.equal(args.at(-1), "-");
  for (const flag of ["--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--json"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only"); assert.equal(args[args.indexOf("-C") + 1], packetDir);
  for (const feature of ["memories", "multi_agent", "plugins", "apps", "hooks", "shell_tool", "unified_exec", "workspace_dependencies", "shell_snapshot", "view_image", "browser_use", "computer_use", "image_generation"])
    assert.ok(args.some((arg, n) => arg === "--disable" && args[n + 1] === feature), feature);
  assert.ok(!args.some((arg, n) => arg === "--disable" && args[n + 1] === "code_mode_host"), "native mandatory host is kept; only its inert registered read bridge is audited");
  assert.ok(args.some((arg, n) => arg === "--enable" && args[n + 1] === "skip_host_skill_discovery"));
  const config = args.flatMap((arg, n) => arg === "-c" ? [args[n + 1]] : []);
  assert.equal(config.length, 4); assert.ok(config.includes('web_search="disabled"')); assert.ok(config.includes('approval_policy="never"'));
  assert.ok(config.some(value => value === 'mcp_servers.ap_packet.command="C:/synthetic/node.exe"'));
  assert.ok(config.some(value => value === `mcp_servers.ap_packet.args=[${JSON.stringify(readerFile.replace(/\\/g, "/"))},${JSON.stringify(manifestFile.replace(/\\/g, "/"))}]`));
  assert.ok(!args.some(arg => /^(?:resume|fork|-m|--model|--ephemeral|--config-file|--output-last-message)(?:=|$)/.test(arg)), JSON.stringify(args));
  assert.match(channel.CODEX_SPAWN, /INSTRUCTION\.txt/);
  assert.match(channel.CODEX_SPAWN, /read_packet/);
  assert.doesNotMatch(channel.CODEX_SPAWN, /ALL_TOOLS|search|scientific pass/i);
});

test("Codex channel: nontext or extra message content is not silently omitted from the witnessed context", async t => {
  const original = await fixture(t);
  for (const role of ["developer", "user", "assistant"]) await t.test(role, async () => {
    const f = copy(original), item = items(f, "message").find(record => record.payload.role === role)!;
    item.payload.content.push({ type: "synthetic_unknown_content", data: "Synthetic content outside the witnessed plaintext." });
    await refused(f);
  });
  await t.test("extra field on a text block", async () => {
    const f = copy(original); items(f, "message")[0].payload.content[0].synthetic_extra = "A hidden context field.";
    await refused(f);
  });
});

test("Codex mandatory native read bridge: one inert literal registered read passes and is disclosed; it is not arbitrary JavaScript permission", async t => {
  const f = withReadBridge(await fixture(t));
  const first = await audit(f);
  assert.deepEqual([first.passed, first.findings, first.reads.allParts], [true, [], true]);
  assert.deepEqual(first.channelDifferences.map((entry: Json) => entry.kind), ["codex_inert_read_bridge"]);
  assert.equal((await audit(f, { pin: first.context })).passed, true);
  for (const record of items(f, "custom_tool_call")) {
    const name = /file_name:("[^"]+")/.exec(record.payload.input);
    assert.ok(name); assert.deepEqual(channel.codexReadInvocation(record.payload), { file_name: JSON.parse(name[1]) });
  }
  assert.deepEqual(channel.codexReadInvocation({ type: "custom_tool_call", name: "exec", status: "completed",
    input: ' \ntext( await tools.mcp__ap_packet__read_packet( {"file_name": "INSTRUCTION.txt"} ) );\n ' }), { file_name: "INSTRUCTION.txt" });
});

test("Codex read bridge grammar refuses lookup, assignments, loops, transformations, computed names, other calls and extra code", async t => {
  const original = withReadBridge(await fixture(t));
  const direct = 'text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}));';
  const inputs = [
    `const result = await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}); text(result);`,
    `for (const file_name of ["INSTRUCTION.txt"]) text(await tools.mcp__ap_packet__read_packet({file_name}));`,
    `text(ALL_TOOLS); ${direct}`,
    `text(JSON.stringify(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"})));`,
    `text((await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"})).content);`,
    'text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION"+".txt"}));',
    "text(await tools.mcp__ap_packet__read_packet({file_name:`INSTRUCTION.txt`}));",
    "text(await tools.mcp__ap_packet__read_packet({file_name:'INSTRUCTION.txt'}));",
    'text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt",query:"synthetic"}));',
    'text(await tools.synthetic_other_tool({file_name:"INSTRUCTION.txt"}));',
    `${direct}${direct}`, `${direct} text("extra");`, `/* extra */${direct}`,
  ];
  for (const [n, input] of inputs.entries()) await t.test(`rejected expression ${n + 1}`, async () => {
    const f = copy(original), call = items(f, "custom_tool_call")[0].payload; call.input = input;
    assert.equal(channel.codexReadInvocation(call), null); await refused(f, "author_called_other_tool");
  });
  await t.test("other custom tool name", async () => { const f = copy(original); items(f, "custom_tool_call")[0].payload.name = "synthetic-other-tool"; await refused(f, "author_called_other_tool"); });
  await t.test("unfinished custom tool status", async () => { const f = copy(original); items(f, "custom_tool_call")[0].payload.status = "in_progress"; await refused(f, "author_called_other_tool"); });
  await t.test("registered names only even inside the exact grammar", async () => {
    const f = copy(original); items(f, "custom_tool_call")[0].payload.input = 'text(await tools.mcp__ap_packet__read_packet({file_name:"../request.txt"}));';
    await refused(f, "read_outside_registered_packet");
  });
});

test("Codex read bridge output must be precisely its native two-block completion wrapper around one unchanged MCP result", async t => {
  const original = withReadBridge(await fixture(t));
  const cases: { name: string; change: (result: Json) => void }[] = [
    { name: "missing body", change: result => { result.output.pop(); } },
    { name: "extra output block", change: result => { result.output.push({ type: "input_text", text: "Unexpected." }); } },
    { name: "wrong block type", change: result => { result.output[1].type = "output_text"; } },
    { name: "extra header block field", change: result => { result.output[0].synthetic_extra = "Unexpected."; } },
    { name: "extra body block field", change: result => { result.output[1].synthetic_extra = "Unexpected."; } },
    { name: "failed header", change: result => { result.output[0].text = result.output[0].text.replace("completed", "failed"); } },
    { name: "header prefix", change: result => { result.output[0].text = "Unexpected.\n" + result.output[0].text; } },
    { name: "nonnumeric wall time", change: result => { result.output[0].text = result.output[0].text.replace("0.01", "NaN"); } },
    { name: "malformed body JSON", change: result => { result.output[1].text = "{"; } },
    { name: "extra MCP outer field", change: result => { const body = JSON.parse(result.output[1].text); body.synthetic_extra = "Unexpected."; result.output[1].text = JSON.stringify(body); } },
    { name: "extra MCP content field", change: result => { const body = JSON.parse(result.output[1].text); body.content[0].synthetic_extra = "Unexpected."; result.output[1].text = JSON.stringify(body); } },
    { name: "extra whole-file field", change: result => { const body = JSON.parse(result.output[1].text), shown = JSON.parse(body.content[0].text); shown.synthetic_extra = "Unexpected."; body.content[0].text = JSON.stringify(shown); result.output[1].text = JSON.stringify(body); } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => { const f = copy(original); entry.change(items(f, "custom_tool_call_output")[0].payload); await refused(f, "read_result_not_registered_whole_file"); });
  await t.test("bridge reads after final", async () => {
    const f = copy(original), reads = f.records.filter(record => record.type === "response_item" && ["custom_tool_call", "custom_tool_call_output"].includes(record.payload.type));
    f.records = [...f.records.filter(record => !reads.includes(record)), ...reads]; await refused(f, "tool_read_after_final_delivery");
  });
});

test("Codex world-state context: a narrowly shaped synthetic world is hashed and pinned; project, permission/environment and unknown context additions are refused", async t => {
  const original = await fixture(t);
  const world: Json = { type: "world_state", payload: { full: true, state: {
    agents_md: {}, managed_developer_instructions: {}, persistent_mode: {}, apps_instructions: false, plugins_instructions: false,
    context_window_guidance: "", model: "synthetic-model-1", environments: {
      environments: { local: { cwd: original.manifest.packetDir, status: "available", shell: "powershell" } }, current_date: "2026-10-04", timezone: "UTC",
      filesystem: /<filesystem>.*<\/filesystem>/.exec(environment(original.manifest.packetDir))![0],
    },
  } } };
  original.records.splice(1, 0, world);
  const enrolled = await audit(original);
  assert.equal(enrolled.passed, true, JSON.stringify(enrolled.findings));
  const stable = { ...world.payload.state }; delete stable.environments;
  assert.deepEqual(enrolled.context.world, { bytes: Buffer.byteLength(JSON.stringify(stable)), sha256: hash(JSON.stringify(stable)) });
  assert.equal((await audit(original, { pin: enrolled.context })).passed, true);
  const cases: { name: string; code: string; change: (record: Json) => void }[] = [
    { name: "unknown world field", code: "unknown_world_context", change: record => { record.payload.state.synthetic_extra_context = "Unexpected."; } },
    { name: "partial world snapshot", code: "unknown_world_context", change: record => { record.payload.full = false; } },
    { name: "project rule injected", code: "injected_world_context", change: record => { record.payload.state.agents_md = { synthetic: "Project rule." }; } },
    { name: "managed instruction injected", code: "injected_world_context", change: record => { record.payload.state.managed_developer_instructions = { synthetic: "Managed project rule." }; } },
    { name: "app instruction injected", code: "injected_world_context", change: record => { record.payload.state.apps_instructions = true; } },
    { name: "world model differs", code: "unexpected_world_environment", change: record => { record.payload.state.model = "synthetic-other-model"; } },
    { name: "world cwd differs", code: "unexpected_world_environment", change: record => { record.payload.state.environments.environments.local.cwd = path.dirname(original.manifest.packetDir); } },
    { name: "world environment carries an extra field", code: "unexpected_world_environment", change: record => { record.payload.state.environments.synthetic_extra = "Unwitnessed environment content."; } },
    { name: "world environment has invalid date text", code: "world_environment_content_mismatch", change: record => { record.payload.state.environments.current_date = "Synthetic hidden text."; } },
    { name: "world date differs from plaintext environment", code: "world_environment_content_mismatch", change: record => { record.payload.state.environments.current_date = "2026-10-05"; } },
    { name: "world timezone differs from plaintext environment", code: "world_environment_content_mismatch", change: record => { record.payload.state.environments.timezone = "Europe/Berlin"; } },
    { name: "world filesystem differs from plaintext environment", code: "world_environment_content_mismatch", change: record => { record.payload.state.environments.filesystem += "Unwitnessed environment content."; } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => {
    const f = copy(original); entry.change(f.records.find(record => record.type === "world_state")!); await refused(f, entry.code, { pin: enrolled.context });
  });
  await t.test("same pin cannot broaden the environment root even when world filesystem mirrors it", async () => {
    const f = copy(original), userEnvironment = items(f, "message").find(record => record.payload.content[0].text.startsWith("<environment_context>"))!;
    userEnvironment.payload.content[0].text = userEnvironment.payload.content[0].text.replace(`<root>${f.manifest.packetDir}</root>`, `<root>${path.dirname(f.manifest.packetDir)}</root>`);
    f.records.find(record => record.type === "world_state")!.payload.state.environments.filesystem = /<filesystem>.*<\/filesystem>/.exec(userEnvironment.payload.content[0].text)![0];
    const result = await audit(f, { pin: enrolled.context });
    assert.equal(result.passed, false); assert.ok(result.findings.includes("unexpected_environment_context"));
    assert.deepEqual(result.context, enrolled.context, "the stable world pin cannot witness permissions excluded from its hash");
    assert.ok(!result.findings.includes("world_environment_content_mismatch"), "world and plaintext mirror the same broader root, so the root check itself is required");
  });
  await t.test("duplicate world", async () => { const f = copy(original); f.records.push(copy(world)); await refused(f, "unknown_world_context"); });
});

test("Codex channel v2: only one native, adjacent and timestamp-witnessed midnight date update preserves the enrolled context", async t => {
  const original = withMidnight(await fixture(t)), unchanged = copy(original);
  const updatePair = [items(unchanged, "message").filter(record => record.payload.role === "user" && record.payload.content[0].text.startsWith("<environment_context>"))[1],
    unchanged.records.filter(record => record.type === "world_state")[1]];
  unchanged.records = unchanged.records.filter(record => !updatePair.includes(record));
  const enrolled = await audit(unchanged);
  assert.equal(enrolled.passed, true, JSON.stringify(enrolled.findings));
  const result = await audit(original, { pin: enrolled.context });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.auditRulesVersion, channel.CODEX_CHANNEL_AUDIT_RULES);
  assert.deepEqual(result.context, enrolled.context, "date-only updates do not change the separately validated stable context pin");
  assert.deepEqual(result.environmentUpdates, [{ kind: "native_midnight_date", from: "2026-10-04", to: "2026-10-05",
    timestamp: "2026-10-04T22:00:01.048Z", plaintextTimestamp: "2026-10-04T22:00:01.043Z", nativeWriteDeltaMs: 5, timezone: "Europe/Berlin" }]);
  assert.deepEqual(result.answer, enrolled.answer, "no answer repair, transformation or second scientific prompt");
  for (const dates of [
    { from: "2026-12-31", to: "2027-01-01", timezone: "UTC", initialAt: "2026-12-31T23:59:29.858Z", updateAt: "2027-01-01T00:00:01.048Z" },
    { from: "2028-02-28", to: "2028-02-29", timezone: "UTC", initialAt: "2028-02-28T23:59:29.858Z", updateAt: "2028-02-29T00:00:01.048Z" },
    { from: "2028-02-29", to: "2028-03-01", timezone: "UTC", initialAt: "2028-02-29T23:59:29.858Z", updateAt: "2028-03-01T00:00:01.048Z" },
  ]) await t.test(`${dates.from} to ${dates.to}`, async () => {
    const f = withMidnight(await fixture(t), dates), value = await audit(f);
    assert.equal(value.passed, true, JSON.stringify(value.findings));
    assert.deepEqual(value.environmentUpdates.map((update: Json) => [update.from, update.to]), [[dates.from, dates.to]]);
  });
});

test("Codex channel v2: date normalization never licenses extra operator input, arbitrary world patches or environment/clock drift", async t => {
  const original = withMidnight(await fixture(t)), pin = (await audit(original)).context;
  const environments = (f: Fixture) => items(f, "message").filter(record => record.payload.role === "user" && record.payload.content[0].text.startsWith("<environment_context>"));
  const worlds = (f: Fixture) => f.records.filter(record => record.type === "world_state");
  const updateText = (f: Fixture, change: (text: string) => string) => { environments(f)[1].payload.content[0].text = change(environments(f)[1].payload.content[0].text); };
  const clock = (f: Fixture, timestamp: string) => { environments(f)[1].timestamp = timestamp; worlds(f)[1].timestamp = timestamp; };
  const cases: { name: string; code: string; change: (f: Fixture) => void }[] = [
    { name: "missing plaintext update", code: "unknown_world_context", change: f => { f.records.splice(f.records.indexOf(environments(f)[1]), 1); } },
    { name: "missing world update", code: "unexpected_environment_context", change: f => { f.records.splice(f.records.indexOf(worlds(f)[1]), 1); } },
    { name: "no original full world", code: "unknown_world_context", change: f => { f.records.splice(f.records.indexOf(worlds(f)[0]), 1); } },
    { name: "date patch claims full world", code: "unknown_world_context", change: f => { worlds(f)[1].payload.full = true; } },
    { name: "extra delta envelope field", code: "unknown_world_context", change: f => { worlds(f)[1].payload.synthetic_extra = true; } },
    { name: "extra delta state field", code: "unknown_world_context", change: f => { worlds(f)[1].payload.state.skills = "Unexpected context."; } },
    { name: "extra delta environment field", code: "unknown_world_context", change: f => { worlds(f)[1].payload.state.environments.timezone = "UTC"; } },
    { name: "world date disagrees", code: "unknown_world_context", change: f => { worlds(f)[1].payload.state.environments.current_date = "2026-10-06"; } },
    { name: "plaintext date disagrees", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace("2026-10-05", "2026-10-06")); } },
    { name: "same day is not a refresh", code: "unknown_world_context", change: f => { updateText(f, text => text.replace("2026-10-05", "2026-10-04")); worlds(f)[1].payload.state.environments.current_date = "2026-10-04"; } },
    { name: "date jumps forward", code: "unknown_world_context", change: f => { updateText(f, text => text.replace("2026-10-05", "2026-10-06")); worlds(f)[1].payload.state.environments.current_date = "2026-10-06"; } },
    { name: "date rolls backward", code: "unknown_world_context", change: f => { updateText(f, text => text.replace("2026-10-05", "2026-10-03")); worlds(f)[1].payload.state.environments.current_date = "2026-10-03"; } },
    { name: "different timezone", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace("Europe/Berlin", "UTC")); } },
    { name: "different root", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace(`<root>${f.manifest.packetDir}</root>`, `<root>${path.dirname(f.manifest.packetDir)}</root>`)); } },
    { name: "writable filesystem", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace('access="read"', 'access="write"')); } },
    { name: "unexpected cwd line", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace("<environment_context>\n", `<environment_context>\n  <cwd>${f.manifest.packetDir}</cwd>\n`)); } },
    { name: "unexpected shell line", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace("<environment_context>\n", "<environment_context>\n  <shell>powershell</shell>\n")); } },
    { name: "extra text inside update", code: "unexpected_environment_context", change: f => { updateText(f, text => text.replace("</environment_context>", "An extra instruction.\n</environment_context>")); } },
    { name: "extra operator message", code: "operator_input_or_spawn_difference", change: f => { f.records.push(message("user", "An extra synthetic instruction.")); } },
    { name: "second neutral prompt", code: "operator_input_or_spawn_difference", change: f => { f.records.push(message("user", channel.CODEX_SPAWN)); } },
    { name: "edited sole neutral prompt", code: "operator_input_or_spawn_difference", change: f => { items(f, "message").find(record => record.payload.content[0].text === channel.CODEX_SPAWN)!.payload.content[0].text += " Extra."; } },
    { name: "third update pair", code: "unknown_world_context", change: f => { f.records.push(copy(environments(f)[1]), copy(worlds(f)[1])); } },
    { name: "pair has intervening record", code: "unknown_world_context", change: f => { f.records.splice(f.records.indexOf(worlds(f)[1]), 0, { type: "token_usage_record", payload: {} }); } },
    { name: "pair reversed", code: "unknown_world_context", change: f => { const world = worlds(f)[1]; f.records.splice(f.records.indexOf(world), 1); f.records.splice(f.records.indexOf(environments(f)[1]), 0, world); } },
    { name: "refresh before midnight", code: "unknown_world_context", change: f => { clock(f, "2026-10-04T21:59:59.999Z"); } },
    { name: "native writer gap exceeds one second", code: "unknown_world_context", change: f => { worlds(f)[1].timestamp = "2026-10-04T22:00:02.044Z"; } },
    { name: "native writer clock runs backward", code: "unknown_world_context", change: f => { worlds(f)[1].timestamp = "2026-10-04T22:00:01.042Z"; } },
    { name: "adjacent records disagree about local day", code: "unknown_world_context", change: f => { environments(f)[1].timestamp = "2026-10-04T21:59:59.999Z"; worlds(f)[1].timestamp = "2026-10-04T22:00:00.001Z"; } },
    { name: "original date disagrees with timestamp", code: "unknown_world_context", change: f => { environments(f)[0].timestamp = "2026-10-04T22:00:00.000Z"; } },
    { name: "original environment timestamp absent", code: "unknown_world_context", change: f => { delete environments(f)[0].timestamp; } },
    { name: "original world timestamp absent", code: "unknown_world_context", change: f => { delete worlds(f)[0].timestamp; } },
    { name: "new timestamp absent", code: "unknown_world_context", change: f => { delete environments(f)[1].timestamp; delete worlds(f)[1].timestamp; } },
    { name: "invalid new timestamp", code: "unknown_world_context", change: f => { clock(f, "Not a native timestamp."); } },
    { name: "refresh outside bounded turn", code: "unknown_world_context", change: f => { clock(f, "2026-10-05T00:00:01.048Z"); } },
    { name: "pair after final delivery", code: "unknown_world_context", change: f => { const pair = [environments(f)[1], worlds(f)[1]]; f.records = [...f.records.filter(record => !pair.includes(record)), ...pair]; } },
    { name: "final clock predates midnight refresh", code: "unknown_world_context", change: f => { items(f, "message").find(record => record.payload.phase === "final_answer")!.timestamp = "2026-10-04T21:59:59.999Z"; } },
    { name: "completion clock predates delivered answer", code: "unknown_world_context", change: f => { f.records.find(record => record.payload?.type === "task_complete")!.timestamp = "2026-10-04T22:00:01.047Z"; } },
    { name: "final timestamp missing", code: "unknown_world_context", change: f => { delete items(f, "message").find(record => record.payload.phase === "final_answer")!.timestamp; } },
    { name: "completion timestamp missing", code: "unknown_world_context", change: f => { delete f.records.find(record => record.payload?.type === "task_complete")!.timestamp; } },
    { name: "final time lacks native timezone", code: "unknown_world_context", change: f => { items(f, "message").find(record => record.payload.phase === "final_answer")!.timestamp = "2026-10-05 00:01:00"; } },
    { name: "initial root broadens too", code: "unexpected_environment_context", change: f => {
      for (const record of environments(f)) record.payload.content[0].text = record.payload.content[0].text.replace(`<root>${f.manifest.packetDir}</root>`, `<root>${path.dirname(f.manifest.packetDir)}</root>`);
      worlds(f)[0].payload.state.environments.filesystem = /<filesystem>.*<\/filesystem>/.exec(environments(f)[0].payload.content[0].text)![0];
    } },
    { name: "unknown initial timezone", code: "unknown_world_context", change: f => {
      for (const record of environments(f)) record.payload.content[0].text = record.payload.content[0].text.replace("Europe/Berlin", "Synthetic/Unwitnessed");
      worlds(f)[0].payload.state.environments.timezone = "Synthetic/Unwitnessed";
    } },
  ];
  for (const entry of cases) await t.test(entry.name, async () => { const f = copy(original); entry.change(f); await refused(f, entry.code, { pin }); });
});

test("Codex launcher refusal paths: packet/record overlap is rejected before creating output, reading an executable or launching a process", async t => {
  const f = await fixture(t), manifestFile = path.join(f.root, "manifest.json");
  await fs.writeFile(manifestFile, JSON.stringify(f.manifest));
  const before = (await fs.readdir(f.root)).sort(), packetBefore = (await fs.readdir(f.manifest.packetDir)).sort();
  const options = { authorModel: "neutral-model", pin: { model: "neutral-model" }, executable: path.join(f.root, "nonexistent-MUST-NOT-LAUNCH.exe"), manifestFile, sessionsRoot: path.join(f.root, "uncreated-sessions") };
  for (const [name, recordDir] of [
    ["record root equals packet", f.manifest.packetDir], ["record directory inside packet", path.join(f.manifest.packetDir, "uncreated-records")],
    ["record root contains packet", f.root],
  ]) await t.test(name, async () => {
    await assert.rejects(launcherModule.launchCodex({ ...options, recordDir }), { code: "CODEX_RECORDS_OVERLAP" });
    assert.deepEqual((await fs.readdir(f.root)).sort(), before); assert.deepEqual((await fs.readdir(f.manifest.packetDir)).sort(), packetBefore);
    assert.equal(await fs.lstat(path.join(f.manifest.packetDir, "uncreated-records")).then(() => true, () => false), false);
    assert.equal(await fs.lstat(options.sessionsRoot).then(() => true, () => false), false);
  });
});

test("Codex launcher refusal paths: text transport rejects a redirected packet root before poison capacity, launch or answer output", async t => {
  const f = await fixture(t), transport = await moduleOf("codexReadTransport.mjs");
  const poisonRoot = path.join(f.root, "poison-neutral-packet"), link = path.join(f.root, "redirected-neutral-packet");
  const manifestFile = path.join(f.root, "redirected-manifest.json"), recordDir = path.join(f.root, "unstarted-neutral-records");
  const sessionsRoot = path.join(f.root, "uncreated-neutral-sessions"), poison = Buffer.from([0xff, 0x0a]);
  await fs.mkdir(poisonRoot);
  await fs.writeFile(path.join(poisonRoot, "request.txt"), poison);
  await fs.writeFile(path.join(poisonRoot, "INSTRUCTION.txt"), await fs.readFile(path.join(f.manifest.packetDir, "INSTRUCTION.txt")));
  await fs.symlink(poisonRoot, link, process.platform === "win32" ? "junction" : "dir");
  await fs.writeFile(manifestFile, JSON.stringify({ ...f.manifest, packetDir: link }));
  try {
    await assert.rejects(launcherModule.launchCodex({ authorModel: "neutral-model", pin: { model: "neutral-model" }, executable: path.join(f.root, "nonexistent-MUST-NOT-LAUNCH.exe"),
      manifestFile, sessionsRoot, recordDir, readerTransport: transport.TEXT_READ_PROTOCOL }), { code: "CODEX_PACKET_LINK" },
    "the root must be rejected before the redirected invalid UTF-8 can reach capacity inspection");
    assert.deepEqual(await fs.readdir(recordDir), [], "no capacity, launch, lifecycle, stdout or answer record is emitted");
    assert.equal(await fs.stat(sessionsRoot).then(() => true, () => false), false);
    assert.ok((await fs.readFile(path.join(poisonRoot, "request.txt"))).equals(poison));
    assert.deepEqual((await fs.readdir(poisonRoot)).sort(), ["INSTRUCTION.txt", "request.txt"]);
  } finally { await fs.unlink(link).catch(() => fs.rmdir(link)); }
});

test("Codex launcher refusal paths: redirected output ancestors are refused before mkdir or spawn, including a junction into the packet", async t => {
  for (const destination of ["separate-record-parent", "packet"] as const) await t.test(destination, async t => {
    const f = await fixture(t), manifestFile = path.join(f.root, "manifest.json"), link = path.join(f.root, "output-parent-link");
    await fs.writeFile(manifestFile, JSON.stringify(f.manifest));
    const target = destination === "packet" ? f.manifest.packetDir : path.join(f.root, "separate-record-parent");
    if (destination !== "packet") await fs.mkdir(target);
    await fs.symlink(target, link, process.platform === "win32" ? "junction" : "dir");
    const before = (await fs.readdir(target)).sort(), sessionsRoot = path.join(f.root, "uncreated-sessions");
    try {
      for (const suffix of [["uncreated-records"], ["uncreated-intermediate", "uncreated-records"]]) {
        await assert.rejects(launcherModule.launchCodex({ authorModel: "neutral-model", pin: { model: "neutral-model" }, executable: path.join(f.root, "nonexistent-MUST-NOT-LAUNCH.exe"), manifestFile,
          sessionsRoot, recordDir: path.join(link, ...suffix) }), { code: "CODEX_RECORD_PARENT_REDIRECTED" });
        assert.deepEqual((await fs.readdir(target)).sort(), before, "no output or intermediate directory is created through the redirect");
        assert.equal(await fs.lstat(path.join(target, suffix[0])).then(() => true, () => false), false);
        assert.equal(await fs.lstat(sessionsRoot).then(() => true, () => false), false);
      }
    } finally { await fs.unlink(link).catch(() => fs.rmdir(link)); }
  });
});
