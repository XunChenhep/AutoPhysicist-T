// Pure prospective simulation-receiver audit. No I/O, dispatch, retry or repair.
// This is not the Native CLI channel and cannot grant an old request a new pass.
import assert from "node:assert/strict";
import path from "node:path";
import { createHash } from "node:crypto";

export const SUBAGENT_PACKET_AUDIT = "subagent-packet-audit-v3";
const MAX_READ_CONTINUATIONS = 64;
const MAX_COMPLETE_READS_PER_FILE = 2;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const normalize = text => text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
const isTurnId = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const textOf = message => {
  assert.equal(message.content?.length, 1);
  assert.equal(message.content[0].type, "input_text");
  assert.equal(typeof message.content[0].text, "string");
  return message.content[0].text;
};

function environment(text) {
  const match = /^<environment_context>([\s\S]*)<\/environment_context>$/.exec(text);
  assert(match, "Only a complete environment_context can be metadata");
  let rest = match[1].trim(); const fields = {};
  while (rest) {
    const simple = /^<(cwd|shell|current_date|timezone)>([^<]*)<\/\1>/.exec(rest);
    const filesystem = /^<filesystem>([\s\S]*?)<\/filesystem>/.exec(rest);
    const current = simple ?? filesystem;
    assert(current, "Unknown tag, text or instruction in environment metadata");
    const key = simple ? simple[1] : "filesystem", value = simple ? simple[2] : current[0];
    assert(!Object.hasOwn(fields, key) && value.length, "Duplicate or empty environment field");
    fields[key] = value; rest = rest.slice(current[0].length);
    assert(!rest.length || /^\s/.test(rest)); rest = rest.trimStart();
  }
  for (const key of ["current_date", "timezone", "filesystem"]) assert.equal(typeof fields[key], "string");
  assert.match(fields.current_date, /^\d{4}-\d{2}-\d{2}$/);
  const dateMs = Date.parse(fields.current_date + "T00:00:00.000Z");
  assert(Number.isFinite(dateMs) && new Date(dateMs).toISOString().slice(0, 10) === fields.current_date);
  return { ...fields, dateMs };
}

function readInvocation(call) {
  assert.equal(call.type, "custom_tool_call", "Only the issued literal read channel is allowed");
  assert.equal(call.name, "exec");
  const match = /^\/\/ @exec: \{"max_output_tokens": 24000\}\ntext\(await tools\.exec_command\(\{cmd:("(?:[^"\\]|\\.)*"),max_output_tokens:24000\}\)\);$/.exec(normalize(call.input).trimEnd());
  assert(match, "Only the literal issued Get-Content expression is allowed");
  const cmd = JSON.parse(match[1]), command = /^Get-Content -LiteralPath '([^'\r\n]+)'$/.exec(cmd);
  assert(command, "Read command may contain no discovery, pipeline or execution");
  return { cmd, filename: command[1] };
}

function readResult(result, type = "custom_tool_call_output") {
  assert.equal(result.type, type);
  const chunks = result.output;
  assert(Array.isArray(chunks) && [1, 2].includes(chunks.length));
  assert(chunks.every(c => c && Object.keys(c).length === 2 && ["text", "input_text"].includes(c.type) && typeof c.text === "string"));
  if (chunks.length === 2) assert.match(chunks[0].text, /^Script completed\nWall time [0-9.]+ seconds\nOutput:\n$/);
  const value = JSON.parse(chunks.at(-1).text);
  assert(value && typeof value === "object" && !Array.isArray(value));
  assert(Object.keys(value).every(k => ["chunk_id", "wall_time_seconds", "exit_code", "session_id", "original_token_count", "output"].includes(k)), "Unknown result fields are not read receipts");
  assert.equal(typeof value.output, "string");
  assert.equal(Buffer.from(value.output).toString("utf8"), value.output, "Read chunks must be complete UTF-8");
  if (Object.hasOwn(value, "session_id")) {
    assert(Number.isSafeInteger(value.session_id) && value.session_id > 0 && !Object.hasOwn(value, "exit_code"), "A session is pending, never a completed read");
  } else assert(Number.isInteger(value.exit_code));
  if (Object.hasOwn(value, "chunk_id")) assert.match(value.chunk_id, /^[a-f0-9]+$/);
  if (Object.hasOwn(value, "wall_time_seconds")) assert(typeof value.wall_time_seconds === "number" && Number.isFinite(value.wall_time_seconds) && value.wall_time_seconds >= 0);
  if (Object.hasOwn(value, "original_token_count")) assert(Number.isSafeInteger(value.original_token_count) && value.original_token_count >= 0);
  assert(!/tokens truncated|Output truncated/.test(value.output));
  return value;
}

function runningCell(result, type) {
  assert.equal(result.type, type);
  if (typeof result.output !== "string") return null;
  const match = /^Script running with cell ID ([A-Za-z0-9_-]{1,128})\nWall time ([0-9]+(?:\.[0-9]+)?) seconds\nOutput:\n$/.exec(result.output);
  assert(match && Number.isFinite(Number(match[2])), "A pending exec may contain only its mechanical cell receipt");
  return match[1];
}

function waitInvocation(call, cell) {
  assert.equal(call.type, "function_call"); assert.equal(call.name, "wait");
  const args = JSON.parse(call.arguments);
  assert(args && typeof args === "object" && !Array.isArray(args));
  assert(Object.keys(args).every(k => ["cell_id", "max_tokens", "yield_time_ms"].includes(k)), "Wait may not terminate or carry unknown input");
  assert.equal(args.cell_id, cell, "Wait must match the currently pending exec cell");
  if (Object.hasOwn(args, "max_tokens")) assert(Number.isSafeInteger(args.max_tokens) && args.max_tokens > 0 && args.max_tokens <= 24000);
  if (Object.hasOwn(args, "yield_time_ms")) assert(Number.isSafeInteger(args.yield_time_ms) && args.yield_time_ms > 0 && args.yield_time_ms <= 120000);
}

function stdinInvocation(call, session) {
  assert.equal(call.type, "custom_tool_call"); assert.equal(call.name, "exec");
  const match = /^(?:\/\/ @exec: \{"max_output_tokens": 24000\}\n)?text\(await tools\.write_stdin\(\{session_id:([0-9]+),chars:"",max_output_tokens:24000,yield_time_ms:([0-9]+)\}\)\);$/.exec(normalize(call.input).trimEnd());
  assert(match, "Only a literal empty-input session poll is a read continuation");
  assert.equal(Number(match[1]), session, "Poll must match the original read session");
  assert(Number.isSafeInteger(Number(match[2])) && Number(match[2]) > 0 && Number(match[2]) <= 300000);
}

// These records will be removed from the derived receiver view. Admit only
// known mechanical metadata, so exclusion cannot hide another input channel.
function mechanicalRecord(row) {
  assert(Object.keys(row).every(key => ["type", "payload", "timestamp", "ordinal", "metadata"].includes(key)), "Unknown continuation record metadata");
  if (Object.hasOwn(row, "timestamp")) assert(typeof row.timestamp === "string" && new Date(row.timestamp).toISOString() === row.timestamp);
  if (Object.hasOwn(row, "ordinal")) assert(Number.isSafeInteger(row.ordinal) && row.ordinal >= 0);
  if (Object.hasOwn(row, "metadata")) {
    const metadata = row.metadata;
    assert(metadata && typeof metadata === "object" && !Array.isArray(metadata));
    assert(Object.keys(metadata).every(key => ["client_authored", "fallback_token_limit_override", "user_input_order"].includes(key)), "Unknown continuation source metadata");
    if (Object.hasOwn(metadata, "client_authored")) assert.equal(metadata.client_authored, false);
    for (const key of ["fallback_token_limit_override", "user_input_order"]) if (Object.hasOwn(metadata, key)) assert(Number.isSafeInteger(metadata[key]) && metadata[key] >= 0);
  }
  const p = row.payload;
  const allowed = ["type", "id", "status", "call_id", "internal_chat_message_metadata_passthrough"];
  if (p.type === "custom_tool_call") allowed.push("name", "input");
  else if (p.type === "function_call") allowed.push("name", "arguments");
  else allowed.push("output");
  assert(Object.keys(p).every(key => allowed.includes(key)), "Unknown continuation payload field");
  assert(typeof p.call_id === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(p.call_id));
  if (Object.hasOwn(p, "status")) assert.equal(p.status, "completed");
  if (Object.hasOwn(p, "id")) {
    const prefix = { custom_tool_call: "ctc_", custom_tool_call_output: "ctco_", function_call: "fc_", function_call_output: "fco_" }[p.type];
    assert(typeof p.id === "string" && p.id.startsWith(prefix) && /^[A-Za-z0-9_-]{1,256}$/.test(p.id));
  }
  if (Object.hasOwn(p, "internal_chat_message_metadata_passthrough")) {
    const metadata = p.internal_chat_message_metadata_passthrough;
    assert(metadata && typeof metadata === "object" && !Array.isArray(metadata));
    assert(Object.keys(metadata).every(key => ["turn_id", "create_time"].includes(key)), "Unknown continuation turn metadata");
    if (Object.hasOwn(metadata, "turn_id")) assert(isTurnId(metadata.turn_id));
    if (Object.hasOwn(metadata, "create_time")) assert(typeof metadata.create_time === "number" && Number.isFinite(metadata.create_time) && metadata.create_time >= 0);
  }
}

// Do not infer zero bytes from a generic failure or a substring. Only this exact
// missing-path diagnostic is recognized, including its echoed literal command.
function missingPathDiagnostic(value, command) {
  if (value.exit_code !== 1) return false;
  const ending = "Cannot find path '" + command.filename + "' because it does not exist.";
  const lines = normalize(value.output).replace(/\n$/, "").split("\n");
  if (lines.length === 1) return lines[0] === "Get-Content: " + ending;
  if (lines.length !== 5 || lines[0].trimEnd() !== "Get-Content:" || lines[1] !== "Line |"
    || !/^\s*\|\s+~+$/.test(lines[3]) || lines[4].trimStart() !== "| " + ending) return false;
  const frame = /^\s*\d+ \| {2}(.+)$/.exec(lines[2])?.[1];
  return typeof frame === "string" && (frame === command.cmd
    || (frame.endsWith(" …") && frame.length > 2 && command.cmd.startsWith(frame.slice(0, -2))));
}

/** Produce a derived view for an existing strict receiver, never rewrite a raw
 * transcript. The caller must still verify parent/child identity, one original
 * answer, complete final, source hashes and one no-clobber publication receipt.
 * Missing reads are never executed or retried here. */
export function subagentPacketAuditView({ bytes, packetDirectory, files }) {
  assert(Buffer.isBuffer(bytes) && bytes.length && bytes.at(-1) === 10);
  assert(Buffer.from(bytes.toString("utf8")).equals(bytes), "Complete UTF-8 JSONL is required");
  const rawLines = bytes.toString("utf8").slice(0, -1).split("\n");
  const rows = rawLines.map(line => JSON.parse(line));
  const entries = rows.flatMap((row, index) => row.type === "response_item"
    ? [{ p: row.payload, index, location: { line: index + 1, rawRecordSha256: sha(Buffer.from(rawLines[index] + "\n")) } }] : []);
  const excluded = new Set(), replacements = new Map(), failures = [], refreshes = [], successfulReads = [], asyncReads = [], duplicates = [];
  const users = entries.filter(e => e.p.type === "message" && e.p.role === "user");
  assert(users.length, "Initial environment is required");
  const initial = environment(textOf(users[0].p)); let dateMs = initial.dateMs;
  const agents = entries.filter(e => e.p.type === "agent_message");
  const finals = entries.filter(e => e.p.type === "message" && e.p.role === "assistant" && e.p.phase === "final_answer");
  assert.equal(agents.length, 1); assert.equal(finals.length, 1);
  // Bind known tool metadata to the preserved lifecycle identity when one
  // known start exists. Missing/unknown lifecycle records remain visible
  // for the caller's existing strict identity checks; none is inferred here.
  const starts = rows.flatMap((row, index) => row.type === "event_msg" && row.payload?.type === "task_started" ? [{ p: row.payload, index }] : []);
  const taskTurn = starts.length === 1 && typeof starts[0].p.turn_id === "string" && starts[0].p.turn_id.length ? starts[0].p.turn_id : undefined;
  for (const entry of users.slice(1)) {
    const update = environment(textOf(entry.p));
    assert(entry.index > agents[0].index && entry.index < finals[0].index, "Metadata update must occur during the same author turn");
    assert.equal(update.timezone, initial.timezone); assert.equal(update.filesystem, initial.filesystem);
    for (const key of ["cwd", "shell"]) if (Object.hasOwn(update, key)) assert.equal(update[key], initial[key]);
    assert.equal(update.dateMs, dateMs + 86400000, "Only next-calendar-day metadata is supported");
    refreshes.push({ ...entry.location, fromDate: new Date(dateMs).toISOString().slice(0, 10), toDate: update.current_date,
      inputTextSha256: sha(Buffer.from(textOf(entry.p))), sourceActorCryptographicallyVerified: false });
    dateMs = update.dateMs; excluded.add(entry.index);
  }
  const packet = path.resolve(packetDirectory).replaceAll("\\", "/");
  const expected = files.map(file => {
    assert(typeof file.path === "string" && /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(file.path) && !file.path.split("/").includes(".."));
    assert(Buffer.isBuffer(file.content) && Buffer.from(file.content.toString("utf8")).equals(file.content));
    const filename = path.resolve(packetDirectory, file.path).replaceAll("\\", "/");
    assert(filename.startsWith(packet + "/"));
    return { ...file, filename };
  });
  assert(expected.length && new Set(expected.map(f => f.filename)).size === expected.length);
  const byFilename = new Map(expected.map(file => [file.filename, file])), firstReads = new Map();
  const calls = entries.filter(e => ["function_call", "custom_tool_call"].includes(e.p.type));
  const outputs = entries.filter(e => ["function_call_output", "custom_tool_call_output"].includes(e.p.type));
  assert.equal(new Set(calls.map(e => e.p.call_id)).size, calls.length);
  assert.equal(new Set(outputs.map(e => e.p.call_id)).size, outputs.length);
  assert.equal(calls.length, outputs.length);
  const outputById = new Map(outputs.map(entry => [entry.p.call_id, entry]));
  const cells = new Set(), sessions = new Set();
  const pairedOutput = entry => {
    const output = outputById.get(entry.p.call_id);
    assert(output && output.index > entry.index && output.index < finals[0].index);
    return output;
  };
  for (let callIndex = 0; callIndex < calls.length; callIndex++) {
    const entry = calls[callIndex];
    const command = readInvocation(entry.p);
    // Even a missing-path error outside this packet remains a boundary violation.
    assert(command.filename.startsWith(packet + "/") && path.resolve(command.filename).replaceAll("\\", "/") === command.filename,
      "An attempted path outside the exact current packet is refused, even if it failed");
    const output = pairedOutput(entry), continuations = [], receipts = [], chunks = [], knownTurns = new Set();
    let currentOutput = output;
    const consume = (kind, identity) => {
      assert(continuations.length < MAX_READ_CONTINUATIONS, "Read continuation receipt limit exceeded");
      const next = calls[++callIndex];
      assert(next && next.index > currentOutput.index, "A pending read must complete serially before another command");
      if (kind === "cell_wait") waitInvocation(next.p, identity); else stdinInvocation(next.p, identity);
      currentOutput = pairedOutput(next);
      for (const item of [entry, output, next, currentOutput]) {
        mechanicalRecord(rows[item.index]);
        const turn = item.p.internal_chat_message_metadata_passthrough?.turn_id;
        if (turn !== undefined) {
          if (taskTurn !== undefined) assert.equal(turn, taskTurn, "Read-continuation metadata must match the known raw task turn");
          knownTurns.add(turn);
        }
      }
      assert(knownTurns.size <= 1, "All known read-continuation author turns must agree");
      continuations.push({ kind, identity, callId: next.p.call_id, call: next.location, output: currentOutput.location });
      excluded.add(next.index); excluded.add(currentOutput.index);
    };
    const resolveOuter = () => {
      let type = "custom_tool_call_output", activeCell = null;
      for (;;) {
        receipts.push({ callId: currentOutput.p.call_id, ...currentOutput.location });
        const cell = runningCell(currentOutput.p, type);
        if (cell === null) return readResult(currentOutput.p, type);
        if (activeCell === null) {
          assert(!cells.has(cell), "A cell may belong to only one original exec");
          cells.add(cell); activeCell = cell;
        } else assert.equal(cell, activeCell, "Wait may not change the pending cell identity");
        consume("cell_wait", cell); type = "function_call_output";
      }
    };
    let value = resolveOuter();
    chunks.push(value.output);
    if (Object.hasOwn(value, "session_id")) {
      const session = value.session_id;
      assert(!sessions.has(session), "A session may belong to only one original read"); sessions.add(session);
      do {
        consume("session_poll", session); value = resolveOuter(); chunks.push(value.output);
        if (Object.hasOwn(value, "session_id")) assert.equal(value.session_id, session, "Poll may not change the original read session");
      } while (Object.hasOwn(value, "session_id"));
    }
    if (continuations.length) {
      assert.equal(value.exit_code, 0, "An asynchronous read requires an explicit successful terminal exit");
      value = { exit_code: value.exit_code, output: chunks.join("") };
      // This is a derived canonical receipt assembled only from returned bytes
      // and the causal terminal exit. Every raw receipt remains hashed below.
      const row = { ...rows[output.index], payload: { ...output.p,
        output: [{ type: "input_text", text: JSON.stringify(value) }] } };
      replacements.set(output.index, JSON.stringify(row));
      asyncReads.push({ callId: entry.p.call_id, attemptedPath: command.filename, call: entry.location,
        originalOutput: output.location, terminalOutput: currentOutput.location, continuations, receipts,
        returnedBytes: Buffer.byteLength(value.output), returnedSha256: sha(Buffer.from(value.output)),
        classification: "completed_causal_async_read", authorReadRetryExecutedByAuditor: false });
    }
    if (value.exit_code !== 0) {
      assert(missingPathDiagnostic(value, command), "A failure may not conceal bytes, execution or unknown diagnostics");
      failures.push({ callId: entry.p.call_id, attemptedPath: command.filename, call: entry.location, output: output.location,
        diagnosticBytes: Buffer.byteLength(value.output), diagnosticSha256: sha(Buffer.from(value.output)), returnedFileBytes: 0,
        classification: "in_packet_missing_path_diagnostic_only", authorReadRetryExecutedByAuditor: false });
      excluded.add(entry.index); excluded.add(output.index); continue;
    }
    const file = byFilename.get(command.filename);
    assert(file, "Successful reads must stay within the registered files");
    const actual = normalize(value.output), wanted = normalize(file.content.toString("utf8"));
    assert(actual === wanted || actual === wanted + "\n" || actual === wanted.replace(/\n$/, "") + "\n", "Every registered byte must actually be visible");
    const first = firstReads.get(command.filename);
    if (first) {
      assert(first.callIndex > agents[0].index && entry.index > agents[0].index
        && first.terminalIndex < finals[0].index && currentOutput.index < finals[0].index,
      "A duplicate and its original complete read must stay after the agent dispatch and before the unique final");
      assert(first.readCount < MAX_COMPLETE_READS_PER_FILE, "A registered file permits at most two complete successful reads");
      assert.equal(actual, first.normalizedOutput, "Repeated reads must show the same complete normalized output");
      // Excluding a duplicate must not hide extra instructions in its call or
      // result metadata. Every continuation already passed this same check.
      mechanicalRecord(rows[entry.index]); mechanicalRecord(rows[output.index]);
      first.readCount++;
      duplicates.push({ path: file.path, bytes: file.content.length, sha256: sha(file.content), callId: entry.p.call_id,
        firstCallId: first.callId, firstCall: first.call, firstOutput: first.output, firstTerminalOutput: first.terminalOutput,
        call: entry.location, output: output.location, terminalOutput: currentOutput.location, continuations, receipts,
        returnedBytes: Buffer.byteLength(value.output), returnedSha256: sha(Buffer.from(value.output)),
        normalizedOutputSha256: sha(Buffer.from(actual)),
        equivalence: "same complete normalized output; existing CRLF normalization is explicit, raw records remain unchanged",
        classification: "bounded_duplicate_complete_registered_read", authorReadRetryExecutedByAuditor: false });
      excluded.add(entry.index); excluded.add(output.index); continue;
    }
    assert.equal(command.filename, expected[successfulReads.length]?.filename, "First successful coverage must match every issued file in order");
    firstReads.set(command.filename, { readCount: 1, normalizedOutput: actual, callId: entry.p.call_id,
      callIndex: entry.index, terminalIndex: currentOutput.index, call: entry.location, output: output.location, terminalOutput: currentOutput.location });
    successfulReads.push({ path: file.path, bytes: file.content.length, sha256: sha(file.content), callId: entry.p.call_id });
  }
  assert.equal(successfulReads.length, expected.length, "A failed read never substitutes for a successful complete read");
  const projectedBytes = Buffer.from(rawLines.flatMap((line, index) => excluded.has(index) ? [] : [replacements.get(index) ?? line]).join("\n") + "\n");
  return { bytes: projectedBytes, report: { schemaVersion: SUBAGENT_PACKET_AUDIT, rawTranscriptBytes: bytes.length, rawTranscriptSha256: sha(bytes),
    derivedViewBytes: projectedBytes.length, derivedViewSha256: sha(projectedBytes), rawTranscriptUnchanged: true,
    environmentRefreshes: refreshes, failedTechnicalReads: failures, asyncReadCompletions: asyncReads,
    duplicateSuccessfulReads: duplicates, maximumCompleteReadsPerFile: MAX_COMPLETE_READS_PER_FILE, successfulReads, rawToolAttempts: calls.length,
    unknownContentIgnored: false, nativeCli: false, osSandboxed: false, retryOrRepairExecuted: false,
    oldRequestAcceptanceReclassified: false } };
}
