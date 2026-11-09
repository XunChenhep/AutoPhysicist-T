// Exact transport-byte inspection only. Heuristic units are not observed tokens,
// provider limits, admission decisions, qualifications or author authorization.
import { sha256 } from "./common.mjs";
import { packetContents } from "./packet.mjs";
import { LEGACY_READ_PROTOCOL, TEXT_READ_PROTOCOL, codexReadProtocol, readBridgeCode, serializeReadBody } from "./codexReadTransport.mjs";

const nullableBytes = (value, name) => {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new TypeError(`${name} must be known non-negative bytes or null.`);
  return value;
};
const bytesOf = text => Buffer.byteLength(text, "utf8");

/** Rebuild the canonical reading route without touching a manifest or author process.
 * Only INSTRUCTION, INDEX and each part once are counted. Request/wrapped archive
 * copies are deliberately absent from this route. Header/framing and model runtime
 * consumption remain unknown unless an independent caller supplies their facts. */
export function inspectCodexReadCapacity({ requestBytes, instruction, protocol = LEGACY_READ_PROTOCOL, estimateUnits = null,
  hostOutputMaxBytes = null, baselineBytes = null, outputReserveBytes = null } = {}) {
  codexReadProtocol(protocol);
  nullableBytes(hostOutputMaxBytes, "hostOutputMaxBytes");
  nullableBytes(baselineBytes, "baselineBytes");
  nullableBytes(outputReserveBytes, "outputReserveBytes");
  if (estimateUnits !== null && typeof estimateUnits !== "function") throw new TypeError("estimateUnits must be a heuristic function or null.");
  const estimate = text => {
    if (estimateUnits === null) return null;
    const units = estimateUnits(text);
    if (!Number.isSafeInteger(units) || units < 0) throw new TypeError("A heuristic estimate must be non-negative safe integer units.");
    return units;
  };
  const rebuilt = packetContents({ requestBytes, instruction });
  const names = ["INSTRUCTION.txt", "INDEX.txt", ...rebuilt.parts.map(part => part.file)];
  const reads = names.map(fileName => {
    const bytes = rebuilt.files.get(fileName), text = bytes.toString("utf8");
    const shown = { file_name: fileName, sha256: sha256(bytes), bytes: bytes.length, text };
    const legacy = serializeReadBody(shown, LEGACY_READ_PROTOCOL), unwrapped = serializeReadBody(shown, TEXT_READ_PROTOCOL);
    const body = protocol === TEXT_READ_PROTOCOL ? unwrapped : legacy;
    const invocation = readBridgeCode(fileName, protocol);
    return { fileName, identity: { bytes: bytes.length, sha256: shown.sha256 }, body: { bytes: bytesOf(body), sha256: sha256(body) },
      invocationBytes: bytesOf(invocation), legacyBodyBytes: bytesOf(legacy), textBodyBytes: bytesOf(unwrapped),
      heuristic: { rawUnits: estimate(text), bodyUnits: estimate(body), invocationUnits: estimate(invocation), legacyBodyUnits: estimate(legacy), textBodyUnits: estimate(unwrapped) },
      withinHostBodyByteBound: hostOutputMaxBytes === null ? null : bytesOf(body) <= hostOutputMaxBytes };
  });
  const sum = field => reads.reduce((total, read) => total + field(read), 0);
  const units = field => estimateUnits === null ? null : sum(read => field(read.heuristic));
  const totalReadBodyBytes = sum(read => read.body.bytes), totalInvocationBytes = sum(read => read.invocationBytes);
  return { schemaVersion: "lightweight-codex-read-capacity-v1", protocol,
    request: { bytes: requestBytes.length, sha256: sha256(requestBytes), heuristicUnits: estimate(rebuilt.text) },
    uniqueReadCount: reads.length, partCount: rebuilt.parts.length, reads,
    totals: { rawReadBytes: sum(read => read.identity.bytes), readBodyBytes: totalReadBodyBytes, invocationBytes: totalInvocationBytes,
      legacyBodyBytes: sum(read => read.legacyBodyBytes), textBodyBytes: sum(read => read.textBodyBytes),
      heuristic: { rawUnits: units(value => value.rawUnits), bodyUnits: units(value => value.bodyUnits), invocationUnits: units(value => value.invocationUnits),
        legacyBodyUnits: units(value => value.legacyBodyUnits), textBodyUnits: units(value => value.textBodyUnits) } },
    hostOutput: { declaredBodyMaxBytes: hostOutputMaxBytes, allBodiesWithinDeclaredByteBound: hostOutputMaxBytes === null ? null : reads.every(read => read.withinHostBodyByteBound),
      headerAndFramingBytes: null, actualHostTokenLimit: null, noTruncationEstablished: false },
    overhead: { baselineBytes, outputReserveBytes, hostHeaderAndFramingBytes: null,
      knownByteSubtotal: totalReadBodyBytes + totalInvocationBytes + (baselineBytes ?? 0) + (outputReserveBytes ?? 0), completeContextByteTotal: null },
    heuristic: { measuredTokens: null, admissionDecision: null, qualified: false,
      meaning: "Optional heuristic units only; not model tokens, a provider limit, a launch gate or qualification." },
    limitations: ["The canonical route counts each reading file once; actual repeats, reasoning and final output are not predicted.",
      "A body-byte bound does not prove the host's token limit or absence of truncation; headers and framing are not measured.",
      "Native context, auto-compaction threshold, baseline tokens and output reserve tokens are not inferred from bytes."] };
}
