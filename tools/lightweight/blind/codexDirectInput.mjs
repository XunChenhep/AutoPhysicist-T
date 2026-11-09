// Deterministic whole initial input. Importing this module performs no I/O.
// The original registered packet and request are checked and never rewritten.
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ensure, readRegular, samePath, sha256 } from "./common.mjs";
import { packetReader } from "./codexPacketRead.mjs";
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";

export const DIRECT_INSTRUCTION_VERSION = "lightweight-codex-direct-instruction-v1";
export const DIRECT_INSTRUCTION_SHA = "50126659eabdec21f235923482f0b050dcc29d4fbe5d0aaf28fdcdb71c718f74";
export const CODEX_DIRECT_INSTRUCTION = DIRECT_INSTRUCTION_VERSION;
export const CODEX_DIRECT_INSTRUCTION_SHA = DIRECT_INSTRUCTION_SHA;
export const CODEX_DIRECT_INSTRUCTION_BYTES = 578;
export const DIRECT_INPUT_PREFIX = "You are the API answerer for the complete provided request.\nInput protocol: codex-direct-full-input-v1\n\n";
export const DIRECT_INPUT_SUFFIX = "\n\nEND PROVIDED REQUEST\nRespond with only the requested complete final answer.\n";
const instructionFile = () => fileURLToPath(new URL("instruction-codex-direct-v1.txt", import.meta.url));
const reference = raw => ({ bytes: raw.length, sha256: sha256(raw) });
const legacyInstruction = { version: "lightweight-codex-instruction-v1", sha256: "b412dc35ac4f4cb9c11926ca9f71cfbb62f72e64359076eadaab754a4e67eaf1" };
const utf8 = (raw, kind) => {
  ensure(Buffer.isBuffer(raw), "CODEX_DIRECT_INPUT_INVALID", `${kind} must be exact UTF-8 bytes.`);
  const text = raw.toString("utf8");
  ensure(Buffer.from(text, "utf8").equals(raw), "CODEX_DIRECT_INPUT_INVALID", `${kind} is not reversible UTF-8.`);
  return text;
};

export async function loadCodexDirectInstruction() {
  const text = await readRegular(instructionFile());
  ensure(text.length === CODEX_DIRECT_INSTRUCTION_BYTES && sha256(text) === CODEX_DIRECT_INSTRUCTION_SHA,
    "CODEX_INSTRUCTION_CHANGED", "The direct input instruction changed without a new version.");
  return { version: CODEX_DIRECT_INSTRUCTION, sha256: CODEX_DIRECT_INSTRUCTION_SHA, text };
}

/** One exact request body, with a separately versioned mechanical instruction. */
export function composeCodexDirectInput({ requestBytes, instructionBytes } = {}) {
  const request = utf8(requestBytes, "Request"), instruction = utf8(instructionBytes, "Instruction");
  ensure(instructionBytes.length === CODEX_DIRECT_INSTRUCTION_BYTES && sha256(instructionBytes) === CODEX_DIRECT_INSTRUCTION_SHA,
    "CODEX_INSTRUCTION_CHANGED", "Only the pinned direct input instruction is accepted.");
  const header = `BEGIN PROVIDED REQUEST\nUTF8_BYTES=${requestBytes.length}\nSHA256=${sha256(requestBytes)}\n\n`;
  return DIRECT_INPUT_PREFIX + instruction + "\n" + header + request + DIRECT_INPUT_SUFFIX;
}

/** A pure mechanical declaration, not native reading evidence or qualification. */
export function directInputObservation(manifest, prompt) {
  ensure(typeof prompt === "string" && manifest?.request && Number.isSafeInteger(manifest.request.bytes)
    && manifest.request.bytes >= 0 && /^[a-f0-9]{64}$/.test(manifest.request.sha256 ?? ""), "CODEX_DIRECT_INPUT_INVALID", "A complete prompt and exact registered request identity are required.");
  return { schemaVersion: "lightweight-codex-direct-input-observation-v1", protocol: DIRECT_INPUT_PROTOCOL,
    request: { bytes: manifest.request.bytes, sha256: manifest.request.sha256 },
    instruction: { version: CODEX_DIRECT_INSTRUCTION, bytes: CODEX_DIRECT_INSTRUCTION_BYTES, sha256: CODEX_DIRECT_INSTRUCTION_SHA,
      sourceFile: instructionFile() },
    originalPacketInstruction: { version: manifest.instruction?.version ?? null, bytes: manifest.files?.["INSTRUCTION.txt"]?.bytes ?? null,
      sha256: manifest.instruction?.sha256 ?? null },
    input: { bytes: Buffer.byteLength(prompt, "utf8"), sha256: sha256(prompt) },
    modelTokens: null, qualified: false, wholeInitialInputObserved: false, registeredToolCount: 0 };
}

async function exactPacketNamespace(manifest) {
  const names = Object.keys(manifest.files ?? {}), directories = new Map([["", new Map()]]);
  for (const name of names) {
    const parts = name.split("/");
    for (let i = 0; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/"), child = parts[i], kind = i === parts.length - 1 ? "file" : "directory";
      ensure(child && child !== "." && child !== ".." && /^[A-Za-z0-9_.-]+$/.test(child), "CODEX_PACKET_NAME", "Invalid registered namespace.");
      if (!directories.has(parent)) directories.set(parent, new Map());
      const old = directories.get(parent).get(child);
      ensure(!old || old === kind, "CODEX_PACKET_NAME", "A file and directory occupy the same registered name.");
      directories.get(parent).set(child, kind);
      if (kind === "directory" && !directories.has(parts.slice(0, i + 1).join("/"))) directories.set(parts.slice(0, i + 1).join("/"), new Map());
    }
  }
  for (const [relative, expected] of directories) {
    const target = path.join(manifest.packetDir, ...relative.split("/").filter(Boolean));
    const directory = await fs.lstat(target);
    ensure(directory.isDirectory() && !directory.isSymbolicLink() && samePath(await fs.realpath(target), target),
      "CODEX_PACKET_NAMESPACE_CHANGED", "The registered namespace directory redirects its path.");
    const entries = await fs.readdir(target, { withFileTypes: true });
    ensure(entries.length === expected.size && entries.every(entry => expected.get(entry.name) === (entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "unsafe")),
      "CODEX_PACKET_NAMESPACE_CHANGED", "The packet namespace contains an unknown, missing or redirected entry.");
    for (const entry of entries) if (expected.get(entry.name) === "file") {
      const file = path.join(target, entry.name), stat = await fs.lstat(file);
      ensure(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && samePath(await fs.realpath(file), file),
        "CODEX_PACKET_NAMESPACE_CHANGED", "Every registered leaf must be a canonical single-link regular file.");
    }
  }
}

/** Validate the full existing packet, then load request.txt once as the author input.
 * The source instruction replaces only adapter mechanics; an old packet instruction
 * remains registered and untouched. No INDEX, parts or archive enters stdin. */
export async function readCodexDirectInput(manifest) {
  const original = manifest?.instruction;
  ensure(original && manifest.files?.["INSTRUCTION.txt"]?.sha256 === original.sha256
    && (original.version === legacyInstruction.version && original.sha256 === legacyInstruction.sha256
      || original.version === DIRECT_INSTRUCTION_VERSION && original.sha256 === DIRECT_INSTRUCTION_SHA),
  "CODEX_DIRECT_INPUT_CHANGED", "The original registered instruction identity is unknown or changed.");
  await exactPacketNamespace(manifest);
  const read = await packetReader(manifest), shown = await read({ file_name: "request.txt" });
  const requestBytes = Buffer.from(shown.text, "utf8"), instruction = await loadCodexDirectInstruction();
  ensure(shown.bytes === requestBytes.length && shown.sha256 === sha256(requestBytes)
    && manifest.request?.bytes === requestBytes.length && manifest.request?.sha256 === shown.sha256,
  "CODEX_DIRECT_INPUT_CHANGED", "The complete request differs from its registered identity.");
  const prompt = composeCodexDirectInput({ requestBytes, instructionBytes: instruction.text }), observation = directInputObservation(manifest, prompt);
  await exactPacketNamespace(manifest);
  return { protocol: DIRECT_INPUT_PROTOCOL, prompt, promptBytes: observation.input.bytes, promptSha256: observation.input.sha256,
    request: reference(requestBytes), instruction: observation.instruction, originalPacketInstruction: observation.originalPacketInstruction,
    observation };
}
