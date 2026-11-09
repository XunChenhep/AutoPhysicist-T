import { isDeepStrictEqual } from "node:util";
import { acquisitionHash } from "./acquisitionHttp.js";
import { prepareExternalEvidence } from "./externalEvidence.js";
import { matchesFullTextIdentity } from "./fullTextSourceIdentity.js";
import { researchRecord as rec } from "./scientificScope.js";
import type { V4Artifact } from "./types.js";

// The persisted scientific-artifact hash uses locale key order, unlike execution receipts.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** Spelling equivalence for the explicit URL of an intact, actually supplied operator upload.
 * This confers no engine-observed retrieval, latest-version, reading or scientific authority.
 * A versionless contract may name the recorded version; a pinned contract must match it.
 * Never inspect titles, queries, filenames or uploaded text to infer a paper's identity. */
export function matchesOperatorFullTextSourceIdentity(identity: unknown, artifact: V4Artifact | undefined,
  context: { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] }): boolean {
  try {
    if (typeof identity !== "string" || !artifact || artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical"
      || artifact.content.schemaVersion !== "v4-external-evidence-v1" || artifact.content.admission !== "operator_supplied"
      || typeof artifact.content.sourceInputFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(artifact.content.sourceInputFingerprint)
      || !context.readArtifactIds.includes(artifact.id)) return false;
    const actual = context.artifacts.filter(item => item.id === artifact.id);
    if (actual.length !== 1 || !isDeepStrictEqual(actual[0], artifact)
      || acquisitionHash(canonical(artifact.content)) !== artifact.sha256) return false;
    const record = rec(artifact.content.record);
    if (record.schemaVersion !== "v4-operator-evidence-record-v1" || record.category !== "literature_document"
      || record.accessLevel !== "full_text" || typeof record.sourceUrl !== "string") return false;
    // Recreate only public-ingress fields. Exact equality checks all original bytes, text,
    // counts, hashes and operator provenance, and rejects grafted engine receipt fields.
    const input = Object.fromEntries(["category", "title", "sourceUrl", "observedAt", "accessLevel", "query", "provider", "fileName", "mediaType", "contentBase64"]
      .filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
    if (!isDeepStrictEqual(prepareExternalEvidence(input), record)) return false;
    return matchesFullTextIdentity(identity, "arxiv", record.sourceUrl, record.sourceUrl);
  } catch { return false; }
}
