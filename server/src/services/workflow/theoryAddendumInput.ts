import { createHash } from "node:crypto";
import { asJsonRecord } from "./text.js";
import {
  API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY,
  buildReviewTextStrippedProjection,
} from "./attachmentPolicy.js";

/**
 * Theory Derivation Addendum input projection.
 *
 * The Addendum call inlines two API-authored records: the accepted finalized Derivation
 * Execution artifactJson (the sole scientific content authority) and the passed Derivation
 * Review. This module builds the compact transport form of both. It is purely mechanical:
 * field subsets whose every omitted key is registered below with a reason, a per-entry
 * locator index of `sourceDependencyClosure` (every entry of every role, in original order),
 * and the Derivation Review transport handoff (the embedded `reviewText` JSON copy split per
 * key, differing entries carried verbatim) minus a frozen list of engine-written record
 * metadata. No value is summarized, ranked, rewritten, or judged for scientific relevance.
 *
 * The checkpoint fingerprint of the Addendum hashes the projected bodies (plus the citation
 * anchor), so a re-saved review that differs only in its engine timestamp or its embedded
 * reviewText copy does not force a fresh generation.
 */

export const THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION =
  "autophysicist-theory-addendum-input-projection-v1";

/** Checkpoint fingerprint identity; v4 hashes the projected input bodies (see module note). */
export const THEORY_DERIVATION_ADDENDUM_CHECKPOINT_FINGERPRINT_ID = "theory-derivation-addendum-v4";

/**
 * Derivation Execution top-level keys omitted from the Addendum input (frozen). Every key is
 * either a downstream-stage handoff the Addendum requirements forbid in a theory section, or
 * a transport/engine flag of the Derivation Execution call itself.
 */
export const THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS: Readonly<Record<string, string>> = Object.freeze({
  dataRequirements:
    "validated-input handoff for the Data stages; the Addendum requirements forbid Data Requirements in the theory section",
  computationTargets:
    "calculation-obligation handoff for the Program stages; the Addendum requirements forbid Computation Targets in the theory section",
  checks:
    "post-computation check handoff for the Program stages; the Addendum requirements forbid Checks in the theory section",
  continuationItems:
    "transport continuation list of the Derivation Execution call; empty on an accepted artifact",
  stage: "engine stage tag written on the record",
  serializationStatus:
    "transport completeness flag of the Derivation Execution call; complete on an accepted artifact",
});

export const THEORY_ADDENDUM_CLOSURE_KEY = "sourceDependencyClosure";

/** Locator index fields kept on every `sourceDependencyClosure` entry (every role). */
export const THEORY_ADDENDUM_CLOSURE_INDEX_KEYS: readonly string[] = Object.freeze([
  "sourceEntryId",
  "dependencyRole",
  "sourceLocator",
]);

/** Registered per-entry omissions inside the closure locator index. */
export const THEORY_ADDENDUM_CLOSURE_OMITTED_ENTRY_KEYS: Readonly<Record<string, string>> = Object.freeze({
  reason:
    "API-authored classification rationale of the closure entry; the Addendum consumes the locator index (id, role, locator) and the complete record stays on disk",
  downstreamUses:
    "per-entry list of downstream derivation/computation uses; the Addendum consumes the locator index (id, role, locator) and the complete record stays on disk",
});

/** Reason recorded for any other per-entry key the locator index does not carry. */
export const THEORY_ADDENDUM_CLOSURE_OTHER_ENTRY_KEY_REASON =
  "closure entries are reduced to the locator index fields sourceEntryId, dependencyRole, and sourceLocator; every other per-entry key stays in the complete record on disk";

/**
 * Engine-written Derivation Review record metadata omitted from the Addendum input
 * (frozen). Every key is assigned by the engine in buildApiAuthoredDerivationReviewArtifact
 * from session identity, retry bookkeeping, or fixed labels; none is an API-authored review
 * field (the test asserts both directions against the engine source).
 */
export const THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS: readonly string[] = Object.freeze([
  "id",
  "createdAt",
  "selectedIdeaId",
  "selectedIdeaTitle",
  "selectedPlanId",
  "selectedPlanTitle",
  "derivationId",
  "derivationTitle",
  "reviewerModelId",
  "reviewerLabel",
  "validationMode",
  "localTemplateUsed",
  "reviewedArtifacts",
  "authorshipBoundary",
  "repairAttempt",
  "maxRepairAttempts",
  "forcedProceedAfterMaxRepairs",
  "allowedToProceed",
  "dataIntakeStatus",
]);

export const THEORY_ADDENDUM_REVIEW_EMBEDDED_COPY_KEY = "reviewText";

export const THEORY_ADDENDUM_DERIVATION_PROJECTION_AUTHORITY =
  "Engine field-subset projection of the accepted finalized Derivation Execution artifactJson: every top-level field verbatim in original order except the handoff/transport keys in omittedTopLevelKeys; sourceDependencyClosure is a locator index (sourceEntryId, dependencyRole, sourceLocator for every entry of every role, original order; see sourceDependencyClosureTransport). The complete record is the Derivation Execution JSON at sourceArtifactPath (sourceArtifactSha256 = SHA-256 of its pretty-printed JSON). Nothing was summarized or rewritten.";

export const THEORY_ADDENDUM_REVIEW_PROJECTION_AUTHORITY =
  "Engine transport handoff of the passed Derivation Review: every API-authored review field verbatim; reviewText removed only when it is an embedded JSON string (entries byte-identical to the top-level field dropped, every other entry carried verbatim under apiAuthoredReviewFieldsNotInRecord); the engine-written record metadata (identity, timestamp, reviewer labels, retry bookkeeping, reviewed-artifact paths) omitted - all omissions are in omittedTopLevelKeys. Verdict, checks, audits, conditions, and routes unchanged. The complete record stays at sourceArtifactPath (sourceArtifactSha256 = SHA-256 of its pretty-printed JSON).";

export interface TheoryAddendumDerivationProjection {
  body: Record<string, unknown>;
  /** Top-level keys omitted (each one registered in THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS). */
  omittedKeys: string[];
  /** Entries of sourceDependencyClosure in the source record (0 when absent or not an array). */
  closureEntryCount: number;
  /** Per-entry keys the locator index dropped (union over entries; registered or covered by the index rule). */
  closureOmittedEntryKeys: string[];
}

function projectClosureEntry(entry: unknown, omittedEntryKeys: Set<string>): unknown {
  const record = asJsonRecord(entry);
  if (!record) {
    return structuredClone(entry);
  }
  const projected: Record<string, unknown> = {};
  for (const key of THEORY_ADDENDUM_CLOSURE_INDEX_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      projected[key] = structuredClone(record[key]);
    }
  }
  for (const key of Object.keys(record)) {
    if (!THEORY_ADDENDUM_CLOSURE_INDEX_KEYS.includes(key)) {
      omittedEntryKeys.add(key);
    }
  }
  return projected;
}

/**
 * Field-subset projection of the Derivation Execution artifactJson for the Addendum call:
 * every top-level key in original order except the registered handoff/transport keys;
 * `sourceDependencyClosure` becomes the per-entry locator index (same length and order,
 * every role kept). A closure that is not an array passes through unchanged.
 */
export function projectTheoryAddendumDerivationInput(
  artifactJson: Record<string, unknown>,
): TheoryAddendumDerivationProjection {
  const body: Record<string, unknown> = {};
  const omittedKeys: string[] = [];
  const closureOmittedEntryKeys = new Set<string>();
  let closureEntryCount = 0;
  for (const [key, value] of Object.entries(artifactJson)) {
    if (Object.prototype.hasOwnProperty.call(THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS, key)) {
      omittedKeys.push(key);
      continue;
    }
    if (key === THEORY_ADDENDUM_CLOSURE_KEY && Array.isArray(value)) {
      closureEntryCount = value.length;
      body[key] = value.map((entry) => projectClosureEntry(entry, closureOmittedEntryKeys));
      continue;
    }
    body[key] = structuredClone(value);
  }
  return {
    body,
    omittedKeys,
    closureEntryCount,
    closureOmittedEntryKeys: [...closureOmittedEntryKeys].sort(),
  };
}

export interface TheoryAddendumReviewProjection {
  body: Record<string, unknown>;
  /** Every omitted top-level key: the split reviewText (when it was a JSON copy) and the engine metadata present. */
  omittedKeys: string[];
  /** The frozen engine-metadata keys that were present on the record and omitted. */
  omittedEngineMetadataKeys: string[];
  /** Keys carried verbatim under apiAuthoredReviewFieldsNotInRecord from the reviewText copy. */
  carriedKeys: string[];
  removedExactEmbeddedCopies: Array<{
    field: string;
    characterCount: number;
    sha256: string;
    embeddedKeys: string[];
    carriedKeys: string[];
  }>;
}

/**
 * Derivation Review transport handoff for the Addendum call: the reviewText-stripped
 * projection (per-key split, differing entries carried) with the frozen engine-written
 * metadata keys removed. Every other key is copied verbatim in its original order.
 */
export function projectTheoryAddendumReviewInput(
  record: Record<string, unknown>,
): TheoryAddendumReviewProjection {
  const stripped = buildReviewTextStrippedProjection(record);
  const body: Record<string, unknown> = {};
  const omittedEngineMetadataKeys: string[] = [];
  for (const [key, value] of Object.entries(stripped.body)) {
    if (THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes(key)) {
      omittedEngineMetadataKeys.push(key);
      continue;
    }
    body[key] = value;
  }
  const carried = asJsonRecord(body[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY]);
  return {
    body,
    omittedKeys: [...stripped.omittedKeys, ...omittedEngineMetadataKeys],
    omittedEngineMetadataKeys,
    carriedKeys: carried ? Object.keys(carried) : [],
    removedExactEmbeddedCopies: stripped.removedExactEmbeddedCopies,
  };
}

/**
 * Audit predicate for the omitted-key registry test: true when an omitted path (as produced
 * by diffProjectionPaths on the Derivation Execution projection) is registered.
 */
export function isRegisteredTheoryAddendumDerivationOmission(omittedPath: string): boolean {
  if (Object.prototype.hasOwnProperty.call(THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS, omittedPath)) {
    return true;
  }
  const closureEntryKey = omittedPath.match(/^sourceDependencyClosure\[\]\.([^.[\]]+)$/)?.[1];
  return Boolean(closureEntryKey) && !THEORY_ADDENDUM_CLOSURE_INDEX_KEYS.includes(closureEntryKey ?? "");
}

/** Reason for a registered Derivation Execution omission path (undefined when unregistered). */
export function describeTheoryAddendumDerivationOmission(omittedPath: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS, omittedPath)) {
    return THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS[omittedPath];
  }
  const closureEntryKey = omittedPath.match(/^sourceDependencyClosure\[\]\.([^.[\]]+)$/)?.[1];
  if (!closureEntryKey || THEORY_ADDENDUM_CLOSURE_INDEX_KEYS.includes(closureEntryKey)) {
    return undefined;
  }
  return THEORY_ADDENDUM_CLOSURE_OMITTED_ENTRY_KEYS[closureEntryKey] ?? THEORY_ADDENDUM_CLOSURE_OTHER_ENTRY_KEY_REASON;
}

/**
 * Audit predicate for the Derivation Review handoff: an omitted top-level path is registered
 * when it is the split reviewText copy or one of the frozen engine-metadata keys.
 */
export function isRegisteredTheoryAddendumReviewOmission(omittedPath: string): boolean {
  return (
    omittedPath === THEORY_ADDENDUM_REVIEW_EMBEDDED_COPY_KEY ||
    THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes(omittedPath)
  );
}

export interface TheoryDerivationAddendumInputProjection {
  /** Compact JSON (transport header + projected body) inlined in the prompt for the Derivation Execution. */
  derivationText: string;
  /** Compact JSON (transport header + projected body) inlined in the prompt for the Derivation Review. */
  reviewText: string;
  /** SHA-256 of the complete Derivation Execution artifactJson as pretty-printed JSON text. */
  derivationSourceSha256: string;
  /** SHA-256 of the complete Derivation Review record as pretty-printed JSON text. */
  reviewSourceSha256: string;
  /** Character counts of the complete pretty-printed records (what the prompt inlined before). */
  derivationSourceChars: number;
  reviewSourceChars: number;
  /**
   * The checkpoint fingerprint inputs: the projected bodies alone (no transport header, so
   * the review's timestamp and embedded copy cannot move the fingerprint).
   */
  fingerprintInput: { derivation: string; review: string };
  derivation: TheoryAddendumDerivationProjection;
  review: TheoryAddendumReviewProjection;
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Compose one compact transport record: the engine header first, then every projected body
 * field verbatim in its original order. A body key equal to a header key would silently
 * overwrite the header field (or, spread the other way, drop the record's field), so the
 * collision is a mechanical error; no record the engine accepts carries such a key.
 */
function composeTransportRecord(
  label: string,
  header: Record<string, unknown>,
  body: Record<string, unknown>,
): string {
  const collisions = Object.keys(body).filter((key) => Object.prototype.hasOwnProperty.call(header, key));
  if (collisions.length) {
    throw new Error(
      `${label} transport: the record's top-level key${collisions.length === 1 ? "" : "s"} ${collisions.join(", ")} ` +
        "collide with the engine transport header; the projection cannot carry both under one name.",
    );
  }
  return JSON.stringify({ ...header, ...body });
}

/**
 * Build both compact inputs of the Theory Derivation Addendum call. Paths are display paths
 * of the on-disk records (the workspace-relative artifact locators); an unknown path is "".
 */
export function buildTheoryDerivationAddendumInputProjection(options: {
  derivationArtifactJson: Record<string, unknown>;
  derivationArtifactPath?: string | undefined;
  derivationReview: Record<string, unknown>;
  derivationReviewPath?: string | undefined;
}): TheoryDerivationAddendumInputProjection {
  const derivationSourceText = JSON.stringify(options.derivationArtifactJson, null, 2);
  const reviewSourceText = JSON.stringify(options.derivationReview, null, 2);
  const derivation = projectTheoryAddendumDerivationInput(options.derivationArtifactJson);
  const review = projectTheoryAddendumReviewInput(options.derivationReview);
  const derivationSourceSha256 = sha256Text(derivationSourceText);
  const reviewSourceSha256 = sha256Text(reviewSourceText);
  const derivationText = composeTransportRecord(
    "Derivation Execution",
    {
      schemaVersion: THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION,
      sourceArtifactPath: (options.derivationArtifactPath ?? "").replace(/\\/g, "/"),
      sourceArtifactSha256: derivationSourceSha256,
      projectionAuthority: THEORY_ADDENDUM_DERIVATION_PROJECTION_AUTHORITY,
      omittedTopLevelKeys: derivation.omittedKeys,
      sourceDependencyClosureTransport: {
        rule: "locator index (field subset): every entry of every dependencyRole in original order with sourceEntryId, dependencyRole, and sourceLocator; the omitted per-entry keys stay in the complete record",
        entryCount: derivation.closureEntryCount,
        omittedEntryKeys: derivation.closureOmittedEntryKeys,
      },
    },
    derivation.body,
  );
  const reviewText = composeTransportRecord(
    "Derivation Review",
    {
      schemaVersion: THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION,
      sourceArtifactPath: (options.derivationReviewPath ?? "").replace(/\\/g, "/"),
      sourceArtifactSha256: reviewSourceSha256,
      projectionAuthority: THEORY_ADDENDUM_REVIEW_PROJECTION_AUTHORITY,
      omittedTopLevelKeys: review.omittedKeys,
      removedExactEmbeddedCopies: review.removedExactEmbeddedCopies.map((copy) => ({
        field: copy.field,
        characterCount: copy.characterCount,
        sha256: copy.sha256,
        carriedKeys: copy.carriedKeys,
      })),
    },
    review.body,
  );
  return {
    derivationText,
    reviewText,
    derivationSourceSha256,
    reviewSourceSha256,
    derivationSourceChars: derivationSourceText.length,
    reviewSourceChars: reviewSourceText.length,
    fingerprintInput: {
      derivation: JSON.stringify(derivation.body),
      review: JSON.stringify(review.body),
    },
    derivation,
    review,
  };
}
