import { createHash } from "node:crypto";
import { readSourcePackageSeed, SOURCE_PACKAGE_SCHEMA } from "./sourcePackage.js";
import type { V4Artifact, V4Session } from "./types.js";
import type { SourceAuthorityRenderOptions } from "../services/sourceAuthorityLatexRenderer.js";
import { sourceMathProjection } from "../services/sourceLocalMathPreview.js";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Presentation-only, no state writes, scientific judgments, file loads or calls.
 * Old mock/non-package sources retain their existing closed-grammar rendering.
 * Real packages must retain the accepted intake's exact byte/identity binding. */
export function sourcePresentationContext(session: V4Session, ledger: V4Artifact): {
  options: SourceAuthorityRenderOptions; bindingSha256: string; warning: string;
} | undefined {
  const seeds = session.artifacts.filter(item => item.author === "user_seed");
  if (!seeds.some(item => item.content.schemaVersion === SOURCE_PACKAGE_SCHEMA)) return;
  if (seeds.length !== 1 || seeds[0]!.sha256 !== hash(seeds[0]!.content)) throw new Error("Source preview seed binding mismatch.");
  const seedArtifact = seeds[0]!;
  const seed = readSourcePackageSeed(seedArtifact.content);
  const intakes = session.artifacts.filter(item => item.kind === "reference_intake" && item.stageId === "reference_intake");
  const intake = intakes[0];
  if (intakes.length !== 1 || !intake || intake.id !== "reference_intake:reference_intake"
    || session.stages.reference_intake?.status !== "accepted"
    || !session.stages.reference_intake.acceptedArtifactIds.includes(intake.id)
    || intake.sha256 !== hash(intake.content)) throw new Error("Source preview requires an exact accepted intake binding.");
  const receipt = object(intake.content.sourceReceipt);
  if (receipt.schemaVersion !== "v4-manual-source-receipt-v1" || receipt.inputArtifactId !== seedArtifact.id
    || receipt.inputArtifactSha256 !== seedArtifact.sha256 || receipt.sourceScopeSha256 !== seed.sourceScopeSha256)
    throw new Error("Source preview intake/seed identities disagree.");
  const primary = seed.files.filter(file => file.role === "source");
  // Absence of a map permits the renderer's standard-command preview fallback.
  // A TeX package with several primary files has unknown cross-file scope: an
  // explicit empty map blocks every preview instead of guessing those meanings.
  if (primary.length !== 1 && primary.some(file => file.mediaType === "application/x-tex")) {
    const bindingSha256 = hash({ seedArtifactId: seedArtifact.id, seedSha256: seedArtifact.sha256, intakeSha256: intake.sha256,
      sourceScopeSha256: seed.sourceScopeSha256, ledgerArtifactId: ledger.id, ledgerSha256: ledger.sha256,
      primaryFiles: primary.map(file => ({ fileName: file.fileName, mediaType: file.mediaType, rawSha256: file.rawSha256, textSha256: file.textSha256 })),
      previewPolicy: "blocked_ambiguous_primary_tex_scope" });
    return { options: { sourceFormulaPreviews: new Map() }, bindingSha256,
      warning: `Source-local preview binding ${bindingSha256}: previews omitted because multiple primary representations include TeX and cross-file macro scope/order is not modeled. Exact source transcriptions remain literal; no standard-command fallback, TeX execution or scientific correction was performed.` };
  }
  // Non-TeX source extraction does not claim source-local macro semantics.
  // Preserve the existing PDF/plain-text presentation path.
  if (primary.length !== 1 || primary[0]!.mediaType !== "application/x-tex") return;
  const projection = sourceMathProjection(primary[0]!.text);
  const chunks = new Set((Array.isArray(receipt.chunks) ? receipt.chunks : []).map(item => String(object(item).id)));
  const entries = [ledger.content.equations, ledger.content.inlineMathEntries].flatMap(value => Array.isArray(value) ? value : []);
  const previews = new Map<string, { sourceExactTex: string; previewTex: string | undefined }>();
  for (const raw of entries) {
    const entry = object(raw);
    if (typeof entry.id !== "string" || typeof entry.sourceExactTex !== "string" || previews.has(entry.id)) throw new Error("Ambiguous source formula preview identity.");
    const chunk = String(entry.sourceChunkId);
    const bound = chunks.has(chunk) && /^document_001_source_chunk_\d+$/.test(chunk) && entry.id.startsWith(chunk + "__");
    previews.set(entry.id, { sourceExactTex: entry.sourceExactTex, previewTex: bound ? projection.expand(entry.sourceExactTex) : undefined });
  }
  const bindingSha256 = hash({ seedArtifactId: seedArtifact.id, seedSha256: seedArtifact.sha256, intakeSha256: intake.sha256,
    sourceScopeSha256: seed.sourceScopeSha256, fileSha256: primary[0]!.rawSha256, ledgerSha256: ledger.sha256 });
  return { options: { sourceFormulaPreviews: previews }, bindingSha256,
    warning: `Source-local preview binding ${bindingSha256}: lexical prefix aliases only, never executed TeX or scientific correction.${projection.reason ? ` Previews omitted: ${projection.reason}` : ""}` };
}
