import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createDisabledRetrievalReceipt } from "./retrieval.js";

export const PROVIDED_SOURCE_PROTOCOL_ID = "user-provided-source-v1";
export const PROVIDED_SOURCE_INPUT_VERSION = "provided-source-input-v1";
export interface ProvidedSourceUpload {
  fileName: string;
  mediaType: "text/plain" | "application/x-tex";
  contentBase64: string;
  claimedIdentity?: { arxivId?: string; doi?: string; version?: string };
}
export interface ProvidedSourceSeed extends Record<string, unknown> {
  profile: typeof PROVIDED_SOURCE_PROTOCOL_ID;
  schemaVersion: typeof PROVIDED_SOURCE_INPUT_VERSION;
  source: {
    id: string; fileName: string; mediaType: ProvidedSourceUpload["mediaType"];
    contentBase64: string; text: string; rawSha256: string; rawBytes: number;
    textSha256: string; textBytes: number; encoding: "utf-8"; bytePreservation: "exact";
    claimedIdentity: NonNullable<ProvidedSourceUpload["claimedIdentity"]>;
    identityVerification: "user_declared_not_network_verified";
  };
  retrievalReceipt: ReturnType<typeof createDisabledRetrievalReceipt>;
}
const hash = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object"
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function keys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new TypeError(`${label} contains an unsupported field; paths, URLs and source replacement instructions are not accepted.`);
}

/** Decode uploaded bytes only. No filesystem path, URL, extraction process or scientific inference is accepted here. */
export function prepareProvidedSource(input: unknown): ProvidedSourceSeed {
  if (!plain(input)) throw new TypeError("A single explicit text/TeX upload object is required.");
  keys(input, ["fileName", "mediaType", "contentBase64", "claimedIdentity"], "Source upload");
  const { fileName, mediaType, contentBase64 } = input;
  if (typeof fileName !== "string" || !fileName || fileName.length > 180 || fileName !== fileName.trim()
    || /[\p{Cc}<>:"/\\|?*]/u.test(fileName) || fileName.includes("..") || /[. ]$/.test(fileName)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(fileName))
    throw new TypeError("fileName must be a safe display basename, never a path or URL.");
  if (mediaType !== "text/plain" && mediaType !== "application/x-tex") throw new TypeError("Only UTF-8 plain text or TeX uploads are supported; PDF and archives are not enabled.");
  if (!(mediaType === "application/x-tex" ? /\.(?:tex|ltx)$/i : /\.(?:txt|text)$/i).test(fileName))
    throw new TypeError("The filename extension must match the declared plain-text or TeX media type.");
  if (typeof contentBase64 !== "string" || !contentBase64 || contentBase64.length > 88 * 1024
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64))
    throw new TypeError("contentBase64 must be bounded, canonical padded base64 without whitespace or a data URL.");
  const bytes = Buffer.from(contentBase64, "base64");
  if (!bytes.length || bytes.toString("base64") !== contentBase64) throw new TypeError("contentBase64 is not a canonical byte encoding.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new TypeError("Source bytes are not valid UTF-8; no replacement-character decoding was performed."); }
  if (!text.replace(/^\uFEFF/, "").trim() || [...text].some(character => {
    const code = character.charCodeAt(0);
    return code < 32 && ![9, 10, 12, 13].includes(code) || code === 127;
  }))
    throw new TypeError("Source must contain nonempty textual content, not binary/control payload.");
  if (/^(?:BEGIN|END) SOURCE FILE PART\b/m.test(text))
    throw new TypeError("Source contains reserved source-part framing lines; this reader refuses ambiguous framing rather than omitting text.");
  const textBytes = Buffer.from(text, "utf8");
  if (!textBytes.equals(bytes)) throw new TypeError("UTF-8 source transport was not byte preserving.");
  const claimedIdentity = input.claimedIdentity ?? {};
  if (!plain(claimedIdentity)) throw new TypeError("claimedIdentity must be a plain metadata object.");
  keys(claimedIdentity, ["arxivId", "doi", "version"], "Claimed source identity");
  for (const [key, value] of Object.entries(claimedIdentity)) {
    if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 256 || /\p{Cc}/u.test(value))
      throw new TypeError(`claimedIdentity.${key} must be bounded, nonempty user-declared text.`);
  }
  const rawSha256 = hash(bytes);
  const seed: ProvidedSourceSeed = {
    profile: PROVIDED_SOURCE_PROTOCOL_ID, schemaVersion: PROVIDED_SOURCE_INPUT_VERSION,
    source: { id: `upload-sha256:${rawSha256}`, fileName, mediaType, contentBase64, text, rawSha256, rawBytes: bytes.length,
      textSha256: hash(textBytes), textBytes: textBytes.length, encoding: "utf-8", bytePreservation: "exact",
      claimedIdentity: { ...claimedIdentity } as NonNullable<ProvidedSourceUpload["claimedIdentity"]>, identityVerification: "user_declared_not_network_verified" },
    retrievalReceipt: createDisabledRetrievalReceipt(rawSha256),
  };
  if (Buffer.byteLength(JSON.stringify(seed), "utf8") > 64 * 1024)
    throw new TypeError("Complete source seed exceeds the 64 KiB input limit; nothing was truncated or submitted.");
  return freeze(seed);
}

/** Reconstruct all byte-derived fields and compare, so a persisted edited text cannot inherit an old source identity. */
export function readProvidedSourceSeed(value: unknown): ProvidedSourceSeed {
  if (!plain(value) || !plain(value.source)) throw new TypeError("An immutable provided-source seed is required.");
  const source = value.source;
  const expected = prepareProvidedSource({ fileName: source.fileName, mediaType: source.mediaType,
    contentBase64: source.contentBase64, claimedIdentity: source.claimedIdentity });
  if (!isDeepStrictEqual(value, expected)) throw new TypeError("Provided source identity, bytes, extraction receipt or disabled retrieval binding changed.");
  return expected;
}
