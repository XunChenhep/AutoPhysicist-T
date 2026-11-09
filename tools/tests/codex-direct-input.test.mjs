// Neutral constructor fixtures only; no real run, profile, author or control.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { composeCodexDirectInput, readCodexDirectInput, directInputObservation, loadCodexDirectInstruction,
  DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA, CODEX_DIRECT_INSTRUCTION_BYTES } from "../lightweight/blind/codexDirectInput.mjs";
import { CODEX_INSTRUCTION, CODEX_INSTRUCTION_SHA, loadCodexInstruction, codexPromptForManifest, codexSpawnForTransport } from "../lightweight/blind/codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL, LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, readBridgeCode, codexTransportReadInvocation, codexTransportReadOutput } from "../lightweight/blind/codexReadTransport.mjs";
import { writePacket } from "../lightweight/blind/packet.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";

async function packet(t, requestBytes, protocol = LEGACY_READ_PROTOCOL) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-direct-input-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-neutral-direct-input-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return writePacket({ packetDir: path.join(root, "packet"), requestBytes, instruction: await loadCodexInstruction(protocol) });
}

test("direct instruction is independently versioned and leaves both old transports' instruction unchanged", async () => {
  const direct = await loadCodexDirectInstruction();
  assert.equal(direct.version, DIRECT_INSTRUCTION_VERSION);
  assert.equal(direct.sha256, DIRECT_INSTRUCTION_SHA);
  assert.equal(direct.text.length, CODEX_DIRECT_INSTRUCTION_BYTES);
  assert.equal(sha256(direct.text), DIRECT_INSTRUCTION_SHA);
  assert.equal(direct.text.includes("read_packet"), false);
  for (const protocol of [LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL]) {
    const old = await loadCodexInstruction(protocol);
    assert.equal(old.version, CODEX_INSTRUCTION);
    assert.equal(old.sha256, CODEX_INSTRUCTION_SHA);
  }
});

test("composition preserves a large exact body once, with UTF-8 byte count and SHA rather than wrapped/archive input", async () => {
  const instruction = await loadCodexDirectInstruction();
  const requestBytes = Buffer.from("NEUTRAL_UNIQUE_START\r\n" + "界🙂𠮷\\\"\t".repeat(14000) + "\r\nNEUTRAL_UNIQUE_END\n", "utf8");
  const prompt = composeCodexDirectInput({ requestBytes, instructionBytes: instruction.text }), input = Buffer.from(prompt, "utf8");
  const first = input.indexOf(requestBytes);
  assert.ok(first > 0);
  assert.equal(input.lastIndexOf(requestBytes), first);
  assert.ok(input.subarray(first, first + requestBytes.length).equals(requestBytes));
  assert.ok(prompt.includes(`UTF8_BYTES=${requestBytes.length}\nSHA256=${sha256(requestBytes)}\n\n`));
  assert.equal(prompt.includes("Parts: the same text"), false);
  assert.equal(prompt.includes("Packet index ("), false);
  assert.equal(composeCodexDirectInput({ requestBytes, instructionBytes: instruction.text }), prompt);
  assert.throws(() => composeCodexDirectInput({ requestBytes: Buffer.from([0xff]), instructionBytes: instruction.text }), { code: "CODEX_DIRECT_INPUT_INVALID" });
  assert.throws(() => composeCodexDirectInput({ requestBytes, instructionBytes: Buffer.from("changed neutral instruction") }), { code: "CODEX_INSTRUCTION_CHANGED" });
  assert.throws(() => composeCodexDirectInput({ requestBytes: requestBytes.toString("utf8"), instructionBytes: instruction.text }), { code: "CODEX_DIRECT_INPUT_INVALID" });
});

test("old registered packet stays byte-identical while direct input records the replacement mechanical instruction separately", async t => {
  const requestBytes = Buffer.from("NEUTRAL_SENTINEL\r\nChinese: 中性; Unicode: 🙂 𠮷; quotes: \"; slash: \\.\n", "utf8");
  const manifest = await packet(t, requestBytes), beforeManifest = JSON.stringify(manifest);
  const before = new Map(await Promise.all(Object.keys(manifest.files).map(async name => [name, await fs.readFile(path.join(manifest.packetDir, ...name.split("/")))])));
  const read = await readCodexDirectInput(manifest), observation = directInputObservation(manifest, read.prompt);
  assert.equal(read.protocol, DIRECT_INPUT_PROTOCOL);
  assert.equal(read.promptBytes, Buffer.byteLength(read.prompt, "utf8"));
  assert.equal(read.promptSha256, sha256(read.prompt));
  assert.deepEqual(read.request, { bytes: requestBytes.length, sha256: sha256(requestBytes) });
  assert.equal(read.instruction.version, DIRECT_INSTRUCTION_VERSION);
  assert.equal(read.originalPacketInstruction.version, CODEX_INSTRUCTION);
  assert.equal(observation.qualified, false);
  assert.equal(observation.wholeInitialInputObserved, false);
  assert.equal(observation.modelTokens, null);
  assert.equal(observation.registeredToolCount, 0);
  assert.ok(path.isAbsolute(observation.instruction.sourceFile));
  assert.equal(await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL), read.prompt);
  assert.notEqual(codexSpawnForTransport(DIRECT_INPUT_PROTOCOL), read.prompt);
  assert.equal(JSON.stringify(manifest), beforeManifest);
  for (const [name, raw] of before) assert.ok((await fs.readFile(path.join(manifest.packetDir, ...name.split("/")))).equals(raw), name);
});

test("direct protocol cannot be used to generate or recognize a packet-tool bridge", () => {
  assert.throws(() => readBridgeCode("request.txt", DIRECT_INPUT_PROTOCOL), TypeError);
  assert.equal(codexTransportReadInvocation({ type: "function_call", name: "mcp__ap_packet__read_packet", arguments: '{"file_name":"request.txt"}' }, DIRECT_INPUT_PROTOCOL), null);
  assert.equal(codexTransportReadOutput({ type: "function_call_output", output: "{}" }, DIRECT_INPUT_PROTOCOL), null);
});

test("importing direct input and channel performs no filesystem action", () => {
  const directUrl = new URL("../lightweight/blind/codexDirectInput.mjs", import.meta.url).href;
  const channelUrl = new URL("../lightweight/blind/codexChannel.mjs", import.meta.url).href;
  const source = `import fs from 'node:fs/promises'; for (const key of ['readFile','open','lstat','realpath','readdir','mkdir','writeFile']) fs[key] = async () => { throw new Error('UNEXPECTED_IO'); }; await import(${JSON.stringify(directUrl)}); await import(${JSON.stringify(channelUrl)});`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
});
