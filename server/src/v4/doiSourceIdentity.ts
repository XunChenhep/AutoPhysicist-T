import { ACQUISITION_LIMITS, acquisitionHash, type AcquisitionHttpReceipt, type AcquisitionLimits } from "./acquisitionHttp.js";
import { arxivAcquisitionDeferred } from "./arxivVersionResolution.js";
import type { SourceAcquisitionReceipt } from "./sourceAcquisition.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const DOI_METADATA_FIELDS = "control_number,titles,dois,documents,deleted,hidden,restricted,_collections";

/** A bounded DOI subset only. URLs, query syntax and ambiguous escaping are never accepted. */
export function parseAcquisitionDoi(value: string): string {
  if (typeof value !== "string" || value.length > 512 || !/^10\.\d{4,9}(?:\.\d+)?\/[a-zA-Z0-9._;()/:+-]+$/.test(value))
    throw new Error("Provide one bounded DOI identifier, never a URL or search expression.");
  return value.toLowerCase();
}

export function doiMetadataUrl(doi: string): string {
  if (parseAcquisitionDoi(doi) !== doi) throw new Error("DOI acquisition requires the canonical lowercase identifier.");
  const params = new URLSearchParams({ q: `doi:"${doi}"`, size: "2", fields: DOI_METADATA_FIELDS });
  return `https://inspirehep.net/api/literature?${params}`;
}

export interface DoiMetadataDocument { doi: string; recordId: string; title: string; url: string; fileName: string }

function publicDocumentUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Missing bounded INSPIRE document URL.");
  const url = new URL(value);
  if (url.origin !== "https://inspirehep.net" || url.username || url.password || url.port || url.search || url.hash
    || url.href !== value || !/^\/files\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(url.pathname)
    || url.pathname.split("/").some(part => part === "." || part === ".."))
    throw new Error("Only the exact public INSPIRE /files document endpoint is permitted.");
  return value;
}

function hasAccessRestriction(value: Record<string, unknown>): boolean {
  return ["hidden", "restricted", "deleted"].some(key => value[key] !== undefined && value[key] !== false);
}

/** Official schema: inspirehep/inspire-schemas records/hep.yml documents and elements/material.yml.
 * fulltext=true and material=publication identify the complete main publication; hidden=true means
 * INSPIRE may not expose the document. Ambiguous/missing metadata is unavailable, never guessed. */
export function parseDoiMetadataDocument(text: string, doi: string): DoiMetadataDocument {
  doiMetadataUrl(doi);
  if (Buffer.byteLength(text) > 1024 * 1024) throw new Error("DOI metadata exceeds the bounded parser allowance.");
  const raw = rec(JSON.parse(text)), hits = rec(raw.hits), total = typeof hits.total === "number" ? hits.total : rec(hits.total).value;
  if (total !== 1 || !Array.isArray(hits.hits) || hits.hits.length !== 1
    || rec(hits.total).relation !== undefined && rec(hits.total).relation !== "eq"
    || raw.timed_out === true || Number(rec(raw._shards).failed ?? 0) !== 0)
    throw new Error("DOI metadata must return exactly one complete unambiguous literature record.");
  const item = rec(hits.hits[0]), metadata = rec(item.metadata), recordId = String(metadata.control_number ?? "");
  if (!/^[1-9]\d{0,15}$/.test(recordId) || item.id !== undefined && String(item.id) !== recordId
    || hasAccessRestriction(item) || hasAccessRestriction(metadata)
    || metadata._collections !== undefined && (!Array.isArray(metadata._collections) || metadata._collections.some(value => value !== "Literature")))
    throw new Error("DOI record identity is missing, conflicting or access restricted.");
  const matchingDois = Array.isArray(metadata.dois) ? metadata.dois.map(rec).filter(value => {
    try { return parseAcquisitionDoi(String(value.value)) === doi; } catch { return false; }
  }) : [];
  if (matchingDois.length !== 1 || matchingDois[0].material !== undefined && matchingDois[0].material !== "publication")
    throw new Error("The returned record does not bind the exact requested main-publication DOI.");
  const title = Array.isArray(metadata.titles) ? rec(metadata.titles[0]).title : undefined;
  if (typeof title !== "string" || !title.trim() || title.length > 8192 || !Array.isArray(metadata.documents))
    throw new Error("The DOI record lacks a title or explicit document metadata.");
  const candidates = metadata.documents.map(rec).filter(document => document.fulltext === true && document.material === "publication"
    && !hasAccessRestriction(document) && typeof document.key === "string" && document.key.length > 0
    && document.key.length <= 512 && typeof document.filename === "string" && /\.pdf$/i.test(document.filename)
    && (document.mimetype === undefined || document.mimetype === "application/pdf"));
  if (candidates.length !== 1) throw new Error("Exactly one explicitly public complete main-publication PDF is required; missing or competing documents are not selected locally.");
  return { doi, recordId, title, url: publicDocumentUrl(candidates[0].url), fileName: `inspire-${recordId}.pdf` };
}

function completeBytes(response: AcquisitionHttpReceipt): Buffer {
  const bytes = Buffer.from(response.rawResponse.contentBase64, "base64");
  if (response.status !== "ok" || !response.dispatched || !response.rawResponse.complete || response.httpStatus === null
    || response.httpStatus < 200 || response.httpStatus >= 300 || bytes.toString("base64") !== response.rawResponse.contentBase64
    || bytes.length !== response.rawResponse.byteLength || bytes.length !== response.observedBytes || acquisitionHash(bytes) !== response.rawResponse.sha256)
    throw new Error("The complete DOI acquisition response bytes or HTTP result changed.");
  return bytes;
}

/** Reconstruct the DOI -> exact metadata -> public PDF proof from immutable bytes, without network. */
export function validateDoiAcquisitionProof(receipt: SourceAcquisitionReceipt): void {
  if (receipt.schemaVersion !== "v4-source-acquisition-receipt-v1" || receipt.provider !== "inspire" || receipt.status !== "acquired"
    || parseAcquisitionDoi(receipt.requestedId) !== receipt.requestedId || receipt.resolvedId !== receipt.requestedId
    || receipt.representation !== "pdf" || receipt.archive !== null || receipt.sourceFiles.length !== 1)
    throw new Error("Stored DOI acquisition identity or representation changed.");
  const http = receipt.http;
  if (!["live", "injected_test"].includes(http.transportMode) || http.observations.length !== 2 || http.dispatchedRequests !== 2
    || http.liveRetrievalPerformed !== (http.transportMode === "live") || http.limits.maxRedirects !== 0
    || Object.keys(http.limits).sort().join() !== Object.keys(ACQUISITION_LIMITS).sort().join())
    throw new Error("Stored DOI acquisition execution or no-redirect policy changed.");
  for (const key of Object.keys(ACQUISITION_LIMITS) as (keyof AcquisitionLimits)[])
    if (!Number.isSafeInteger(http.limits[key]) || http.limits[key] < (key === "maxRedirects" ? 0 : 1) || http.limits[key] > ACQUISITION_LIMITS[key])
      throw new Error("Stored DOI acquisition limits changed.");
  const [metadata, pdf] = http.observations, metadataBytes = completeBytes(metadata), pdfBytes = completeBytes(pdf);
  if (metadata.requestUrl !== doiMetadataUrl(receipt.requestedId) || arxivAcquisitionDeferred([metadata], Date.parse(metadata.finishedAt)))
    throw new Error("DOI metadata endpoint or provider access delay changed.");
  const document = parseDoiMetadataDocument(new TextDecoder("utf-8", { fatal: true }).decode(metadataBytes), receipt.requestedId);
  const file = receipt.sourceFiles[0], observed = metadataBytes.length + pdfBytes.length;
  if (pdf.requestUrl !== document.url || pdfBytes.subarray(0, 5).toString("ascii") !== "%PDF-"
    || file.fileName !== document.fileName || file.originalMemberName !== document.fileName
    || file.rawSha256 !== pdf.rawResponse.sha256 || file.rawBytes !== pdfBytes.length
    || http.responseBytesObserved !== observed || observed > http.limits.maxTotalBytes || http.dispatchedRequests > http.limits.maxRequests
    || http.observations.some(response => response.observedBytes > http.limits.maxResponseBytes))
    throw new Error("Stored DOI metadata/document/download binding or bounded accounting changed.");
}
