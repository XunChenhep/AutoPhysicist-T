import { createHash } from "node:crypto";

export const EXTERNAL_EVIDENCE_CATEGORIES = ["literature_search", "literature_document", "dataset", "supporting_document"] as const;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));

/** Explicit operator observation, not a claim that the application executed a web query or experiment. */
export function prepareExternalEvidence(value: unknown): Record<string, unknown> {
  if (!record(value) || !exact(value, ["category", "title", "sourceUrl", "observedAt", "accessLevel", "query", "provider", "fileName", "mediaType", "contentBase64"]))
    throw new TypeError("Evidence requires the declared upload fields; paths, credentials and execution-success claims are not accepted.");
  if (!EXTERNAL_EVIDENCE_CATEGORIES.includes(value.category as never) || typeof value.title !== "string" || !value.title.trim() || value.title.length > 512)
    throw new TypeError("Evidence requires a declared category and nonempty title.");
  if (typeof value.fileName !== "string" || !/^[^\\/<>:"|?*]{1,180}$/u.test(value.fileName) || [...value.fileName].some(char => char.charCodeAt(0) < 32)
    || value.fileName.includes("..") || /[. ]$/.test(value.fileName)) throw new TypeError("Evidence filename must be a display basename, not a server path.");
  if (!["text/plain", "text/csv", "application/json", "application/x-tex"].includes(String(value.mediaType)))
    throw new TypeError("This evidence ingress accepts exact UTF-8 text, CSV, JSON or TeX; it does not guess text from binary files.");
  if (typeof value.contentBase64 !== "string" || !value.contentBase64 || value.contentBase64.length > 3 * 1024 * 1024
    || value.contentBase64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value.contentBase64)
    || value.contentBase64.includes("=") && value.contentBase64.indexOf("=") < value.contentBase64.length - 2)
    throw new TypeError("Evidence requires bounded canonical base64.");
  const bytes = Buffer.from(value.contentBase64, "base64");
  if (bytes.toString("base64") !== value.contentBase64) throw new TypeError("Noncanonical evidence bytes.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new TypeError("Evidence bytes are not strict UTF-8."); }
  if (!text.trim() || !Buffer.from(text, "utf8").equals(bytes) || [...text].some(char => char.charCodeAt(0) === 0))
    throw new TypeError("Evidence must be nonempty byte-preserving text, not a binary payload.");
  if (value.mediaType === "application/json") {
    try { JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new TypeError("Declared JSON evidence is not a complete JSON value."); }
  }
  if (!["metadata", "abstract", "full_text", "numeric_payload", "supporting_material"].includes(String(value.accessLevel)))
    throw new TypeError("Declare the actual evidence access level; a URL is not a full-text read.");
  if (value.sourceUrl !== undefined) {
    if (typeof value.sourceUrl !== "string" || value.sourceUrl.length > 4096) throw new TypeError("Invalid evidence URL.");
    const url = new URL(value.sourceUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new TypeError("Evidence URL cannot contain credentials or a local path.");
  }
  if (typeof value.observedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value.observedAt) || !Number.isFinite(Date.parse(value.observedAt)))
    throw new TypeError("Evidence must include an explicit operator-reported observation time.");
  if (value.category === "literature_search" && [value.query, value.provider].some(item => typeof item !== "string" || !item.trim()))
    throw new TypeError("A reported search requires its exact query, provider, raw response and observation time; missing is not zero hits.");
  for (const field of ["query", "provider"] as const)
    if (value[field] !== undefined && (typeof value[field] !== "string" || value[field].length > 8192)) throw new TypeError("Search metadata exceeds its fixed limit.");
  return { ...structuredClone(value), schemaVersion: "v4-operator-evidence-record-v1", text, rawSha256: hash(bytes), rawBytes: bytes.length,
    textSha256: hash(Buffer.from(text, "utf8")), textBytes: bytes.length,
    acquisition: "operator_reported_not_program_observed", liveRetrievalByApplication: false,
    limitations: ["The application verified uploaded bytes and binding, not that the reported external retrieval occurred or that its scientific interpretation is correct."] };
}
