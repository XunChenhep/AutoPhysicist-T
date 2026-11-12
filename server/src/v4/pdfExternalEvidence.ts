import { buildSourcePackage, type SourcePackagePdfExtractor } from "./sourcePackage.js";

/** Parse an explicit uploaded PDF locally. The caller cannot supply or overwrite the extraction receipt. */
export async function preparePdfExternalEvidence(value: unknown, options: { pdfExtractor?: SourcePackagePdfExtractor } = {}): Promise<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("An explicit PDF evidence upload is required.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["category", "title", "sourceUrl", "observedAt", "accessLevel", "fileName", "mediaType", "contentBase64"].includes(key)))
    throw new TypeError("Unsupported PDF evidence field; extraction, hashes and execution/visual claims are engine-owned.");
  if (!["literature_document", "supporting_document"].includes(String(input.category)) || input.mediaType !== "application/pdf")
    throw new TypeError("Only a literature/supporting PDF document is supported; PDF text is not a numeric dataset or a search execution receipt.");
  if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 512) throw new TypeError("A nonempty bounded document title is required.");
  if (typeof input.fileName !== "string" || !input.fileName || input.fileName.length > 180 || /[\\/]/.test(input.fileName))
    throw new TypeError("External PDF filename must be a display basename, not a filesystem path.");
  if (!["metadata", "abstract", "full_text", "supporting_material"].includes(String(input.accessLevel)))
    throw new TypeError("Declare the operator-observed document access level; PDF extraction cannot claim numeric payload validation.");
  if (typeof input.observedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(input.observedAt) || !Number.isFinite(Date.parse(input.observedAt)))
    throw new TypeError("An explicit operator-reported observation time is required.");
  if (input.sourceUrl !== undefined) {
    if (typeof input.sourceUrl !== "string" || input.sourceUrl.length > 4096) throw new TypeError("Invalid external PDF URL.");
    const url = new URL(input.sourceUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new TypeError("PDF source URL cannot contain credentials or a local path.");
  }
  // Snapshot declared metadata before asynchronous extraction. This temporary single-document
  // package is never attached as a new research Source and never rewrites the session's Source scope.
  const declared = structuredClone(input);
  const packageSeed = await buildSourcePackage({ files: [{ fileName: input.fileName, mediaType: "application/pdf", contentBase64: input.contentBase64 }] }, options);
  const file = packageSeed.files[0];
  return {
    ...declared, schemaVersion: "v4-operator-evidence-record-v1",
    text: file.text, rawSha256: file.rawSha256, rawBytes: file.rawBytes, textSha256: file.textSha256, textBytes: file.textBytes,
    extraction: file.extraction,
    acquisition: "operator_reported_not_program_observed", liveRetrievalByApplication: false,
    limitations: [
      "The application verified the uploaded PDF bytes and performed bounded text extraction, not the claimed external acquisition, document identity, scientific interpretation or visual equation/table fidelity.",
      "All physical-page text ranges are preserved, including empty pages. Uploaded PDF pixels and numeric tables were not visually inspected or scientifically validated.",
    ],
  };
}
