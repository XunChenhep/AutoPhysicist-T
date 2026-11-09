import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "./dataDerivationAssessmentPolicy.js";
import { validateForkedCheckpointSources, forkedCheckpointOrigin } from "./forkedCheckpoint.js";
import { hasForwardRuntimePolicy } from "./forwardRuntimePolicy.js";
import type { V4Artifact, V4Session } from "./types.js";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(record) : [];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (record(value)) return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export const dataPresentationContentHash = (value: unknown) => sha(canonical(value));
/** Only native stages sharing the exact assessment/attempt/directory protocol.
 * A failed stage still needs the recorded adverse-decision binding below. */
export const DATA_PRESENTATION_STAGES = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
  "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"] as const;
export interface DataPresentationContext {
  schemaVersion: "v4-data-reader-context-v1";
  stageId: string;
  artifactId: string;
  authoritySha256: string;
  bindingSha256: string;
  attemptId: string;
  directorySha256: string;
  rawResponse: string;
  rawResponseSha256: string;
  inheritedFrom?: { sessionId: string; revision: number; snapshotSha256: string; forkOriginSha256: string };
  inheritanceChain?: Array<NonNullable<DataPresentationContext["inheritedFrom"]>>;
  adverseDecision?: { stageStatus: "failed"; kind: "evidence_insufficient" | "invalid_premise"; decisionAttemptId: string; diagnosticArtifactId: string; diagnosticSha256: string };
  artifactAliases: Array<{ ref: string; artifactId: string; sha256: string; kind: string }>;
  identityAliases: Array<{ ref: string; field: string; value: string; artifactId?: string }>;
  warning: string;
}

/** Parse only exact JSON (or its exact fenced carrier). If it is not readable,
 * the renderer retains the complete raw string instead of repairing an answer. */
export function dataPresentationAuthorResponse(context: Pick<DataPresentationContext, "rawResponse">): Row | undefined {
  try {
    const raw = context.rawResponse.trim(), fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw);
    const parsed: unknown = JSON.parse(fence ? fence[1] : raw);
    if (!record(parsed)) return;
    return Object.keys(parsed).length === 1 && record(parsed.patch) ? parsed.patch : parsed;
  } catch { return; }
}

export function dataReaderContextMatchesArtifact(value: unknown, context: DataPresentationContext): boolean {
  if (!record(value) || !record(value.dataDerivationAssessment)) return false;
  const audit = value.dataDerivationAssessment;
  return DATA_PRESENTATION_STAGES.includes(context.stageId as typeof DATA_PRESENTATION_STAGES[number])
    && context.schemaVersion === "v4-data-reader-context-v1" && dataPresentationContentHash(value) === context.authoritySha256
    && sha(context.rawResponse) === context.rawResponseSha256 && audit.rawResponseSha256 === context.rawResponseSha256
    && audit.directorySha256 === context.directorySha256;
}

/** Display-only snapshot of the accepted attempt's frozen directory. No later
 * inventory, full-text availability or prior author's reading is imported. */
export function dataPresentationContext(session: V4Session, artifact: V4Artifact, source?: V4Session | readonly V4Session[] | null): DataPresentationContext | undefined {
  if (!DATA_PRESENTATION_STAGES.includes(artifact.stageId as typeof DATA_PRESENTATION_STAGES[number])
    || !record(artifact.content.dataDerivationAssessment)
    || artifact.content.dataDerivationAssessment.schemaVersion !== "v4-data-derivation-assessment-v1"
    || !isDeepStrictEqual(session.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)) return;
  const audit = artifact.content.dataDerivationAssessment;
  const same = session.artifacts.filter(item => item.id === artifact.id);
  if (same.length !== 1 || !isDeepStrictEqual(same[0], artifact) || artifact.sha256 !== dataPresentationContentHash(artifact.content)
    || !["accepted", "failed"].includes(session.stages[artifact.stageId]?.status) || !session.stages[artifact.stageId].acceptedArtifactIds.includes(artifact.id)
    || !isDeepStrictEqual(audit.policy, DATA_DERIVATION_ASSESSMENT_BINDING))
    throw new Error("Data presentation requires the exact unique accepted artifact and its native policy.");
  const science = Object.fromEntries(Object.entries(artifact.content).filter(([key]) => key !== "dataDerivationAssessment"));
  if (sha(JSON.stringify(science)) !== audit.mappedContentSha256) throw new Error("Data presentation accepted mapping hash mismatch.");
  let responseSession = session;
  let inheritedFrom: DataPresentationContext["inheritedFrom"];
  const inheritanceChain: NonNullable<DataPresentationContext["inheritanceChain"]> = [];
  if (session.forkedFrom?.inheritedArtifacts.some(item => item.id === artifact.id)) {
    const sources: readonly V4Session[] = !source ? [] : Array.isArray(source) ? source : [source as V4Session];
    try { validateForkedCheckpointSources(session, sources); }
    catch (error) { throw new Error(`Data presentation inherited source provenance mismatch: ${error instanceof Error ? error.message : "unavailable"}`, { cause: error }); }
    for (const original of sources) {
      const lineage = responseSession.forkedFrom;
      if (!lineage?.inheritedArtifacts.some(item => item.id === artifact.id)) break;
      const origin = forkedCheckpointOrigin(responseSession)!;
      if (original.stages[artifact.stageId]?.status !== "accepted" || !original.stages[artifact.stageId].acceptedArtifactIds.includes(artifact.id)
        || !isDeepStrictEqual(original.dataDerivationAssessmentPolicy, audit.policy))
        throw new Error("Data presentation inherited source acceptance or policy mismatch.");
      inheritanceChain.push({ sessionId: original.id, revision: original.revision, snapshotSha256: lineage.sourceSnapshotSha256, forkOriginSha256: origin.sha256 });
      responseSession = original;
    }
    inheritedFrom = inheritanceChain[0];
  }
  const attempts = responseSession.attempts.filter(item => item.stageId === artifact.stageId && item.status === "accepted"
    && item.responseSha256 === audit.rawResponseSha256 && item.preparedInput?.responseTemplate.directorySha256 === audit.directorySha256);
  const attempt = attempts[0], template = attempt?.preparedInput?.responseTemplate, directory = template?.directory;
  if (attempts.length !== 1 || typeof attempt.response !== "string" || sha(attempt.response) !== audit.rawResponseSha256
    || template?.templateKind !== "data_derivation_assessment_slots_v1" || !isDeepStrictEqual(template.dataDerivationAssessmentPolicy, audit.policy)
    || !record(directory) || sha(JSON.stringify(directory)) !== audit.directorySha256 || !Array.isArray(directory.artifacts))
    throw new Error("Data presentation original response or frozen directory binding mismatch.");
  const artifactAliases = rows(directory.artifacts).map(item => ({ ref: String(item.ref), artifactId: String(item.artifactId), sha256: String(item.sha256), kind: String(item.kind) }));
  const supplied = attempt.preparedInput!.readArtifactIds;
  const suppliedArtifact = (item: DataPresentationContext["artifactAliases"][number]) => {
    const matches = session.artifacts.filter(known => known.id === item.artifactId && known.kind === item.kind && known.sha256 === item.sha256
      && dataPresentationContentHash(known.content) === item.sha256);
    if (matches.length === 1) return true;
    // A prior creation record is retained inside the validated source chain, not installed as this fork's origin.
    const originalOrigin = inheritanceChain.length ? forkedCheckpointOrigin(responseSession) : undefined;
    return matches.length === 0 && originalOrigin?.id === item.artifactId && originalOrigin.kind === item.kind && originalOrigin.sha256 === item.sha256;
  };
  if (artifactAliases.length !== directory.artifacts.length || new Set(artifactAliases.map(item => item.ref)).size !== artifactAliases.length
    || new Set(supplied).size !== supplied.length || new Set(artifactAliases.map(item => item.artifactId)).size !== supplied.length
    || artifactAliases.some(item => !/^A[1-9]\d*$/.test(item.ref) || !supplied.includes(item.artifactId) || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !suppliedArtifact(item)))
    throw new Error("Data presentation supplied artifact directory is ambiguous or changed.");
  let adverseDecision: DataPresentationContext["adverseDecision"];
  if (session.stages[artifact.stageId].status === "failed") {
    const issues = session.forwardCompletion?.issues ?? [], matches = issues.filter(item => item.stageId === artifact.stageId && item.decisionAttemptId === attempt.id);
    const issue = matches[0], author = dataPresentationAuthorResponse({ rawResponse: attempt.response });
    const diagnostics = session.artifacts.filter(item => item.stageId === artifact.stageId && item.kind === "workflow_downgrade"
      && item.content.decisionAttemptId === attempt.id), diagnostic = diagnostics[0];
    if (!hasForwardRuntimePolicy(session) || matches.length !== 1 || !issue || !["evidence_insufficient", "invalid_premise"].includes(issue.kind)
      || issue.reason !== session.stages[artifact.stageId].reason || author?.action !== `close_${issue.kind}` || author.reason !== issue.reason
      || diagnostics.length !== 1 || diagnostic.id !== `${artifact.stageId}:workflow_downgrade:${issues.indexOf(issue) + 1}`
      || diagnostic.author !== "local_mechanical" || diagnostic.sha256 !== dataPresentationContentHash(diagnostic.content)
      || diagnostic.content.schemaVersion !== "v4-forward-downgrade-record-v1" || diagnostic.content.stageId !== artifact.stageId
      || diagnostic.content.kind !== issue.kind || diagnostic.content.reason !== issue.reason || diagnostic.content.scientificAcceptance !== false
      || diagnostic.content.authoredResponse !== attempt.response || diagnostic.content.responseSha256 !== audit.rawResponseSha256)
      throw new Error("Data presentation failed stage lacks an exact accepted adverse decision and downgrade binding.");
    adverseDecision = { stageStatus: "failed", kind: issue.kind as "evidence_insufficient" | "invalid_premise", decisionAttemptId: attempt.id,
      diagnosticArtifactId: diagnostic.id, diagnosticSha256: diagnostic.sha256 };
  }
  const identityAliases: DataPresentationContext["identityAliases"] = [];
  const scientific = record(directory.scientific) ? directory.scientific : {}, data = record(directory.data) ? directory.data : {};
  for (const [list, field] of [["sourceEntries", "sourceEntryId"], ["dataNeeds", "dataNeedId"], ["obligations", "obligationId"],
    ["claims", "claimId"], ["dependencies", "dependencyId"], ["planSteps", "planStepId"]]) for (const row of rows(scientific[list]))
    if (typeof row.ref === "string" && typeof row[field] === "string") identityAliases.push({ ref: row.ref, field, value: row[field], ...(typeof row.artifactId === "string" ? { artifactId: row.artifactId } : {}) });
  for (const [list, field] of [["sourceRows", "sourceIdentity"], ["selectorRows", "selector"]]) for (const row of rows(data[list]))
    if (typeof row.ref === "string" && typeof row[field] === "string" && typeof row.artifactId === "string")
      identityAliases.push({ ref: row.ref, field, value: row[field], artifactId: row.artifactId });
  const output: DataPresentationContext = { schemaVersion: "v4-data-reader-context-v1", stageId: artifact.stageId, artifactId: artifact.id,
    authoritySha256: artifact.sha256, bindingSha256: "", attemptId: attempt.id, directorySha256: String(audit.directorySha256),
    rawResponse: attempt.response, rawResponseSha256: String(audit.rawResponseSha256), artifactAliases, identityAliases,
    ...(inheritedFrom ? { inheritedFrom } : {}),
    ...(inheritanceChain.length > 1 ? { inheritanceChain } : {}),
    ...(adverseDecision ? { adverseDecision } : {}),
    warning: "Display-only binding to this accepted attempt and its original supplied representations. Availability, supplied access, author-declared reading and scientific usability are separate facts. Inventory availability does not establish reading; metadata or descriptor reading does not establish reading the underlying full text."
      + (inheritedFrom ? ` Inherited unchanged from ${inheritedFrom.sessionId}, revision ${inheritedFrom.revision}, source snapshot ${inheritedFrom.snapshotSha256}. This is the original author's response, not a new response or reading in this fork.` : "")
      + (inheritanceChain.length > 1 ? ` Resolved through ${inheritanceChain.length} exact frozen source snapshots to original response session ${responseSession.id}. Nested origin records are provenance only.` : "")
      + (adverseDecision ? ` Recorded adverse stage conclusion: ${adverseDecision.kind}. The original response was accepted as a negative assessment; this stage remains failed. Presentation does not establish a stage pass or change the scientific outcome.` : "") };
  output.bindingSha256 = dataPresentationContentHash({ sessionId: session.id, output });
  return output;
}
