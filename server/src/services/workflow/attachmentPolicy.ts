import { createHash } from "node:crypto";
import { splitEmbeddedJsonCopy } from "./json.js";
import { asJsonRecord, canonicalCitationKeyForMatch, compactWhitespace } from "./text.js";

/**
 * Per-stage attachment policy (wave 1).
 *
 * Every back-half prompt attachment is registered by (stage label, artifact kind). This
 * module decides the *transport form* of that attachment and performs the mechanical
 * projection; it never reads scientific content, never summarizes, and never selects
 * relevance. The forms:
 *
 * - `full`        the complete body, exactly as before (the default for every unlisted pair
 *                 and for every session that carries no pinned `attachmentPolicyVersion`);
 * - `projection`  a field subset of the API-authored record (every omitted top-level key is
 *                 registered with a reason in WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY);
 * - `index`       an engine id/locator index of an entry-list record (the caller supplies the
 *                 index projector; the ledger index lives beside its ledger authority);
 * - `locator`     a one-line pointer to the byte-identical Artifact Store entry (resolved by
 *                 SHA-256 in the session catalog; when no entry matches, the complete body is
 *                 attached instead);
 * - `omit`        the attachment is not registered for this call at all.
 *
 * Projections are registered the way the Data Contract and Data Intake Validation
 * projections are: `path: undefined`, and the body carries `sourceArtifactPath` and
 * `sourceArtifactSha256`. The original record path is never used as the entry's sourcePath
 * (a non-canonical entry sharing a canonical entry's sourcePath would be resolved as a
 * superseded revision of it).
 */

export type WorkflowAttachmentPolicyVersion = "v1" | "v2";

export type WorkflowAttachmentForm = "full" | "projection" | "index" | "locator" | "omit";

export type WorkflowAttachmentArtifactKind =
  | "research_target_contract"
  | "claim_evidence_contract"
  | "novelty_context_check"
  | "source_manifest"
  | "source_digest"
  | "source_formula_ledger"
  | "derivation_review"
  | "derivation_addendum"
  | "derivation_plan"
  | "data_need_check"
  | "data_contract"
  | "data_auto_acquisition"
  | "data_upload_manifest"
  | "program_planning_handoff"
  | "programming_plan"
  | "program_data_preparation"
  | "idea_report"
  | "literature_survey"
  | "selected_literature_references"
  | "citation_plan";

/**
 * Engine-known predicates a rule may depend on. A rule whose condition is unknown for the
 * call (the predicate could not be evaluated) resolves to `full`: the inert action.
 */
export type WorkflowAttachmentPolicyCondition =
  | "source_manifest_not_required_by_data_needs"
  | "source_ledger_not_required_by_data_needs"
  | "novelty_refresh_not_required";

export interface WorkflowAttachmentPolicyConditions {
  /** `!resolveDataIntakeSourceAuthorityRequirements(...).needsSourceManifest` (no source-bound D-ID). */
  sourceManifestNotRequiredByDataNeeds?: boolean;
  /** `!resolveDataIntakeSourceAuthorityRequirements(...).needsSourceFormulaLedger`. */
  sourceLedgerNotRequiredByDataNeeds?: boolean;
  /** Calculation-Need Check `scopeReconciliation.noveltyRefreshRequired === false`. */
  noveltyRefreshNotRequired?: boolean;
}

export interface WorkflowAttachmentPolicyRule {
  form: Exclude<WorkflowAttachmentForm, "full">;
  condition?: WorkflowAttachmentPolicyCondition;
}

export type WorkflowAttachmentPolicyTable = Readonly<
  Record<string, Readonly<Partial<Record<WorkflowAttachmentArtifactKind, WorkflowAttachmentPolicyRule>>>>
>;

const PROJECTION: WorkflowAttachmentPolicyRule = { form: "projection" };
const LOCATOR: WorkflowAttachmentPolicyRule = { form: "locator" };
const OMIT: WorkflowAttachmentPolicyRule = { form: "omit" };
const MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED: WorkflowAttachmentPolicyRule = {
  form: "locator",
  condition: "source_manifest_not_required_by_data_needs",
};

export const WORKFLOW_ATTACHMENT_POLICY_STAGE_LABELS = {
  dataNeedCheck: "Data-Need Check",
  dataContract: "Data Contract",
  dataAutoAcquisition: "Data Auto Acquisition",
  derivationPlan: "Derivation Plan",
  derivationExecution: "Derivation Execution",
  derivationReview: "Derivation Review",
  calculationNeedCheck: "Calculation-Need Check",
  programPlanningHandoff: "Program Planning Handoff",
  programDataPreparation: "Program Data Preparation",
  computationReview: "Computation Review",
  evidenceInventory: "Evidence Synthesis: Evidence Inventory",
  claimDecisions: "Evidence Synthesis: Claim Decisions",
  manuscriptDraft: "Manuscript Draft",
  manuscriptReview: "Manuscript Review",
} as const;

const L = WORKFLOW_ATTACHMENT_POLICY_STAGE_LABELS;

/** Wave-1 table. Every (stage, kind) pair not listed here resolves to `full`. */
export const WORKFLOW_ATTACHMENT_POLICY_V1: WorkflowAttachmentPolicyTable = {
  [L.dataNeedCheck]: {
    source_manifest: PROJECTION,
  },
  [L.dataContract]: {
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
  },
  [L.dataAutoAcquisition]: {
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
    source_formula_ledger: { form: "index", condition: "source_ledger_not_required_by_data_needs" },
  },
  [L.derivationPlan]: {
    novelty_context_check: PROJECTION,
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
    source_digest: LOCATOR,
  },
  [L.derivationExecution]: {
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
  },
  [L.derivationReview]: {
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
  },
  [L.calculationNeedCheck]: {
    novelty_context_check: PROJECTION,
    derivation_addendum: OMIT,
    data_auto_acquisition: OMIT,
    data_upload_manifest: OMIT,
  },
  [L.programPlanningHandoff]: {
    source_manifest: MANIFEST_LOCATOR_WHEN_NO_SOURCE_BOUND_DATA_NEED,
    source_digest: LOCATOR,
  },
  [L.programDataPreparation]: {
    source_digest: LOCATOR,
  },
  [L.computationReview]: {
    research_target_contract: PROJECTION,
    claim_evidence_contract: PROJECTION,
  },
  [L.evidenceInventory]: {
    research_target_contract: PROJECTION,
    claim_evidence_contract: PROJECTION,
    novelty_context_check: PROJECTION,
    source_digest: LOCATOR,
    program_data_preparation: LOCATOR,
    program_planning_handoff: LOCATOR,
    idea_report: LOCATOR,
    programming_plan: LOCATOR,
    derivation_addendum: LOCATOR,
    derivation_plan: LOCATOR,
    data_need_check: LOCATOR,
    data_contract: LOCATOR,
    data_auto_acquisition: LOCATOR,
  },
  [L.claimDecisions]: {
    // The final-scope novelty reconciliation (noveltyRefreshRequired=true) must compare the
    // executed scope against the supplied prior work, so that case keeps the complete record;
    // every other call carries the same projection the other consumers receive.
    novelty_context_check: { form: "projection", condition: "novelty_refresh_not_required" },
    derivation_review: PROJECTION,
  },
  [L.manuscriptDraft]: {
    novelty_context_check: PROJECTION,
    source_digest: LOCATOR,
  },
  [L.manuscriptReview]: {
    novelty_context_check: PROJECTION,
    source_digest: LOCATOR,
  },
};

function conditionHolds(
  condition: WorkflowAttachmentPolicyCondition,
  conditions: WorkflowAttachmentPolicyConditions | undefined,
): boolean {
  switch (condition) {
    case "source_manifest_not_required_by_data_needs":
      return conditions?.sourceManifestNotRequiredByDataNeeds === true;
    case "source_ledger_not_required_by_data_needs":
      return conditions?.sourceLedgerNotRequiredByDataNeeds === true;
    case "novelty_refresh_not_required":
      return conditions?.noveltyRefreshNotRequired === true;
    default:
      return false;
  }
}

/**
 * Resolve the transport form for one (stage, kind) pair. A session without a pinned policy
 * version (legacy) resolves to `full` for every pair, so its prompts and checkpoint
 * fingerprints do not move. Policy `v2` currently applies the same table as `v1`; wave-2
 * rows are added under that version later.
 */
export function resolveStageAttachmentForm(
  stageLabel: string,
  artifactKind: WorkflowAttachmentArtifactKind,
  options: {
    policyVersion?: WorkflowAttachmentPolicyVersion | undefined;
    conditions?: WorkflowAttachmentPolicyConditions;
  } = {},
): WorkflowAttachmentForm {
  if (options.policyVersion !== "v1" && options.policyVersion !== "v2") {
    return "full";
  }
  const rule = WORKFLOW_ATTACHMENT_POLICY_V1[compactWhitespace(stageLabel)]?.[artifactKind];
  if (!rule) {
    return "full";
  }
  if (rule.condition && !conditionHolds(rule.condition, options.conditions)) {
    return "full";
  }
  return rule.form;
}

// ---------------------------------------------------------------------------------------
// Projections (field subsets; every omitted key registered with a reason)
// ---------------------------------------------------------------------------------------

export const WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION = "autophysicist-stage-attachment-projection-v1";
export const WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION = "autophysicist-stage-attachment-locator-v1";
export const WORKFLOW_ATTACHMENT_INDEX_SCHEMA_VERSION = "autophysicist-stage-attachment-index-v1";

export interface WorkflowAttachmentOmittedKeyRegistry {
  /** Exact top-level keys omitted, with the reason each one is not needed by the consumer. */
  keys: Readonly<Record<string, string>>;
  /** Top-level key patterns omitted (e.g. every `*Preview` key). */
  patterns: ReadonlyArray<{ pattern: RegExp; reason: string }>;
  /**
   * Nested paths omitted inside a kept top-level key, written with `[]` for array members
   * (e.g. `sourceBundle.chunks[].parts[].partSha256`). Only the source-manifest projection
   * omits below the top level.
   */
  nestedPaths: Readonly<Record<string, string>>;
  /**
   * Top-level keys a projection may replace by a `{ sourcePath, sha256 }` pointer to a file
   * registered in the same call, with the byte-equality rule that permits the replacement.
   * Only the Program Data Preparation pointer projection replaces values; every other
   * projection omits or keeps.
   */
  pointerReplacedKeys?: Readonly<Record<string, string>>;
}

const RECEIPT_STRIPPED_CONTRACT_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {
    candidateNoveltyReuseReceipt:
      "engine-verifiable reuse receipt consumed by the Research Contract acceptance gates; no downstream review or synthesis rule reads it",
    companionSectionBindings:
      "companion-section binding table consumed by the Research Contract acceptance gates; downstream stages read the accepted claim boundary, not the binding proof",
    scientificTargetIdentityHash:
      "engine-computed identity hash re-derived by the target gates from the identity projection, which stays in the record",
    researchTargetSignature:
      "engine-computed signature re-derived by the target gates from the identity projection, which stays in the record",
    createdAt: "record timestamp; provenance only",
  },
  patterns: [
    {
      pattern: /Preview$/,
      reason:
        "upstream preview of a later stage's needs; the accepted later-stage artifact (Data-Need Check, Derivation, Program) is attached as the authority",
    },
  ],
  nestedPaths: {},
};

const NOVELTY_CONTEXT_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {
    ideaAssessments:
      "per-idea assessments of every board idea; the selected idea's assessment is carried verbatim as selectedIdeaAssessment",
  },
  patterns: [],
  nestedPaths: {},
};

const SOURCE_MANIFEST_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {},
  patterns: [],
  nestedPaths: {
    "sourceBundle.documents[].bundle.files[].extension": "derivable from the kept file path",
    "sourceBundle.documents[].bundle.files[].lineCount": "per-file line count; the kept byteLength and SHA-256 identify the file",
    "sourceBundle.documents[].bundle.files[].promptRole": "prompt-assembly role used when the source chunks were built",
    "sourceBundle.documents[].bundle.files[].reachableFromMain": "dependency-graph reachability flag; dependencyOrder and unresolvedDependencies stay verbatim",
    "sourceBundle.documents[].bundle.files[].dependencies": "per-file dependency records used to resolve the archive; dependencyOrder, unresolvedDependencies, and coverage stay verbatim",
    "sourceBundle.chunks[].parts[].fileSha256": "per-part copy of the file SHA-256 kept on the file entry",
    "sourceBundle.chunks[].parts[].partSha256": "per-part hash binding; the part's path and line range stay verbatim and the file SHA-256 stays on the file entry",
  },
};

const DERIVATION_REVIEW_HANDOFF_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {
    reviewText:
      "embedded JSON copy of the structured review fields; removed only when it parses to a JSON object: every entry byte-identical to the top-level field of the same name is dropped, every other entry is carried verbatim under apiAuthoredReviewFieldsNotInRecord",
  },
  patterns: [],
  nestedPaths: {},
};

const LITERATURE_SURVEY_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {
    referenceInventory:
      "per-candidate bibliographic inventory (title, year, journal, DOI, URL, key, source flags); the manuscript-facing calls receive the compiled BibTeX database and the citation plan as the citable set, and every assessment, question, and coverage field of the survey stays verbatim",
  },
  patterns: [],
  nestedPaths: {},
};

const SELECTED_LITERATURE_REFERENCES_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {},
  patterns: [],
  nestedPaths: {
    "references[].note":
      "dropped from a row of the citation subset only when it is byte-identical to that row's abstract; dropped from an index-only row (a key the manuscript, the compiled .bbl, and the citation plan do not cite), whose identity fields stay",
    "references[].abstract":
      "kept on every row of the citation subset; dropped from an index-only row whose key the manuscript, the compiled .bbl, and the citation plan do not cite",
    "references[].url": "dropped from an index-only row; the compiled BibTeX database carries the same key's URL",
    "references[].source": "dropped from an index-only row; provenance label of an uncited key",
    "references[].authors": "dropped from an index-only row; the compiled BibTeX database carries the same key's authors",
    "references[].journal": "dropped from an index-only row; the compiled BibTeX database carries the same key's venue",
    "references[].doi": "dropped from an index-only row; the compiled BibTeX database carries the same key's DOI",
  },
};

const CITATION_PLAN_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {},
  patterns: [],
  nestedPaths: {
    "[].references[].url": "carried by the compiled BibTeX database entry of the same key, attached in the same call",
    "[].references[].source": "provenance label; the compiled BibTeX database entry of the same key carries the venue",
    "[].references[].authors": "carried by the compiled BibTeX database entry of the same key, attached in the same call",
    "[].references[].journal": "carried by the compiled BibTeX database entry of the same key, attached in the same call",
    "[].references[].abstract": "never persisted on a citation-plan reference (the note field carries the abstract and stays)",
  },
};

const PROGRAM_DATA_PREPARATION_POINTER_REGISTRY: WorkflowAttachmentOmittedKeyRegistry = {
  keys: {},
  patterns: [],
  nestedPaths: {},
  pointerReplacedKeys: {
    dataBindingManifest:
      "replaced by { sourcePath, sha256 } only when its pretty-printed JSON is byte-identical to the Program data-binding manifest file registered in the same call; otherwise kept complete",
    codeGenerationHandoff:
      "replaced by { sourcePath, sha256 } only when its pretty-printed JSON is byte-identical to the Code Generation Handoff JSON file registered in the same call; otherwise kept complete",
  },
};

/** Registry of omitted keys per projected artifact kind (the audit test walks it). */
export const WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY: Readonly<
  Partial<Record<WorkflowAttachmentArtifactKind, WorkflowAttachmentOmittedKeyRegistry>>
> = {
  research_target_contract: RECEIPT_STRIPPED_CONTRACT_REGISTRY,
  claim_evidence_contract: RECEIPT_STRIPPED_CONTRACT_REGISTRY,
  novelty_context_check: NOVELTY_CONTEXT_REGISTRY,
  source_manifest: SOURCE_MANIFEST_REGISTRY,
  derivation_review: DERIVATION_REVIEW_HANDOFF_REGISTRY,
  literature_survey: LITERATURE_SURVEY_REGISTRY,
  selected_literature_references: SELECTED_LITERATURE_REFERENCES_REGISTRY,
  citation_plan: CITATION_PLAN_REGISTRY,
  program_data_preparation: PROGRAM_DATA_PREPARATION_POINTER_REGISTRY,
};

/** Same key list as the Data Contract / Data Intake Validation novelty projections. */
export const NOVELTY_CONTEXT_PROJECTED_KEYS: readonly string[] = [
  "status",
  "recommendedIdeaId",
  "recommendedIdeaTitle",
  "recommendationRationale",
  "repairRoute",
  "unresolvedSearchGaps",
  "noveltyEvidenceLevel",
  "abstractReview",
  "riskAdvisories",
  "obligationDisposition",
  "obligationClosure",
  "searchReliability",
  "coverage",
];

export const SOURCE_MANIFEST_PROJECTED_FILE_KEYS: readonly string[] = ["path", "byteLength", "sha256"];
export const SOURCE_MANIFEST_OMITTED_PART_KEYS: readonly string[] = ["fileSha256", "partSha256"];

export interface WorkflowAttachmentProjectionResult {
  body: Record<string, unknown>;
  omittedKeys: string[];
  projectionAuthority: string;
}

function isRegisteredOmission(key: string, registry: WorkflowAttachmentOmittedKeyRegistry): boolean {
  return (
    Object.prototype.hasOwnProperty.call(registry.keys, key) ||
    registry.patterns.some((entry) => entry.pattern.test(key))
  );
}

/**
 * Receipt-stripped projection of a Research Contract record (target definition or
 * claim-evidence map): every key passes through in its original order except the
 * registered receipt/binding/preview/hash/timestamp keys.
 */
export function buildReceiptStrippedContractProjection(
  record: Record<string, unknown>,
): WorkflowAttachmentProjectionResult {
  const body: Record<string, unknown> = {};
  const omittedKeys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (isRegisteredOmission(key, RECEIPT_STRIPPED_CONTRACT_REGISTRY)) {
      omittedKeys.push(key);
      continue;
    }
    body[key] = structuredClone(value);
  }
  return {
    body,
    omittedKeys,
    projectionAuthority:
      "Engine receipt-stripped projection of the accepted Research Contract record: every scientific field is copied verbatim in its original order; only the engine-verifiable reuse receipt, the companion-section binding table, upstream *Preview fields, the identity hash, the signature, and the timestamp are omitted (listed in omittedTopLevelKeys). The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256). Nothing was summarized or rewritten.",
  };
}

/**
 * Novelty Context Check projection (the Data Contract / Data Intake Validation key list):
 * the verdict, obligation, advisory, search-gap, reliability, and coverage fields verbatim,
 * plus the selected idea's assessment as `selectedIdeaAssessment`.
 */
export function buildNoveltyContextProjection(
  record: Record<string, unknown>,
  selectedIdeaId: string,
): WorkflowAttachmentProjectionResult {
  const body: Record<string, unknown> = {};
  for (const key of NOVELTY_CONTEXT_PROJECTED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      body[key] = structuredClone(record[key]);
    }
  }
  const normalizedSelectedIdeaId = compactWhitespace(selectedIdeaId);
  body.selectedIdeaAssessment = Array.isArray(record.ideaAssessments)
    ? record.ideaAssessments
        .filter((entry) => {
          const assessment = asJsonRecord(entry);
          return compactWhitespace(String(assessment?.ideaId ?? "")) === normalizedSelectedIdeaId;
        })
        .map((entry) => structuredClone(entry))
    : [];
  const omittedKeys = Object.keys(record).filter(
    (key) => !Object.prototype.hasOwnProperty.call(body, key),
  );
  return {
    body,
    omittedKeys,
    projectionAuthority:
      "Engine projection of the accepted Novelty Context Check: status, recommendation, repair route, unresolved search gaps, novelty evidence level, abstract review, risk advisories, obligation disposition and closure, search reliability, and coverage are copied verbatim; ideaAssessments is reduced to the selected idea's assessment (selectedIdeaAssessment). The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256). Nothing was summarized or rewritten.",
  };
}

function projectSourceManifestFile(file: unknown): unknown {
  const record = asJsonRecord(file);
  if (!record) {
    return structuredClone(file);
  }
  const projected: Record<string, unknown> = {};
  for (const key of SOURCE_MANIFEST_PROJECTED_FILE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      projected[key] = structuredClone(record[key]);
    }
  }
  return projected;
}

function projectSourceManifestPart(part: unknown): unknown {
  const record = asJsonRecord(part);
  if (!record) {
    return structuredClone(part);
  }
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SOURCE_MANIFEST_OMITTED_PART_KEYS.includes(key)) {
      continue;
    }
    projected[key] = structuredClone(value);
  }
  return projected;
}

function projectSourceManifestBundle(bundle: unknown): unknown {
  const record = asJsonRecord(bundle);
  if (!record) {
    return structuredClone(bundle);
  }
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "documents" && Array.isArray(value)) {
      projected[key] = value.map((document) => {
        const documentRecord = asJsonRecord(document);
        if (!documentRecord) {
          return structuredClone(document);
        }
        const projectedDocument: Record<string, unknown> = {};
        for (const [documentKey, documentValue] of Object.entries(documentRecord)) {
          const bundleRecord = documentKey === "bundle" ? asJsonRecord(documentValue) : undefined;
          if (!bundleRecord) {
            projectedDocument[documentKey] = structuredClone(documentValue);
            continue;
          }
          const projectedBundle: Record<string, unknown> = {};
          for (const [bundleKey, bundleValue] of Object.entries(bundleRecord)) {
            projectedBundle[bundleKey] =
              bundleKey === "files" && Array.isArray(bundleValue)
                ? bundleValue.map(projectSourceManifestFile)
                : structuredClone(bundleValue);
          }
          projectedDocument[documentKey] = projectedBundle;
        }
        return projectedDocument;
      });
      continue;
    }
    if (key === "chunks" && Array.isArray(value)) {
      projected[key] = value.map((chunk) => {
        const chunkRecord = asJsonRecord(chunk);
        if (!chunkRecord) {
          return structuredClone(chunk);
        }
        const projectedChunk: Record<string, unknown> = {};
        for (const [chunkKey, chunkValue] of Object.entries(chunkRecord)) {
          projectedChunk[chunkKey] =
            chunkKey === "parts" && Array.isArray(chunkValue)
              ? chunkValue.map(projectSourceManifestPart)
              : structuredClone(chunkValue);
        }
        return projectedChunk;
      });
      continue;
    }
    projected[key] = structuredClone(value);
  }
  return projected;
}

/**
 * Source Manifest projection: every top-level field verbatim; inside `sourceBundle`, each
 * archive file keeps its path, byte length, and SHA-256 (per-file dependency records and
 * prompt-assembly flags omitted) and each chunk part keeps its path and line range (the
 * per-part hash bindings omitted). Document records, coverage, chunk identities, and the
 * saved-text-file inventory pass through as written.
 */
export function buildSourceManifestProjection(
  manifest: Record<string, unknown>,
): WorkflowAttachmentProjectionResult {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(manifest)) {
    body[key] = key === "sourceBundle" ? projectSourceManifestBundle(value) : structuredClone(value);
  }
  return {
    body,
    omittedKeys: [],
    projectionAuthority:
      "Engine projection of the mechanical Source Manifest: every top-level field is copied verbatim; inside sourceBundle each archive file keeps its path, byteLength, and sha256 (per-file dependency records, extension, lineCount, promptRole, and reachableFromMain omitted) and each chunk part keeps its path and line range (fileSha256 and partSha256 omitted). The complete manifest stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256).",
  };
}

/** Key under which a transport handoff carries embedded-copy entries that differ from the record. */
export const API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY = "apiAuthoredReviewFieldsNotInRecord";

/**
 * Derivation Review transport handoff: every structured field verbatim; the embedded
 * `reviewText` JSON copy is split per key (the Manuscript Review handoff's rule) - entries
 * byte-identical to the top-level field of the same name are dropped, every other entry is
 * carried verbatim under `apiAuthoredReviewFieldsNotInRecord`, so an API-authored field
 * that exists only inside reviewText is never lost. A reviewText that is not a JSON object
 * stays as written.
 */
export function buildReviewTextStrippedProjection(
  record: Record<string, unknown>,
): WorkflowAttachmentProjectionResult & {
  removedExactEmbeddedCopies: Array<{
    field: string;
    characterCount: number;
    sha256: string;
    embeddedKeys: string[];
    carriedKeys: string[];
  }>;
} {
  const body: Record<string, unknown> = {};
  const omittedKeys: string[] = [];
  const removedExactEmbeddedCopies: Array<{
    field: string;
    characterCount: number;
    sha256: string;
    embeddedKeys: string[];
    carriedKeys: string[];
  }> = [];
  let carried: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(record)) {
    if (key === "reviewText" && typeof value === "string" && value.trim()) {
      const split = splitEmbeddedJsonCopy(record, key);
      if (split) {
        omittedKeys.push(key);
        const carriedKeys = Object.keys(split.carried);
        removedExactEmbeddedCopies.push({
          field: key,
          characterCount: value.length,
          sha256: sha256Text(value),
          embeddedKeys: Object.keys(split.embedded),
          carriedKeys,
        });
        if (carriedKeys.length) {
          carried = { ...(carried ?? {}), ...structuredClone(split.carried) };
        }
        continue;
      }
    }
    body[key] = structuredClone(value);
  }
  if (carried) {
    body[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY] = carried;
  }
  return {
    body,
    omittedKeys,
    removedExactEmbeddedCopies,
    projectionAuthority:
      "Engine transport handoff of the accepted Derivation Review: every structured field is copied verbatim; reviewText is removed only when it is an embedded JSON string (listed in omittedTopLevelKeys), its entries byte-identical to the top-level field of the same name are dropped, and every other entry it carried is copied verbatim under apiAuthoredReviewFieldsNotInRecord. The verdict, checks, and routes are unchanged. The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256).",
  };
}

export const LITERATURE_SURVEY_INVENTORY_KEY = "referenceInventory";

/**
 * Literature Survey projection for the manuscript-facing calls: every top-level key verbatim
 * except `referenceInventory` (the compiled BibTeX database and the citation plan carry the
 * citable set in the same call; every assessment, open question, coverage, and limitation
 * field stays). A survey without the key projects to itself.
 */
export function buildLiteratureSurveyInventoryStrippedProjection(
  record: Record<string, unknown>,
): WorkflowAttachmentProjectionResult & { inventoryRowCount: number } {
  const body: Record<string, unknown> = {};
  const omittedKeys: string[] = [];
  let inventoryRowCount = 0;
  for (const [key, value] of Object.entries(record)) {
    if (key === LITERATURE_SURVEY_INVENTORY_KEY) {
      omittedKeys.push(key);
      inventoryRowCount = Array.isArray(value) ? value.length : 0;
      continue;
    }
    body[key] = structuredClone(value);
  }
  return {
    body,
    omittedKeys,
    inventoryRowCount,
    projectionAuthority:
      "Engine projection of the accepted Literature Survey: every field is copied verbatim in its original order except referenceInventory (listed in omittedTopLevelKeys), whose citable entries this call carries as the compiled BibTeX database and the API-authored citation plan. referenceAssessments, carryForwardCandidateNumbers, companionSourceCandidates, citationPlan, defensibleOpenQuestions, coverage, and limitations are unchanged. The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256). Nothing was summarized or rewritten.",
  };
}

export const SELECTED_LITERATURE_REFERENCE_INDEX_KEYS: readonly string[] = [
  "candidateNumber",
  "bibtexKey",
  "title",
  "year",
];

export interface SelectedLiteratureReferencesSubsetOptions {
  /** Keys the manuscript cites, the compiled .bbl lists, and the citation plan assigns (display form). */
  citationKeys: ReadonlyArray<string>;
}

/**
 * Selected-references projection for Manuscript Review: the file's top-level fields
 * (API triage arrays, counts, provenance) verbatim; `references` keeps its length and
 * order, a row whose key is in the citation set (matched case-insensitively and tolerant
 * of an e-print version suffix) stays complete except a `note` byte-identical to its own
 * `abstract`, and every other row is reduced to its identity index fields
 * (candidateNumber, bibtexKey, title, year). The row set is never reordered or filtered.
 */
export function buildSelectedLiteratureReferencesSubsetProjection(
  record: Record<string, unknown>,
  options: SelectedLiteratureReferencesSubsetOptions,
): WorkflowAttachmentProjectionResult & {
  subsetRowCount: number;
  indexOnlyRowCount: number;
  subsetCitationKeys: string[];
} {
  const citationSet = new Set(
    options.citationKeys.map((key) => canonicalCitationKeyForMatch(key)).filter(Boolean),
  );
  const body: Record<string, unknown> = {};
  let subsetRowCount = 0;
  let indexOnlyRowCount = 0;
  const subsetCitationKeys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (key !== "references" || !Array.isArray(value)) {
      body[key] = structuredClone(value);
      continue;
    }
    body[key] = value.map((row) => {
      const rowRecord = asJsonRecord(row);
      if (!rowRecord) {
        return structuredClone(row);
      }
      const bibtexKey = typeof rowRecord.bibtexKey === "string" ? rowRecord.bibtexKey : "";
      const inSubset = bibtexKey.trim().length > 0 && citationSet.has(canonicalCitationKeyForMatch(bibtexKey));
      if (inSubset) {
        subsetRowCount += 1;
        subsetCitationKeys.push(bibtexKey);
        const projected: Record<string, unknown> = {};
        for (const [rowKey, rowValue] of Object.entries(rowRecord)) {
          if (
            rowKey === "note" &&
            typeof rowValue === "string" &&
            typeof rowRecord.abstract === "string" &&
            rowValue === rowRecord.abstract
          ) {
            continue;
          }
          projected[rowKey] = structuredClone(rowValue);
        }
        return projected;
      }
      indexOnlyRowCount += 1;
      const index: Record<string, unknown> = {};
      for (const indexKey of SELECTED_LITERATURE_REFERENCE_INDEX_KEYS) {
        if (Object.prototype.hasOwnProperty.call(rowRecord, indexKey)) {
          index[indexKey] = structuredClone(rowRecord[indexKey]);
        }
      }
      return index;
    });
  }
  body.referenceTransport = {
    rule:
      "references keeps every row in its original order: a row whose bibtexKey is cited by the manuscript, listed in the compiled .bbl, or assigned by the citation plan is complete (a note byte-identical to its abstract is dropped); every other row is reduced to candidateNumber, bibtexKey, title, and year. Nothing was reordered, filtered, or rewritten.",
    citationKeys: [...options.citationKeys],
    subsetRowCount,
    indexOnlyRowCount,
  };
  return {
    body,
    omittedKeys: [],
    subsetRowCount,
    indexOnlyRowCount,
    subsetCitationKeys,
    projectionAuthority:
      "Engine projection of the selected literature references for Manuscript Review: every top-level field verbatim; references keeps its length and order, rows in the citation set complete, other rows as identity index fields (see referenceTransport). The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256).",
  };
}

export const CITATION_PLAN_PROJECTED_REFERENCE_KEYS: readonly string[] = [
  "bibtexKey",
  "title",
  "year",
  "doi",
  "note",
];

/**
 * Citation-plan projection for Manuscript Draft: every bucket field verbatim; each
 * reference reduced to bibtexKey, title, year, doi, and note (the note carries the
 * abstract; url, source, authors, and journal are the compiled BibTeX entry's fields).
 * Bucket order and reference order are unchanged.
 */
export function buildCitationPlanPromptProjection(
  plan: ReadonlyArray<Record<string, unknown>>,
): { body: Array<Record<string, unknown>>; noteSet: Set<string>; referenceCount: number } {
  const noteSet = new Set<string>();
  let referenceCount = 0;
  const body = plan.map((bucket) => {
    const projected: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(bucket)) {
      if (key !== "references" || !Array.isArray(value)) {
        projected[key] = structuredClone(value);
        continue;
      }
      projected[key] = value.map((reference) => {
        const record = asJsonRecord(reference);
        if (!record) {
          return structuredClone(reference);
        }
        referenceCount += 1;
        const subset: Record<string, unknown> = {};
        for (const referenceKey of CITATION_PLAN_PROJECTED_REFERENCE_KEYS) {
          if (Object.prototype.hasOwnProperty.call(record, referenceKey) && record[referenceKey] !== undefined) {
            subset[referenceKey] = structuredClone(record[referenceKey]);
          }
        }
        if (typeof record.note === "string" && record.note.length) {
          noteSet.add(record.note);
        }
        return subset;
      });
    }
    return projected;
  });
  return { body, noteSet, referenceCount };
}

// ---------------------------------------------------------------------------------------
// Application of the policy to one attachment (pure: caller supplies content and catalog)
// ---------------------------------------------------------------------------------------

export type WorkflowAttachmentPolicyMode = "full" | "handoff" | "chunk" | "metadata";

export interface WorkflowAttachmentPolicyArtifactInput {
  id?: string;
  label: string;
  content: string;
  /** Display path of the original record (the entry's sourcePath when attached in full). */
  sourcePath?: string;
  required?: boolean;
  mode?: WorkflowAttachmentPolicyMode;
}

export interface WorkflowAttachmentCatalogEntry {
  id: string;
  sha256: string;
  sourcePath?: string;
  artifactClass?: string;
}

export type WorkflowAttachmentPolicyFallbackReason =
  | "empty_content"
  | "not_a_json_record"
  | "no_projection_for_kind"
  | "no_index_projection"
  | "no_selected_idea"
  | "no_catalog_entry";

export interface WorkflowAttachmentPolicyApplication {
  /** The form the policy table resolved for this pair. */
  form: WorkflowAttachmentForm;
  /** True when the input was transformed (or omitted); false when the complete body is kept. */
  applied: boolean;
  fallbackReason?: WorkflowAttachmentPolicyFallbackReason;
  /** The attachment to register; absent for `omit`. Identical to the input when not applied. */
  input?: WorkflowAttachmentPolicyArtifactInput;
  sourceArtifactSha256?: string;
  omittedKeys?: string[];
  artifactStoreId?: string;
}

export function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeCatalogPath(value: string | undefined): string {
  return (value ?? "").replace(/\\/g, "/").replace(/^\.\//, "").trim().toLowerCase();
}

/**
 * Resolve the Artifact Store entry that holds the byte-identical body: SHA-256 equality is
 * the only match rule; among several equal-hash entries the one recorded under the same
 * source path (then a canonical-class one) is preferred. Never matched by label or stage.
 */
export function resolveArtifactStoreLocatorEntry(
  catalog: ReadonlyArray<WorkflowAttachmentCatalogEntry> | undefined,
  sha256: string,
  sourcePath?: string,
): WorkflowAttachmentCatalogEntry | undefined {
  if (!catalog?.length) {
    return undefined;
  }
  const matches = catalog.filter((entry) => entry.sha256 === sha256 && compactWhitespace(entry.id));
  if (!matches.length) {
    return undefined;
  }
  const normalizedSourcePath = normalizeCatalogPath(sourcePath);
  return (
    (normalizedSourcePath
      ? matches.find(
          (entry) =>
            normalizeCatalogPath(entry.sourcePath) === normalizedSourcePath &&
            (entry.artifactClass ?? "canonical") === "canonical",
        )
      : undefined) ??
    (normalizedSourcePath
      ? matches.find((entry) => normalizeCatalogPath(entry.sourcePath) === normalizedSourcePath)
      : undefined) ??
    matches.find((entry) => (entry.artifactClass ?? "canonical") === "canonical") ??
    matches[0]
  );
}

export interface WorkflowAttachmentLocatorRecord {
  schemaVersion: typeof WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION;
  locatorAuthority: string;
  artifactStoreId: string;
  sourceArtifactPath: string;
  sourceArtifactSha256: string;
  charCount: number;
}

/** One-line locator body. Parsed back mechanically by parseWorkflowAttachmentLocatorLine. */
export function buildWorkflowAttachmentLocatorLine(options: {
  artifactStoreId: string;
  sourceArtifactPath: string;
  sourceArtifactSha256: string;
  charCount: number;
}): string {
  const record: WorkflowAttachmentLocatorRecord = {
    schemaVersion: WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION,
    locatorAuthority:
      `Engine locator: the complete body of this artifact is not inlined in this call. It is byte-identical to Artifact Store entry ${options.artifactStoreId} (SHA-256 ${options.sourceArtifactSha256}) and readable through artifact access; nothing was summarized or rewritten.`,
    artifactStoreId: options.artifactStoreId,
    sourceArtifactPath: options.sourceArtifactPath,
    sourceArtifactSha256: options.sourceArtifactSha256,
    charCount: options.charCount,
  };
  return JSON.stringify(record);
}

export function parseWorkflowAttachmentLocatorLine(content: string): WorkflowAttachmentLocatorRecord | undefined {
  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = asJsonRecord(JSON.parse(content));
  } catch {
    return undefined;
  }
  if (
    !parsed ||
    parsed.schemaVersion !== WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION ||
    typeof parsed.artifactStoreId !== "string" ||
    !parsed.artifactStoreId.trim() ||
    typeof parsed.sourceArtifactSha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(parsed.sourceArtifactSha256)
  ) {
    return undefined;
  }
  return {
    schemaVersion: WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION,
    locatorAuthority: String(parsed.locatorAuthority ?? ""),
    artifactStoreId: parsed.artifactStoreId,
    sourceArtifactPath: String(parsed.sourceArtifactPath ?? ""),
    sourceArtifactSha256: parsed.sourceArtifactSha256.toLowerCase(),
    charCount: typeof parsed.charCount === "number" ? parsed.charCount : 0,
  };
}

const PROJECTION_LABEL_SUFFIX: Readonly<Partial<Record<WorkflowAttachmentArtifactKind, string>>> = {
  research_target_contract:
    "(engine receipt-stripped projection: reuse receipt, companion bindings, *Preview fields, identity hash, signature, and timestamp omitted; every other field verbatim; source path and SHA-256 inside)",
  claim_evidence_contract:
    "(engine receipt-stripped projection: reuse receipt, companion bindings, *Preview fields, identity hash, signature, and timestamp omitted; every other field verbatim; source path and SHA-256 inside)",
  novelty_context_check:
    "(engine projection: verdict, obligation, advisory, search-gap, reliability, and coverage fields verbatim; per-idea assessments limited to the selected idea; source path and SHA-256 inside)",
  source_manifest:
    "(engine projection: per-file path, byte length, and SHA-256 kept; per-file dependency records and per-part hash bindings omitted; source path and SHA-256 inside)",
  derivation_review:
    "(engine transport handoff: embedded reviewText JSON copy split per key - duplicate entries removed, the rest carried under apiAuthoredReviewFieldsNotInRecord; every structured field verbatim; source path and SHA-256 inside)",
  literature_survey:
    "(engine projection: referenceInventory omitted - the compiled BibTeX database and the citation plan in this call carry the citable set; every other field verbatim; source path and SHA-256 inside)",
  selected_literature_references:
    "(engine projection: rows cited by the manuscript, the compiled .bbl, or the citation plan complete; other rows as candidateNumber/bibtexKey/title/year; top-level fields verbatim; source path and SHA-256 inside)",
  program_data_preparation:
    "(engine pointer-replacement projection: dataBindingManifest and codeGenerationHandoff replaced by { sourcePath, sha256 } pointers to the byte-identical files registered in this call; planCoverageManifest and every other field verbatim; no key omitted; source path and SHA-256 inside)",
};

export const WORKFLOW_ATTACHMENT_LOCATOR_LABEL_SUFFIX =
  "(engine locator only: complete body not inlined; Artifact Store id and SHA-256 inside)";
export const WORKFLOW_ATTACHMENT_INDEX_LABEL_SUFFIX =
  "(engine id/locator index projection; no exact TeX; the complete record is not required by any current Data-Need input and stays addressable in Artifact Store; source path and SHA-256 inside)";
/**
 * Transport statement appended to every index body the policy emits. An `index` rule makes
 * the index the only attachment of its kind in the call (the complete record does not travel
 * beside it), so the body must say so explicitly instead of inheriting a projector sentence
 * written for the case where the complete record follows as its own attachment.
 */
export const WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY =
  "The complete record is not inlined in this call and no other attachment of this call carries it: the stage attachment policy attaches this index because no current input of this stage requires the complete record. The complete record stays byte-exact in Artifact Store at sourceArtifactPath (SHA-256 sourceArtifactSha256), is readable through artifact access, and remains the exact source authority. Nothing was summarized or rewritten.";

/**
 * The on-disk record an attachment stands in for: the entry's own path, or, for an entry the
 * stage policy transformed (registered with `path: undefined`), the record path the
 * transformation was built from. Persisted pointer maps and exclusion lists use this so the
 * disk copy of an authority map is unchanged by the transport form; it is never a registered
 * source path (a projection or locator must not pose as the record itself).
 */
export function resolveAttachmentRecordPath(entry: {
  path?: string | undefined;
  recordPath?: string | undefined;
}): string | undefined {
  return entry.path ?? entry.recordPath;
}

function buildProjectionForKind(
  artifactKind: WorkflowAttachmentArtifactKind,
  record: Record<string, unknown>,
  selectedIdeaId: string | undefined,
): WorkflowAttachmentProjectionResult | { fallbackReason: WorkflowAttachmentPolicyFallbackReason } {
  switch (artifactKind) {
    case "research_target_contract":
    case "claim_evidence_contract":
      return buildReceiptStrippedContractProjection(record);
    case "novelty_context_check":
      if (!compactWhitespace(selectedIdeaId ?? "")) {
        return { fallbackReason: "no_selected_idea" };
      }
      return buildNoveltyContextProjection(record, selectedIdeaId ?? "");
    case "source_manifest":
      return buildSourceManifestProjection(record);
    case "derivation_review":
      return buildReviewTextStrippedProjection(record);
    default:
      return { fallbackReason: "no_projection_for_kind" };
  }
}

function parseJsonRecordContent(content: string): Record<string, unknown> | undefined {
  try {
    return asJsonRecord(JSON.parse(content));
  } catch {
    return undefined;
  }
}

/**
 * Apply the stage policy to one attachment whose complete body the caller already read.
 * The result's `input` is the attachment to register. When the policy resolves `full`, or
 * when a projection/index/locator cannot be produced mechanically, the original input is
 * returned unchanged (`applied: false`), so the registered bytes equal the untouched path.
 */
export function applyStageAttachmentPolicy(options: {
  stageLabel: string;
  artifactKind: WorkflowAttachmentArtifactKind;
  policyVersion?: WorkflowAttachmentPolicyVersion | undefined;
  conditions?: WorkflowAttachmentPolicyConditions;
  input: WorkflowAttachmentPolicyArtifactInput;
  catalog?: ReadonlyArray<WorkflowAttachmentCatalogEntry>;
  selectedIdeaId?: string;
  /**
   * Index projector for `index` rules. Its `projectionAuthority` describes only what was
   * indexed (the policy appends WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY, and its
   * `schemaVersion` is kept as `indexProjectionSchemaVersion` under the policy header).
   */
  buildIndexProjection?: (record: Record<string, unknown>) => Record<string, unknown> | undefined;
}): WorkflowAttachmentPolicyApplication {
  const form = resolveStageAttachmentForm(options.stageLabel, options.artifactKind, {
    policyVersion: options.policyVersion,
    conditions: options.conditions,
  });
  const { input } = options;
  if (form === "full") {
    return { form, applied: false, input };
  }
  if (form === "omit") {
    return { form, applied: true };
  }
  if (!input.content) {
    return { form, applied: false, fallbackReason: "empty_content", input };
  }
  const sourceArtifactSha256 = sha256Text(input.content);
  const sourceArtifactPath = input.sourcePath ?? "";

  if (form === "locator") {
    const entry = resolveArtifactStoreLocatorEntry(options.catalog, sourceArtifactSha256, input.sourcePath);
    if (!entry) {
      return { form, applied: false, fallbackReason: "no_catalog_entry", input, sourceArtifactSha256 };
    }
    return {
      form,
      applied: true,
      sourceArtifactSha256,
      artifactStoreId: entry.id,
      input: {
        id: input.id,
        label: `${input.label} ${WORKFLOW_ATTACHMENT_LOCATOR_LABEL_SUFFIX}`,
        content: buildWorkflowAttachmentLocatorLine({
          artifactStoreId: entry.id,
          sourceArtifactPath,
          sourceArtifactSha256,
          charCount: input.content.length,
        }),
        sourcePath: undefined,
        required: input.required,
        mode: "metadata",
      },
    };
  }

  const record = parseJsonRecordContent(input.content);
  if (!record) {
    return { form, applied: false, fallbackReason: "not_a_json_record", input, sourceArtifactSha256 };
  }

  if (form === "index") {
    const indexed = options.buildIndexProjection?.(record);
    if (!indexed) {
      return { form, applied: false, fallbackReason: "no_index_projection", input, sourceArtifactSha256 };
    }
    // The policy header owns the transport facts: its schema version, the source path and
    // hash, and the statement that the complete record is not inlined in this call. The
    // projector's own header keys are folded under it (its schema version is kept as
    // `indexProjectionSchemaVersion`; its authority sentence describes only what was indexed
    // and precedes the transport statement), so an index body can never claim that the
    // complete record travels beside it.
    const {
      schemaVersion: indexProjectionSchemaVersion,
      projectionAuthority: indexProjectionAuthority,
      ...indexBody
    } = indexed;
    return {
      form,
      applied: true,
      sourceArtifactSha256,
      input: {
        id: input.id,
        label: `${input.label} ${WORKFLOW_ATTACHMENT_INDEX_LABEL_SUFFIX}`,
        content: JSON.stringify(
          {
            schemaVersion: WORKFLOW_ATTACHMENT_INDEX_SCHEMA_VERSION,
            sourceArtifactPath,
            sourceArtifactSha256,
            projectionAuthority: [
              typeof indexProjectionAuthority === "string" ? indexProjectionAuthority.trim() : "",
              WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY,
            ]
              .filter((sentence) => sentence.length > 0)
              .join(" "),
            ...(typeof indexProjectionSchemaVersion === "string" ? { indexProjectionSchemaVersion } : {}),
            ...indexBody,
          },
          null,
          2,
        ),
        sourcePath: undefined,
        required: input.required,
        mode: input.mode ?? "full",
      },
    };
  }

  const projection = buildProjectionForKind(options.artifactKind, record, options.selectedIdeaId);
  if ("fallbackReason" in projection) {
    return { form, applied: false, fallbackReason: projection.fallbackReason, input, sourceArtifactSha256 };
  }
  return {
    form,
    applied: true,
    sourceArtifactSha256,
    omittedKeys: projection.omittedKeys,
    input: buildProjectionAttachmentInput(options.artifactKind, input, projection, sourceArtifactSha256),
  };
}

/**
 * Register a computed projection as a prompt attachment in the policy's projection form:
 * the policy header (schema version, source path and SHA-256 of the complete record, the
 * projector's authority sentence, the omitted top-level keys) followed by the projected
 * body, with `sourcePath: undefined` so the projection never poses as the record itself.
 * Shared by the policy table and by the unconditional transport handoffs (the literature
 * set of the manuscript-facing calls) that do not go through the table.
 */
export function buildProjectionAttachmentInput(
  artifactKind: WorkflowAttachmentArtifactKind,
  input: WorkflowAttachmentPolicyArtifactInput,
  projection: WorkflowAttachmentProjectionResult,
  sourceArtifactSha256: string = sha256Text(input.content),
): WorkflowAttachmentPolicyArtifactInput {
  return {
    id: input.id,
    label: `${input.label} ${PROJECTION_LABEL_SUFFIX[artifactKind] ?? "(engine projection; source path and SHA-256 inside)"}`,
    content: JSON.stringify(
      {
        schemaVersion: WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION,
        sourceArtifactPath: input.sourcePath ?? "",
        sourceArtifactSha256,
        projectionAuthority: projection.projectionAuthority,
        omittedTopLevelKeys: projection.omittedKeys,
        ...projection.body,
      },
      null,
      2,
    ),
    sourcePath: undefined,
    required: input.required,
    mode: input.mode ?? "full",
  };
}

/**
 * Audit helper (used by the omitted-key registry test): every leaf path present in
 * `original` but absent from `projected` is returned with array indexes normalized to `[]`.
 * A path is "absent" when the key is missing at that level; a present key with a changed
 * value is reported under `changedPaths` so a projection can never rewrite content silently.
 */
export function diffProjectionPaths(
  original: unknown,
  projected: unknown,
): { omittedPaths: string[]; changedPaths: string[] } {
  const omittedPaths = new Set<string>();
  const changedPaths = new Set<string>();
  const walk = (left: unknown, right: unknown, pathLabel: string): void => {
    const leftRecord = asJsonRecord(left);
    const rightRecord = asJsonRecord(right);
    if (leftRecord) {
      if (!rightRecord) {
        changedPaths.add(pathLabel || "<root>");
        return;
      }
      for (const [key, value] of Object.entries(leftRecord)) {
        const childPath = pathLabel ? `${pathLabel}.${key}` : key;
        if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) {
          omittedPaths.add(childPath);
          continue;
        }
        walk(value, rightRecord[key], childPath);
      }
      return;
    }
    if (Array.isArray(left)) {
      if (!Array.isArray(right) || right.length !== left.length) {
        changedPaths.add(pathLabel || "<root>");
        return;
      }
      left.forEach((entry, index) => walk(entry, right[index], `${pathLabel}[]`));
      return;
    }
    if (JSON.stringify(left) !== JSON.stringify(right)) {
      changedPaths.add(pathLabel || "<root>");
    }
  };
  walk(original, projected, "");
  return { omittedPaths: [...omittedPaths].sort(), changedPaths: [...changedPaths].sort() };
}

// ---------------------------------------------------------------------------------------
// Head window: bounded transport of an oversized plain-text attachment
// ---------------------------------------------------------------------------------------
//
// A plain-text attachment (a decoded source bundle, an acquired full text, a long log) that
// exceeds the cap is inlined as its leading and trailing characters around an omission
// marker line, plus a one-line header that names the Artifact Store entry holding the
// complete body. The window is positional: nothing is selected, summarized, or rewritten,
// and the complete bytes stay readable through artifact access (list/search/read). A JSON
// record is never windowed (a cut record would be a different document), the cap applies
// only to `full`-mode text bodies, and the decision is direct-first: a bundle whose bodies
// fit the inline budget windows nothing (selectAttachmentHeadWindowShas).

export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION = "autophysicist-stage-attachment-head-window-v1";
/** Default cap (characters) above which a plain-text attachment travels as a head window. */
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS = 24_000;
/** Operator override: a non-negative integer; 0 disables head windows (complete bodies). */
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS_ENV = "AP_ATTACHMENT_HEAD_WINDOW_CHARS";
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_LABEL_SUFFIX =
  "(engine head window: only the leading and trailing characters of this oversized text attachment are inlined, separated by an [[AP_HEAD_WINDOW_OMITTED chars=N]] line; complete body not inlined; Artifact Store id, source path, SHA-256, and char counts inside)";

export function resolveAttachmentHeadWindowChars(
  rawValue: string | undefined = process.env[WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS_ENV],
): number {
  const trimmed = (rawValue ?? "").trim();
  if (!trimmed) return WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS;
  return Math.floor(parsed);
}

export type WorkflowAttachmentHeadWindowSkipReason =
  | "cap_disabled"
  | "empty_content"
  | "below_cap"
  | "not_full_mode"
  | "exempt_extension"
  | "json_record";

/**
 * Structured, tabular, bibliographic, and source-code files are never windowed: a cut
 * record, table, citation database, or module would be a different document, and their
 * consumers bind to exact rows, keys, or code. Only prose/text bodies are windowed.
 */
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_EXEMPT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".json", ".jsonl", ".csv", ".tsv", ".bib", ".bbl", ".py", ".ipynb", ".yaml", ".yml", ".toml", ".xml", ".sh", ".ps1",
  // API-authored whole documents (a manuscript or rendered report under review) are read
  // as documents, never as windows; the TeX variants are kept symmetric.
  ".tex", ".ltx", ".latex", ".md",
]);

function attachmentPathExtension(sourcePath: string | undefined): string {
  const normalized = (sourcePath ?? "").replace(/\\/g, "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

/**
 * Mechanical eligibility: only a non-empty `full`-mode body longer than the cap, whose
 * source path is not an exempt structured/tabular/code format and which is not a JSON
 * document (object or array), is windowed.
 */
export function resolveAttachmentHeadWindowEligibility(
  input: { content: string; mode?: WorkflowAttachmentPolicyMode | undefined; sourcePath?: string | undefined },
  capChars: number,
): { eligible: boolean; reason?: WorkflowAttachmentHeadWindowSkipReason } {
  if (!Number.isFinite(capChars) || capChars <= 0) return { eligible: false, reason: "cap_disabled" };
  if (!input.content) return { eligible: false, reason: "empty_content" };
  if (input.content.length <= capChars) return { eligible: false, reason: "below_cap" };
  if (input.mode && input.mode !== "full") return { eligible: false, reason: "not_full_mode" };
  if (WORKFLOW_ATTACHMENT_HEAD_WINDOW_EXEMPT_EXTENSIONS.has(attachmentPathExtension(input.sourcePath))) {
    return { eligible: false, reason: "exempt_extension" };
  }
  const head = input.content.trimStart();
  if (head.startsWith("{") || head.startsWith("[")) {
    try {
      JSON.parse(input.content);
      return { eligible: false, reason: "json_record" };
    } catch {
      // Not a JSON document: a text body that merely begins with a bracket is windowed.
    }
  }
  return { eligible: true };
}

export interface WorkflowAttachmentHeadWindowRecord {
  schemaVersion: typeof WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION;
  headWindowAuthority: string;
  artifactStoreId: string;
  sourceArtifactPath: string;
  sourceArtifactSha256: string;
  charCount: number;
  /** Characters inlined in total (leading + trailing). */
  inlinedCharCount: number;
  headCharCount: number;
  tailCharCount: number;
  omittedCharCount: number;
}

/** Marker line that stands in for the omitted middle of a windowed body. */
export function buildWorkflowAttachmentHeadWindowOmissionLine(omittedCharCount: number): string {
  return `[[AP_HEAD_WINDOW_OMITTED chars=${omittedCharCount}]]`;
}

/** One-line head-window header. Parsed back mechanically by parseWorkflowAttachmentHeadWindowLine. */
export function buildWorkflowAttachmentHeadWindowLine(options: {
  artifactStoreId: string;
  sourceArtifactPath: string;
  sourceArtifactSha256: string;
  charCount: number;
  headCharCount: number;
  tailCharCount: number;
}): string {
  const omittedCharCount = Math.max(0, options.charCount - options.headCharCount - options.tailCharCount);
  const record: WorkflowAttachmentHeadWindowRecord = {
    schemaVersion: WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION,
    headWindowAuthority:
      `Engine head window: of the ${options.charCount} characters of this attachment only the first ${options.headCharCount} and the last ${options.tailCharCount} follow this line, separated by the omission marker line ${buildWorkflowAttachmentHeadWindowOmissionLine(omittedCharCount)}; nothing was selected, summarized, or rewritten. The complete body is byte-identical to Artifact Store entry ${options.artifactStoreId} (SHA-256 ${options.sourceArtifactSha256}) and readable through artifact access (list, deterministic text search, exact line/char-range reads).`,
    artifactStoreId: options.artifactStoreId,
    sourceArtifactPath: options.sourceArtifactPath,
    sourceArtifactSha256: options.sourceArtifactSha256,
    charCount: options.charCount,
    inlinedCharCount: options.headCharCount + options.tailCharCount,
    headCharCount: options.headCharCount,
    tailCharCount: options.tailCharCount,
    omittedCharCount,
  };
  return JSON.stringify(record);
}

export function parseWorkflowAttachmentHeadWindowLine(
  content: string,
): WorkflowAttachmentHeadWindowRecord | undefined {
  const firstLine = content.split(/\r?\n/, 1)[0] ?? "";
  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = asJsonRecord(JSON.parse(firstLine));
  } catch {
    return undefined;
  }
  if (
    !parsed ||
    parsed.schemaVersion !== WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION ||
    typeof parsed.artifactStoreId !== "string" ||
    !parsed.artifactStoreId.trim() ||
    typeof parsed.sourceArtifactSha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(parsed.sourceArtifactSha256)
  ) {
    return undefined;
  }
  return {
    schemaVersion: WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION,
    headWindowAuthority: String(parsed.headWindowAuthority ?? ""),
    artifactStoreId: parsed.artifactStoreId,
    sourceArtifactPath: String(parsed.sourceArtifactPath ?? ""),
    sourceArtifactSha256: parsed.sourceArtifactSha256.toLowerCase(),
    charCount: typeof parsed.charCount === "number" ? parsed.charCount : 0,
    inlinedCharCount: typeof parsed.inlinedCharCount === "number" ? parsed.inlinedCharCount : 0,
    headCharCount: typeof parsed.headCharCount === "number" ? parsed.headCharCount : 0,
    tailCharCount: typeof parsed.tailCharCount === "number" ? parsed.tailCharCount : 0,
    omittedCharCount: typeof parsed.omittedCharCount === "number" ? parsed.omittedCharCount : 0,
  };
}

export function isWorkflowAttachmentHeadWindowLabel(label: string | undefined): boolean {
  return typeof label === "string" && label.includes(WORKFLOW_ATTACHMENT_HEAD_WINDOW_LABEL_SUFFIX);
}

/** Leading `capChars` characters without splitting a surrogate pair. */
export function sliceAttachmentHeadWindow(content: string, capChars: number): string {
  const cap = Math.max(0, Math.floor(capChars));
  if (content.length <= cap) return content;
  let end = cap;
  const code = content.charCodeAt(end - 1);
  if (end > 0 && code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return content.slice(0, end);
}

/** Trailing `capChars` characters without splitting a surrogate pair. */
export function sliceAttachmentTailWindow(content: string, capChars: number): string {
  const cap = Math.max(0, Math.floor(capChars));
  if (content.length <= cap) return content;
  let start = content.length - cap;
  const code = content.charCodeAt(start);
  if (start < content.length && code >= 0xdc00 && code <= 0xdfff) {
    start += 1;
  }
  return content.slice(start);
}

/** Split of the cap between the leading and trailing parts of a windowed body. */
export function resolveAttachmentHeadWindowSplit(capChars: number): { headChars: number; tailChars: number } {
  const cap = Math.max(0, Math.floor(capChars));
  const headChars = Math.ceil((cap * 2) / 3);
  return { headChars, tailChars: cap - headChars };
}

/**
 * Project one eligible attachment to its head window: the leading two thirds of the cap,
 * an omission marker line, and the trailing third (a log's failure or a text's closing
 * section is as positional as its opening). The caller has already registered (or
 * resolved) the complete body as `artifactStoreId`; the projected entry carries no
 * sourcePath (it never poses as the record itself), keeps the caller's `required`
 * obligation, and is annotated `metadata` because the body is not the complete artifact.
 */
export function applyWorkflowAttachmentHeadWindow(options: {
  input: WorkflowAttachmentPolicyArtifactInput;
  capChars: number;
  artifactStoreId: string;
  sourceArtifactSha256?: string;
}): WorkflowAttachmentPolicyArtifactInput {
  const { input } = options;
  const sourceArtifactSha256 = options.sourceArtifactSha256 ?? sha256Text(input.content);
  const { headChars, tailChars } = resolveAttachmentHeadWindowSplit(options.capChars);
  const head = sliceAttachmentHeadWindow(input.content, headChars);
  const tail = tailChars > 0 ? sliceAttachmentTailWindow(input.content, tailChars) : "";
  const omittedCharCount = Math.max(0, input.content.length - head.length - tail.length);
  const header = buildWorkflowAttachmentHeadWindowLine({
    artifactStoreId: options.artifactStoreId,
    sourceArtifactPath: input.sourcePath ?? "",
    sourceArtifactSha256,
    charCount: input.content.length,
    headCharCount: head.length,
    tailCharCount: tail.length,
  });
  return {
    id: input.id,
    label: `${input.label} ${WORKFLOW_ATTACHMENT_HEAD_WINDOW_LABEL_SUFFIX}`,
    content: `${header}\n${head}\n${buildWorkflowAttachmentHeadWindowOmissionLine(omittedCharCount)}\n${tail}`,
    sourcePath: undefined,
    required: input.required,
    mode: "metadata",
  };
}

/**
 * Fraction of the model input budget that one attachment bundle may occupy inline before
 * its oversized text bodies are windowed (the prompt skeleton and sibling bundles share
 * the rest). Direct-first: a bundle under this share travels complete.
 */
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION = 0.5;
/** Operator override of the inline budget in characters (a positive integer). */
export const WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS_ENV = "AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS";
/** Characters per token used to translate a token budget into an inline character budget. */
export const WORKFLOW_ATTACHMENT_CHARS_PER_TOKEN_ESTIMATE = 3.5;

export function resolveAttachmentInlineBudgetChars(
  inputBudgetTokens: number,
  rawOverride: string | undefined = process.env[WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS_ENV],
): number {
  const trimmed = (rawOverride ?? "").trim();
  if (trimmed) {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  const tokens = Number.isFinite(inputBudgetTokens) && inputBudgetTokens > 0 ? inputBudgetTokens : 0;
  return Math.floor(tokens * WORKFLOW_ATTACHMENT_CHARS_PER_TOKEN_ESTIMATE * WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION);
}

export interface WorkflowAttachmentHeadWindowCandidate {
  sha256: string;
  charCount: number;
  eligible: boolean;
}

/**
 * Budget-aware selection. Nothing is windowed while the bundle's distinct bodies fit the
 * inline budget; otherwise the largest eligible bodies are windowed one at a time until the
 * bundle fits or no eligible body remains. Byte-identical twins are decided together (a
 * twin that must stay complete keeps its duplicates complete too), so pack dedupe still
 * folds them. Returns the SHA-256 set to window.
 */
export function selectAttachmentHeadWindowShas(
  candidates: ReadonlyArray<WorkflowAttachmentHeadWindowCandidate>,
  options: { inlineBudgetChars: number; capChars: number },
): Set<string> {
  const bySha = new Map<string, { charCount: number; eligible: boolean }>();
  for (const candidate of candidates) {
    const previous = bySha.get(candidate.sha256);
    if (previous) {
      previous.eligible = previous.eligible && candidate.eligible;
    } else {
      bySha.set(candidate.sha256, { charCount: candidate.charCount, eligible: candidate.eligible });
    }
  }
  const selected = new Set<string>();
  let total = 0;
  for (const entry of bySha.values()) total += entry.charCount;
  const budget = Number.isFinite(options.inlineBudgetChars) ? options.inlineBudgetChars : 0;
  if (budget <= 0 || total <= budget) return selected;
  const cap = Math.max(0, Math.floor(options.capChars));
  const eligible = [...bySha.entries()]
    .filter(([, entry]) => entry.eligible && entry.charCount > cap)
    .sort((left, right) => right[1].charCount - left[1].charCount);
  for (const [sha256, entry] of eligible) {
    if (total <= budget) break;
    selected.add(sha256);
    total -= entry.charCount - cap;
  }
  return selected;
}
