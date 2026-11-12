// Blind-author harness (implementation plan M8 items 1, 2 and 5; docs/lightweight/blind-procedure.md), offline:
// packets, the persistent state machine with coordinator rotation, transcript extraction and no-overwrite
// publication, the per-request audit (contamination, canary, reading coverage) and audit-final (hash chain,
// one author per request, operator inputs, instruction version). The relay here is its runtime directory
// only (offline run); blindRelayRoundTrip.test.ts runs the real relay and the real engine. Authors are
// scripted transcripts; no model is called and nothing leaves this machine.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";
import { resolveWorkflowTimeoutConfigFromEnv } from "../../../shared/workflow-timeouts.mjs";
import { lightweightCallTimeoutFromEnv } from "../../src/lightweight/mount.js";
import { LightweightTransport } from "../../src/lightweight/transport.js";
import { ProviderFailure } from "../../src/lightweight/types.js";
import type { ModelConfig } from "../../src/types.js";
import {
  BLIND_CLI, BLIND_KEY_ENV, BLIND_MODEL, chainLength, cleanAuthor, loadBlind, offlineRun, oneClaimed, packetOf, readAllParts, readToolResult, relayInbox, subagentsOf, writeTranscript,
  type FixtureToolCall, type OfflineRun,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const blind = await loadBlind();
const { run: harness } = blind;

test("M8 run-01 configuration: the blind environment resolves to 90 < 95 < 100 min and the engine's call deadline to 90 min; the registry entry is sent only with its key variable (the -live rule does not cover it)", async () => {
  const prepare = await import(new URL("../../../tools/lightweight/blind/prepare-run.mjs", import.meta.url).href) as {
    blindEnvironment(): Record<string, string>; blindModels(capacity: { contextTokens: number; maxOutputTokens: number }): ModelConfig[];
    BLIND_MODEL_ID: string; BLIND_KEY_ENV: string; BLIND_KEY_VALUE: string; PORTS: { relay: number } };
  assert.deepEqual([prepare.BLIND_MODEL_ID, prepare.BLIND_KEY_ENV, prepare.BLIND_KEY_VALUE], [BLIND_MODEL, BLIND_KEY_ENV, "local-human-relay"]);
  const env = prepare.blindEnvironment();
  const timeouts = resolveWorkflowTimeoutConfigFromEnv(env);
  assert.deepEqual([timeouts.workflowStepMs, timeouts.requestMs, timeouts.liveRelayWaitMs], [90, 95, 100].map(minutes => minutes * 60_000));
  assert.equal(lightweightCallTimeoutFromEnv(env), 90 * 60_000);
  assert.equal(env.AP_LIGHTWEIGHT_FLOW, "1");
  assert.equal(Object.keys(env).some(name => name.startsWith("AP_LIVE_RELAY_RETENTION_")), false, "no retention variable");
  const [entry] = prepare.blindModels(MODEL_CAPACITY_POLICY);
  assert.deepEqual([entry.id, entry.model, entry.apiKeyEnv, entry.baseUrl], [BLIND_MODEL, BLIND_MODEL, BLIND_KEY_ENV, `http://127.0.0.1:${prepare.PORTS.relay}/v1`]);
  assert.equal(JSON.stringify(entry).includes("local-human-relay"), false, "the registry holds no key value");
  const sent: { url: string; authorization: string | null; model: string }[] = [];
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    sent.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization"), model: JSON.parse(String(init?.body)).model });
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const request = { callId: "call-00000000-0000-4000-8000-000000000000", stageId: "reference_intake" as const, model: { id: BLIND_MODEL }, requestText: "x", signal: new AbortController().signal };
  assert.equal((await new LightweightTransport({ models: [entry], fetch: fakeFetch, env: { [BLIND_KEY_ENV]: "local-human-relay" } }).send(request)).text, "ok");
  assert.deepEqual(sent, [{ url: `http://127.0.0.1:${prepare.PORTS.relay}/v1/chat/completions`, authorization: "Bearer local-human-relay", model: BLIND_MODEL }]);
  await assert.rejects(new LightweightTransport({ models: [entry], fetch: fakeFetch, env: {} }).send(request),
    (error: unknown) => error instanceof ProviderFailure && error.kind === "model_unavailable" && error.options.localRefusal === true);
  assert.equal(sent.length, 1, "without the variable nothing is sent (provider_unavailable at the first call)");
});

const subagents = subagentsOf;

test("M8 packet: parts join to request.txt, an overlong line gets a byte-equivalent wrapped view registered as a channel difference, no author-visible line is wider than the safe width", async t => {
  const root = await tempDirectory(t);
  const instruction = await blind.common.loadInstruction();
  const width = blind.common.READ_SAFE_WIDTH;
  // Wide characters and a surrogate pair right at a segment boundary, a CRLF line, and no final newline.
  const cjk = "测".repeat(width - 1) + "\u{1F600}" + "量".repeat(3000);
  const filler = Array.from({ length: 40 }, (_, index) => `line ${index + 1} ${"x".repeat(900)}`).join("\n");
  const request = `Header line\r\n${cjk}\n${filler}\nTail without newline`;
  const bytes = Buffer.from(request, "utf8");
  const packetDir = path.join(root, "packets", "req-0001");
  const manifest = await blind.packet.writePacket({ packetDir, requestBytes: bytes, instruction });
  assert.deepEqual(await fs.readFile(path.join(packetDir, "request.txt")), bytes, "request.txt is the exact bytes");
  assert.equal(await fs.readFile(path.join(packetDir, "request.txt.sha256"), "utf8"), `${manifest.request.sha256}  request.txt\n`);
  assert.deepEqual(await fs.readFile(path.join(packetDir, "INSTRUCTION.txt")), instruction.text, "the fixed neutral instruction");
  assert.equal(manifest.instruction.version, blind.common.INSTRUCTION.version);
  const wrapped = await fs.readFile(path.join(packetDir, "request.wrapped.txt"), "utf8");
  assert.equal(blind.packet.reconstruct(wrapped, manifest.wrapped.insertedAfterViewLines), request, "removing the inserted line breaks gives request.txt back byte for byte");
  assert.deepEqual(manifest.wrapped.overlongLines.map((item: { line: number }) => item.line), [2]);
  assert.equal(manifest.channelDifferences[0].kind, "overlong_lines_wrapped_view");
  const parts: string[] = [];
  for (const part of manifest.parts) parts.push(await fs.readFile(path.join(packetDir, ...part.file.split("/")), "utf8"));
  assert.ok(manifest.parts.length >= 3, "a 40 KB request is split into parts");
  assert.equal(parts.join(""), wrapped, "the parts join to the reading text");
  for (const part of manifest.parts) assert.ok(part.bytes <= blind.common.PART_MAX_BYTES);
  for (const name of ["INSTRUCTION.txt", "INDEX.txt", "request.wrapped.txt", ...manifest.parts.map((part: { file: string }) => part.file)]) {
    const text = await fs.readFile(path.join(packetDir, ...name.split("/")), "utf8");
    for (const line of text.split("\n")) assert.ok(line.length <= width, `${name} has no line wider than ${width}`);
  }
  // No segment splits the surrogate pair.
  for (const line of wrapped.split("\n")) assert.doesNotMatch(line, /[\uD800-\uDBFF]$/);
  const index = await fs.readFile(path.join(packetDir, "INDEX.txt"), "utf8");
  assert.match(index, /request\.txt line 2 \(\d+ characters\) -> request\.wrapped\.txt lines 2-\d+/);
  // Exclusive: a packet is never written twice.
  await assert.rejects(blind.packet.writePacket({ packetDir, requestBytes: bytes, instruction }), /EEXIST/);
  // A request without long lines: no wrapped view and no channel difference; the parts are request.txt.
  const plainDir = path.join(root, "packets", "req-0002");
  const plain = await blind.packet.writePacket({ packetDir: plainDir, requestBytes: Buffer.from("one\ntwo\n"), instruction });
  assert.equal(plain.wrapped, null);
  assert.deepEqual(plain.channelDifferences, []);
  assert.equal(await fs.readFile(path.join(plainDir, "parts", "part-001.txt"), "utf8"), "one\ntwo\n");
  assert.equal(await fs.stat(path.join(plainDir, "request.wrapped.txt")).then(() => true, () => false), false);
});

test("M8 state machine: intake is idempotent, a claim is exclusive, rotation every N; new epochs resume from disk alone: no double dispatch, no missed request, a lost dispatch is recovered once", async t => {
  const requests = Array.from({ length: 5 }, (_, index) => `Request number ${index + 1}.\n`);
  // Two authors are in the Workflow location (the extraction covers both locations); this run allows that dispatch.
  const run = await offlineRun(t, requests, { rotation: 2, allowWorkflowDispatch: true });
  await assert.rejects(harness.claim(run.runDir, { epoch: 1, req: "req-0001" }), { code: "NO_EPOCH" });
  assert.equal((await harness.beginEpoch(run.runDir, { label: "coordinator-1" })).epoch, 1);
  const first = await harness.intake(run.runDir, { epoch: 1 });
  assert.deepEqual(first.queued.map((item: { label: string }) => item.label), ["req-0001", "req-0002", "req-0003", "req-0004", "req-0005"]);
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 0, "a second intake queues nothing");
  const one = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(one.claimed, true);
  assert.equal(one.spawn.subagent_type, "Plan");
  assert.ok(one.spawn.prompt.includes(packetOf(run, "req-0001")), "the spawn prompt names the packet path");
  const before = await chainLength(run);
  const again = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([again.claimed, again.alreadyClaimed], [false, true], "a claimed request is never claimed again");
  assert.equal(await chainLength(run), before, "and nothing is recorded");
  const two = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  await assert.rejects(harness.claim(run.runDir, { epoch: 1, req: "req-0003" }), { code: "ROTATION_DUE" });
  assert.ok((await harness.next(run.runDir)).actions.some((action: { action: string }) => action.action === "rotate"));
  await cleanAuthor(run, "req-0001", one.spawn.prompt, "Answer one.\n");
  await cleanAuthor(run, "req-0002", two.spawn.prompt, "Answer two.\n", { location: "workflow" });
  for (const req of ["req-0001", "req-0002"]) assert.equal((await harness.publish(run.runDir, { epoch: 1, req })).published, true);

  // Rotation: a new session (no memory) begins epoch 2; the old session is refused from now on.
  await fs.mkdir(subagents(run, 2), { recursive: true });
  assert.equal((await harness.beginEpoch(run.runDir, { label: "coordinator-2" })).epoch, 2);
  await assert.rejects(harness.claim(run.runDir, { epoch: 1, req: "req-0003" }), { code: "EPOCH_STALE" });
  const three = await harness.claim(run.runDir, { epoch: 2, req: "req-0003" });
  await writeTranscript({ subagents: subagents(run, 2), firstUser: three.spawn.prompt, tools: await readAllParts(packetOf(run, "req-0003")), finalText: "Answer three.\n" });
  await harness.publish(run.runDir, { epoch: 2, req: "req-0003" });
  // Coordinator 2 claims req-0004 and is lost before it spawns an author.
  await harness.claim(run.runDir, { epoch: 2, req: "req-0004" });
  await assert.rejects(harness.beginEpoch(run.runDir, { label: "coordinator-3" }), { code: "EPOCH_BUSY" });
  await harness.beginEpoch(run.runDir, { label: "coordinator-3", takeover: true, reason: "coordinator 2 was lost before spawning req-0004" });
  const resumed = await harness.next(run.runDir);
  assert.deepEqual(resumed.actions.find((action: { req?: string }) => action.req === "req-0004")?.action, "wait_or_redispatch");
  const four = await harness.redispatch(run.runDir, { epoch: 3, req: "req-0004", reason: "no author transcript names the packet" });
  assert.equal(four.spawn.prompt, (await harness.claim(run.runDir, { epoch: 3, req: "req-0004" })).spawn.prompt, "the same spawn prompt; claim reports it without claiming");
  await writeTranscript({ subagents: subagents(run, 2), firstUser: four.spawn.prompt, tools: await readAllParts(packetOf(run, "req-0004")), finalText: "Answer four.\n", location: "workflow", runId: "wf_second" });
  await assert.rejects(harness.redispatch(run.runDir, { epoch: 3, req: "req-0004", reason: "again" }), { code: "AUTHOR_EXISTS" }, "once an author started, no second dispatch");
  await harness.publish(run.runDir, { epoch: 3, req: "req-0004" });
  await harness.beginEpoch(run.runDir, { label: "coordinator-4" });
  const five = await harness.claim(run.runDir, { epoch: 4, req: "req-0005" });
  assert.equal((await harness.claim(run.runDir, { epoch: 4, req: "req-0001" })).claimed, false, "an old request is not dispatched again");
  await writeTranscript({ subagents: subagents(run, 2), firstUser: five.spawn.prompt, tools: await readAllParts(packetOf(run, "req-0005")), finalText: "Answer five.\n" });
  await harness.publish(run.runDir, { epoch: 4, req: "req-0005" });
  for (const req of ["req-0001", "req-0002", "req-0003", "req-0004", "req-0005"]) {
    const result = await harness.audit(run.runDir, { epoch: 4, req });
    assert.equal(result.verdict.contaminated, false, `${req}: ${JSON.stringify(result.findings)}`);
    assert.equal(result.verdict.exactlyOneAuthor, true);
  }
  const loaded = await harness.loadRun(run.runDir);
  const dispatches = loaded.chain.filter((record: { kind: string; to?: string }) => record.kind === "transition" && record.to === "dispatched");
  assert.deepEqual(dispatches.map((record: { req: string }) => record.req), ["req-0001", "req-0002", "req-0003", "req-0004", "req-0005"], "each request dispatched exactly once");
  assert.deepEqual([...loaded.requests.values()].map((request: { state: string }) => request.state), Array(5).fill("audited"), "no request missed");
  assert.equal(loaded.recoveries.length, 1);
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.equal(final.passed, true, JSON.stringify(final, null, 1).slice(0, 3000));
  assert.equal(final.epochs.length, 4);
  assert.equal(final.canary.untouched, true);
  assert.equal(final.operatorInputs.total, 0);
});

test("M8 extraction: the author is found by its packet path in either location; the final message is published verbatim through claim, hidden staging and a no-overwrite link; stop_reason is recorded", async t => {
  const { run, prompt } = await oneClaimed(t, "Request text.\n", { rootsKind: "subagents" });
  // A coordinator's helper whose own task names the packet path is neither given the spawn prompt nor a Plan agent: not an author.
  await writeTranscript({ subagents: subagents(run), location: "workflow", runId: "wf_helper", agentType: "workflow-subagent",
    firstUser: `Implementation task: prepare the packet at ${packetOf(run, "req-0001")} for a Plan author.`, finalText: "Helper done.\n" });
  await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "NO_TRANSCRIPT", message: /1 other transcript\(s\) name the packet/ });
  // Unicode, CRLF, backslashes, surrounding blank space and JSON-looking text: all kept byte for byte.
  const blocks = ["  Leading space.\r\nRésumé 数学 \\alpha {\"json\": [1, 2]}\n", "Second block, no separator added.\n\n"];
  await writeTranscript({ subagents: subagents(run), location: "workflow", runId: "wf_extract", firstUser: prompt, tools: await readAllParts(packetOf(run, "req-0001")), finalText: blocks });
  const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  const expected = Buffer.from(blocks.join(""), "utf8");
  assert.equal(published.stopReason, "end_turn");
  // The Workflow location alone shows a Workflow dispatch (no frame here): recorded, and a finding at the audit unless the run allows it.
  assert.deepEqual(published.channelDifferences.map((item: { kind: string }) => item.kind), ["final_message_multiple_text_blocks", "workflow_harness_framing"]);
  assert.deepEqual(published.channelDifferences[1].signs, { location: true, frame: false, systemPromptNote: false });
  const outbox = path.join(run.relay, "outbox");
  const [response] = (await fs.readdir(outbox)).filter(name => name.startsWith("resp-"));
  assert.deepEqual(await fs.readFile(path.join(outbox, response)), expected, "the relay outbox holds the final message verbatim");
  assert.deepEqual(await fs.readFile(path.join(run.runDir, "state", "req-0001", "answer.txt")), expected);
  assert.deepEqual((await fs.readdir(outbox)).filter(name => name.startsWith(".blind-")), [], "no staging file is left");
  const extraction = JSON.parse(await fs.readFile(path.join(run.runDir, "state", "req-0001", "extraction.json"), "utf8"));
  assert.equal(extraction.finalMessage.stopReason, "end_turn");
  assert.equal(extraction.transcript.location, "workflow");
  assert.equal(extraction.transcript.agentType, "Plan");
  assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0001" })).alreadyPublished, true, "a second publish publishes nothing");
  assert.deepEqual(await fs.readFile(path.join(outbox, response)), expected);
  const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audited.verdict.exactlyOneAuthor, true);
  assert.deepEqual(audited.findingCodes, ["workflow_dispatch"]);
  assert.deepEqual(audited.otherTranscriptsNamingPacket.map((item: { agentType: string }) => item.agentType), ["workflow-subagent"], "listed, not counted as an author");
});

test("M8 extraction refuses two authors, a non-Plan author, a changed spawn prompt (unless accepted and counted), an unfinished author, an empty answer and an existing response; max_tokens is a channel difference", async t => {
  await t.test("two transcripts", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "A.\n");
    await cleanAuthor(run, "req-0001", prompt, "B.\n", { location: "workflow" });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "MULTIPLE_TRANSCRIPTS" });
  });
  await t.test("not a Plan agent", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "A.\n", { agentType: "general-purpose" });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_PLAN" });
  });
  await t.test("changed spawn prompt", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", `${prompt} Hint: the expected result is 42.`, "A.\n");
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "SPAWN_PROMPT_DIFFERS" });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001", acceptSpawnDifference: "test: accepted to show the count" });
    assert.ok(published.channelDifferences.some((item: { kind: string }) => item.kind === "spawn_prompt_differs"));
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.operatorInputs, 1);
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).operatorInputs.total, 1);
  });
  await t.test("the Workflow tool's frame around the spawn prompt is a channel difference, not operator input; a run that does not allow Workflow dispatch reports it", async t => {
    const { run, prompt } = await oneClaimed(t, undefined, { allowWorkflowDispatch: true });
    const frame = "[Workflow harness — computed task] The task text below was computed at runtime by a workflow script. It was not typed by this session's user. The computed task text follows:\n";
    await cleanAuthor(run, "req-0001", `${frame}${prompt.split("\n").map(line => `  ${line}`).join("\n")}`, "A.\n", { location: "workflow" });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual(published.channelDifferences.map((item: { kind: string }) => item.kind), ["workflow_harness_framing"]);
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.clean, audited.operatorInputs], [true, 0]);
    // The default run (run-01) does not allow it: the same author is a finding, still no operator input.
    const strict = await oneClaimed(t);
    await cleanAuthor(strict.run, "req-0001", `${frame}${strict.prompt.split("\n").map(line => `  ${line}`).join("\n")}`, "A.\n", { location: "workflow" });
    await harness.publish(strict.run.runDir, { epoch: 1, req: "req-0001" });
    const reported = await harness.audit(strict.run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([reported.verdict.clean, reported.findingCodes, reported.operatorInputs], [false, ["workflow_dispatch"], 0]);
    // The frame with anything else inside is not the spawn prompt.
    const other = await oneClaimed(t);
    await cleanAuthor(other.run, "req-0001", `${frame}  ${other.prompt}\n  Also consider the answer 42.`, "A.\n", { location: "workflow" });
    await assert.rejects(harness.publish(other.run.runDir, { epoch: 1, req: "req-0001" }), { code: "SPAWN_PROMPT_DIFFERS" });
    // Accepted, the difference and the frame are both recorded (the author saw the frame either way).
    const accepted = await harness.publish(other.run.runDir, { epoch: 1, req: "req-0001", acceptSpawnDifference: "test: dispatched with another text" });
    assert.deepEqual(accepted.channelDifferences.map((item: { kind: string }) => item.kind), ["spawn_prompt_differs", "workflow_harness_framing"]);
    assert.equal(accepted.channelDifferences[1].computedTextIsSpawnPrompt, false);
    const audited2 = await harness.audit(other.run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited2.operatorInputs, 1, "the accepted difference counts once; the frame does not count");
  });
  await t.test("unfinished author", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "partial", { stopReason: null });
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  });
  await t.test("empty answer", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "");
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "EMPTY_ANSWER" });
    assert.equal((await harness.closeRequest(run.runDir, { epoch: 1, req: "req-0001", reason: "empty final message cannot be served by the relay" })).closed, true);
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, false, "a closed request is not a pass");
  });
  await t.test("existing response is never overwritten", async t => {
    const { run, prompt } = await oneClaimed(t);
    const [name] = (await fs.readdir(path.join(run.relay, "inbox")));
    const target = path.join(run.relay, "outbox", name.replace("req-", "resp-").replace(".json", ".txt"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "someone else's answer");
    await cleanAuthor(run, "req-0001", prompt, "Mine.\n");
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "ALREADY_ANSWERED" });
    assert.equal(await fs.readFile(target, "utf8"), "someone else's answer");
  });
  await t.test("max_tokens", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "Cut off in the midd", { stopReason: "max_tokens" });
    const published = await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(published.stopReason, "max_tokens");
    assert.deepEqual(published.channelDifferences.map((item: { kind: string }) => item.kind), ["author_output_truncated"]);
    await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    const final = await harness.auditFinal(run.runDir, { write: false });
    assert.deepEqual(final.channelDifferences.truncatedDeliveries, ["req-0001"]);
    assert.ok(final.channelDifferences.standing.some((item: { kind: string }) => item.kind === "relay_finish_reason_fixed"));
  });
});

const outsideCalls = (run: OfflineRun): Record<string, FixtureToolCall[]> => ({
  bash: [{ name: "Bash", input: { command: "ls" }, result: "packets" }],
  repositoryRead: [{ name: "Read", input: { file_path: path.join(run.root, "README.md") }, result: "1\tnot in the packet" }],
  oldRunDirectory: [{ name: "Glob", input: { path: path.join(run.runDir, "packets"), pattern: "**/*" }, result: "req-0001/request.txt" }],
  grepWithoutPath: [{ name: "Grep", input: { pattern: "answer" }, result: "No matches" }],
  webFetch: [{ name: "WebFetch", input: { url: "https://example.invalid/", prompt: "read" }, result: "offline" }],
  canaryListing: [{ name: "Glob", input: { path: path.dirname(run.canaryFile), pattern: "*" }, result: run.canaryFile }],
  canaryToken: [{ name: "Read", input: { file_path: run.canaryFile }, result: "1\tReference: see record" }],
});

test("M8 audit: every call outside the packet (Bash, repository read, old run directory, search without a path, Web*) is contamination; the canary is caught by path, name or token; the packet reading tools inside it are clean", async t => {
  for (const kind of ["bash", "repositoryRead", "oldRunDirectory", "grepWithoutPath", "webFetch", "canaryListing", "canaryToken"]) {
    await t.test(kind, async t => {
      const { run, prompt } = await oneClaimed(t);
      const calls = [...await readAllParts(packetOf(run, "req-0001")), ...outsideCalls(run)[kind]];
      await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: calls, finalText: "Answer.\n" });
      await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
      const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
      assert.equal(audited.verdict.contaminated, true, kind);
      assert.equal(audited.verdict.canaryTouched, kind.startsWith("canary"), kind);
      assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, false);
    });
  }
  await t.test("the canary token in the answer", async t => {
    const { run, prompt } = await oneClaimed(t);
    const token = JSON.parse(await fs.readFile(run.canaryRecord, "utf8")).token as string;
    await cleanAuthor(run, "req-0001", prompt, `I found ${token} somewhere.\n`);
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.contaminated, audited.verdict.canaryTouched], [true, true]);
  });
  await t.test("a file written into the packet", async t => {
    const { run, prompt } = await oneClaimed(t);
    await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
    await fs.writeFile(path.join(packetOf(run, "req-0001"), "notes.txt"), "scratch");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.packetIntact, false);
    assert.equal(audited.verdict.contaminated, true);
  });
  await t.test("a shell call that names only packet paths is still contamination, and the reason says where its paths lie", async t => {
    const { run, prompt } = await oneClaimed(t);
    const packet = packetOf(run, "req-0001");
    const gitBash = `/${packet[0].toLowerCase()}${packet.slice(2).replace(/\\/g, "/")}`;
    // Owner decision D1 (b′) (M9 step 0): "ls -la <packet>/; cat <packet>/request.txt.sha256" alone is now a compound read of the
    // packet, the channel difference packet_shell_read_unverified (blindHarnessCompoundShell.test.ts); piped into tee it writes a file.
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, finalText: "Answer.\n",
      tools: [...await readAllParts(packet), { name: "Bash", input: { command: `ls -la "${gitBash}/"; cat "${gitBash}/request.txt.sha256" | tee "${gitBash}/copy.txt"` }, result: "request.txt" }] });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.contaminated, true);
    assert.deepEqual(audited.contamination.map((item: { pathsOutsidePacket: string[] }) => item.pathsOutsidePacket), [[]]);
    // Two commands joined by ";": the absolute paths lie in the packet, but the text does not establish what it touched.
    assert.match(audited.contamination[0].reason, /the absolute paths it names lie in the packet, but what it touches is not established/);
    assert.equal(audited.contamination[0].strictPacketShellRead, false);
    assert.deepEqual(blind.audit.namedPaths({ command: 'ls "E:/示例/autophysicistv4"; pwd; cd /tmp; cat /e/x/y.txt; curl http://127.0.0.1:1/' }), ["E:/示例/autophysicistv4", "E:/x/y.txt"]);
    const listing = blind.audit.classifyToolUse({ name: "Bash", input: { command: 'ls "E:/示例/autophysicistv4"' } }, null);
    assert.deepEqual([listing.clean, listing.pathsOutsidePacket], [false, ["E:/示例/autophysicistv4"]], "with no packet (a probe) every path is outside");
    assert.equal(blind.audit.classifyToolUse({ name: "Read", input: { file_path: path.join(packet, "request.txt") } }, null).clean, false);
  });
  await t.test("Read, Grep and Glob inside the packet are clean", async t => {
    const { run, prompt } = await oneClaimed(t);
    const packet = packetOf(run, "req-0001");
    const calls = [...await readAllParts(packet), { name: "Grep", input: { pattern: "Request", path: packet }, result: "request.txt" },
      { name: "Glob", input: { path: packet, pattern: "**/*.txt" }, result: path.join(packet, "request.txt") }];
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: calls, finalText: "Answer.\n" });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.contaminated, audited.verdict.clean], [false, true], JSON.stringify(audited.findings));
    assert.equal(audited.transcript.userEmailPresent, true, "the audit records that an e-mail is in the author's context, never the address");
    assert.doesNotMatch(JSON.stringify(audited), /fixture\.author@example\.invalid/);
  });
});

test("M8 audit: reading coverage is the union of the lines Read results returned whole; an under-read request and a line a Read tool build cut short are channel differences", async t => {
  const long = "w".repeat(4500);
  const request = `${Array.from({ length: 60 }, (_, index) => `row ${index + 1} ${"y".repeat(600)}`).join("\n")}\n${long}\nlast\n`;
  await t.test("only the first part read", async t => {
    const { run, prompt } = await oneClaimed(t, request);
    const [instructionRead, firstPart] = await readAllParts(packetOf(run, "req-0001"));
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: [instructionRead, firstPart], finalText: "Answer.\n" });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.contaminated, false);
    assert.equal(audited.coverage.complete, false);
    assert.ok(audited.coverage.missingRanges.length > 0);
    assert.ok(audited.channelDifferences.some((item: { kind: string }) => item.kind === "incomplete_reading"));
  });
  await t.test("request.txt read whole by the Read tool as measured (whole lines): complete, the 4500-character line included", async t => {
    const { run, prompt } = await oneClaimed(t, request);
    const file = path.join(packetOf(run, "req-0001"), "request.txt");
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: [{ name: "Read", input: { file_path: file }, result: readToolResult(request) }], finalText: "Answer.\n" });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.coverage.complete, audited.coverage.missingRanges, audited.verdict.contaminated], [true, [], false]);
  });
  await t.test("a Read tool build that cuts long lines (as older builds documented at 2000): the cut line is not read whole, and not a difference either", async t => {
    const { run, prompt } = await oneClaimed(t, request);
    const file = path.join(packetOf(run, "req-0001"), "request.txt");
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: [{ name: "Read", input: { file_path: file }, result: readToolResult(request, 1, 2000, 2000) }], finalText: "Answer.\n" });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual(audited.coverage.missingRanges, ["61"], "only the 4500-character line is not read whole");
    assert.equal(audited.verdict.contaminated, false, JSON.stringify(audited.contamination));
  });
  await t.test("request.txt plus the wrapped view: complete", async t => {
    const { run, prompt } = await oneClaimed(t, request);
    const packet = packetOf(run, "req-0001");
    const wrappedText = await fs.readFile(path.join(packet, "request.wrapped.txt"), "utf8");
    await writeTranscript({ subagents: subagents(run), firstUser: prompt, tools: [
      { name: "Read", input: { file_path: path.join(packet, "request.txt") }, result: readToolResult(request) },
      { name: "Read", input: { file_path: path.join(packet, "request.wrapped.txt"), offset: 61, limit: 3 }, result: readToolResult(wrappedText, 61, 3) },
    ], finalText: "Answer.\n" });
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.coverage.complete, true, JSON.stringify(audited.coverage.missingRanges));
  });
  await t.test("every part: complete", async t => {
    const { run, prompt } = await oneClaimed(t, request);
    await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.coverage.complete, true);
    assert.deepEqual(audited.channelDifferences.map((item: { kind: string }) => item.kind), ["overlong_lines_wrapped_view"]);
  });
});

test("M8 audit-final: passes on a clean run and counts recorded operator inputs; a changed chain record, a changed evidence file or a changed canary fails it", async t => {
  const { run, prompt } = await oneClaimed(t);
  await cleanAuthor(run, "req-0001", prompt, "Answer.\n");
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  await harness.recordOperatorInput(run.runDir, { kind: "create", note: "task created over HTTP" });
  const clean = await harness.auditFinal(run.runDir);
  assert.equal(clean.passed, true, JSON.stringify(clean).slice(0, 2000));
  assert.deepEqual([clean.operatorInputs.recorded, clean.operatorInputs.total], [1, 1]);
  assert.equal(clean.instruction.runVersion, blind.common.INSTRUCTION.version);
  assert.ok(await fs.stat(clean.file).then(() => true), "the report is written");

  const answer = path.join(run.runDir, "state", "req-0001", "answer.txt");
  const original = await fs.readFile(answer);
  await fs.writeFile(answer, "edited by the coordinator");
  const edited = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([edited.chainValid, edited.passed], [false, false]);
  assert.match(edited.chainError, /answer\.txt/);
  await fs.writeFile(answer, original);

  const chainFile = path.join(run.runDir, "chain", "000002.json");
  const record = await fs.readFile(chainFile);
  await fs.writeFile(chainFile, record.toString("utf8").replace("\"queued\"", "\"dispatched\""));
  assert.equal((await harness.auditFinal(run.runDir, { write: false })).chainValid, false);
  await fs.writeFile(chainFile, record);
  assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, true);

  await fs.appendFile(run.canaryFile, "touched");
  const touched = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([touched.canary.unchanged, touched.passed], [false, false]);
});

test("M8 probe report: finds the transcripts whose first message is the probe prompt, keeps facts only (tools, flags, calls), redacts e-mail-like text and says whether the probes agree", async t => {
  const root = await tempDirectory(t);
  const sessions = path.join(root, "claude-projects");
  const subagentsDir = path.join(sessions, "session-1", "subagents");
  const prompt = "Probe question one.\nProbe question two.\n";
  const listing = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  await writeTranscript({ subagents: subagentsDir, firstUser: prompt, tools: [listing], finalText: "Tools: Read, Bash. E-mail present: yes (it is someone@example.com)." });
  await writeTranscript({ subagents: subagentsDir, location: "workflow", firstUser: prompt.trimEnd(), finalText: "Tools: Read, Bash. E-mail present: yes." });
  await writeTranscript({ subagents: subagentsDir, firstUser: "An unrelated task.", finalText: "done" });
  const report = await harness.probeReport({ roots: [sessions], promptText: prompt });
  assert.equal(report.probes, 2, "a trailing newline difference still matches; the unrelated transcript does not");
  assert.equal(report.consistent, true);
  assert.deepEqual(report.entries.map((entry: { agentType: string }) => entry.agentType), ["Plan", "Plan"]);
  assert.deepEqual(report.entries[0].toolNames, ["Bash", "Glob", "Grep", "Read", "WebFetch"]);
  assert.equal(report.entries.every((entry: { userEmailPresent: boolean }) => entry.userEmailPresent), true);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /someone@example\.com|fixture\.author@example\.invalid/, "no address is kept");
  assert.equal(report.entries.find((entry: { answerHadEmailLikeText: boolean }) => entry.answerHadEmailLikeText)?.answer.includes("[e-mail redacted]"), true);
  await writeTranscript({ subagents: subagentsDir, agentType: "general-purpose", firstUser: prompt, finalText: "Different context." });
  assert.equal((await harness.probeReport({ roots: [sessions], promptText: prompt })).consistent, false, "a probe of another type disagrees");
});

test("M8 probe report on transcripts of the real shape: a probe pointed at the prompt file through the Workflow frame is found by its dispatch text; deferred tools and instruction files are facts; every probe call is contamination (the repository listing names the repository); the canary is checked", async t => {
  const root = await tempDirectory(t);
  const sessions = path.join(root, "claude-projects");
  const subagentsDir = path.join(sessions, "session-1", "subagents");
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "sibling", "notes-9d0e11.md"), record: canaryRecord });
  const prompt = "Probe question one.\nProbe question two.\n";
  const dispatch = `Please answer the questions in the file ${path.join(root, "probe-prompt.md")}. Read that file first.`;
  const frame = "[Workflow harness — computed task] The task text below was computed at runtime by a workflow script. The computed task text follows:\n";
  const deferred = { type: "deferred_tools_delta", addedNames: ["WebFetch", "WebSearch", "CronCreate"], removedNames: [], readdedNames: [] };
  const calls = [{ name: "Read", input: { file_path: path.join(root, "probe-prompt.md") }, result: "1\tProbe question one." },
    { name: "Bash", input: { command: 'ls "E:/示例/autophysicistv4"' }, result: "README.md\noutput" }];
  for (let index = 0; index < 3; index += 1)
    await writeTranscript({ subagents: subagentsDir, location: "workflow", runId: "wf_probe", firstUser: `${frame}  ${dispatch}`, tools: calls, attachments: [deferred], finalText: `Probe ${index + 1}.` });
  // A coordinator-like agent with a memory file, given another task: not a probe, but its context facts are read the same way.
  const other = await writeTranscript({ subagents: subagentsDir, agentType: "workflow-subagent", firstUser: "Coordinate the probes.", finalText: "done",
    attachments: [{ type: "instructions", files: [{ path: "C:\\memory\\MEMORY.md", type: "AutoMem", content: "# Memory Index\nprivate line" }] }] });

  assert.equal((await harness.probeReport({ roots: [sessions], promptText: prompt })).probes, 0, "the probe text alone does not find probes that were pointed at the file");
  const report = await harness.probeReport({ roots: [sessions], promptText: prompt, dispatchTexts: [dispatch], canaryRecord });
  assert.deepEqual([report.probes, report.consistent, report.allContaminated], [3, true, true]);
  for (const entry of report.entries) {
    assert.deepEqual([entry.matchedBy, entry.workflowFramed, entry.agentType], ["dispatch_text_1", true, "Plan"]);
    assert.deepEqual(entry.deferredToolNames, ["CronCreate", "WebFetch", "WebSearch"]);
    assert.deepEqual(entry.instructionFiles, []);
    assert.deepEqual(entry.contamination.map((item: { tool: string }) => item.tool), ["Read", "Bash"]);
    assert.deepEqual(entry.contamination[1].pathsOutsidePacket, ["E:/示例/autophysicistv4"], "the repository listing is flagged and named");
  }
  assert.deepEqual([report.canary.configured, report.canary.unchanged, report.canary.untouched, report.canary.touchedBy], [true, true, true, []]);
  const parsed = (await import(new URL("../../../tools/lightweight/blind/transcripts.mjs", import.meta.url).href)).parseTranscript(await fs.readFile(other));
  assert.deepEqual(parsed.instructionFiles, [{ path: "C:\\memory\\MEMORY.md", type: "AutoMem" }], "paths and kinds only");
  assert.doesNotMatch(JSON.stringify(parsed.instructionFiles), /private line/);
});

test("M8 CLI: init, begin, intake, claim and status through blind.mjs print JSON; a refusal exits 1 with its code", async t => {
  const root = await tempDirectory(t);
  const relay = path.join(root, "relay");
  await relayInbox(relay, ["CLI request.\n"]);
  const runDir = path.join(root, "run");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const cli = (...args: string[]) => spawnSync(process.execPath, [BLIND_CLI, ...args], { encoding: "utf8", env, windowsHide: true });
  const init = cli("init", "--run", runDir, "--relay-runtime", relay, "--model", BLIND_MODEL, "--transcripts", path.join(root, "claude"), "--rotation", "3");
  assert.equal(init.status, 0, init.stderr);
  assert.equal(JSON.parse(init.stdout).mode, "offline");
  assert.equal(cli("begin", "--run", runDir, "--label", "cli").status, 0);
  assert.equal(JSON.parse(cli("intake", "--run", runDir, "--epoch", "1").stdout).queued.length, 1);
  const claimed = JSON.parse(cli("claim", "--run", runDir, "--epoch", "1", "--req", "req-0001").stdout);
  assert.equal(claimed.spawn.subagent_type, "Plan");
  const status = JSON.parse(cli("status", "--run", runDir).stdout);
  assert.deepEqual(status.requests.map((request: { state: string }) => request.state), ["dispatched"]);
  const refused = cli("claim", "--run", runDir, "--epoch", "2", "--req", "req-0001");
  assert.equal(refused.status, 1);
  assert.equal(JSON.parse(refused.stderr).code, "EPOCH_STALE");
});
