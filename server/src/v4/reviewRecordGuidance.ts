import type { V4Artifact, V4ProviderRequest } from "./types.js";
import { researchRecord as rec, researchRows as rows } from "./scientificScope.js";

/** Request-only directories; never answer fields, scientific evaluations or trust upgrades. */
export const REVIEW_RECORD_STAGES = Object.freeze([
  "derivation_review", "computation_review", "evidence_synthesis", "manuscript_draft",
  "manuscript_review", "journal_fit_review", "final_report",
]);
const MAX_SOURCES = 24, MAX_AUTHORITIES = 16, MAX_STATE_ROWS = 64;
const MAX_DIRECTORY_SCALAR_BYTES = 128;
const STATE_KINDS = new Set([
  "research_contract_bundle", "data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
  "derivation_review", "calculation_need_check", "computation_review", "evidence_synthesis", "manuscript_review", "journal_fit_review",
]);
type GuidanceInput = Pick<V4ProviderRequest, "sessionId" | "attemptId" | "stageId" | "kind" | "modelId" | "inputFingerprint">
  & { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] };
function scalar(value: unknown, contentPointer: string): string | boolean | null | Record<string, unknown> {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return null;
  const utf8Bytes = Buffer.byteLength(value);
  return utf8Bytes <= MAX_DIRECTORY_SCALAR_BYTES ? value : { omitted: true, contentPointer, utf8Bytes };
}

function stateRows(artifact: V4Artifact): Record<string, unknown>[] {
  const content = artifact.content, result: Record<string, unknown>[] = [];
  const add = (pointer: string, value: Record<string, unknown>, keys: string[]) => {
    const entries = keys.filter(key => typeof value[key] === "string" || typeof value[key] === "boolean")
      .map(key => [key, scalar(value[key], `${pointer}/${key}`)]);
    if (entries.length) result.push({ pointer, ...Object.fromEntries(entries) });
  };
  add("", content, ["status", "contributionStatus", "candidateAssessment", "submissionAuthorized"]);
  for (const key of ["acquisitions", "validations", "scopeChanges", "claimAssessments", "dependencyAssessments", "obligationAssessments"])
    rows(content[key]).forEach((row, index) => add(`/${key}/${index}`, row,
      ["dataNeedId", "claimId", "dependencyId", "obligationId", "id", "kind", "status"]));
  if (artifact.kind === "research_contract_bundle")
    rows(rec(content.claimEvidenceContract).dependencies).forEach((row, index) =>
      add(`/claimEvidenceContract/dependencies/${index}`, row, ["id", "kind", "status"]));
  return result;
}

/** Input membership is the actual selected manifest, not the session's entire artifact collection. */
export function reviewRecordGuidance(input: GuidanceInput): Record<string, unknown> | null {
  if (!REVIEW_RECORD_STAGES.includes(input.stageId)) return null;
  const reads = new Set(input.readArtifactIds), counts = new Map<string, number>();
  for (const artifact of input.artifacts) counts.set(artifact.id, (counts.get(artifact.id) ?? 0) + 1);
  const supplied = input.artifacts.filter(artifact => reads.has(artifact.id) && counts.get(artifact.id) === 1);
  const external = supplied.filter(artifact => artifact.kind === "external_evidence"
    && ["engine_observed", "operator_supplied"].includes(String(artifact.content.admission)));
  const sources = external.filter(artifact => {
    const record = rec(artifact.content.record);
    // Mechanical record categories only, never inferred scientific relevance or source quality.
    return record.category !== "supporting_document" && record.accessLevel !== "supporting_material"
      && (["literature_document", "literature_search", "dataset"].includes(String(record.category))
        || ["metadata", "abstract", "full_text", "numeric_payload"].includes(String(record.accessLevel)));
  });
  const authorities = supplied.filter(artifact => STATE_KINDS.has(artifact.kind));
  let remaining = MAX_STATE_ROWS, omittedStates = 0;
  const recordedStates = authorities.slice(0, MAX_AUTHORITIES).map(artifact => {
    const all = stateRows(artifact), values = all.slice(0, remaining);
    remaining -= values.length; omittedStates += all.length - values.length;
    return { artifactId: artifact.id, sha256: artifact.sha256, kind: artifact.kind, values };
  });
  return {
    version: "v4-review-record-guide-v1", instructionOnlyNotAnswerFields: true,
    requestBinding: { sessionId: input.sessionId, attemptId: input.attemptId, stageId: input.stageId,
      callKind: input.kind, modelId: input.modelId, inputFingerprint: input.inputFingerprint },
    bindingMeaning: "These are the current engine request identities, not evidence of a fresh model context, an independent reviewer, performed reading or numerical re-evaluation. callKind names the engine's request category; callKind=author is not evidence of a continuing author conversation.",
    provenance: {
      columns: ["artifactId", "sha256", "recordedAuthor", "content.admission", "record.accessLevel", "record.acquisition", "record.liveRetrievalByApplication", "record.readingStatus"],
      rows: sources.slice(0, MAX_SOURCES).map(artifact => {
        const record = rec(artifact.content.record);
        return [artifact.id, artifact.sha256, artifact.author, artifact.content.admission,
          scalar(record.accessLevel, "/record/accessLevel"), scalar(record.acquisition, "/record/acquisition"),
          scalar(record.liveRetrievalByApplication, "/record/liveRetrievalByApplication"), scalar(record.readingStatus, "/record/readingStatus")];
      }),
      rule: "Literal recorded fields only; null means no scalar value projected. This directory lists declared documents, searches and datasets; operational/non-source records remain in the complete inputs. Admission is not acquisition or reading. Operator-supplied originals remain operator supplied even when complete; engine-observed receipts or descriptors do not by themselves certify live download, complete reading or scientific support. Consult each complete supplied record for nested acquisition facts and limitations.",
      omittedDirectoryRows: Math.max(0, sources.length - MAX_SOURCES),
      unlistedOperationalOrNonSourceRecords: external.length - sources.length,
    },
    recordedStates,
    stateRule: "Values are copied from the named supplied artifact at content-relative pointers, not recomputed current scope or a new verdict. Compare the complete Data Intake, contract, append-only scope events and reviews before reusing prose such as missing data or withdrawn claims. Preserve conflicts and adverse findings; these excerpts cannot replace their reasons, checks or evidence.",
    omittedDirectoryRows: { authorities: Math.max(0, authorities.length - MAX_AUTHORITIES), stateRows: omittedStates },
    coverage: "Only unique currently supplied IDs, in input order without scientific ranking. Directory limits omit rows, never scientific inputs; consult the complete supplied authorities and their declared representations. A scalar over 128 UTF-8 bytes has an omitted marker and content-relative pointer, not a replacement value; its original remains complete. Unlisted or ambiguous material is not established absent or read. No source text or omitted artifact identity is added by this guide.",
  };
}
