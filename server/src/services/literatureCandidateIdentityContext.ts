import { createHash } from "node:crypto";
import { parseSourcePublicationArxivId } from "./sourcePublicationContext.js";

// Identity only: no classification, carried-set filtering, scientific summary,
// overlap verdict, novelty obligation, or acquisition-success inference.
const IDENTITY_FIELDS = new Set([
  "candidateNumber", "candidateId", "id", "canonicalId", "identifier", "identifiers",
  "title", "authors", "year", "journal", "doi", "url", "urls", "arxivId", "arXivId",
  "arxiv", "eprint", "version", "arxivVersion", "bibtexKey", "source", "sourceContext",
]);
const ARXIV_LOCATOR_FIELDS = new Set(["identifier", "id", "canonicalId", "url", "arxivId", "arXivId", "arxiv", "eprint"]);

export interface AcceptedLiteratureIdentityContext {
  schemaVersion: "accepted-literature-candidate-identities-v1";
  evidenceScope: "bibliographic_identity_only";
  status: "available" | "unavailable" | "invalid_inventory";
  sourceArtifactPath: string | null;
  sourceArtifactSha256: string | null;
  sourceArtifactByteSize: number;
  inventoryJsonPointer: string | null;
  inventoryRowCount: number;
  rows: Array<{
    sourceInventoryIndex: number;
    identity: Record<string, unknown>;
    explicitArxivLocators: Array<{ field: string; id: string; version: number | null }>;
    omittedFields: string[];
  }>;
  warnings: string[];
  interpretation: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/**
 * The accepted survey's inventory is the sole candidate-number authority. The
 * caller supplies its recorded path and exact UTF-8 bytes. Never consult a
 * re-indexed session references array, search pool, or remembered bibliography.
 */
export function buildAcceptedLiteratureIdentityContext(
  raw: string,
  sourceArtifactPath?: string,
): AcceptedLiteratureIdentityContext {
  const result: AcceptedLiteratureIdentityContext = {
    schemaVersion: "accepted-literature-candidate-identities-v1",
    evidenceScope: "bibliographic_identity_only",
    status: "unavailable",
    sourceArtifactPath: sourceArtifactPath || null,
    sourceArtifactSha256: raw ? createHash("sha256").update(raw, "utf8").digest("hex") : null,
    sourceArtifactByteSize: Buffer.byteLength(raw, "utf8"),
    inventoryJsonPointer: null,
    inventoryRowCount: 0,
    rows: [],
    warnings: [],
    interpretation: "Every accepted inventory row is retained in its original order; sourceInventoryIndex is its zero-based array location, not a replacement candidate number. Identity field values are copied verbatim. Only explicit arXiv locators are parsed; null version means unspecified, never latest. Omitted fields remain at the source path and SHA. This mapping neither selects scientific inputs nor grants full-text, equation, numeric-data, availability or novelty authority. Missing identities remain unknown; never infer them from current session reference order or reopen old novelty obligations.",
  };
  if (!sourceArtifactPath || !raw.trim()) {
    result.warnings.push("The accepted Literature Survey path or readable JSON is unavailable; candidate-number identities are unknown. No fallback inventory was used.");
    return result;
  }
  let parsed: Record<string, unknown> | undefined;
  try { parsed = record(JSON.parse(raw)); } catch { /* Declared unknown below, never repair scientific input locally. */ }
  if (!parsed) {
    result.status = "invalid_inventory";
    result.warnings.push("The recorded Literature Survey is not a readable JSON object; candidate identities are unknown.");
    return result;
  }
  const wrapped = record(parsed.artifactJson);
  const authority = wrapped ?? parsed;
  if (!Array.isArray(authority.referenceInventory)) {
    result.warnings.push("The accepted Literature Survey has no referenceInventory array; candidate identities are unknown. No session-reference or search-pool fallback was used.");
    return result;
  }
  result.status = "available";
  result.inventoryJsonPointer = wrapped ? "/artifactJson/referenceInventory" : "/referenceInventory";
  result.inventoryRowCount = authority.referenceInventory.length;
  const seenNumbers = new Set<string>();
  for (const [index, rawRow] of authority.referenceInventory.entries()) {
    const row = record(rawRow);
    const identity: Record<string, unknown> = {};
    const explicitArxivLocators: AcceptedLiteratureIdentityContext["rows"][number]["explicitArxivLocators"] = [];
    const omittedFields: string[] = [];
    if (!row) {
      result.status = "invalid_inventory";
      result.warnings.push(`Inventory row ${index} is not an object; its identity is unknown and its position is retained.`);
    } else {
      for (const [key, value] of Object.entries(row)) {
        if (IDENTITY_FIELDS.has(key)) identity[key] = structuredClone(value);
        else omittedFields.push(key);
        if (ARXIV_LOCATOR_FIELDS.has(key) && typeof value === "string") {
          const arxiv = parseSourcePublicationArxivId(value);
          if (arxiv) explicitArxivLocators.push({ field: key, id: arxiv.id, version: arxiv.version ?? null });
        }
      }
      const candidateNumber = row.candidateNumber;
      if (!Number.isSafeInteger(candidateNumber) || Number(candidateNumber) < 1) {
        result.warnings.push(`Inventory row ${index} has no positive integer candidateNumber; its supplied identity is retained without inventing one.`);
      } else if (seenNumbers.has(String(candidateNumber))) {
        result.status = "invalid_inventory";
        result.warnings.push(`Duplicate candidateNumber ${candidateNumber} is ambiguous; all original rows are retained and no local winner was selected.`);
      } else seenNumbers.add(String(candidateNumber));
    }
    result.rows.push({ sourceInventoryIndex: index, identity, explicitArxivLocators, omittedFields });
  }
  return result;
}
