// What source bytes are, judged before the application's decoder reads them (M7 review). The decoder
// (server/src/services/arxivSourceText.ts decodeArxivSourceTextFiles, called unchanged) runs in the backend
// process and takes the content of a GNU long-name member (tar type L) or of a POSIX per-member header (type
// x) as the name of the next member; a name of about 110 MiB, which a gzip of about 120 KB expands to within
// the 128 MiB decode bound, ends the whole process with a fatal V8 error that nothing can catch, and names of
// tens of MiB hold the process for seconds. No real archive needs a path longer than a few KiB, so an archive
// with a path-metadata member over ARCHIVE_METADATA_MEMBER_LIMIT is not given to the decoder at all; the
// result names the registered limit (file-size-and-disk-protection) and the original is kept as it is.
//
// The same walk tells whether the bytes are gzip and a tar archive, exactly as the decoder judges it (the
// decoder's own header checks are repeated here), so acquire names its file without decoding it a second time.
import { gunzipSync } from "node:zlib";

/** Largest content of a path-metadata member (tar type L or x) the decoder is given: 64 KiB. */
export const ARCHIVE_METADATA_MEMBER_LIMIT = 64 * 1024;

export interface SourceShape {
  /** The bytes begin with a PDF header (the PDF reader takes them; nothing below applies). */
  pdf: boolean;
  /** The bytes are gzip-compressed. */
  gzip: boolean;
  /** The bytes (decompressed when gzip) are a tar archive, as the decoder judges it. */
  tar: boolean;
  /** Why the decoder is not given these bytes, or null. */
  refusal: string | null;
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
  let actual = 0;
  for (let index = 0; index < 512; index += 1) actual += index >= 148 && index < 156 ? 32 : header[index];
  return actual === Number.parseInt(raw, 8);
}

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

/**
 * The shape of source bytes and whether the decoder may read them. Gzip is decompressed once within the
 * decode bound (a failure or an overrun is left to the decoder, which reports it as before); the tar headers
 * are walked as the decoder walks them, up to its member bound, without reading any member's content.
 */
export function sourceShape(bytes: Buffer, limits: { maxDecodedBytes: number; maxMembers: number }): SourceShape {
  const pdf = bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (pdf) return { pdf, gzip: false, tar: false, refusal: null };
  let decoded: Buffer;
  try { decoded = gzip ? gunzipSync(bytes, { maxOutputLength: limits.maxDecodedBytes }) : bytes; }
  catch { return { pdf, gzip, tar: false, refusal: null }; }
  if (decoded.length > limits.maxDecodedBytes || decoded.length < 512) return { pdf, gzip, tar: false, refusal: null };
  const first = decoded.subarray(0, 512);
  const tar = first.subarray(257, 262).toString("ascii") === "ustar" || validTarChecksum(first)
    || (Boolean(readTarString(first, 0, 100)) && Number.isFinite(readTarSize(first)) && first.includes(0));
  if (!tar) return { pdf, gzip, tar, refusal: null };
  const zeroBlock = Buffer.alloc(512);
  let offset = 0;
  for (let members = 0; members < limits.maxMembers && offset + 512 <= decoded.length; members++) {
    const header = decoded.subarray(offset, offset + 512);
    if (header.equals(zeroBlock)) break;
    const size = readTarSize(header);
    // Where the decoder stops (a damaged header or a member past the end), the walk stops too.
    if (!validTarChecksum(header) || !Number.isSafeInteger(size) || size < 0 || offset + 512 + size > decoded.length) break;
    const type = header[156];
    if ((type === 76 || type === 120) && size > ARCHIVE_METADATA_MEMBER_LIMIT)
      return { pdf, gzip, tar, refusal: `the archive has a ${type === 76 ? "long-name" : "per-member header"} record of ${mib(size)} at byte ${offset} of its ${gzip ? "decompressed " : ""}content, which would be read as a member path; paths longer than ${ARCHIVE_METADATA_MEMBER_LIMIT / 1024} KiB are not read, so nothing was extracted from it` };
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return { pdf, gzip, tar, refusal: null };
}

/** One member of source bytes as the decoder walks them (M11a, definition 0.6.0; M10b F4 and F5). */
export interface SourceMember {
  /** The member's name as the decoder names it (a long-name or per-member path record applied; "source" for bytes that are not a tar archive). */
  name: string;
  /** The tar type flag ("0" regular, "5" directory, ...), or null for bytes that are not a tar archive. */
  type: string | null;
  content: Buffer;
}

/**
 * The members of source bytes, walked exactly as the decoder walks them (server/src/services/arxivSourceText.ts, not changed):
 * gzip decompressed within the decode bound, the tar headers checked the same way, a long-name (L) or per-member path (x) record
 * naming the next member, up to the decoder's member bound. Bytes that are not a tar archive are one member named "source". The
 * lightweight tools read from it what the decoder leaves out for reasons of its own that do not concern safety: a member whose
 * bytes are not UTF-8 in a few places, a text member whose extension the decoder has no reader for, and the directory records
 * of an archive, which hold no content. An archive the decoder is not given (sourceShape refusal) is never walked here.
 */
export function sourceMembers(bytes: Buffer, limits: { maxDecodedBytes: number; maxMembers: number }): SourceMember[] | null {
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  let decoded: Buffer;
  try { decoded = gzip ? gunzipSync(bytes, { maxOutputLength: limits.maxDecodedBytes }) : bytes; }
  catch { return null; }
  if (decoded.length > limits.maxDecodedBytes) return null;
  const first = decoded.subarray(0, 512);
  const tar = decoded.length >= 512 && (first.subarray(257, 262).toString("ascii") === "ustar" || validTarChecksum(first)
    || (Boolean(readTarString(first, 0, 100)) && Number.isFinite(readTarSize(first)) && first.includes(0)));
  if (!tar) return [{ name: "source", type: null, content: decoded }];
  const members: SourceMember[] = [];
  let offset = 0;
  let pendingName: string | undefined;
  let records = 0;
  while (offset + 512 <= decoded.length && records < limits.maxMembers) {
    const header = decoded.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = pendingName ?? [readTarString(header, 345, 155), readTarString(header, 0, 100)].filter(Boolean).join("/");
    const size = readTarSize(header);
    if (!validTarChecksum(header) || !Number.isSafeInteger(size) || size < 0 || offset + 512 + size > decoded.length) break;
    const content = decoded.subarray(offset + 512, offset + 512 + size);
    const type = header[156];
    records++;
    if (type === 76) pendingName = content.toString("utf8").replace(/\0+$/, "");
    else if (type === 120) pendingName = content.toString("utf8").split("\n").map(line => line.match(/^\d+ path=(.*)$/)?.[1]).find(value => value !== undefined) ?? pendingName;
    else {
      members.push({ name, type: String.fromCharCode(type || 48), content });
      pendingName = undefined;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return members;
}
