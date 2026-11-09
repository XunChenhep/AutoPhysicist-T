import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createDisabledRetrievalReceipt } from "./retrieval.js";
import { assertTrustedSourceAcquisitionReceipt, validateStoredSourceAcquisitionReceipt, type SourceAcquisitionReceipt } from "./sourceAcquisition.js";

export const SOURCE_PACKAGE_PROTOCOL_ID = "manual-research-v1";
export const SOURCE_PACKAGE_SCHEMA = "v4-source-package-v1";
export const SOURCE_PACKAGE_LIMITS = Object.freeze({ maxFiles: 64, maxFileBytes: 16 * 1024 * 1024, maxRawBytes: 24 * 1024 * 1024,
  maxTextBytes: 2 * 1024 * 1024, maxSeedBytes: 32 * 1024 * 1024, maxPdfPages: 300, pdfTimeoutMs: 20_000, maxPreparationMs: 60_000 });
export type SourcePackageLimits = { [Key in keyof typeof SOURCE_PACKAGE_LIMITS]: number };
export type SourcePackageMediaType = "text/plain" | "application/x-tex" | "application/pdf" | "text/csv" | "text/tab-separated-values" | "application/json" | "application/octet-stream";
/** Supporting package members retain original bytes and inventory only, not scientific evidence or a primary source. */
export type SourcePackageRole = "source" | "literature" | "data" | "supporting";
type Identity = { arxivId?: string; doi?: string; version?: string };
type Provenance = { origin: "operator_upload" | "program_acquisition" | "injected_test_acquisition"; sourceUrl?: string; title?: string; retrievedAt?: string };
export interface SourcePackageUpload {
  fileName: string; mediaType: SourcePackageMediaType; contentBase64: string;
  role?: SourcePackageRole; claimedIdentity?: Identity;
  provenance?: Omit<Provenance, "origin">;
}
export interface SourcePackageInput { files: SourcePackageUpload[]; claimedIdentity?: Identity; mainSourcePath?: string }
export interface SourcePackagePage { pageNumber: number; startOffset: number; endOffset: number; textSha256: string; textBytes: number }
export interface SourcePackageExtraction {
  schemaVersion: "v4-source-extraction-v1"; representation: "tex_source" | "plain_text" | "pdf_text" | "binary";
  extractorVersion: string; sourceRawSha256: string; status: "extracted" | "empty_text" | "not_text";
  visualInspectionPerformed: false; equationFidelity: "original_tex_characters" | "not_verified";
  pageCount: number | null; pages: SourcePackagePage[]; offsetUnit: "utf16_code_units"; limitations: string[];
}
export interface SourcePackageFile {
  fileName: string; mediaType: SourcePackageMediaType; role: SourcePackageRole;
  contentBase64: string; rawSha256: string; rawBytes: number; text: string; textSha256: string; textBytes: number;
  extraction: SourcePackageExtraction; claimedIdentity: Identity; provenance: Provenance;
}
export interface SourcePackageSeed extends Record<string, unknown> {
  profile: typeof SOURCE_PACKAGE_PROTOCOL_ID; schemaVersion: typeof SOURCE_PACKAGE_SCHEMA;
  files: SourcePackageFile[]; claimedIdentity: Identity; mainSourcePath: string | null;
  limits: SourcePackageLimits; sourceScopeSha256: string; retrievalReceipt: ReturnType<typeof createDisabledRetrievalReceipt>;
  acquisitionReceipt?: SourceAcquisitionReceipt;
}
export interface SourcePackagePdfExtractor {
  version: string;
  extract(bytes: Uint8Array, limits: SourcePackageLimits, signal?: AbortSignal): Promise<Array<{ pageNumber: number; text: string }>>;
}
const hash = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const PAGE_SEPARATOR = "\n\f\n";
const PDF_EXTRACTOR_VERSION = "pdf-parse-2.4.5-pages-child-v1";
const mediaExtensions: Record<SourcePackageMediaType, RegExp> = {
  "text/plain": /\.(?:txt|text|md|dat|tbl|source|yaml|yml)$/i, "application/x-tex": /\.(?:tex|ltx|bib|bbl|bst|sty|cls|cfg|def|clo)$/i,
  "application/pdf": /\.pdf$/i, "text/csv": /\.csv$/i, "text/tab-separated-values": /\.tsv$/i,
  "application/json": /\.json$/i, "application/octet-stream": /\.(?:npy|npz|dat|bin)$/i,
};
function keys(value: Record<string, unknown>, allowed: string[], label: string): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new TypeError(`${label} contains unsupported fields; no filesystem path or automatic fetch instruction is accepted.`);
}
function declared<T extends Identity | Omit<Provenance, "origin">>(value: unknown, allowed: string[]): T {
  if (value === undefined) return {} as T;
  if (!plain(value)) throw new TypeError("Declared identity/provenance must be an object.");
  keys(value, allowed, "Declared metadata");
  const result: Record<string, string> = {};
  for (const key of allowed) if (Object.hasOwn(value, key)) {
    const item = value[key];
    if (typeof item !== "string" || !item.trim() || item !== item.trim() || item.length > 2048 || /\p{Cc}/u.test(item)) throw new TypeError("Declared metadata must be bounded plain text.");
    result[key] = item;
  }
  return result as T;
}
function hasBinaryControl(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 32 && ![9, 10, 12, 13].includes(code) || code === 127) return true;
  }
  return false;
}
function readUpload(value: unknown, limits: SourcePackageLimits): { input: Required<SourcePackageUpload>; bytes: Buffer } {
  if (!plain(value)) throw new TypeError("Each uploaded file must be an explicit object.");
  keys(value, ["fileName", "mediaType", "contentBase64", "role", "claimedIdentity", "provenance"], "Uploaded file");
  const { fileName, mediaType, contentBase64 } = value;
  if (typeof fileName !== "string" || !fileName || fileName.length > 240 || fileName !== fileName.normalize("NFC") || /[\p{Cc}<>:"\\|?*]/u.test(fileName)
    || fileName.split("/").some(part => !part || [".", ".."].includes(part) || /[. ]$/.test(part) || part !== part.trim() || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
    throw new TypeError("fileName must be an unambiguous safe POSIX virtual relative path; it is never extracted to that filesystem path.");
  if (typeof mediaType !== "string" || !Object.hasOwn(mediaExtensions, mediaType) || !mediaExtensions[mediaType as SourcePackageMediaType].test(fileName))
    throw new TypeError("Unsupported or mismatched media type. Archives and executable uploads are not enabled.");
  // Repeated four-character regex groups overflow V8's regex stack on a legitimate
  // 16 MiB upload. Character validation plus exact decode/re-encode is linear and canonical.
  if (typeof contentBase64 !== "string" || !contentBase64 || contentBase64.length > Math.ceil(limits.maxFileBytes / 3) * 4
    || contentBase64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(contentBase64)
    || contentBase64.includes("=") && contentBase64.indexOf("=") < contentBase64.length - 2)
    throw new TypeError("File bytes must be nonempty bounded canonical base64.");
  const bytes = Buffer.from(contentBase64, "base64");
  if (!bytes.length || bytes.length > limits.maxFileBytes || bytes.toString("base64") !== contentBase64) throw new TypeError("Uploaded bytes exceed the declared file limit or have noncanonical encoding.");
  if (mediaType === "application/pdf" && bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new TypeError("Declared PDF has no exact PDF header; it was not extracted or replaced.");
  const role = value.role ?? "source";
  if (!["source", "literature", "data", "supporting"].includes(String(role))) throw new TypeError("Unsupported evidence role.");
  return { input: { fileName, mediaType: mediaType as SourcePackageMediaType, contentBase64, role: role as Required<SourcePackageUpload>["role"],
    claimedIdentity: declared<Identity>(value.claimedIdentity, ["arxivId", "doi", "version"]),
    provenance: declared<Omit<Provenance, "origin">>(value.provenance, ["sourceUrl", "title", "retrievedAt"]) }, bytes };
}
function fileFromUpload(input: Required<SourcePackageUpload>, bytes: Buffer, pdf?: { version: string; pages: Array<{ pageNumber: number; text: string }> }, origin: Provenance["origin"] = "operator_upload"): SourcePackageFile {
  const rawSha256 = hash(bytes);
  let text = "";
  let pages: SourcePackagePage[] = [];
  const representation = input.mediaType === "application/pdf" ? "pdf_text" : input.mediaType === "application/octet-stream" ? "binary"
    : input.mediaType === "application/x-tex" ? "tex_source" : "plain_text";
  if (representation === "pdf_text") {
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || !pdf || !pdf.pages.length || !pdf.version.trim() || pdf.version.length > 128) throw new TypeError("A recognized PDF and explicit bounded extraction result are required.");
    pages = pdf.pages.map((page, index) => {
      if (page.pageNumber !== index + 1 || typeof page.text !== "string") throw new TypeError("PDF extraction must preserve every physical page in exact order, including empty pages.");
      if (index) text += PAGE_SEPARATOR;
      const startOffset = text.length;
      text += page.text;
      return { pageNumber: page.pageNumber, startOffset, endOffset: text.length, textSha256: hash(page.text), textBytes: Buffer.byteLength(page.text) };
    });
  } else if (representation !== "binary") {
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new TypeError("Text file is not valid UTF-8; no replacement decoding was performed."); }
    if (!Buffer.from(text).equals(bytes) || hasBinaryControl(text)) throw new TypeError("Text is not byte-preserving textual UTF-8.");
    if (/^(?:BEGIN|END) SOURCE FILE PART\b/m.test(text)) throw new TypeError("Reserved source-part framing cannot be uploaded ambiguously.");
  }
  return { fileName: input.fileName, mediaType: input.mediaType, role: input.role, contentBase64: input.contentBase64,
    rawSha256, rawBytes: bytes.length, text, textSha256: hash(text), textBytes: Buffer.byteLength(text),
    extraction: { schemaVersion: "v4-source-extraction-v1", representation,
      extractorVersion: pdf?.version ?? (representation === "binary" ? "raw-binary-no-extraction-v1" : "strict-utf8-byte-preserving-v1"),
      sourceRawSha256: rawSha256, status: representation === "binary" ? "not_text" : text.replace(/\s/g, "") ? "extracted" : "empty_text",
      visualInspectionPerformed: false, equationFidelity: representation === "tex_source" ? "original_tex_characters" : "not_verified",
      pageCount: representation === "pdf_text" ? pages.length : null, pages, offsetUnit: "utf16_code_units",
      limitations: representation === "pdf_text" ? ["PDF text extraction is not visual inspection, OCR, original TeX or proof of equation/table fidelity. Empty pages and extraction uncertainty remain explicit."]
        : representation === "tex_source" ? ["Original uploaded TeX characters only. Macros, dependencies, packages and figures were not executed or visually inspected; resolved_tex is not claimed."]
          : representation === "binary" ? ["Raw bytes retained only; no numerical decoding, execution or scientific usability validation occurred."]
            : ["Exact UTF-8 text retained; equation interpretation and numerical table usability have not been scientifically verified."] },
    claimedIdentity: input.claimedIdentity, provenance: { origin, ...input.provenance } };
}
function finish(files: SourcePackageFile[], claimedIdentity: Identity, requestedMain: unknown, limits: SourcePackageLimits, acquisitionReceipt?: SourceAcquisitionReceipt): SourcePackageSeed {
  const names = new Set<string>();
  for (const file of files) {
    const key = file.fileName.toLowerCase();
    if (names.has(key)) throw new TypeError("Duplicate or case-colliding virtual filenames are not accepted.");
    names.add(key);
    if (file.extraction.pageCount !== null && file.extraction.pageCount > limits.maxPdfPages) throw new TypeError("PDF page budget exceeded; no first-N extraction is admitted.");
  }
  if (files.reduce((sum, file) => sum + file.rawBytes, 0) > limits.maxRawBytes || files.reduce((sum, file) => sum + file.textBytes, 0) > limits.maxTextBytes)
    throw new TypeError("Complete raw/text package exceeds its explicit budget; nothing was truncated.");
  const sources = files.filter(file => file.role === "source");
  if (!sources.length || sources.some(file => file.extraction.representation === "binary")) throw new TypeError("At least one textual/PDF source is required; binary data alone is not a source paper.");
  const mainSourcePath = requestedMain === undefined || requestedMain === null ? sources.length === 1 ? sources[0].fileName : null : requestedMain;
  if (mainSourcePath !== null && (typeof mainSourcePath !== "string" || !sources.some(file => file.fileName === mainSourcePath))) throw new TypeError("mainSourcePath must exactly identify an uploaded source file, never a guessed main file.");
  const sourceScopeSha256 = hash(JSON.stringify({ mainSourcePath, claimedIdentity, files: sources.map(({ fileName, mediaType, rawSha256 }) => ({ fileName, mediaType, rawSha256 })) }));
  const seed: SourcePackageSeed = { profile: SOURCE_PACKAGE_PROTOCOL_ID, schemaVersion: SOURCE_PACKAGE_SCHEMA, files, claimedIdentity,
    mainSourcePath: mainSourcePath as string | null, limits: { ...limits }, sourceScopeSha256, retrievalReceipt: createDisabledRetrievalReceipt(sourceScopeSha256) };
  if (acquisitionReceipt) seed.acquisitionReceipt = structuredClone(acquisitionReceipt);
  if (Buffer.byteLength(JSON.stringify(seed)) > limits.maxSeedBytes) throw new TypeError("Complete hydrated seed exceeds its budget (including base64/text); storage compaction is not permission to truncate it.");
  return seed;
}

const PDF_WORKER = String.raw`
const [moduleUrl, maxPagesText, maxTextBytesText] = process.argv.slice(1);
const { PDFParse } = await import(moduleUrl);
const chunks=[];
for await (const chunk of process.stdin) chunks.push(chunk);
const parser=new PDFParse({data:new Uint8Array(Buffer.concat(chunks)),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,disableAutoFetch:true,disableStream:true,disableRange:true,stopAtErrors:true});
try {
  const info=await parser.getInfo();
  if(!Number.isSafeInteger(info.total)||info.total<1||info.total>Number(maxPagesText)) throw new Error('PDF page limit exceeded or page count unavailable.');
  const pages=[]; let total=0;
  for(let pageNumber=1;pageNumber<=info.total;pageNumber++){
    const result=await parser.getText({partial:[pageNumber],disableNormalization:true,pageJoiner:''});
    if(result.pages.length!==1||result.pages[0].num!==pageNumber) throw new Error('PDF page coverage mismatch.');
    const text=result.pages[0].text; total+=Buffer.byteLength(text)+(pageNumber>1?3:0);
    if(total>Number(maxTextBytesText)) throw new Error('PDF extracted text limit exceeded.');
    pages.push({pageNumber,text});
  }
  process.stdout.write(JSON.stringify(pages));
} finally { await parser.destroy(); }
`;

export const defaultSourcePackagePdfExtractor: SourcePackagePdfExtractor = {
  version: PDF_EXTRACTOR_VERSION,
  async extract(bytes, limits, signal) {
    signal?.throwIfAborted();
    const moduleUrl = pathToFileURL(createRequire(import.meta.url).resolve("pdf-parse")).href;
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--max-old-space-size=192", "--input-type=module", "--eval", PDF_WORKER, moduleUrl, String(limits.maxPdfPages), String(limits.maxTextBytes)],
        { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
          env: Object.fromEntries(["SystemRoot", "WINDIR", "TEMP", "TMP"].flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]])) });
      let settled = false;
      const chunks: Buffer[] = []; let size = 0; let stderr = "";
      const finish = (error?: Error, value?: Array<{ pageNumber: number; text: string }>) => {
        if (settled) return; settled = true; clearTimeout(timer);
        signal?.removeEventListener("abort", cancelled);
        if (error) { child.kill(); reject(error); } else resolve(value!);
      };
      const timer = setTimeout(() => finish(new Error("PDF extraction child exceeded the fixed timeout; no partial text was accepted.")), limits.pdfTimeoutMs);
      const cancelled = () => finish(new Error("PDF extraction cancelled at the package deadline; no partial text was accepted."));
      signal?.addEventListener("abort", cancelled, { once: true });
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        // JSON escaping can expand control characters; this is a transport bound as well as a text bound.
        if (size > limits.maxTextBytes * 6 + limits.maxPdfPages * 128) { finish(new Error("PDF extraction output exceeded its byte budget.")); return; }
        chunks.push(Buffer.from(chunk));
      });
      child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(0, 4096); });
      child.on("error", error => finish(error));
      child.stdin.on("error", error => { if (!settled) finish(error); });
      child.on("close", code => {
        if (settled) return;
        if (code !== 0) { finish(new Error(`PDF extraction failed without source replacement: ${stderr}`)); return; }
        try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString("utf8")) as Array<{ pageNumber: number; text: string }>); }
        catch { finish(new Error("PDF child returned invalid output.")); }
      });
      child.stdin.end(bytes);
    });
  },
};

/** Explicit bytes only: no filesystem source paths, archive unpacking, URL fetch or automatic source replacement. */
export async function buildSourcePackage(input: unknown, options: { pdfExtractor?: SourcePackagePdfExtractor } = {}): Promise<SourcePackageSeed> {
  const deadline = performance.now() + SOURCE_PACKAGE_LIMITS.maxPreparationMs;
  if (!plain(input)) throw new TypeError("A source package input object is required.");
  keys(input, ["files", "claimedIdentity", "mainSourcePath"], "Source package");
  if (!Array.isArray(input.files) || !input.files.length || input.files.length > SOURCE_PACKAGE_LIMITS.maxFiles) throw new TypeError("Source package file count is outside the declared budget.");
  const uploads = input.files.map(value => readUpload(value, SOURCE_PACKAGE_LIMITS));
  if (uploads.reduce((sum, item) => sum + item.bytes.length, 0) > SOURCE_PACKAGE_LIMITS.maxRawBytes) throw new TypeError("Raw package bytes exceed the total limit before extraction.");
  if (new Set(uploads.map(item => item.input.fileName.toLowerCase())).size !== uploads.length) throw new TypeError("Duplicate or case-colliding source package paths.");
  const identity = declared<Identity>(input.claimedIdentity, ["arxivId", "doi", "version"]);
  const requestedMain = input.mainSourcePath;
  const extractor = options.pdfExtractor ?? defaultSourcePackagePdfExtractor;
  const files: SourcePackageFile[] = [];
  for (const { input: upload, bytes } of uploads) {
    if (performance.now() >= deadline) throw new TypeError("Source package preparation time exhausted before another extraction.");
    let pdf: { version: string; pages: Array<{ pageNumber: number; text: string }> } | undefined;
    if (upload.mediaType === "application/pdf") {
      const abort = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      try {
        const remaining = Math.min(SOURCE_PACKAGE_LIMITS.pdfTimeoutMs, deadline - performance.now());
        const expired = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => { abort.abort(); reject(new Error("Bounded source PDF extraction timed out.")); }, Math.max(1, Math.ceil(remaining)));
        });
        pdf = { version: extractor.version, pages: await Promise.race([extractor.extract(bytes, SOURCE_PACKAGE_LIMITS, abort.signal), expired]) };
      } finally { if (timer) clearTimeout(timer); }
    }
    files.push(fileFromUpload(upload, bytes, pdf));
    if (files.reduce((sum, file) => sum + file.textBytes, 0) > SOURCE_PACKAGE_LIMITS.maxTextBytes) throw new TypeError("Accumulated extracted text exceeds the package limit; nothing was truncated.");
  }
  if (performance.now() >= deadline) throw new TypeError("Source package preparation deadline expired; no partial package was accepted.");
  return finish(files, identity, requestedMain, SOURCE_PACKAGE_LIMITS);
}

/** Trusted server-internal path only. JSON supplied to the public upload builder cannot mint this capability. */
export async function buildAcquiredSourcePackage(input: SourcePackageInput, verifiedReceipt: SourceAcquisitionReceipt,
  options: { pdfExtractor?: SourcePackagePdfExtractor } = {}): Promise<SourcePackageSeed> {
  assertTrustedSourceAcquisitionReceipt(input, verifiedReceipt);
  const seed = await buildSourcePackage(input, options);
  const origin: Provenance["origin"] = verifiedReceipt.http.transportMode === "live" ? "program_acquisition" : "injected_test_acquisition";
  const files = seed.files.map(file => ({ ...file, provenance: { ...file.provenance, origin } }));
  validateStoredSourceAcquisitionReceipt(verifiedReceipt, files);
  return finish(files, seed.claimedIdentity, seed.mainSourcePath, SOURCE_PACKAGE_LIMITS, verifiedReceipt);
}

/** Verify immutable bytes, text/physical-page mapping and the exact mechanical schema without rerunning extraction.
 * PDF text-to-raw provenance is the trusted upload-time extraction receipt, not an independent visual validation.
 */
export function readSourcePackageSeed(value: unknown): SourcePackageSeed {
  if (!plain(value) || !Array.isArray(value.files) || !value.files.length || value.files.length > SOURCE_PACKAGE_LIMITS.maxFiles
    || !isDeepStrictEqual(value.limits, SOURCE_PACKAGE_LIMITS)) throw new TypeError("An exact versioned source package is required.");
  const files = value.files.map(stored => {
    if (!plain(stored) || !plain(stored.extraction) || !plain(stored.provenance)) throw new TypeError("Malformed source package file receipt.");
    const { origin: _origin, ...provenance } = stored.provenance; void _origin;
    const upload = readUpload({ fileName: stored.fileName, mediaType: stored.mediaType, contentBase64: stored.contentBase64,
      role: stored.role, claimedIdentity: stored.claimedIdentity, provenance }, SOURCE_PACKAGE_LIMITS);
    let pdf: { version: string; pages: Array<{ pageNumber: number; text: string }> } | undefined;
    if (upload.input.mediaType === "application/pdf") {
      if (typeof stored.text !== "string" || !Array.isArray(stored.extraction.pages) || stored.extraction.pages.length > SOURCE_PACKAGE_LIMITS.maxPdfPages
        || typeof stored.extraction.extractorVersion !== "string") throw new TypeError("Invalid stored PDF extraction receipt.");
      const text = stored.text;
      pdf = { version: stored.extraction.extractorVersion, pages: stored.extraction.pages.map(page => {
        if (!plain(page) || !Number.isSafeInteger(page.startOffset) || !Number.isSafeInteger(page.endOffset)
          || Number(page.startOffset) < 0 || Number(page.endOffset) < Number(page.startOffset) || Number(page.endOffset) > text.length) throw new TypeError("Invalid PDF page text range.");
        return { pageNumber: Number(page.pageNumber), text: text.slice(Number(page.startOffset), Number(page.endOffset)) };
      }) };
    }
    const acquisition = value.acquisitionReceipt as SourceAcquisitionReceipt | undefined;
    const origin: Provenance["origin"] = acquisition ? acquisition.http?.transportMode === "live" ? "program_acquisition" : "injected_test_acquisition" : "operator_upload";
    const expected = fileFromUpload(upload.input, upload.bytes, pdf, origin);
    if (!isDeepStrictEqual(stored, expected)) throw new TypeError("Source bytes, text, page coverage, identity or extraction metadata changed.");
    return expected;
  });
  const acquisition = value.acquisitionReceipt as SourceAcquisitionReceipt | undefined;
  if (acquisition) validateStoredSourceAcquisitionReceipt(acquisition, files);
  const expected = finish(files, declared<Identity>(value.claimedIdentity, ["arxivId", "doi", "version"]), value.mainSourcePath, SOURCE_PACKAGE_LIMITS, acquisition);
  if (!isDeepStrictEqual(value, expected)) throw new TypeError("Source package schema, source scope or disabled retrieval binding changed.");
  return expected;
}
