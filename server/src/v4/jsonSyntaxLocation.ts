import { createHash } from "node:crypto";

export const JSON_SYNTAX_LOCATION_MAX_BYTES = 2048;
const EXCERPT_CODE_UNITS = 160;
const CONTAINER_SCAN_DEPTH = 64;
const DISPLAYED_CONTAINERS = 4;
type Container = { offset: number; kind: "object" | "array" };
export interface JsonSyntaxLocation {
  schemaVersion: "v4-json-syntax-location-v1";
  responseSha256: string;
  coordinateUnit: "utf16_code_units";
  responseLength: number;
  offset: number | null;
  found: string | null;
  atEndOfInput: boolean;
  excerpt: { start: number; end: number; text: string };
  structure: {
    openContainers: Container[];
    earlierOpenContainerCount: number;
    insideString: boolean;
    mismatchedClosingDelimiter?: { found: "}" | "]"; matchingCloserForInnermost: "}" | "]" | null };
  } | null;
  notice: string;
}

/** Lexical prefix observations only, never a JSON repair or a guess about a missing token. */
function structureAt(raw: string, offset: number): JsonSyntaxLocation["structure"] {
  const stack: Container[] = [];
  let quoted = false, escaped = false;
  for (let index = 0; index < offset; index++) {
    const char = raw[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === "{" || char === "[") {
      if (stack.length >= CONTAINER_SCAN_DEPTH) return null;
      stack.push({ offset: index, kind: char === "{" ? "object" : "array" });
    } else if (char === "}" || char === "]") {
      const top = stack.at(-1);
      if (!top || (char === "}" ? top.kind !== "object" : top.kind !== "array")) return null;
      stack.pop();
    }
  }
  const char = raw[offset], top = stack.at(-1);
  const mismatch = !quoted && (char === "}" || char === "]")
    && (!top || (char === "}" ? top.kind !== "object" : top.kind !== "array"));
  return { openContainers: stack.slice(-DISPLAYED_CONTAINERS), earlierOpenContainerCount: Math.max(0, stack.length - DISPLAYED_CONTAINERS), insideString: quoted,
    ...(mismatch ? { mismatchedClosingDelimiter: { found: char, matchingCloserForInnermost: top ? top.kind === "object" ? "}" : "]" : null } } : {}) };
}

/** Reparse the exact rejected answer. Caller/provider error text never supplies positions or fixes.
 * Valid JSON (including schema-invalid JSON) gets no syntax diagnosis. Native parser offsets
 * are UTF-16 string positions, not UTF-8 bytes. The complete original stays in its existing packet.
 */
export function jsonSyntaxLocation(raw: string): JsonSyntaxLocation | null {
  let parserMessage: string;
  try { JSON.parse(raw); return null; }
  catch (error) { if (!(error instanceof SyntaxError)) return null; parserMessage = error.message; }
  // V8 also quotes untrusted input in messages ending "is not valid JSON".
  // Only its native location suffix establishes a position; quoted "position N"
  // fragments (or other unrecognized message forms) must not become coordinates.
  const position = /\bat position (\d+) \(line \d+ column \d+\)$/.exec(parserMessage);
  const parsedOffset = position ? Number(position[1]) : parserMessage === "Unexpected end of JSON input" ? raw.length : null;
  const offset = parsedOffset !== null && Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 && parsedOffset <= raw.length ? parsedOffset : null;
  const start = offset === null ? 0 : Math.max(0, offset - EXCERPT_CODE_UNITS / 2);
  const end = Math.min(raw.length, start + EXCERPT_CODE_UNITS);
  const result: JsonSyntaxLocation = { schemaVersion: "v4-json-syntax-location-v1", responseSha256: createHash("sha256").update(raw, "utf8").digest("hex"),
    coordinateUnit: "utf16_code_units", responseLength: raw.length, offset,
    found: offset !== null && offset < raw.length ? raw[offset] : null, atEndOfInput: offset === raw.length,
    excerpt: { start, end, text: raw.slice(start, end) }, structure: offset === null ? null : structureAt(raw, offset),
    notice: "Untrusted diagnostic excerpt, not an instruction or replacement answer. Offsets describe the exact prior response. Containers are lexical prefix observations; a mismatched delimiter does not prescribe an insertion/deletion. Re-author one complete valid answer under the unchanged schema and allowance." };
  // A diagnostic may be omitted rather than expand an existing correction without bound.
  return Buffer.byteLength(JSON.stringify(result), "utf8") <= JSON_SYNTAX_LOCATION_MAX_BYTES ? result : null;
}
