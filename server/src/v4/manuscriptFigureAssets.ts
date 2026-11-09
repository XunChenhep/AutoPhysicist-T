import { executionCanonical, executionHash, executionRelativePath } from "./programPackage.js";
import { executionRuntimeBindingIssues } from "./executionRuntimeBinding.js";
import { researchRecord as rec, researchRows as rows, researchStrings as strings } from "./scientificScope.js";
import { analyzeManuscriptAuthorFormat } from "./manuscriptAuthorFormat.js";
import type { V4Artifact, V4Session } from "./types.js";

export const MANUSCRIPT_FIGURE_MANIFEST_VERSION = "v4-manuscript-figure-assets-v1";
export interface ManuscriptFigureManifestEntry {
  referenceId: string; caption: string; evidenceArtifactId: string; locator: string;
  selection: "accepted_manuscript_reference" | "recorded_calculation_illustration";
  status: "embedded" | "not_embedded"; reason: string;
  outputId: string | null; fileName: string | null; sha256: string | null; byteLength: number | null;
  mediaType: "image/png" | "image/jpeg" | null; width: number | null; height: number | null;
  receiptArtifactSha256: string | null; reviewArtifactId: string | null; reviewArtifactSha256: string | null;
  reviewRole: "illustration_only" | "eligible_for_claims" | null;
}
export interface ManuscriptFigureAsset { fileName: string; bytes: Buffer; sha256: string; byteLength: number }
export interface ManuscriptFigureBundle { manifest: ManuscriptFigureManifestEntry[]; manifestSha256: string; assets: ManuscriptFigureAsset[] }
const HASH = /^[a-f0-9]{64}$/;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024, MAX_TOTAL_BYTES = 64 * 1024 * 1024;
// Artifact authorities predate the execution-receipt canonical encoding; preserve both byte contracts.
function artifactCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(artifactCanonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${artifactCanonical(item)}`).join(",")}}`;
  return JSON.stringify(value);
}
export function manuscriptFigureManifestHash(manifest: readonly ManuscriptFigureManifestEntry[]): string {
  return executionHash(executionCanonical({ schemaVersion: MANUSCRIPT_FIGURE_MANIFEST_VERSION, figures: manifest }));
}
export function validManuscriptFigureFileName(value: unknown): value is string {
  return typeof value === "string" && /^figure-[a-f0-9]{64}\.(png|jpg)$/.test(value);
}
function dimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 20000 || height > 20000 || width * height > 40_000_000)
    throw new Error("Image dimensions exceed the bounded presentation decoder envelope.");
}
function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); }
  return (value ^ 0xffffffff) >>> 0;
}
/** Format/size checks only, never visual quality or scientific validation. */
export function manuscriptImageInfo(bytes: Buffer): { mediaType: "image/png" | "image/jpeg"; extension: "png" | "jpg"; width: number; height: number } {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24 || bytes.length > MAX_IMAGE_BYTES) throw new Error("Image bytes are empty, truncated or exceed the presentation size bound.");
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    let offset = 8, width = 0, height = 0, data = false, ended = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
      if (end > bytes.length) throw new Error("PNG contains a truncated chunk.");
      const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
      if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length))
        throw new Error("PNG chunk identity/checksum is invalid.");
      if (offset === 8) {
        if (type !== "IHDR" || length !== 13) throw new Error("PNG has no exact initial IHDR.");
        width = bytes.readUInt32BE(offset + 8); height = bytes.readUInt32BE(offset + 12); dimensions(width, height);
      } else if (type === "IHDR") throw new Error("PNG contains duplicate IHDR.");
      if (type === "IDAT") data = true;
      if (type === "IEND") { if (length || end !== bytes.length) throw new Error("PNG has trailing or malformed terminal bytes."); ended = true; break; }
      offset = end;
    }
    if (!data || !ended) throw new Error("PNG does not contain complete image/terminal chunks.");
    return { mediaType: "image/png", extension: "png", width, height };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) {
    let offset = 2, width = 0, height = 0;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) throw new Error("Malformed JPEG marker sequence.");
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda) { if (!width || !height) break; return { mediaType: "image/jpeg", extension: "jpg", width, height }; }
      if (marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) throw new Error("JPEG contains a truncated segment.");
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (length < 8 || width || height) throw new Error("JPEG frame dimensions are ambiguous.");
        height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); dimensions(width, height);
      }
      offset += length;
    }
  }
  throw new Error("Only complete bounded PNG/JPEG image bytes are supported; no arbitrary file is loaded.");
}
export function validateManuscriptFigureManifest(value: unknown): asserts value is ManuscriptFigureManifestEntry[] {
  if (!Array.isArray(value) || value.length > 128) throw new Error("Invalid manuscript figure manifest.");
  const refs = new Set<string>();
  for (const raw of value) {
    const entry = rec(raw);
    if (!["referenceId", "caption", "evidenceArtifactId", "locator", "reason"].every(key => typeof entry[key] === "string")
      || !String(entry.referenceId).trim() || refs.has(String(entry.referenceId))
      || !["accepted_manuscript_reference", "recorded_calculation_illustration"].includes(String(entry.selection))
      || !["embedded", "not_embedded"].includes(String(entry.status))) throw new Error("Invalid or duplicate manuscript figure identity.");
    refs.add(String(entry.referenceId));
    if (entry.status === "embedded") {
      if (!validManuscriptFigureFileName(entry.fileName) || !HASH.test(String(entry.sha256)) || !String(entry.fileName).includes(String(entry.sha256))
        || !Number.isSafeInteger(entry.byteLength) || Number(entry.byteLength) < 24 || Number(entry.byteLength) > MAX_IMAGE_BYTES
        || !["image/png", "image/jpeg"].includes(String(entry.mediaType)) || !HASH.test(String(entry.receiptArtifactSha256))
        || !HASH.test(String(entry.reviewArtifactSha256)) || typeof entry.outputId !== "string" || !entry.outputId
        || typeof entry.reviewArtifactId !== "string" || !entry.reviewArtifactId
        || !["illustration_only", "eligible_for_claims"].includes(String(entry.reviewRole))) throw new Error("Invalid embedded figure byte/provenance binding.");
      if (!String(entry.fileName).endsWith(entry.mediaType === "image/png" ? ".png" : ".jpg")) throw new Error("Figure extension does not match its fixed media type.");
      dimensions(Number(entry.width), Number(entry.height));
    } else if (["fileName", "sha256", "byteLength", "mediaType", "width", "height"].some(key => entry[key] !== null))
      throw new Error("A nonembedded figure cannot declare a compiled asset.");
  }
}
function accepted(session: V4Session, stageId: string, kind = stageId): V4Artifact {
  const candidates = session.artifacts.filter(item => item.stageId === stageId && item.kind === kind);
  const artifact = candidates[0];
  if (session.stages[stageId]?.status !== "accepted" || candidates.length !== 1 || !session.stages[stageId].acceptedArtifactIds.includes(artifact.id)
    || artifact.id !== `${stageId}:${kind}` || !HASH.test(artifact.sha256) || executionHash(artifactCanonical(artifact.content)) !== artifact.sha256)
    throw new Error(`No unique hash-bound accepted ${stageId} authority is available for the image.`);
  return artifact;
}
function imageChain(session: V4Session) {
  const plan = accepted(session, "programming_plan"), preparation = accepted(session, "program_data_preparation"), execution = accepted(session, "program_execution"), review = accepted(session, "computation_review");
  const receipts = session.artifacts.filter(item => item.id === execution.content.receiptArtifactId), receipt = receipts[0];
  if (receipts.length !== 1 || receipt.kind !== "external_evidence" || receipt.stageId !== "program_execution" || receipt.author !== "local_mechanical"
    || receipt.content.admission !== "engine_observed" || !HASH.test(receipt.sha256) || executionHash(artifactCanonical(receipt.content)) !== receipt.sha256)
    throw new Error("Image receipt is not a unique admitted engine-observed execution record.");
  const record = rec(receipt.content.record), { receiptSha256, ...body } = record;
  if (record.schemaVersion !== "v4-execution-receipt-v1" || record.sessionId !== session.id || record.provenance !== "engine_observed_host_execution"
    || receiptSha256 !== executionHash(executionCanonical(body)) || record.status !== "completed" || record.exitCode !== 0
    || record.processStarted !== true || record.processExitConfirmed !== true || execution.content.status !== "completed"
    || executionRuntimeBindingIssues(session.artifacts, record).length) throw new Error("Image execution receipt does not bind this session's successful immutable package and actual code.");
  if (review.content.status !== "passed" || !strings(review.content.reviewedArtifactIds).includes(preparation.id))
    throw new Error("Image has no accepted completed computation review of its exact package.");
  return { plan, preparation, execution, review, receipt, record };
}
function hasValidatedNumericalSource(chain: ReturnType<typeof imageChain>, id: string): boolean {
  const assessments = rows(chain.review.content.outputAssessments).filter(item => item.outputId === id);
  const contracts = rows(rec(chain.preparation.content.programPackage).outputContracts).filter(item => item.id === id);
  const outputs = rows(chain.record.outputs).filter(item => item.outputId === id);
  if (assessments.length !== 1 || contracts.length !== 1 || outputs.length !== 1 || contracts[0].kind === "image"
    || assessments[0].status !== "validated" || assessments[0].evidenceUse !== "eligible_for_claims"
    || !strings(assessments[0].evidenceIds).includes(chain.receipt.id)
    || outputs[0].relativePath !== `outputs/${executionRelativePath(contracts[0].relativePath)}` || typeof outputs[0].contentBase64 !== "string") return false;
  const bytes = Buffer.from(outputs[0].contentBase64, "base64");
  return bytes.toString("base64") === outputs[0].contentBase64 && bytes.length === outputs[0].bytes && executionHash(bytes) === outputs[0].sha256;
}

/** Pure projection of already stored bytes. No disk lookup, download, science mutation or visual-review promotion. */
export function collectManuscriptFigureAssets(session: V4Session, manuscript: V4Artifact): ManuscriptFigureBundle {
  const authority = accepted(session, "manuscript_draft");
  if (authority.id !== manuscript.id || authority.sha256 !== manuscript.sha256) throw new Error("Figure projection is not bound to the current accepted manuscript.");
  const manifest: ManuscriptFigureManifestEntry[] = [], assets = new Map<string, ManuscriptFigureAsset>();
  let chain: ReturnType<typeof imageChain> | undefined, chainError = "";
  try { chain = imageChain(session); } catch (error) { chainError = error instanceof Error ? error.message : "Image evidence unavailable."; }
  const selectedOutputs = new Set<string>();
  const add = (reference: Record<string, unknown>, selection: ManuscriptFigureManifestEntry["selection"], output?: Record<string, unknown>) => {
    const entry: ManuscriptFigureManifestEntry = { referenceId: String(reference.id), caption: String(reference.caption ?? ""), evidenceArtifactId: String(reference.evidenceArtifactId ?? ""),
      locator: String(reference.locator ?? ""), selection, status: "not_embedded", reason: "", outputId: null, fileName: null, sha256: null, byteLength: null, mediaType: null,
      width: null, height: null, receiptArtifactSha256: null, reviewArtifactId: null, reviewArtifactSha256: null, reviewRole: null };
    try {
      if (!chain) throw new Error(chainError);
      if (!output) {
        const match = /^\/(?:record\/)?outputs\/(0|[1-9]\d*)(?:\/contentBase64)?$/.exec(entry.locator);
        if (entry.evidenceArtifactId !== chain.receipt.id || !match) throw new Error("Reference is not an exact current execution-receipt image pointer; its saved caption remains available without reconstruction.");
        output = rows(chain.record.outputs)[Number(match[1])];
      }
      if (!output || typeof output.outputId !== "string") throw new Error("Referenced execution output is absent or has no contracted output ID.");
      entry.outputId = output.outputId;
      selectedOutputs.add(output.outputId);
      const contracted = rows(rec(chain.preparation.content.programPackage).outputContracts).filter(item => item.id === output!.outputId);
      const assessments = rows(chain.review.content.outputAssessments).filter(item => item.outputId === output!.outputId);
      if (contracted.length !== 1 || contracted[0].kind !== "image" || rows(chain.record.outputs).filter(item => item.outputId === output!.outputId).length !== 1
        || assessments.length !== 1 || !strings(assessments[0].evidenceIds).includes(chain.receipt.id)) throw new Error("Image output/contract/review linkage is absent or ambiguous.");
      const contract = contracted[0], assessment = assessments[0];
      if (output.relativePath !== `outputs/${executionRelativePath(contract.relativePath)}`) throw new Error("Image archive path does not exactly match its safe contracted output path.");
      const declarations = rows(chain.plan.content.supplementaryOutputs).filter(item => item.outputId === output!.outputId);
      const frozen = rows(chain.preparation.content.supplementaryOutputs).filter(item => item.outputId === output!.outputId);
      if (assessment.evidenceUse === "illustration_only" && assessment.status === "supplementary_not_visually_reviewed") {
        if (declarations.length !== 1 || frozen.length !== 1 || executionCanonical(declarations[0]) !== executionCanonical(frozen[0])
          || declarations[0].visualRole !== "illustration_only" || executionCanonical(contract.claimIds) !== executionCanonical(declarations[0].claimIds)
          || !rows(rec(chain.preparation.content.programPackage).files).some(file => file.path === executionRelativePath(declarations[0].generatorPath))
          || !strings(declarations[0].sourceOutputIds).length || strings(declarations[0].sourceOutputIds).some(id => !hasValidatedNumericalSource(chain!, id)))
          throw new Error("Supplementary image lacks its unchanged declaration and validated numerical-source reviews.");
        entry.reviewRole = "illustration_only";
        entry.reason = "Recorded calculation illustration; visual inspection was not performed. Embedding does not add scientific evidence or upgrade the accepted review.";
      } else if (assessment.evidenceUse === "eligible_for_claims" && assessment.status === "validated") {
        if (!rows(chain.plan.content.algorithms).some(item => strings(item.outputs).includes(String(output!.outputId)))) throw new Error("Image was not declared in the accepted Programming Plan.");
        entry.reviewRole = "eligible_for_claims";
        entry.reason = "Exact recorded image displayed with its accepted evidence-use status; PDF generation performs no additional scientific or visual review.";
      } else throw new Error("Image is excluded, unresolved or has no explicit eligible/illustration review role; no image is invented.");
      if (typeof output.contentBase64 !== "string" || output.contentBase64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw new Error("Complete bounded image bytes are unavailable.");
      const bytes = Buffer.from(output.contentBase64, "base64");
      if (bytes.toString("base64") !== output.contentBase64 || bytes.length !== output.bytes || executionHash(bytes) !== output.sha256) throw new Error("Image bytes differ from their immutable output hash/length.");
      const info = manuscriptImageInfo(bytes), fileName = `figure-${output.sha256}.${info.extension}`;
      if (!assets.has(fileName) && [...assets.values()].reduce((sum, item) => sum + item.byteLength, 0) + bytes.length > MAX_TOTAL_BYTES) throw new Error("Complete figure set exceeds the local presentation asset bound.");
      Object.assign(entry, { status: "embedded", fileName, sha256: output.sha256, byteLength: bytes.length, mediaType: info.mediaType, width: info.width, height: info.height,
        receiptArtifactSha256: chain.receipt.sha256, reviewArtifactId: chain.review.id, reviewArtifactSha256: chain.review.sha256 });
      assets.set(fileName, { fileName, bytes, sha256: String(output.sha256), byteLength: bytes.length });
    } catch (error) { entry.reason = error instanceof Error ? error.message : "Image unavailable; no file was loaded."; }
    manifest.push(entry);
  };
  // An explicit unique author-written table body already displays this exact
  // reference. It is not a missing image. All remaining image references retain
  // the same receipt, provenance, review-role, hash, length and decoder checks.
  const authoredTableReferences = new Set(analyzeManuscriptAuthorFormat(manuscript.content).renderedTableReferenceIds);
  for (const reference of rows(manuscript.content.figureTableReferences))
    if (!authoredTableReferences.has(String(reference.id))) add(reference, "accepted_manuscript_reference");
  // Explicit display policy: append only this run's declared/reviewed images; never turn an omitted figure into an authored manuscript claim.
  if (chain) for (const output of rows(chain.record.outputs)) {
    if (typeof output.outputId !== "string" || selectedOutputs.has(output.outputId)
      || !rows(rec(chain.preparation.content.programPackage).outputContracts).some(item => item.id === output.outputId && item.kind === "image")) continue;
    const declaration = rows(chain.plan.content.supplementaryOutputs).find(item => item.outputId === output.outputId);
    let displayId = `recorded:${output.outputId}`;
    while (manifest.some(entry => entry.referenceId === displayId)) displayId += ":display";
    add({ id: displayId, caption: typeof declaration?.rationale === "string" ? declaration.rationale : `Recorded calculation output: ${output.outputId}`,
      evidenceArtifactId: chain.receipt.id, locator: `/outputs/${rows(chain.record.outputs).indexOf(output)}` }, "recorded_calculation_illustration", output);
  }
  validateManuscriptFigureManifest(manifest);
  return { manifest, manifestSha256: manuscriptFigureManifestHash(manifest), assets: [...assets.values()] };
}
