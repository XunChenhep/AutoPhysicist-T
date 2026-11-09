import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { decodeArxivSourceTextFiles, type ArxivSourceTextExtraction } from "../services/arxivSourceText.js";
import { ACQUISITION_LIMITS, BoundedAcquisitionClient, acquisitionHash, validateArxivRateLimitRecoveries, type AcquisitionDependencies, type AcquisitionLimits } from "./acquisitionHttp.js";
import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import { doiMetadataUrl, parseAcquisitionDoi, parseDoiMetadataDocument, validateDoiAcquisitionProof } from "./doiSourceIdentity.js";
import { arxivMetadataUrl, arxivAbstractUrl, arxivAcquisitionDeferred, canFallbackArxivMetadata,
  parseArxivAtomVersion, parseArxivAbstractVersion, validateArxivVersionProof, isExactArxivDownloadUrl } from "./arxivVersionResolution.js";
import type { SourcePackageInput, SourcePackageMediaType, SourcePackageUpload } from "./sourcePackage.js";

export interface ArxivAcquisitionInput {
  arxivId: string; mainSourcePath?: string; representation?: "tex" | "pdf" | "prefer_tex"; limits?: Partial<AcquisitionLimits>;
}
/** Expanded archive/inventory/text are different dimensions from compressed HTTP bytes.
 * These are bounded safety guards, not scientific-program work or deadline limits. */
export const SOURCE_ARCHIVE_LIMITS = Object.freeze({ maxDecodedBytes: 16 * 1024 * 1024,
  maxMembers: 512, maxTextBytes: 2 * 1024 * 1024, maxInventoryBytes: 128 * 1024 });
export interface SourceAcquisitionReceipt {
  schemaVersion: "v4-source-acquisition-receipt-v1";
  /** Absent on historical arXiv receipts; INSPIRE DOI acquisitions use an explicit separate proof. */
  provider?: "inspire";
  requestedId: string; resolvedId: string | null; status: "acquired" | "unavailable";
  representation: "tex" | "pdf" | null;
  http: ReturnType<BoundedAcquisitionClient["snapshot"]>;
  archive: ArxivSourceTextExtraction["diagnostics"] | null;
  sourceFiles: { fileName: string; originalMemberName: string; rawSha256: string; rawBytes: number }[];
  issues: string[]; limitations: string[];
}
const trusted = new WeakMap<object, { input: SourcePackageInput; receipt: SourceAcquisitionReceipt }>();
/** In-memory capability: serialized client JSON cannot assert that the application fetched anything. */
export function assertTrustedSourceAcquisitionReceipt(input: unknown, receipt: unknown): asserts receipt is SourceAcquisitionReceipt {
  const proof = receipt && typeof receipt === "object" ? trusted.get(receipt) : undefined;
  if (!proof || !isDeepStrictEqual(input, proof.input) || !isDeepStrictEqual(receipt, proof.receipt)) throw new Error("A fresh unmodified application acquisition receipt is required.");
}
export function validateStoredSourceAcquisitionReceipt(receipt: SourceAcquisitionReceipt, files: { fileName: string; rawSha256: string; rawBytes: number }[]): void {
  if (receipt?.schemaVersion !== "v4-source-acquisition-receipt-v1" || receipt.status !== "acquired" || !receipt.resolvedId
    || !["live", "injected_test"].includes(receipt.http?.transportMode) || !Array.isArray(receipt.sourceFiles)
    || !isDeepStrictEqual(files.map(({ fileName, rawSha256, rawBytes }) => ({ fileName, rawSha256, rawBytes })),
      receipt.sourceFiles.map(({ fileName, rawSha256, rawBytes }) => ({ fileName, rawSha256, rawBytes })))) throw new Error("Stored acquisition/file binding changed.");
  if (receipt.provider === "inspire") { validateDoiAcquisitionProof(receipt); return; }
  if (receipt.provider !== undefined) throw new Error("Unsupported stored acquisition provider.");
  validateArxivRateLimitRecoveries(receipt.http.observations, receipt.http);
  if (receipt.http.observations.some(response => response.httpStatus === 429) && arxivAcquisitionDeferred(receipt.http.observations))
    throw new Error("Stored acquisition cannot bypass an unresolved arXiv rate limit.");
  const requested = parseAcquisitionArxivId(receipt.requestedId), resolved = parseAcquisitionArxivId(receipt.resolvedId);
  if (!resolved.version || requested.baseId.toLowerCase() !== resolved.baseId.toLowerCase() || requested.version && requested.id !== resolved.id)
    throw new Error("Stored acquisition exact source identity changed.");
  if (!requested.version)
    validateArxivVersionProof(receipt.requestedId, receipt.resolvedId, receipt.http.observations);
  if (receipt.http.dispatchedRequests !== receipt.http.observations.filter(item => item.dispatched).length
    || receipt.http.responseBytesObserved !== receipt.http.observations.reduce((sum, item) => sum + item.observedBytes, 0)
    || receipt.http.liveRetrievalPerformed !== (receipt.http.transportMode === "live" && receipt.http.dispatchedRequests > 0)) throw new Error("Stored acquisition execution accounting changed.");
  for (const request of receipt.http.observations) {
    if (!(!requested.version && [arxivMetadataUrl(requested.id), arxivAbstractUrl(requested.id)].includes(request.requestUrl))
      && !isExactArxivDownloadUrl(request.requestUrl, resolved.id)) throw new Error("Stored acquisition redirect changed exact source identity.");
    const bytes = Buffer.from(request.rawResponse.contentBase64, "base64");
    if (bytes.toString("base64") !== request.rawResponse.contentBase64 || bytes.length !== request.rawResponse.byteLength || acquisitionHash(bytes) !== request.rawResponse.sha256)
      throw new Error("Stored acquisition response bytes changed.");
  }
  const complete = receipt.http.observations.filter(item => item.status === "ok" && item.rawResponse.complete);
  if (receipt.representation === "pdf") {
    if (receipt.sourceFiles.length !== 1 || !complete.some(item => item.rawResponse.sha256 === receipt.sourceFiles[0].rawSha256 && isExactArxivDownloadUrl(item.requestUrl, resolved.id, "pdf"))) throw new Error("PDF acquisition binding changed.");
  } else if (receipt.representation === "tex") {
    if (!receipt.archive || !complete.some(item => item.rawResponse.sha256 === receipt.archive!.rawSha256 && isExactArxivDownloadUrl(item.requestUrl, resolved.id, "src"))
      || receipt.sourceFiles.some(file => !receipt.archive!.members.some(member => member.name === file.originalMemberName && member.sha256 === file.rawSha256 && member.byteSize === file.rawBytes && member.status === "decoded"))) throw new Error("Archive member acquisition binding changed.");
  } else throw new Error("Missing acquired representation.");
}
function mediaType(fileName: string): SourcePackageMediaType {
  const extension = path.posix.extname(fileName).toLowerCase();
  if ([".tex", ".ltx", ".bib", ".bbl", ".bst", ".sty", ".cls", ".cfg", ".def", ".clo"].includes(extension)) return "application/x-tex";
  if (extension === ".csv") return "text/csv";
  if (extension === ".tsv") return "text/tab-separated-values";
  if (extension === ".json") return "application/json";
  return "text/plain";
}
const acquiredFileName = (name: string) => name === "source" ? "source.tex" : name.replace(/^(?:\.\/)+/, "");

/** This is a conservative source-fidelity guard, not a TeX interpreter or a scientific relevance filter. */
export function supportingInputDependencies(files: SourcePackageUpload[]): string[] {
  // LaTeX support members (.cls/.sty/.bst...) are typed x-tex but classified supporting: they carry no paper prose, so a
  // primary file that inputs them is not omitting scientific text. Only non-TeX supporting members are guarded here.
  const supporting = new Set(files.filter(file => file.role === "supporting" && file.mediaType !== "application/x-tex").map(file => file.fileName));
  if (!supporting.size) return [];
  const issues: string[] = [];
  for (const file of files.filter(file => file.role === "source" && file.mediaType === "application/x-tex")) {
    const text = Buffer.from(file.contentBase64, "base64").toString("utf8").split(/\r?\n/).map(line => {
      for (let index = 0; index < line.length; index++) {
        if (line[index] !== "%") continue;
        let slashes = 0;
        for (let previous = index - 1; previous >= 0 && line[previous] === "\\"; previous--) slashes++;
        if (slashes % 2 === 0) return line.slice(0, index);
      }
      return line;
    }).join("\n");
    const check = (command: string, target: string, directory = path.posix.dirname(file.fileName)) => {
      // Dynamic macro expansion is explicitly not performed; its dependencies remain unverified.
      if (/[\\#{}]/.test(target) || !target.trim()) return;
      const reference = target.trim().replace(/^['"]|['"]$/g, "");
      const candidates = [path.posix.normalize(path.posix.join(directory, reference)), path.posix.normalize(reference)];
      const omitted = candidates.find(candidate => supporting.has(candidate));
      if (omitted) issues.push(`${file.fileName}: \\${command} references inventory-only supporting member ${omitted}; admitting primary chunks would omit an explicit source dependency.`);
    };
    for (const match of text.matchAll(/\\(input|include|subfile)(?![A-Za-z])\*?\s*(?:\[[^\]]*\]\s*)?(?:\{([^{}]+)\}|([^\s%{}]+))/g))
      check(match[1], match[2] ?? match[3]);
    for (const match of text.matchAll(/\\(import|subimport)(?![A-Za-z])\*?\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g))
      check(match[1], match[3], path.posix.join(path.posix.dirname(file.fileName), match[2]));
  }
  return [...new Set(issues)];
}
/** Downloads only the explicitly identified source. Never executes TeX, uses paid APIs, writes files or mutates a research session. */
export async function acquireArxivSource(input: ArxivAcquisitionInput, dependencies: AcquisitionDependencies = {}): Promise<{
  sourcePackageInput: SourcePackageInput | null; acquisitionReceipt: SourceAcquisitionReceipt;
}> {
  if (!input || Object.keys(input).some(key => !["arxivId", "mainSourcePath", "representation", "limits"].includes(key))) throw new Error("Unsupported arXiv acquisition input.");
  const requested = parseAcquisitionArxivId(input.arxivId);
  const representation = input.representation ?? "prefer_tex";
  if (!["tex", "pdf", "prefer_tex"].includes(representation)) throw new Error("Invalid source representation.");
  if (input.mainSourcePath !== undefined && (typeof input.mainSourcePath !== "string" || input.mainSourcePath.length > 240)) throw new Error("Invalid virtual main-source path.");
  const client = new BoundedAcquisitionClient(input.limits, dependencies);
  const receipt: SourceAcquisitionReceipt = { schemaVersion: "v4-source-acquisition-receipt-v1", requestedId: requested.id, resolvedId: requested.version ? requested.id : null,
    status: "unavailable", representation: null, http: client.snapshot(), archive: null, sourceFiles: [], issues: [],
    limitations: ["HTTP retrieval is not scientific reading or visual validation. TeX is retained without macro execution; omitted binary members remain in exact archive bytes and inventory.",
      "Source acquisition is separate from literature search. It does not establish a novelty search or a scientific outcome.",
      `Independent source archive safety limits: ${JSON.stringify(SOURCE_ARCHIVE_LIMITS)}. HTTP, source-package, text and retained-result budgets remain separately effective.`] };
  let sourcePackageInput: SourcePackageInput | null = null;
  const finish = () => {
    if (client.isExpired()) { sourcePackageInput = null; receipt.issues.push("Acquisition deadline/cancellation reached; no prepared source is admitted."); }
    receipt.http = client.snapshot();
    if (sourcePackageInput && receipt.http.observations.some(response => response.httpStatus === 429) && arxivAcquisitionDeferred(receipt.http.observations)) {
      sourcePackageInput = null; receipt.issues.push("Source acquisition remains deferred: the original 429 has no complete same-endpoint successful recovery.");
    }
    if (sourcePackageInput) { receipt.status = "acquired"; trusted.set(receipt, { input: structuredClone(sourcePackageInput), receipt: structuredClone(receipt) }); }
    return { sourcePackageInput, acquisitionReceipt: receipt };
  };
  if (!receipt.resolvedId) {
    const response = await client.getArxivSource(arxivMetadataUrl(requested.id));
    try {
      if (response.requestUrl !== arxivMetadataUrl(requested.id)) throw new Error("Metadata redirect changed the requested endpoint.");
      if (response.status === "ok") receipt.resolvedId = parseArxivAtomVersion(response, requested.id);
      else {
        receipt.issues.push(`Primary version metadata request failed: HTTP ${response.httpStatus ?? "unknown"}; ${response.error ?? response.status}.`);
        if (!canFallbackArxivMetadata(response) || client.isExpired() || arxivAcquisitionDeferred(client.snapshot().observations)) return finish();
        const fallback = await client.getArxivSource(arxivAbstractUrl(requested.id));
        if (fallback.requestUrl !== arxivAbstractUrl(requested.id) || fallback.status !== "ok" || !fallback.rawResponse.complete)
          throw new Error("Official abstract metadata fallback failed or changed endpoint.");
        receipt.resolvedId = parseArxivAbstractVersion(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(fallback.rawResponse.contentBase64, "base64")), requested.id);
        receipt.limitations.push("Exact version resolved from the official abstract page after transient Atom failure; both raw responses retained. This observed version is not a guarantee of globally latest metadata or a scientific full-text reading.");
      }
    } catch (error) { receipt.issues.push(`Version resolution failed: ${(error as Error).message}`); return finish(); }
  }
  const identity = parseAcquisitionArxivId(receipt.resolvedId);
  const claimedIdentity = { arxivId: identity.baseId, version: identity.version! };
  if (arxivAcquisitionDeferred(client.snapshot().observations)) {
    receipt.issues.push("Source download deferred after provider rate limiting or Retry-After; resolved metadata is not acquired full text.");
    return finish();
  }
  if (representation !== "pdf") {
    const url = `https://arxiv.org/src/${identity.id}`;
    const downloadStart = client.snapshot().observations.length;
    const response = await client.getArxivSource(url);
    if (client.snapshot().observations.slice(downloadStart).some(item => !isExactArxivDownloadUrl(item.requestUrl, identity.id, "src"))) {
      receipt.issues.push("A source redirect changed the exact paper identity or representation endpoint; no source is admitted."); return finish();
    }
    if (response.status === "ok") {
      const bytes = Buffer.from(response.rawResponse.contentBase64, "base64");
      const extraction = decodeArxivSourceTextFiles(bytes, SOURCE_ARCHIVE_LIMITS);
      receipt.archive = extraction.diagnostics;
      const fatalMembers = extraction.diagnostics.members.some(member => member.reason === "unsafe_archive_member_path"
        || member.reason === "non_regular_archive_member_not_followed" && !(member.byteSize === 0 && member.name.endsWith("/")));
      if (extraction.diagnostics.issues.length || fatalMembers) {
        receipt.issues.push(...extraction.diagnostics.issues.map(issue => `TeX preparation failed: ${issue}`));
        if (fatalMembers) receipt.issues.push("TeX admission rejected: unsafe paths or non-regular linked archive members.");
      }
      else if (extraction.files.some(file => mediaType(acquiredFileName(file.name)) !== "application/x-tex"
        && /\\(?:documentclass|begin\s*\{document\})/.test(file.content)))
        receipt.issues.push("A recognizable TeX document root has a non-TeX filename. Declare its correct primary representation explicitly; it cannot become inventory-only supporting metadata or fail after session creation.");
      else if (extraction.files.length && extraction.files.length <= 64 && extraction.files.some(file => mediaType(acquiredFileName(file.name)) === "application/x-tex"
        && /\\(?:documentclass|begin\s*\{document\})/.test(file.content))) {
        const files = extraction.files.map(file => {
          const fileName = acquiredFileName(file.name), type = mediaType(fileName);
          receipt.sourceFiles.push({ fileName, originalMemberName: file.name, rawSha256: acquisitionHash(file.content), rawBytes: Buffer.byteLength(file.content) });
          return { fileName, mediaType: type, role: type === "application/x-tex" && !/\.(bib|cls|sty|bst|clo|def|fd|ldf|cfg|dtx|ins)$/i.test(fileName) ? "source" as const : "supporting" as const, contentBase64: Buffer.from(file.content).toString("base64"), claimedIdentity,
            provenance: { sourceUrl: response.requestUrl, retrievedAt: response.finishedAt } };
        });
        const omittedInputs = supportingInputDependencies(files);
        if (files.some(file => file.role === "supporting")) receipt.limitations.push(
          "TeX archive classification retains TeX body files (.tex/.ltx...) and the compiled reference list (.bbl) as primary Source; the BibTeX database (.bib), bibliography and class styles (.bst/.cls/.sty...) and other decoded members are inventory-only supporting files. All bytes, names and hashes remain stored; supporting text is not read scientific content or independently admitted literature/data. TeX macros and dynamic dependencies are not expanded or verified.",
          "externalFetchPerformed in a later local Source preparation receipt describes that local preparation operation only. Actual earlier application acquisition is recorded by this receipt's HTTP observations and liveRetrievalPerformed flag.");
        if (new Set(files.map(file => file.fileName.toLowerCase())).size !== files.length || files.reduce((n, file) => n + Buffer.from(file.contentBase64, "base64").length, 0) > 2 * 1024 * 1024) {
          receipt.issues.push("Complete decoded source exceeds the package budget or has colliding paths; no truncation."); receipt.sourceFiles = [];
        } else if (omittedInputs.length) {
          receipt.issues.push(...omittedInputs);
        } else {
          const roots = files.filter(file => file.role === "source" && /\\documentclass\b/.test(Buffer.from(file.contentBase64, "base64").toString("utf8")));
          const detectedMain = roots.length === 1 ? roots[0].fileName : undefined;
          const mainSourcePath = input.mainSourcePath ?? detectedMain;
          if (mainSourcePath && !files.some(file => file.fileName === mainSourcePath && file.role === "source")) { receipt.issues.push("Requested mainSourcePath was not acquired as a primary TeX source."); receipt.sourceFiles = []; }
          else { sourcePackageInput = { files, claimedIdentity, ...(mainSourcePath ? { mainSourcePath } : {}) }; receipt.representation = "tex"; return finish(); }
        }
      } else receipt.issues.push("No complete recognizable TeX source within the package file budget.");
    } else receipt.issues.push(`TeX request failed: ${response.status} HTTP ${response.httpStatus ?? "unknown"}; ${response.error ?? "no transport error detail"}; declared bytes=${response.headers["content-length"] ?? "unknown"}; response limit=${client.limits.maxResponseBytes}; operation byte limit=${client.limits.maxTotalBytes}.`);
    if (representation === "tex" || dependencies.signal?.aborted || arxivAcquisitionDeferred(client.snapshot().observations)) return finish();
    receipt.limitations.push("Preferred TeX was unavailable; explicit prefer_tex policy permits PDF fallback. Failed source attempts remain in the receipt.");
  }
  const downloadStart = client.snapshot().observations.length;
  const response = await client.getArxivSource(`https://arxiv.org/pdf/${identity.id}`);
  if (client.snapshot().observations.slice(downloadStart).some(item => !isExactArxivDownloadUrl(item.requestUrl, identity.id, "pdf"))) {
    receipt.issues.push("A source redirect changed the exact paper identity or representation endpoint; no source is admitted."); return finish();
  }
  const bytes = Buffer.from(response.rawResponse.contentBase64, "base64");
  if (response.status !== "ok" || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") { receipt.issues.push(`PDF request failed or did not return a PDF header: HTTP ${response.httpStatus ?? "unknown"}; ${response.error ?? "invalid PDF header"}; declared bytes=${response.headers["content-length"] ?? "unknown"}; response limit=${client.limits.maxResponseBytes}; operation byte limit=${client.limits.maxTotalBytes}.`); return finish(); }
  const fileName = `${identity.id.replace("/", "_")}.pdf`;
  receipt.sourceFiles = [{ fileName, originalMemberName: fileName, rawSha256: acquisitionHash(bytes), rawBytes: bytes.length }];
  sourcePackageInput = { files: [{ fileName, mediaType: "application/pdf", contentBase64: bytes.toString("base64"), role: "source", claimedIdentity,
    provenance: { sourceUrl: response.requestUrl, retrievedAt: response.finishedAt } }], claimedIdentity, mainSourcePath: fileName };
  receipt.representation = "pdf";
  receipt.limitations.push("Exact PDF bytes acquired; text extraction, all-page coverage and equation fidelity are separate checks in source-package preparation.");
  return finish();
}

/** Exact DOI lookup and one explicitly public INSPIRE PDF only; shares the existing bounded client. */
export async function acquireDoiSource(input: { doi: string; limits?: Partial<AcquisitionLimits> }, dependencies: AcquisitionDependencies = {}): Promise<{
  sourcePackageInput: SourcePackageInput | null; acquisitionReceipt: SourceAcquisitionReceipt;
}> {
  if (!input || Object.keys(input).some(key => !["doi", "limits"].includes(key))) throw new Error("Unsupported DOI acquisition input.");
  const doi = parseAcquisitionDoi(input.doi);
  if (doi !== input.doi) throw new Error("DOI acquisition requires the canonical lowercase identifier.");
  // Validate the one overridden limit first; the single client validates all remaining limits and owns one clock.
  if (input.limits !== undefined && (!input.limits || typeof input.limits !== "object" || Array.isArray(input.limits)))
    throw new Error("DOI acquisition limits must be an explicit object.");
  const redirects = input.limits?.maxRedirects;
  if (redirects !== undefined && (!Number.isSafeInteger(redirects) || redirects < 0 || redirects > ACQUISITION_LIMITS.maxRedirects))
    throw new Error("Invalid acquisition limit: maxRedirects.");
  const client = new BoundedAcquisitionClient({ ...input.limits, maxRedirects: 0 }, dependencies);
  const receipt: SourceAcquisitionReceipt = { schemaVersion: "v4-source-acquisition-receipt-v1", provider: "inspire", requestedId: doi,
    resolvedId: null, status: "unavailable", representation: null, http: client.snapshot(), archive: null, sourceFiles: [], issues: [],
    limitations: ["Only the API-selected exact DOI and its uniquely identified publicly exposed INSPIRE-hosted main-publication PDF are acquired. No arbitrary URLs, publisher access, alternate records, pagination or retries.",
      "DOI metadata requires explicit fulltext=true, material=publication and a PDF filename. Missing or ambiguous flags are unavailable, not evidence that no lawful full text exists elsewhere.",
      "Redirects are disabled for this narrow DOI route. All metadata and PDF requests share the original request, byte and time limits; failures retain their exact response bytes.",
      "Acquisition is not scientific reading, visual verification, novelty or support for a claim. Complete PDF extraction and all-page reading remain separate requirements."] };
  let sourcePackageInput: SourcePackageInput | null = null;
  const finish = () => {
    if (client.isExpired()) { sourcePackageInput = null; receipt.issues.push("Acquisition deadline/cancellation reached; no prepared source is admitted."); }
    receipt.http = client.snapshot();
    if (sourcePackageInput) {
      receipt.status = "acquired";
      validateDoiAcquisitionProof(receipt);
      trusted.set(receipt, { input: structuredClone(sourcePackageInput), receipt: structuredClone(receipt) });
    }
    return { sourcePackageInput, acquisitionReceipt: receipt };
  };
  const metadata = await client.get(doiMetadataUrl(doi));
  if (metadata.status !== "ok" || !metadata.rawResponse.complete) {
    receipt.issues.push(`Exact DOI metadata unavailable: HTTP ${metadata.httpStatus ?? "unknown"}; ${metadata.error ?? metadata.status}.`);
    return finish();
  }
  let document: ReturnType<typeof parseDoiMetadataDocument>;
  try { document = parseDoiMetadataDocument(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(metadata.rawResponse.contentBase64, "base64")), doi); }
  catch (error) { receipt.issues.push(`DOI document resolution failed: ${(error as Error).message}`); return finish(); }
  receipt.resolvedId = doi;
  if (client.isExpired() || arxivAcquisitionDeferred(client.snapshot().observations)) {
    receipt.issues.push("DOI PDF dispatch deferred by cancellation, deadline or provider access delay."); return finish();
  }
  const pdf = await client.get(document.url), bytes = Buffer.from(pdf.rawResponse.contentBase64, "base64");
  if (pdf.status !== "ok" || !pdf.rawResponse.complete || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    receipt.issues.push(`DOI PDF unavailable or invalid: HTTP ${pdf.httpStatus ?? "unknown"}; ${pdf.error ?? pdf.status}; complete PDF bytes are required.`);
    return finish();
  }
  receipt.sourceFiles = [{ fileName: document.fileName, originalMemberName: document.fileName, rawSha256: acquisitionHash(bytes), rawBytes: bytes.length }];
  const claimedIdentity = { doi };
  sourcePackageInput = { files: [{ fileName: document.fileName, mediaType: "application/pdf", contentBase64: bytes.toString("base64"), role: "source",
    claimedIdentity, provenance: { sourceUrl: document.url, title: document.title, retrievedAt: pdf.finishedAt } }], claimedIdentity, mainSourcePath: document.fileName };
  receipt.representation = "pdf";
  return finish();
}
