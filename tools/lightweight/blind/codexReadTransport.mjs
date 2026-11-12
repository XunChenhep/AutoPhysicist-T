// Pure, versioned packet-read transport. No I/O, execution or author permission.
// The text protocol removes one JSON envelope; the registered file stays whole.
export const LEGACY_READ_PROTOCOL = "codex-inert-read-object-v1";
export const TEXT_READ_PROTOCOL = "codex-inert-read-text-v1";
export const DIRECT_INPUT_PROTOCOL = "codex-direct-full-input-v1";
export const LEGACY_SPAWN = 'Your task is in this registered packet directory. Start by reading INSTRUCTION.txt through the packet-reader call text(await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"}));. Then read INDEX.txt and the listed parts, rather than request.txt or request.wrapped.txt, which can exceed the tool-output capacity. For each file use only that direct read_packet call with its registered file_name; do not discover tools or run other code.';
export const TEXT_SPAWN = 'Your task is in this registered packet directory. Start by reading INSTRUCTION.txt through the packet-reader call text((await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"})).content[0].text);. Then read INDEX.txt and the listed parts, rather than request.txt or request.wrapped.txt, which can exceed the tool-output capacity. For each file use only that direct read_packet call with its registered file_name; do not discover tools or run other code.';

const READ_TOOL = "mcp__ap_packet__read_packet";
const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const registeredName = value => typeof value === "string" && /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(value)
  && !value.split("/").includes("..");

export function codexReadProtocol(protocol = LEGACY_READ_PROTOCOL) {
  if (protocol !== LEGACY_READ_PROTOCOL && protocol !== TEXT_READ_PROTOCOL && protocol !== DIRECT_INPUT_PROTOCOL) throw new TypeError("Unknown Codex read transport protocol.");
  return protocol;
}

function wholeRead(value) {
  return exactKeys(value, ["file_name", "sha256", "bytes", "text"]) && registeredName(value.file_name)
    && typeof value.sha256 === "string" && /^[0-9a-f]{64}$/.test(value.sha256)
    && Number.isSafeInteger(value.bytes) && value.bytes >= 0 && typeof value.text === "string";
}

function canonicalRead(shown) {
  if (!wholeRead(shown)) throw new TypeError("A complete registered packet read is required.");
  return { file_name: shown.file_name, sha256: shown.sha256, bytes: shown.bytes, text: shown.text };
}

/** This is exactly the existing MCP result, including all four read metadata fields. */
export function packetReadResult(shown) {
  return { content: [{ type: "text", text: JSON.stringify(canonicalRead(shown)) }] };
}

/** The canonical body forwarded to the native host, not its surrounding transcript JSON. */
export function serializeReadBody(shown, protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  if (protocol === DIRECT_INPUT_PROTOCOL) throw new TypeError("Direct input does not use a tool read body.");
  const result = packetReadResult(shown);
  return protocol === TEXT_READ_PROTOCOL ? result.content[0].text : JSON.stringify(result);
}

/** An exact, inert expression. The new expression only unwraps the one MCP text block. */
export function readBridgeCode(fileName, protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  if (protocol === DIRECT_INPUT_PROTOCOL) throw new TypeError("Direct input exposes no packet read bridge.");
  if (!registeredName(fileName)) throw new TypeError("A registered packet filename is required.");
  const call = `await tools.${READ_TOOL}({file_name:${JSON.stringify(fileName)}})`;
  return protocol === TEXT_READ_PROTOCOL ? `text((${call}).content[0].text);` : `text(${call});`;
}

const literalInput = '(\\{\\s*(?:"file_name"|file_name)\\s*:\\s*"(?:[^"\\\\]|\\\\["\\\\/bfnrt]|\\\\u[0-9a-fA-F]{4})*"\\s*\\})';
const legacyExpression = new RegExp(`^\\s*text\\(\\s*await\\s+tools\\.${READ_TOOL}\\(\\s*${literalInput}\\s*\\)\\s*\\)\\s*;?\\s*$`);
const textExpression = new RegExp(`^\\s*text\\(\\s*\\(\\s*await\\s+tools\\.${READ_TOOL}\\(\\s*${literalInput}\\s*\\)\\s*\\)\\.content\\[0\\]\\.text\\s*\\)\\s*;?\\s*$`);

/** Recognize data only; never evaluate the supplied expression or discover tools. */
export function codexTransportReadInvocation(call, protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  if (protocol === DIRECT_INPUT_PROTOCOL) return null;
  let input = null;
  try {
    if (protocol === LEGACY_READ_PROTOCOL && call?.type === "function_call" && call.name === READ_TOOL) input = JSON.parse(call.arguments);
    else if (call?.type === "custom_tool_call" && call.name === "exec" && call.status === "completed" && typeof call.input === "string") {
      const match = (protocol === TEXT_READ_PROTOCOL ? textExpression : legacyExpression).exec(call.input);
      if (match) input = JSON.parse(match[1].replace(/^\{\s*file_name\s*:/, '{"file_name":'));
    }
  } catch { return null; }
  return exactKeys(input, ["file_name"]) && registeredName(input.file_name) ? input : null;
}

function decodeMcpResult(value) {
  const outer = exactKeys(value, ["content"]) || (exactKeys(value, ["content", "isError"]) && value.isError === false);
  if (!outer || !Array.isArray(value.content) || value.content.length !== 1 || !exactKeys(value.content[0], ["type", "text"])
    || value.content[0].type !== "text" || typeof value.content[0].text !== "string") return null;
  const shown = JSON.parse(value.content[0].text);
  return wholeRead(shown) ? shown : null;
}

/** Return the complete four-field read or null. Byte/hash comparison remains the caller's job. */
export function codexTransportReadOutput(result, protocol = LEGACY_READ_PROTOCOL) {
  codexReadProtocol(protocol);
  if (protocol === DIRECT_INPUT_PROTOCOL) return null;
  try {
    if (protocol === LEGACY_READ_PROTOCOL && result?.type === "function_call_output" && typeof result.output === "string") return decodeMcpResult(JSON.parse(result.output));
    if (result?.type !== "custom_tool_call_output" || !Array.isArray(result.output) || result.output.length !== 2) return null;
    const [header, body] = result.output;
    if (![header, body].every(block => exactKeys(block, ["type", "text"]) && block.type === "input_text" && typeof block.text === "string")
      || !/^Script completed\nWall time \d+(?:\.\d+)? seconds\nOutput:\n$/.test(header.text)) return null;
    const value = JSON.parse(body.text);
    return protocol === TEXT_READ_PROTOCOL ? wholeRead(value) ? value : null : decodeMcpResult(value);
  } catch { return null; }
}
