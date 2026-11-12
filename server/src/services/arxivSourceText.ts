import { createHash } from "node:crypto";
import path from "node:path";
import { gunzipSync } from "node:zlib";

// These are transport formats, not a scientific relevance filter. In particular,
// arXiv authors commonly put \input tables in .text or .dat files.
const SOURCE_TEXT_EXTENSIONS = new Set([
  ".tex", ".ltx", ".bbl", ".bib", ".bst", ".sty", ".cls", ".cfg", ".def", ".clo",
  ".txt", ".text", ".source", ".md", ".dat", ".csv", ".tsv", ".tbl",
  ".json", ".yaml", ".yml",
]);
const MAX_DECODED_SOURCE_BYTES = 128 * 1024 * 1024;

export interface ArxivSourceTextExtraction {
  files: Array<{ name: string; content: string }>;
  diagnostics: {
    schemaVersion: "arxiv-source-text-extraction-v1";
    rawSha256: string;
    rawByteSize: number;
    decodedByteSize?: number;
    format: "tar" | "single_text" | "unrecognized";
    status: "extracted" | "partial" | "unavailable";
    members: Array<{
      name: string;
      byteSize: number;
      sha256: string;
      status: "decoded" | "not_decoded" | "archive_metadata";
      reason?: string;
    }>;
    issues: string[];
  };
}

const sha256 = (value: Buffer): string => createHash("sha256").update(value).digest("hex");

function safeMemberName(name: string): boolean {
  const portable = name.replace(/\\/g, "/");
  return Boolean(portable) && ![...portable].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    !portable.startsWith("/") && !/^[a-z]:/i.test(portable) &&
    !portable.split("/").includes("..");
}

function readTarString(header: Buffer, start: number, length: number): string {
  const value = header.subarray(start, start + length);
  const nul = value.indexOf(0);
  return value.subarray(0, nul < 0 ? value.length : nul).toString("utf8");
}

function readTarSize(header: Buffer): number {
  const field = header.subarray(124, 136);
  if (field[0] & 0x80) {
    let value = field[0] & 0x7f;
    for (const byte of field.subarray(1)) value = value * 256 + byte;
    return Number.isSafeInteger(value) ? value : Number.NaN;
  }
  const octal = field.toString("ascii").replace(/\0.*$/, "").trim();
  return /^[0-7]+$/.test(octal) ? Number.parseInt(octal, 8) : Number.NaN;
}

function validTarChecksum(header: Buffer): boolean {
  const raw = header.subarray(148, 156).toString("ascii").replace(/\0.*$/, "").trim();
  if (!/^[0-7]+$/.test(raw)) return false;
  const expected = Number.parseInt(raw, 8);
  let actual = 0;
  for (let index = 0; index < 512; index += 1) {
    actual += index >= 148 && index < 156 ? 32 : header[index];
  }
  return actual === expected;
}

function decodeText(bytes: Buffer): { content?: string; reason?: string } {
  // An extension is not proof of text: binary .dat/.text must never be converted
  // using replacement characters, and NUL/control-rich archives are not plain text.
  for (const byte of bytes) {
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13 || byte === 127) {
      return { reason: "binary_or_unsupported_control_bytes" };
    }
  }
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return { content: bytes.toString("utf8") };
  } catch {
    return { reason: "invalid_utf8_requires_explicit_reader" };
  }
}

/** Decode only regular, safe, complete text members. No archive path is executed
 * or extracted to its original location. Originals remain the raw authority. */
export function decodeArxivSourceTextFiles(
  bytes: Buffer,
  options: { maxDecodedBytes?: number; maxMembers?: number; maxTextBytes?: number; maxInventoryBytes?: number } = {},
): ArxivSourceTextExtraction {
  const result: ArxivSourceTextExtraction = {
    files: [],
    diagnostics: {
      schemaVersion: "arxiv-source-text-extraction-v1",
      rawSha256: sha256(bytes), rawByteSize: bytes.length,
      format: "unrecognized", status: "unavailable", members: [], issues: [],
    },
  };
  const limit = options.maxDecodedBytes ?? MAX_DECODED_SOURCE_BYTES;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid source decode byte limit.");
  for (const [name, value] of Object.entries(options))
    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) throw new Error(`Invalid source decode limit: ${name}.`);
  const memberLimit = options.maxMembers ?? Number.MAX_SAFE_INTEGER;
  const textLimit = options.maxTextBytes ?? Number.MAX_SAFE_INTEGER;
  const inventoryLimit = options.maxInventoryBytes ?? Number.MAX_SAFE_INTEGER;
  let textBytes = 0, inventoryBytes = 2;
  let decoded = bytes;
  try {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      decoded = gunzipSync(bytes, { maxOutputLength: limit });
    }
    if (decoded.length > limit) {
      result.diagnostics.issues.push(`source_decode_failed: source_decode_budget_exceeded (limit=${limit}).`);
      return result;
    }
  } catch (error) {
    const budget = error && typeof error === "object" && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE";
    result.diagnostics.issues.push(`source_decode_failed: ${budget ? `source_decode_budget_exceeded (limit=${limit}): ` : ""}${error instanceof Error ? error.message : String(error)}`);
    return result;
  }
  result.diagnostics.decodedByteSize = decoded.length;
  const appendMember = (member: ArxivSourceTextExtraction["diagnostics"]["members"][number]): boolean => {
    const bytes = Buffer.byteLength(JSON.stringify(member)) + 1;
    if (inventoryBytes + bytes > inventoryLimit) {
      result.diagnostics.issues.push(`archive_inventory_budget_exceeded (limit=${inventoryLimit}); incomplete inventory is not a complete source.`);
      return false;
    }
    inventoryBytes += bytes;
    result.diagnostics.members.push(member);
    return true;
  };
  const addMember = (name: string, content: Buffer, reason?: string): boolean => {
    let decodedText: string | undefined;
    if (!reason && !safeMemberName(name)) reason = "unsafe_archive_member_path";
    if (!reason && name !== "source" && !SOURCE_TEXT_EXTENSIONS.has(path.posix.extname(name).toLowerCase())) {
      reason = "unsupported_member_extension_requires_explicit_reader";
    }
    if (!reason) {
      const text = decodeText(content);
      decodedText = text.content;
      reason = text.reason;
    }
    if (decodedText !== undefined && textBytes + content.length > textLimit) {
      decodedText = undefined;
      reason = "source_text_budget_exceeded";
      result.diagnostics.issues.push(`source_text_budget_exceeded (limit=${textLimit}); no truncated text is admitted.`);
    }
    if (!appendMember({
      name, byteSize: content.length, sha256: sha256(content),
      status: decodedText === undefined ? "not_decoded" : "decoded", ...(reason ? { reason } : {}),
    })) return false;
    if (decodedText !== undefined) { textBytes += content.length; result.files.push({ name, content: decodedText }); }
    return true;
  };
  const firstHeader = decoded.subarray(0, 512);
  const isTar = decoded.length >= 512 && (
    firstHeader.subarray(257, 262).toString("ascii") === "ustar" ||
    validTarChecksum(firstHeader) ||
    (Boolean(readTarString(firstHeader, 0, 100)) && Number.isFinite(readTarSize(firstHeader)) && firstHeader.includes(0))
  );
  result.diagnostics.format = isTar ? "tar" : "single_text";
  if (!isTar) {
    addMember("source", decoded);
  } else {
    let offset = 0;
    let pendingName: string | undefined;
    while (offset + 512 <= decoded.length) {
      const header = decoded.subarray(offset, offset + 512);
      if (header.every((byte) => byte === 0)) break;
      if (result.diagnostics.members.length >= memberLimit) {
        result.diagnostics.issues.push(`archive_member_budget_exceeded (limit=${memberLimit}); incomplete inventory is not a complete source.`);
        break;
      }
      const name = pendingName ?? [readTarString(header, 345, 155), readTarString(header, 0, 100)].filter(Boolean).join("/");
      const size = readTarSize(header);
      if (!validTarChecksum(header) || !Number.isSafeInteger(size) || size < 0 || offset + 512 + size > decoded.length) {
        result.diagnostics.issues.push(`invalid_or_incomplete_tar_member: ${JSON.stringify(name)} at byte ${offset}`);
        break;
      }
      const content = decoded.subarray(offset + 512, offset + 512 + size);
      const type = header[156];
      if (type === 76 || type === 120) {
        if (!appendMember({
          name, byteSize: content.length, sha256: sha256(content),
          status: "archive_metadata", reason: "member_path_metadata_not_source_text",
        })) break;
      }
      if (type === 76) { // GNU long path, not scientific content.
        pendingName = content.toString("utf8").replace(/\0+$/, "");
      } else if (type === 120) { // POSIX per-member path metadata.
        pendingName = content.toString("utf8").split("\n")
          .map((line) => line.match(/^\d+ path=(.*)$/)?.[1]).find((value) => value !== undefined) ?? pendingName;
      } else {
        if (!addMember(name, content, type === 0 || type === 48 ? undefined : "non_regular_archive_member_not_followed")) break;
        pendingName = undefined;
      }
      offset += 512 + Math.ceil(size / 512) * 512;
    }
    if (offset < decoded.length && decoded.length - offset < 512 && decoded.subarray(offset).some((byte) => byte !== 0)) {
      result.diagnostics.issues.push(`incomplete_tar_header_at_byte: ${offset}`);
    }
  }
  result.diagnostics.status = !result.files.length ? "unavailable" :
    result.diagnostics.issues.length || result.diagnostics.members.some((member) => member.status === "not_decoded")
      ? "partial" : "extracted";
  return result;
}

export function formatArxivSourceTextRepresentation(extraction: ArxivSourceTextExtraction): string {
  return [
    "[[AP_EXTERNAL_SOURCE_EXTRACTION_MANIFEST_BEGIN]]",
    JSON.stringify(extraction.diagnostics, null, 2),
    "[[AP_EXTERNAL_SOURCE_EXTRACTION_MANIFEST_END]]",
    ...extraction.files.map((file) => [
      `[[AP_EXTERNAL_SOURCE_FILE_BEGIN path=${JSON.stringify(file.name)}]]`,
      file.content,
      `[[AP_EXTERNAL_SOURCE_FILE_END path=${JSON.stringify(file.name)}]]`,
    ].join("\n")),
  ].join("\n\n");
}
