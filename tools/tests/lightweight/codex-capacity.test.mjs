// Neutral, in-memory transport and capacity fixtures only. No model, native
// transcript, research packet, services, API calls or filesystem mutations.
import assert from "node:assert/strict";
import test from "node:test";
import { sha256 } from "../../lightweight/blind/common.mjs";
import { packetContents, reconstruct } from "../../lightweight/blind/packet.mjs";
import { inspectCodexReadCapacity } from "../../lightweight/blind/codexCapacity.mjs";
import { LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, LEGACY_SPAWN, TEXT_SPAWN, packetReadResult,
  serializeReadBody, readBridgeCode, codexTransportReadInvocation, codexTransportReadOutput } from "../../lightweight/blind/codexReadTransport.mjs";

const bytesOf = text => Buffer.byteLength(text, "utf8");
const text = Buffer.from("Neutral packet-reader instruction.\n");
const instruction = { version: "synthetic-instruction", sha256: sha256(text), text };
const shownRead = (value, fileName = "parts/part-001.txt") => ({ file_name: fileName, sha256: sha256(value), bytes: bytesOf(value), text: value });
const bridgeOutput = body => ({ type: "custom_tool_call_output", call_id: "neutral-read", output: [
  { type: "input_text", text: "Script completed\nWall time 0.01 seconds\nOutput:\n" }, { type: "input_text", text: body },
] });
const bridgeCall = (input, protocol) => ({ type: "custom_tool_call", name: "exec", status: "completed", call_id: "neutral-read",
  input: readBridgeCode(input, protocol) });
const inspect = (value, options = {}) => inspectCodexReadCapacity({ requestBytes: Buffer.from(value), instruction, ...options });

test("Codex read transport: exact text unwrap preserves every registered byte and metadata field", async t => {
  for (const value of ["Neutral ASCII text.\n", "\\alpha+\\beta=\"x\"\r\n\t", "中性文本 🙂 𠮷\n", "\u0000\b\f\r\t\n\\\""])
    await t.test(JSON.stringify(value), () => {
      const shown = shownRead(value);
      const result = packetReadResult(shown);
      assert.equal(result.content.length, 1);
      assert.deepEqual(JSON.parse(result.content[0].text), shown);
      for (const protocol of [LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL]) {
        const body = serializeReadBody(shown, protocol);
        assert.deepEqual(codexTransportReadOutput(bridgeOutput(body), protocol), shown);
        assert.deepEqual(codexTransportReadOutput({ type: "function_call_output", output: JSON.stringify(result) }, protocol),
          protocol === LEGACY_READ_PROTOCOL ? shown : null);
      }
      assert.equal(serializeReadBody(shown, TEXT_READ_PROTOCOL), result.content[0].text);
      assert.equal(serializeReadBody(shown, LEGACY_READ_PROTOCOL), JSON.stringify(result));
    });
});

test("Codex read transport: one exact versioned expression is accepted, with no cross-protocol upgrade", () => {
  const fileName = "parts/part-001.txt";
  for (const protocol of [LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL]) {
    assert.deepEqual(codexTransportReadInvocation(bridgeCall(fileName, protocol), protocol), { file_name: fileName });
    assert.deepEqual(codexTransportReadInvocation({ type: "function_call", name: "mcp__ap_packet__read_packet",
      arguments: JSON.stringify({ file_name: fileName }) }, protocol), protocol === LEGACY_READ_PROTOCOL ? { file_name: fileName } : null);
  }
  assert.equal(codexTransportReadInvocation(bridgeCall(fileName, TEXT_READ_PROTOCOL), LEGACY_READ_PROTOCOL), null);
  assert.equal(codexTransportReadInvocation(bridgeCall(fileName, LEGACY_READ_PROTOCOL), TEXT_READ_PROTOCOL), null);
  const neutralSpawn = LEGACY_SPAWN.replace('text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}));',
    'text((await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"})).content[0].text);');
  assert.equal(TEXT_SPAWN, neutralSpawn, "only the transport expression changes; no scientific or answer guidance is added");
});

test("Codex read transport: discovery, loops, assignments, transformed text and extra operations remain refused", () => {
  const call = bridgeCall("INSTRUCTION.txt", TEXT_READ_PROTOCOL), direct = call.input;
  for (const input of [
    `const result = await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}); text(result.content[0].text);`,
    `for (const file_name of ["INSTRUCTION.txt"]) ${direct}`,
    `text(ALL_TOOLS); ${direct}`,
    direct.replace(".content[0].text", ".content[1].text"),
    direct.replace(".content[0].text", ".content[0].text.slice(0, 1)"),
    direct.replace(".content[0].text", ".content[0].text.toUpperCase()"),
    direct.replace("file_name:", "file_name:process.env.PACKET||"),
    direct.replace("read_packet", "write_packet"),
    `${direct} ${direct}`,
    direct.replace("})).content", ',query:"extra"})).content'),
  ]) assert.equal(codexTransportReadInvocation({ ...call, input }, TEXT_READ_PROTOCOL), null, input);
  assert.equal(codexTransportReadInvocation({ ...call, status: "running" }, TEXT_READ_PROTOCOL), null);
  assert.equal(codexTransportReadInvocation({ type: "function_call", name: "mcp__ap_packet__read_packet",
    arguments: '{"file_name":"INSTRUCTION.txt","query":"extra"}' }, TEXT_READ_PROTOCOL), null);
  for (const fileName of ["../request.txt", "parts/../request.txt", "C:/private.txt", "未知.txt"])
    assert.throws(() => readBridgeCode(fileName, TEXT_READ_PROTOCOL), TypeError);
});

test("Codex read transport: truncated, unfamiliar and altered result shapes never become complete reads", () => {
  const shown = shownRead("Neutral complete file.\n"), body = serializeReadBody(shown, TEXT_READ_PROTOCOL);
  const original = bridgeOutput(body);
  for (const changed of [body.slice(0, -1), JSON.stringify({ ...shown, extra: "Unexpected." }),
    JSON.stringify({ ...shown, sha256: "invalid" }), JSON.stringify({ ...shown, bytes: -1 }),
    JSON.stringify({ ...shown, text: null }), JSON.stringify(packetReadResult(shown))])
    assert.equal(codexTransportReadOutput(bridgeOutput(changed), TEXT_READ_PROTOCOL), null);
  for (const changed of [
    { ...original, output: original.output.slice(1) },
    { ...original, output: [...original.output, original.output[1]] },
    { ...original, output: [{ ...original.output[0], text: "Output:\n" }, original.output[1]] },
    { ...original, output: [original.output[0], { ...original.output[1], extra: true }] },
  ]) assert.equal(codexTransportReadOutput(changed, TEXT_READ_PROTOCOL), null);
  const mcp = packetReadResult(shown);
  for (const altered of [{ ...mcp, isError: true }, { ...mcp, unexpected: true }, { content: [...mcp.content, ...mcp.content] }])
    assert.equal(codexTransportReadOutput(bridgeOutput(JSON.stringify(altered)), LEGACY_READ_PROTOCOL), null);
  assert.throws(() => serializeReadBody(shown, "unknown-protocol"), TypeError);
});

test("Codex capacity: canonical route counts instruction, index and every part once; archives are not double-counted", () => {
  const request = "Neutral complete line.\n".repeat(2200), requestBytes = Buffer.from(request);
  const rebuilt = packetContents({ requestBytes, instruction }), report = inspect(request);
  assert.deepEqual(report.reads.map(read => read.fileName), ["INSTRUCTION.txt", "INDEX.txt", ...rebuilt.parts.map(part => part.file)]);
  assert.equal(report.uniqueReadCount, new Set(report.reads.map(read => read.fileName)).size);
  assert.equal(report.uniqueReadCount, report.partCount + 2);
  assert.ok(!report.reads.some(read => ["request.txt", "request.wrapped.txt", "request.txt.sha256"].includes(read.fileName)));
  assert.equal(report.request.sha256, sha256(requestBytes));
  assert.equal(report.totals.rawReadBytes, report.reads.reduce((sum, read) => sum + read.identity.bytes, 0));
  for (const read of report.reads) {
    const value = rebuilt.files.get(read.fileName), shown = shownRead(value.toString("utf8"), read.fileName);
    assert.deepEqual(read.identity, { bytes: value.length, sha256: sha256(value) });
    assert.deepEqual(read.body, { bytes: bytesOf(serializeReadBody(shown)), sha256: sha256(serializeReadBody(shown)) });
  }
  assert.deepEqual(report, inspect(request), "the mechanical report is stable and contains no time, model state or author content");
});

test("Codex capacity: wrapped multibyte text reconstructs exactly and protocol choice cannot change scientific identities", () => {
  const request = "中🙂𠮷\\\"".repeat(3100) + "\r\nEnd of neutral fixture.\n", requestBytes = Buffer.from(request);
  const rebuilt = packetContents({ requestBytes, instruction });
  assert.equal(reconstruct(rebuilt.parts.map(part => part.text).join(""), rebuilt.insertedAfterViewLines), request);
  assert.equal(rebuilt.wrapped, true);
  const legacy = inspect(request), unwrapped = inspect(request, { protocol: TEXT_READ_PROTOCOL });
  assert.deepEqual(legacy.request, unwrapped.request);
  assert.deepEqual(legacy.reads.map(read => [read.fileName, read.identity]), unwrapped.reads.map(read => [read.fileName, read.identity]));
  assert.ok(unwrapped.totals.readBodyBytes < legacy.totals.readBodyBytes);
  for (const read of unwrapped.reads) assert.equal(read.body.bytes, read.textBodyBytes);
});

test("Codex capacity: escaped TeX, quote and newline growth is measured after serialization, not from raw part bytes", () => {
  for (const request of ["\\alpha+\\beta=\"x\"\n".repeat(1000), '"'.repeat(16300), "\n".repeat(16300)]) {
    const report = inspect(request, { estimateUnits: value => value.length });
    assert.ok(report.totals.legacyBodyBytes > report.totals.textBodyBytes);
    assert.ok(report.totals.textBodyBytes > report.totals.rawReadBytes);
    assert.ok(report.totals.heuristic.bodyUnits > report.totals.heuristic.rawUnits);
    assert.equal(report.heuristic.measuredTokens, null);
    assert.equal(report.heuristic.admissionDecision, null);
    assert.equal(report.heuristic.qualified, false);
  }
});

test("Codex capacity: a raw part byte cap cannot certify the escaped body or host no-truncation", () => {
  const request = '"'.repeat(16300), legacy = inspect(request, { hostOutputMaxBytes: 20000 });
  assert.ok(legacy.reads.filter(read => read.fileName.startsWith("parts/")).every(read => read.identity.bytes <= 16384));
  assert.equal(legacy.hostOutput.allBodiesWithinDeclaredByteBound, false);
  assert.ok(legacy.reads.some(read => read.body.bytes > 20000 && read.withinHostBodyByteBound === false));
  const textReport = inspect(request, { protocol: TEXT_READ_PROTOCOL, hostOutputMaxBytes: 40000 });
  assert.equal(textReport.hostOutput.allBodiesWithinDeclaredByteBound, true);
  assert.equal(textReport.hostOutput.noTruncationEstablished, false, "a byte bound cannot prove native token/framing behavior");
  assert.equal(textReport.hostOutput.actualHostTokenLimit, null);
});

test("Codex capacity: unknown baseline and output reserve remain unknown; caller byte facts cannot become token limits", () => {
  const report = inspect("Neutral request.\n");
  assert.equal(report.hostOutput.declaredBodyMaxBytes, null);
  assert.equal(report.hostOutput.allBodiesWithinDeclaredByteBound, null);
  assert.ok(report.reads.every(read => read.withinHostBodyByteBound === null));
  assert.equal(report.overhead.baselineBytes, null);
  assert.equal(report.overhead.outputReserveBytes, null);
  assert.equal(report.overhead.completeContextByteTotal, null);
  assert.equal(report.totals.heuristic.bodyUnits, null);
  const known = inspect("Neutral request.\n", { baselineBytes: 100, outputReserveBytes: 200 });
  assert.equal(known.overhead.knownByteSubtotal, known.totals.readBodyBytes + known.totals.invocationBytes + 300);
  assert.equal(known.overhead.completeContextByteTotal, null);
  assert.equal(known.heuristic.measuredTokens, null);
  assert.match(known.heuristic.meaning, /not model tokens/);
});

test("Codex capacity: exact serialized body boundary is inclusive and invalid measurements are refused", () => {
  const request = "Neutral boundary.\n", report = inspect(request), largest = Math.max(...report.reads.map(read => read.body.bytes));
  assert.equal(inspect(request, { hostOutputMaxBytes: largest }).hostOutput.allBodiesWithinDeclaredByteBound, true);
  assert.equal(inspect(request, { hostOutputMaxBytes: largest - 1 }).hostOutput.allBodiesWithinDeclaredByteBound, false);
  for (const options of [{ hostOutputMaxBytes: -1 }, { baselineBytes: 1.5 }, { outputReserveBytes: "100" },
    { estimateUnits: () => NaN }, { estimateUnits: () => -1 }, { estimateUnits: "not a function" }]) assert.throws(() => inspect(request, options), TypeError);
  assert.throws(() => inspectCodexReadCapacity({ requestBytes: Buffer.from([0xff]), instruction }), { code: "REQUEST_NOT_UTF8" });
});
