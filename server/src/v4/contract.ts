import { createHash } from "node:crypto";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import type { V4Artifact, V4BudgetLimits, V4ManualProviderConfig, V4ProviderRequest, V4Session, V4StageResult, V4Subject } from "./types.js";
import { MANUAL_RESEARCH_PROTOCOL_ID, MANUAL_RESEARCH_RESPONSE_BYTES } from "./manualResearchPolicy.js";
import { researchAllowedContentKeys, researchStageSchema, RESEARCH_IDEA_CANDIDATE_KEYS } from "./scientificSchemas.js";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_RESPONSE_BYTES, fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { hasSourceAssessmentPolicy, sourceAssessmentReferenceView } from "./sourceAssessmentPolicy.js";
import { hasIdeaAssessmentPolicy, IDEA_ASSESSMENT_POLICY } from "./ideaAssessmentPolicy.js";

export function manualProviderHash(value: V4ManualProviderConfig): string {
  return createHash("sha256").update(JSON.stringify({ modelId: value.modelId, contextTokens: value.contextTokens,
    maxOutputTokens: value.maxOutputTokens, safetyTokens: value.safetyTokens }), "utf8").digest("hex");
}

export function validManualProvider(value: unknown): value is V4ManualProviderConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as V4ManualProviderConfig;
  return Object.keys(item).length === 4 && Object.keys(item).every(key => ["modelId", "contextTokens", "maxOutputTokens", "safetyTokens"].includes(key))
    && typeof item.modelId === "string" && item.modelId.trim() === item.modelId && item.modelId.length > 0 && item.modelId.length <= 160
    && [item.contextTokens, item.maxOutputTokens, item.safetyTokens].every(number => Number.isSafeInteger(number) && number >= 0)
    && item.contextTokens > 0 && item.maxOutputTokens > 0
    && Number.isSafeInteger(item.maxOutputTokens + item.safetyTokens) && item.maxOutputTokens + item.safetyTokens < item.contextTokens;
}

/** Existing snapshots remain unchanged on read; only an explicit, journaled adoption changes future requests. */
export function effectiveManualProvider(session: V4Session): V4ManualProviderConfig | undefined {
  return session.capacityPolicyAdoption?.manualProvider ?? session.manualProvider;
}

/** A historical attempt keeps its old ingress bound; adoption changes only future fixed-capacity requests. */
export function manualResponseByteLimitForAttempt(session: V4Session, attemptId: string): number {
  const provider = effectiveManualProvider(session);
  const attempt = session.attempts.find(item => item.id === attemptId);
  const prepared = attempt?.preparedInput;
  if (provider && validManualProvider(provider) && attempt?.modelId === provider.modelId
    && manualProviderHash(provider) === manualProviderHash(fixedManualProvider(provider.modelId))
    && prepared?.contextTokens === MODEL_CAPACITY_POLICY.contextTokens
    && prepared.maxOutputTokens === MODEL_CAPACITY_POLICY.maxOutputTokens && prepared.safetyTokens === MODEL_CAPACITY_POLICY.safetyTokens)
    return MODEL_CAPACITY_RESPONSE_BYTES;
  return session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? MANUAL_RESEARCH_RESPONSE_BYTES : 128 * 1024;
}

export function validCapacityPolicyAdoption(session: V4Session): boolean {
  const receipt = session.capacityPolicyAdoption;
  if (receipt === undefined) return true;
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)
    || Object.keys(receipt).sort().join(",") !== "adoptedAt,manualProvider,manualProviderSha256,policyId,previousManualProviderSha256,previousRevision"
    || receipt.policyId !== MODEL_CAPACITY_POLICY.id || !validManualProvider(session.manualProvider)
    || !validManualProvider(receipt.manualProvider) || receipt.manualProvider.modelId !== session.manualProvider.modelId
    || receipt.previousManualProviderSha256 !== session.manualProviderSha256
    || receipt.manualProviderSha256 !== manualProviderHash(receipt.manualProvider)
    || receipt.manualProviderSha256 !== manualProviderHash(fixedManualProvider(session.manualProvider.modelId))
    || !Number.isSafeInteger(receipt.previousRevision) || receipt.previousRevision < 0 || receipt.previousRevision >= session.revision
    || !Number.isSafeInteger(receipt.adoptedAt) || receipt.adoptedAt < session.createdAt) return false;
  return true;
}

/** Public creation requests keep model identity but cannot override the fixed application capacity policy. */
export function fixedManualProviderForCreation(value: unknown): V4ManualProviderConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !["modelId", "contextTokens", "maxOutputTokens", "safetyTokens"].includes(key)))
    throw new TypeError("A declared model identity is required; capacity is fixed by application policy.");
  const modelId = (value as Record<string, unknown>).modelId;
  if (typeof modelId !== "string" || modelId.trim() !== modelId || !modelId || modelId.length > 160)
    throw new TypeError("A nonempty, bounded model identity is required.");
  return fixedManualProvider(modelId);
}

// Deliberately limited simulation envelope. This does not validate scientific
// correctness or replace the complete real-stage schemas during later adoption.
const definition = WORKFLOW_DEFINITION.forwardWorkflow;
export const V4_STAGE_IDS: readonly string[] = Object.freeze(definition.stages.map(stage => stage.id));
export const V4_DEFINITION_SHA256 = createHash("sha256").update(JSON.stringify(definition), "utf8").digest("hex");
export const V4_POLICY: Readonly<{
  workflowVersion: string; artifactProtocolVersion: string; budgetVersion: string; limits: Readonly<V4BudgetLimits>;
}> = Object.freeze({
  workflowVersion: definition.workflowVersion,
  artifactProtocolVersion: definition.artifactProtocolVersion,
  budgetVersion: definition.budgetVersion,
  limits: Object.freeze({ ...definition.limits }),
});

export function stageContract(stageId: string): {
  id: string; requiredArtifactKinds: string[]; acceptance: string;
  internalSteps: string[]; internalStepsHaveSeparateBudgets: false;
} {
  const stage = definition.stages.find(item => item.id === stageId);
  if (!stage) throw new Error(`Unknown v4 scientific stage: ${stageId}`);
  return { ...stage, requiredArtifactKinds: [...stage.requiredArtifactKinds], internalSteps: [...stage.internalSteps] };
}

/** The same registry used by generation/validation owns every non-adjacent forward edge. */
export function forwardTransition(stageId: string, disposition: string): { nextStageId: string; skippedStageIds: string[] } {
  const skip = definition.allowedForwardSkips.find(rule => rule.stageId === stageId && rule.disposition === disposition);
  if (skip) return { nextStageId: skip.nextStageId, skippedStageIds: [...skip.skippedStageIds] };
  const index = V4_STAGE_IDS.indexOf(stageId);
  if (disposition === "advance" && index >= 0 && index + 1 < V4_STAGE_IDS.length)
    return { nextStageId: V4_STAGE_IDS[index + 1], skippedStageIds: [] };
  throw new Error("No registered forward transition for this stage/disposition.");
}

function subjectFromArtifacts(artifacts: V4Artifact[]): V4Subject {
  const pick = (predicate: (artifact: V4Artifact) => boolean, kind: V4Subject["kind"]): V4Subject | null => {
    const matches = artifacts.filter(predicate);
    if (matches.length > 1) throw new Error(`Ambiguous v4 ${kind} authority.`);
    return matches.length === 1 ? { kind, artifactId: matches[0].id } : null;
  };
  const subject = pick(a => a.stageId === "research_target_contract" && a.kind === "research_contract_bundle", "research_target")
    ?? pick(a => a.stageId === "idea_generation" && a.kind === "idea_board", "candidate_board")
    ?? pick(a => a.author === "user_seed", "source_scope");
  if (!subject) throw new Error("No accepted v4 source, board, or Research Contract authority.");
  return subject;
}

export function subjectForSession(session: V4Session): V4Subject {
  return subjectFromArtifacts(session.artifacts);
}

export function fingerprintForSession(session: V4Session): string {
  // Runtime revisions, attempts, simulated model choices, timestamps and counters
  // are not science inputs. Ordered authorities and an explicitly pinned manual
  // provider declaration are load-bearing; capacity changes require an explicit
  // audited adoption and affect only subsequent requests, not historical attempts.
  const inputs = {
    sessionId: session.id,
    definitionSha256: session.definitionSha256,
    workflowVersion: session.workflowVersion,
    artifactProtocolVersion: session.artifactProtocolVersion,
    ...(session.forwardRuntimePolicy ? { forwardRuntimePolicy: session.forwardRuntimePolicy } : {}),
    ...(session.flowHardeningPolicy ? { flowHardeningPolicy: session.flowHardeningPolicy } : {}),
    ...(session.contributionEvidencePolicy ? { contributionEvidencePolicy: session.contributionEvidencePolicy } : {}),
    ...(session.responseRecoveryPolicy ? { responseRecoveryPolicy: session.responseRecoveryPolicy } : {}),
    ...(session.sourceAssessmentPolicy ? { sourceAssessmentPolicy: session.sourceAssessmentPolicy } : {}),
    ...(session.literatureAssessmentPolicy ? { literatureAssessmentPolicy: session.literatureAssessmentPolicy } : {}),
    ...(session.ideaAssessmentPolicy ? { ideaAssessmentPolicy: session.ideaAssessmentPolicy } : {}),
    ...(session.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: session.dataDerivationAssessmentPolicy } : {}),
    ...(session.dataDerivationAssessmentAdoption ? { dataDerivationAssessmentAdoption: session.dataDerivationAssessmentAdoption } : {}),
    ...(session.unacceptedStageRecoveries ? { unacceptedStageRecoveries: session.unacceptedStageRecoveries } : {}),
    ...(session.maintenanceStageRecoveries ? { maintenanceStageRecoveries: session.maintenanceStageRecoveries } : {}),
    ...(session.stageContinuityPolicy ? { stageContinuityPolicy: session.stageContinuityPolicy } : {}),
    ...(session.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: session.evidenceIntegrityPolicy } : {}),
    ...(session.providerInputAdmissionPolicy ? { providerInputAdmissionPolicy: session.providerInputAdmissionPolicy } : {}),
    ...(session.providerInputAdmissionAdoption ? { providerInputAdmissionAdoption: session.providerInputAdmissionAdoption } : {}),
    ...(session.programAmendmentPolicy ? { programAmendmentPolicy: session.programAmendmentPolicy } : {}),
    ...(session.dataSupplyPolicy ? { dataSupplyPolicy: session.dataSupplyPolicy } : {}),
    ...(session.programAmendmentAdoption ? { programAmendmentAdoption: session.programAmendmentAdoption } : {}),
    ...(session.forwardCompletion ? { forwardCompletion: session.forwardCompletion } : {}),
    ...(session.stageProtocolId === undefined ? {} : {
      stageProtocolId: session.stageProtocolId, stageProtocolSha256: session.stageProtocolSha256,
    }),
    ...(session.manualProvider === undefined ? {} : { manualProviderSha256: session.capacityPolicyAdoption?.manualProviderSha256 ?? session.manualProviderSha256 }),
    stageId: session.stageId,
    subject: subjectForSession(session),
    artifacts: session.artifacts.map(({ id, stageId, kind, sha256, author }) => ({ id, stageId, kind, sha256, author })),
  };
  return createHash("sha256").update(JSON.stringify(inputs), "utf8").digest("hex");
}

export class V4ResultValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid v4 simulated stage result: ${issues.join("; ")}`);
    this.name = "V4ResultValidationError";
    this.issues = [...issues];
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const sameSubject = (left: V4Subject, right: V4Subject): boolean => left.kind === right.kind && left.artifactId === right.artifactId;

export const V4_SCIENTIFIC_REFERENCE_FIELDS: ReadonlySet<string> = new Set(["evidenceIds", "evidenceArtifactIds", "evidenceArtifactId", "receiptArtifactId", "nonNumericalEvidenceIds", "selectionArtifactId", "boardArtifactId"]);
export const V4_PROVENANCE_ONLY_FIELDS: ReadonlySet<string> = new Set(["sourceReceipt", "readArtifactIds", "reviewedArtifactIds", "inputArtifactId", "rawRepresentation", "resourceBinding", "readingBinding"]);

/** Only an explicitly unread, receipt-bound original Source may serve as an identity anchor. */
export function sourceSubjectIdentityOnly(request: V4ProviderRequest): boolean {
  if (request.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || request.subject.kind !== "source_scope"
    || ["reference_intake", "source_resolution_digest", "source_formula_ledger"].includes(request.stageId)) return false;
  const seed = request.artifacts.find(item => item.id === request.subject.artifactId && item.author === "user_seed");
  const prepared = request.preparedInput;
  if (!seed || !/^[a-f0-9]{64}$/.test(seed.sha256) || !prepared || prepared.protocolId !== MANUAL_RESEARCH_PROTOCOL_ID
    || !Array.isArray(prepared.readArtifactIds) || prepared.readArtifactIds.includes(seed.id)
    || !Array.isArray(prepared.sourceReceipts) || !prepared.sourceReceipts.length
    || prepared.sourceReceipts.some(receipt => !isObject(receipt) || receipt.inputArtifactId !== seed.id || receipt.inputArtifactSha256 !== seed.sha256)) return false;
  const requiredKinds = request.stageId === "literature_survey" ? ["reference_intake", "source_resolution_digest", ...(!hasSourceAssessmentPolicy(request) ? ["source_formula_ledger"] : [])] : researchStageSchema(request.stageId, hasResponseRecoveryPolicy(request), hasEvidenceIntegrityPolicy(request)).requiredInputKinds;
  if (requiredKinds.includes(seed.kind)) return false;
  const artifacts = new Map(request.artifacts.map(item => [item.id, item]));
  const visited = new Set<string>();
  const referencesSeed = (node: unknown, reference = false): boolean => {
    if (reference && typeof node === "string") {
      if (node === seed.id) return true;
      const artifact = artifacts.get(node);
      if (artifact && !visited.has(node)) { visited.add(node); return referencesSeed(sourceAssessmentReferenceView(artifact, hasSourceAssessmentPolicy(request))); }
      return false;
    }
    if (Array.isArray(node)) return node.some(item => referencesSeed(item, reference));
    if (isObject(node)) return Object.entries(node).some(([key, value]) =>
      !V4_PROVENANCE_ONLY_FIELDS.has(key) && referencesSeed(value, V4_SCIENTIFIC_REFERENCE_FIELDS.has(key)));
    return false;
  };
  return !request.artifacts.filter(item => requiredKinds.includes(item.kind) || prepared.readArtifactIds.includes(item.id))
    .some(item => referencesSeed(sourceAssessmentReferenceView(item, hasSourceAssessmentPolicy(request))));
}

export function validateV4Result(raw: string, request: V4ProviderRequest): V4StageResult {
  const issues: string[] = [];
  const scientificProfile = request.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID;
  const nativeIdeaAuditKeys = scientificProfile && hasIdeaAssessmentPolicy(request)
    && IDEA_ASSESSMENT_POLICY.stageIds.some(stageId => stageId === request.stageId) ? ["ideaAssessment"] : [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new V4ResultValidationError(["response must be one complete JSON object"]); }
  if (!isObject(value)) throw new V4ResultValidationError(["response must be an object"]);
  // JSON.parse accepts exponents that overflow to Infinity. Reject those here,
  // before the durable store sees them, so this remains a bounded format repair
  // rather than a repeatedly unrecoverable persistence error. Bound nesting
  // before the recursive route/schema checks as well.
  const pending: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (depth > 64) throw new V4ResultValidationError(["response exceeds the mock JSON nesting limit of 64"]);
    if (typeof node === "number" && !Number.isFinite(node)) throw new V4ResultValidationError(["response contains a non-finite JSON number"]);
    if (node && typeof node === "object")
      for (const child of Object.values(node)) pending.push({ node: child, depth: depth + 1 });
  }
  const keys = (object: Record<string, unknown>, allowed: string[], path: string): void => {
    for (const key of Object.keys(object)) if (!allowed.includes(key)) issues.push(`${path}.${key} is not a declared field`);
  };
  const strings = (input: unknown, path: string, nonEmpty = false): string[] => {
    if (!Array.isArray(input) || input.some(item => !isText(item))) {
      issues.push(`${path} must be an array of non-empty strings`); return [];
    }
    if (new Set(input).size !== input.length) issues.push(`${path} contains duplicate ids or entries`);
    if (nonEmpty && !input.length) issues.push(`${path} must not be empty`);
    return input as string[];
  };
  const enumValue = (input: unknown, allowed: readonly string[], path: string): void => {
    if (typeof input !== "string" || !allowed.includes(input)) issues.push(`${path} has an unknown or missing enum value${hasResponseRecoveryPolicy(request)
      ? `; actual=${JSON.stringify(input) ?? "missing"}; expected one of ${JSON.stringify(allowed)}` : ""}`);
  };
  keys(value, ["schemaVersion", "stageId", "disposition", "artifacts", "decision", "subject", "inputFingerprint", "onExhaustion"], "result");
  if (value.schemaVersion !== V4_POLICY.artifactProtocolVersion) issues.push("schemaVersion must match the declared artifact protocol");
  if (value.stageId !== request.stageId || !V4_STAGE_IDS.includes(request.stageId)) issues.push("stageId must match the current declared stage");
  enumValue(value.disposition, definition.dispositions, "disposition");
  let contract: ReturnType<typeof stageContract> | null = null;
  try { contract = stageContract(request.stageId); } catch { issues.push("request stage is not declared"); }
  if (contract && JSON.stringify(request.requiredArtifactKinds) !== JSON.stringify(contract.requiredArtifactKinds)) issues.push("request requiredArtifactKinds differs from the stage contract");
  if (value.inputFingerprint !== undefined && value.inputFingerprint !== request.inputFingerprint) issues.push("inputFingerprint conflicts with engine-bound inputs");
  if (!/^[a-f0-9]{64}$/.test(request.inputFingerprint)) issues.push("request inputFingerprint must be an engine SHA-256");
  if (value.subject !== undefined) {
    if (!isObject(value.subject)) issues.push("subject must be an object");
    else {
      keys(value.subject, ["kind", "artifactId"], "subject");
      if (value.subject.kind !== request.subject.kind || value.subject.artifactId !== request.subject.artifactId) issues.push("subject conflicts with the current bound authority");
    }
  }
  try {
    if (!sameSubject(subjectFromArtifacts(request.artifacts), request.subject)) issues.push("request subject is not the current highest accepted authority");
  } catch (error) { issues.push(error instanceof Error ? error.message : "invalid request subject"); }

  const declaredKinds = contract?.requiredArtifactKinds ?? [];
  const currentIds = new Set<string>();
  const receivedKinds: string[] = [];
  // Route changes belong only to the envelope disposition. Legacy route fields
  // inside mock content must not silently become hidden upstream instructions.
  const rejectEmbeddedRoutes = (node: unknown, path: string): void => {
    if (Array.isArray(node)) { node.forEach((item, index) => rejectEmbeddedRoutes(item, `${path}[${index}]`)); return; }
    if (!isObject(node)) return;
    for (const [key, child] of Object.entries(node)) {
      // Exact native Source audit fields contain inert original responses, never executable routing.
      // The native decoder and its replay validator bind these fields to the retained raw answer.
      if (hasSourceAssessmentPolicy(request) && ["source_resolution_digest", "source_formula_ledger"].includes(request.stageId)
        && /^artifacts\[\d+\]\.content$/.test(path) && node.schemaVersion === "v4-source-assessment-v1"
        && ["sourceAuthoring", "quarantinedAssessments"].includes(key)) continue;
      if (["repairRoute", "recommendedNextStage", "nextStageId", "returnStage", "upstreamRoute"].includes(key)) issues.push(`${path}.${key} is not an allowed routing instruction; use the declared disposition`);
      rejectEmbeddedRoutes(child, `${path}.${key}`);
    }
  };
  if (!Array.isArray(value.artifacts)) issues.push("artifacts must be an array");
  else for (const [index, artifact] of value.artifacts.entries()) {
    const label = `artifacts[${index}]`;
    if (!isObject(artifact)) { issues.push(`${label} must be an object`); continue; }
    keys(artifact, ["kind", "content"], label);
    if (!isText(artifact.kind) || !declaredKinds.includes(artifact.kind)) issues.push(`${label}.kind was not predeclared for this stage`);
    else { receivedKinds.push(artifact.kind); currentIds.add(`${request.stageId}:${artifact.kind}`); }
    if (!isObject(artifact.content) || !Object.keys(artifact.content).length) { issues.push(`${label}.content must be a non-empty JSON object`); continue; }
    rejectEmbeddedRoutes(artifact.content, `${label}.content`);
    if (artifact.kind === "idea_board") {
      keys(artifact.content, [...(scientificProfile ? researchAllowedContentKeys(request.stageId) : ["candidates"]), ...nativeIdeaAuditKeys], `${label}.content`);
      const candidates = artifact.content.candidates;
      if (!Array.isArray(candidates) || candidates.length !== 5) issues.push("idea_board.candidates must contain exactly 5 candidates");
      if (Array.isArray(candidates)) {
        const ids: string[] = [];
        for (const candidate of candidates) {
          if (!isObject(candidate)) { issues.push("each candidate must be an object with id and title"); continue; }
          keys(candidate, scientificProfile ? [...RESEARCH_IDEA_CANDIDATE_KEYS] : ["id", "title"], "candidate");
          if (!isText(candidate.id) || !isText(candidate.title)) issues.push("each candidate requires non-empty id and title");
          else ids.push(candidate.id);
        }
        if (new Set(ids).size !== ids.length) issues.push("candidate ids must be unique on the frozen board");
      }
    }
    if (artifact.kind === "idea_selection") {
      keys(artifact.content, [...(scientificProfile ? researchAllowedContentKeys(request.stageId) : ["boardArtifactId", "selectedCandidateIds"]), ...nativeIdeaAuditKeys], `${label}.content`);
      const boardArtifactId = artifact.content.boardArtifactId;
      const board = request.artifacts.find(item => item.id === boardArtifactId && item.stageId === "idea_generation" && item.kind === "idea_board");
      if (!board || request.subject.kind !== "candidate_board" || artifact.content.boardArtifactId !== request.subject.artifactId) issues.push("idea_selection must reference the current accepted candidate board");
      const ids = strings(artifact.content.selectedCandidateIds, "idea_selection.selectedCandidateIds", true);
      if (ids.length > 3) issues.push("idea_selection permits one candidate or a combination of only 2–3 candidates");
      const candidates = board?.content.candidates;
      const existing = new Set(Array.isArray(candidates) ? candidates.filter(isObject).map(item => item.id) : []);
      for (const id of ids) if (!existing.has(id)) issues.push(`selected candidate ${id} is not on the accepted board`);
    }
    if (artifact.kind === "research_contract_bundle") {
      keys(artifact.content, ["target", "targetNovelty", "claimEvidenceContract", ...nativeIdeaAuditKeys], `${label}.content`);
      for (const key of ["target", "targetNovelty", "claimEvidenceContract"]) {
        if (!isObject(artifact.content[key]) || !Object.keys(artifact.content[key]).length) issues.push(`research_contract_bundle.${key} must be a non-empty component of the atomic bundle`);
      }
    }
  }
  if (new Set(receivedKinds).size !== receivedKinds.length) issues.push("duplicate artifact kinds are not atomic stage output");
  const accepting = ["advance", "no_calculation_required", "finish_manuscript_candidate"].includes(String(value.disposition));
  if (accepting && JSON.stringify(receivedKinds) !== JSON.stringify(declaredKinds)) issues.push("acceptance requires every predeclared artifact kind, exactly once");

  const inputIds = new Set(request.artifacts.map(artifact => artifact.id));
  if (inputIds.size !== request.artifacts.length) issues.push("request contains duplicate accepted artifact ids");
  for (const id of currentIds) if (inputIds.has(id)) issues.push(`current artifact ${id} would overwrite accepted authority`);
  const knownIds = new Set([...inputIds, ...currentIds]);
  const decision = value.decision;
  let evidence: string[] = [];
  if (!isObject(decision)) issues.push("decision must be an object");
  else {
    keys(decision, ["summary", "evidenceIds", "readArtifactIds", "unresolvedIssues", "blockingIssues", "reviewStatus", "remainingClaims", "remainingContribution"], "decision");
    if (!isText(decision.summary)) issues.push("decision.summary must be non-empty");
    evidence = strings(decision.evidenceIds, "decision.evidenceIds", true);
    const reads = strings(decision.readArtifactIds, "decision.readArtifactIds", true);
    strings(decision.unresolvedIssues, "decision.unresolvedIssues");
    strings(decision.blockingIssues, "decision.blockingIssues");
    enumValue(decision.reviewStatus, ["complete", "not_required", "unreviewed"], "decision.reviewStatus");
    enumValue(decision.remainingClaims, ["supported", "insufficient", "unassessed"], "decision.remainingClaims");
    enumValue(decision.remainingContribution, ["supported", "insufficient", "unassessed"], "decision.remainingContribution");
    for (const id of new Set([...evidence, ...reads])) if (!knownIds.has(id)) issues.push(`decision reference ${id} is not supplied or authored in this response`);
    for (const id of evidence) if (!reads.includes(id)) issues.push(`evidence ${id} is absent from readArtifactIds`);
    if (!reads.includes(request.subject.artifactId) && !sourceSubjectIdentityOnly(request)) issues.push("decision must declare reading its exact bound subject");
    if (accepting && Array.isArray(decision.blockingIssues) && decision.blockingIssues.length) issues.push("an advancing disposition cannot silently bypass blockingIssues");
  }
  if (value.onExhaustion !== undefined) {
    enumValue(value.onExhaustion, ["evidence_insufficient", "invalid_premise"], "onExhaustion");
    if (value.disposition !== "retry_current") issues.push("onExhaustion is only allowed for an authored retry_current decision");
  }
  const scientificClosure = ["close_evidence_insufficient", "close_invalid_premise", "finish_manuscript_candidate"].includes(String(value.disposition)) || value.onExhaustion !== undefined;
  if (scientificClosure) {
    if (!evidence.some(id => inputIds.has(id))) issues.push("scientific closure requires existing input evidence, not only a self-authored output");
    if (isObject(decision) && decision.reviewStatus !== "complete") issues.push("scientific closure requires a completed review of the stated boundary"
      + (hasResponseRecoveryPolicy(request) ? `; decision.reviewStatus actual=${JSON.stringify(decision.reviewStatus) ?? "missing"}, expected=complete for disposition=${String(value.disposition)}. This completes the boundary assessment, not a passed independent scientific review.` : ""));
  }
  if (value.disposition === "no_calculation_required" && !definition.allowedForwardSkips.some(rule => rule.stageId === request.stageId && rule.disposition === value.disposition)) issues.push("no_calculation_required is legal only at Calculation-Need Check");
  if (request.stageId === "final_report" && value.disposition === "advance") issues.push("Final Report must explicitly finish, close, or retry; there is no next stage");
  if (value.disposition === "finish_manuscript_candidate") {
    if (request.stageId !== "final_report") issues.push("manuscript_candidate can only finish at Final Report");
    if (request.subject.kind !== "research_target") issues.push("manuscript_candidate requires an accepted Research Contract subject");
    if (isObject(decision) && (decision.remainingClaims !== "supported" || decision.remainingContribution !== "supported")) issues.push("manuscript_candidate requires supported remaining claims and contribution");
  }
  if (issues.length) throw new V4ResultValidationError(issues);
  return { ...(value as unknown as V4StageResult), subject: { ...request.subject }, inputFingerprint: request.inputFingerprint };
}
