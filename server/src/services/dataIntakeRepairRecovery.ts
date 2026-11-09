import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ResearchRepairPacket, ResearchSession, ResearchWorkflowState } from "../types.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "./storage.js";
import { resolveDataNeedCheckContinuation } from "../../../shared/data-need-routing.mjs";

// v1 restores data only. v2 can roll back this packet's same-selection RC
// invalidation, never accept a replacement Target or synthesize science.
const DATA_KEYS = [
  "dataAutoAcquisition", "dataAutoAcquisitionPath", "dataAutoAcquisitionMarkdownPath",
  "dataAutoAcquisitionJsonPath", "dataAutoAcquisitionCsvPaths", "dataAutoAcquisitionRawPaths",
  "dataAutoAcquisitionFetchManifest", "dataAutoAcquisitionFetchManifestPath",
  "dataIntakeValidation", "dataIntakeValidationPath", "dataIntakeValidationMarkdownPath",
  "dataIntakeValidationJsonPath", "dataUploadManifest", "dataUploadManifestPath",
] as const satisfies readonly (keyof ResearchWorkflowState)[];
const AUTHORITY_KEYS = [
  "selectedIdeaId", "activeResearchTargetSignature", "researchTargetAcceptanceId",
  "researchTargetContractJsonPath", "claimEvidenceContractJsonPath", "claimEvidenceContract",
  "dataNeedCheck", "dataNeedCheckJsonPath", "dataContractJsonPath", "dataContractCsvPath",
] as const satisfies readonly (keyof ResearchWorkflowState)[];
type DataBindings = Pick<ResearchWorkflowState, typeof DATA_KEYS[number]>;
const RC_BINDING_KEYS = [
  "researchTargetContractPath", "researchTargetContractMarkdownPath", "researchTargetContractJsonPath",
  "activeResearchTargetTitle", "activeResearchTargetSummary", "activeResearchTargetSemanticProjection",
  "activeResearchTargetScientificIdentityHash", "activeResearchTargetSignature", "researchTargetAcceptanceId",
  "activeResearchTargetUsesSelectionCompanionBindings", "activeResearchTargetSemanticSignature",
  "activeCandidateNoveltyReuseReceipt", "researchTargetNoveltyCheckRequired", "researchTargetNoveltyRepairRequired",
  "noveltyContextRouteRetryRequired", "publicationViabilityRouteRetryRequired", "researchTargetNoveltyCheckedSignature",
  "selectedIdeaLiteratureCompletedForIdeaId", "researchTargetRepairContext",
  "claimEvidenceContract", "claimEvidenceContractPath", "claimEvidenceContractMarkdownPath", "claimEvidenceContractJsonPath",
  "dataNeedCheck", "dataNeedCheckPath", "dataNeedCheckMarkdownPath", "dataNeedCheckJsonPath",
  "dataContractPath", "dataContractMarkdownPath", "dataContractJsonPath", "dataContractCsvPath",
  "dataAutoAcquisitionDowngradeRequired", "dataAutoAcquisitionDowngradeNote",
  "downscopeDecisions", "manuscriptClaimSchema", "paperEvidence",
  "carriedCaveats", "carriedCaveatRecords", "continuedValidationGateIds",
] as const satisfies readonly (keyof ResearchWorkflowState)[];
// These survive a same-selection reset and may never be restored over a newer
// choice, novelty verdict, source authority or Target acceptance transaction.
const RC_ANCHOR_KEYS = [
  "selectedIdeaId", "ideaSelectionContract", "ideas", "ideaLedger", "ideaReportPath", "ideaReportJsonPath",
  "activeResearchTargetSemanticProjection", "activeResearchTargetScientificIdentityHash",
  "activeResearchTargetSignature", "researchTargetAcceptanceId", "validationGateTargetSignature",
  "noveltyContextCheckPath", "noveltyContextCheckMarkdownPath", "noveltyContextCheckJsonPath",
  "sourceManifestPath", "sourceDigestJsonPath", "sourceDigestMarkdownPath", "sourceDigestPdfPath",
  "sourceFormulaLedgerJsonPath", "sourceFormulaLedgerMarkdownPath", "sourceFormulaLedgerPath",
  "literatureSurveyJsonPath", "literatureSelectedReferencesPath",
] as const satisfies readonly (keyof ResearchWorkflowState)[];
const COUNTER_KEYS = ["dataAutoAcquisitionAttemptCount", "dataAutoAcquisitionDowngradeCount", "dataIntakeReacquisitionRounds"] as const;
type RcBindings = Pick<ResearchWorkflowState, typeof RC_BINDING_KEYS[number]>;
type CounterFloors = Partial<Record<typeof COUNTER_KEYS[number], number>>;
interface RcInvalidation {
  targetRoute: string;
  targetStage: "idea_selected";
  retainedAuthoritySha256: string;
  postRouteProjectionSha256: string;
  // The immediate in-memory reset and the subsequently saved workflow are
  // distinct phases: storage retains same-acceptance continuation history.
  projectionWitnessVersion?: "reset-and-persisted-v1";
  persistedProjectionSha256?: string;
  authorityBindings: RcBindings;
  counterFloors: CounterFloors;
  sourceContext: SourceContextBinding;
}
interface SourceContextBinding {
  documentsAndPolicySha256: string;
  // Uploaded originals may legitimately live outside the research workspace.
  // These exact declared files are read-only identity guards, never restore targets.
  files: Array<{ path: string; resolvedPath?: string; byteSize?: number; sha256?: string; missing?: true }>;
}
type SourcePathResolver = (value: string) => string | undefined;
const SOURCE_DOCUMENT_PATH_KEYS = ["filePath", "pdfPath", "textPath", "sourceTexPath", "sourceArchivePath"] as const;
export interface DataIntakeRecoveryBindings {
  dataBindings: DataBindings;
  rcInvalidation?: RcInvalidation;
}
interface Snapshot {
  schemaVersion: "data-intake-repair-continuation-v1" | "data-intake-repair-continuation-v2";
  sessionId: string;
  repairId: string;
  authoritySha256: string;
  dataBindings: DataBindings;
  rcInvalidation?: RcInvalidation;
  files: Array<{ path: string; byteSize: number; sha256: string }>;
}
const sha = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");
const pick = (workflow: ResearchWorkflowState, keys: readonly (keyof ResearchWorkflowState)[]) =>
  Object.fromEntries(keys.filter((key) => workflow[key] !== undefined).map((key) => [key, workflow[key]]));
const authoritySha = (workflow: ResearchWorkflowState) => sha(JSON.stringify(pick(workflow, AUTHORITY_KEYS)));
const normalizedPick = (workflow: ResearchWorkflowState, keys: readonly (keyof ResearchWorkflowState)[]) =>
  pick(normalizeWorkflow(structuredClone(workflow)), keys);
const retainedAuthoritySha = (workflow: ResearchWorkflowState) => sha(JSON.stringify(normalizedPick(workflow, RC_ANCHOR_KEYS)));
const routeProjectionSha = (workflow: ResearchWorkflowState) => sha(JSON.stringify(normalizedPick(workflow,
  [...RC_BINDING_KEYS.filter(key => key !== "researchTargetRepairContext"), ...DATA_KEYS])));
type RecoveryValidationPhase = "route_reset" | "persisted";

function matchesRcProjection(
  workflow: ResearchWorkflowState, rc: RcInvalidation,
  projectionSha: (workflow: ResearchWorkflowState) => string,
  phase: RecoveryValidationPhase,
): boolean {
  if (rc.projectionWitnessVersion !== undefined) {
    if (rc.projectionWitnessVersion !== "reset-and-persisted-v1" || !rc.persistedProjectionSha256) return false;
    return projectionSha(workflow) === (phase === "route_reset" ? rc.postRouteProjectionSha256 : rc.persistedProjectionSha256);
  }
  // An immutable legacy snapshot has only the immediate reset witness. Do not
  // treat a malformed new two-phase descriptor as a legacy one.
  if (rc.persistedProjectionSha256 !== undefined) return false;
  if (phase === "route_reset") return projectionSha(workflow) === rc.postRouteProjectionSha256;
  const originalContinued = rc.authorityBindings.continuedValidationGateIds ?? [];
  if (JSON.stringify(workflow.continuedValidationGateIds ?? []) !== JSON.stringify(originalContinued)) return false;
  // This is the exact same-selection production reset's sole history change
  // subsequently reversed by storage's same-acceptance union. No current gate
  // may be added, dropped or reordered; all other projected fields still hash
  // against the immutable original reset, and authority/source/files remain bound.
  const originalReset = structuredClone(workflow);
  originalReset.continuedValidationGateIds = originalContinued.filter(gateId => gateId === "novelty_context_check");
  return projectionSha(originalReset) === rc.postRouteProjectionSha256;
}
// researchTargetRepairContext is the current packet's engine-injected routing
// note, not accepted authority. Restoring the original value clears the pending
// replacement marker; the complete failed verdict remains in the packet/caveat.

function sameSelectionRcEligible(before: ResearchWorkflowState, after: ResearchWorkflowState): boolean {
  return Boolean(before.selectedIdeaId && before.ideaSelectionContract && before.activeResearchTargetSemanticProjection &&
    before.activeResearchTargetScientificIdentityHash && before.activeResearchTargetSignature && before.researchTargetAcceptanceId &&
    retainedAuthoritySha(before) === retainedAuthoritySha(after));
}

async function sourceContextBinding(session: ResearchSession, resolveSourcePath: SourcePathResolver): Promise<SourceContextBinding> {
  // Full document records include identity/order, names, resolution notes and the
  // exact stored excerpt used by the production fallback. The policy determines
  // archive chunk membership; documentSummary is also a downstream prompt input.
  const documentsAndPolicySha256 = sha(JSON.stringify({ documents: session.documents,
    sourcePromptPolicyVersion: session.workflow.sourcePromptPolicyVersion ?? null,
    documentSummary: session.workflow.documentSummary }));
  const declared = new Set(session.documents.flatMap(document => SOURCE_DOCUMENT_PATH_KEYS.flatMap(key => {
    const value = document[key];
    if (!value) return [];
    // Source archive/TeX readers can resolve a historical mojibake path; bind
    // both the exact declared fallback and the actual resolved reader path.
    const repaired = key === "sourceTexPath" || key === "sourceArchivePath" ? resolveSourcePath(value) : undefined;
    return repaired && repaired !== value ? [value, repaired] : [value];
  })));
  const files: SourceContextBinding["files"] = [];
  for (const inputPath of declared) {
    try {
      const resolvedPath = await fs.realpath(path.resolve(inputPath));
      if (!(await fs.stat(resolvedPath)).isFile()) throw new Error("DIV source document is not a regular file.");
      const bytes = await fs.readFile(resolvedPath);
      files.push({ path: inputPath, resolvedPath, byteSize: bytes.length, sha256: sha(bytes) });
    } catch (error) {
      // A representation already absent at capture can cause the production
      // reader to use an exact stored fallback. Its absence must remain stable.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      files.push({ path: inputPath, missing: true });
    }
  }
  return { documentsAndPolicySha256, files };
}

async function verifiedPath(session: ResearchSession, inputPath: string): Promise<string> {
  const root = await fs.realpath(session.workspacePath!);
  const resolved = await fs.realpath(path.resolve(root, inputPath));
  const relative = path.relative(root, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("DIV recovery artifact is outside the bound workspace.");
  }
  if (!(await fs.stat(resolved)).isFile()) throw new Error("DIV recovery artifact is not a regular file.");
  return resolved;
}

/** Capture before the canonical route clears data pointers. Failure disables recovery, not scientific repair. */
export async function captureDataIntakeRepairSnapshot(
  session: ResearchSession, repairId: string,
  rcRoute?: { targetRoute: string; postRouteWorkflow: ResearchWorkflowState; resolveSourcePath?: SourcePathResolver },
): Promise<ResearchRepairPacket["dataIntakeContinuationSnapshot"]> {
  const workflow = session.workflow;
  if (!session.workspacePath || !workflow.dataIntakeValidation || workflow.dataIntakeValidation.declaredScopeReady !== false ||
      workflow.plans.length || workflow.derivations.length || workflow.programs.length) return undefined;
  const required = [workflow.researchTargetContractJsonPath, workflow.claimEvidenceContractJsonPath,
    workflow.dataNeedCheckJsonPath, workflow.dataContractJsonPath, workflow.dataIntakeValidationJsonPath];
  if (required.some((entry) => !entry)) return undefined;
  const dataBindings = structuredClone(pick(workflow, DATA_KEYS)) as DataBindings;
  if (rcRoute && !sameSelectionRcEligible(workflow, rcRoute.postRouteWorkflow)) {
    throw new Error("DIV RC recovery requires the exact retained selection, scientific identity and acceptance epoch.");
  }
  const rcInvalidation: RcInvalidation | undefined = rcRoute ? {
    targetRoute: rcRoute.targetRoute, targetStage: "idea_selected",
    retainedAuthoritySha256: retainedAuthoritySha(workflow),
    postRouteProjectionSha256: routeProjectionSha(rcRoute.postRouteWorkflow),
    projectionWitnessVersion: "reset-and-persisted-v1",
    persistedProjectionSha256: routeProjectionSha(mergeMonotonicWorkflowCounters(workflow, rcRoute.postRouteWorkflow)),
    authorityBindings: structuredClone(pick(workflow, RC_BINDING_KEYS)) as RcBindings,
    counterFloors: Object.fromEntries(COUNTER_KEYS.map(key => [key, Math.max(0, workflow[key] ?? 0)])),
    sourceContext: await sourceContextBinding(session, rcRoute.resolveSourcePath ?? (value => value)),
  } : undefined;
  const paths = new Set<string>([
    ...required as string[],
    ...DATA_KEYS.flatMap((key) => key.endsWith("Path") && typeof workflow[key] === "string" ? [workflow[key] as string] : []),
    ...(workflow.dataAutoAcquisitionCsvPaths ?? []), ...(workflow.dataAutoAcquisitionRawPaths ?? []),
    ...(workflow.dataUploadManifest?.uploads.flatMap((entry) => entry.filePath ? [entry.filePath] : []) ?? []),
    ...(workflow.dataAutoAcquisitionFetchManifest?.files.flatMap((entry) =>
      [entry.filePath, entry.textRepresentationPath].filter((value): value is string => Boolean(value))) ?? []),
    ...(workflow.dataContractCsvPath ? [workflow.dataContractCsvPath] : []),
    ...(rcRoute ? [...RC_BINDING_KEYS, ...RC_ANCHOR_KEYS].flatMap(key =>
      key.endsWith("Path") && typeof workflow[key] === "string" ? [workflow[key] as string] : []) : []),
  ]);
  const files: Snapshot["files"] = [];
  for (const inputPath of paths) {
    const resolved = await verifiedPath(session, inputPath);
    const bytes = await fs.readFile(resolved);
    files.push({ path: inputPath, byteSize: bytes.length, sha256: sha(bytes) });
  }
  const snapshot: Snapshot = { schemaVersion: rcRoute ? "data-intake-repair-continuation-v2" : "data-intake-repair-continuation-v1",
    sessionId: session.id, repairId, authoritySha256: authoritySha(workflow), dataBindings, rcInvalidation, files };
  const filePath = path.join(session.workspacePath, "autophysicist-output", session.id, "repairs", repairId, "original-data-handoff.json");
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`);
  await fs.writeFile(filePath, bytes, { flag: "wx" });
  return { path: filePath, byteSize: bytes.length, sha256: sha(bytes),
    ...(rcRoute ? { schemaVersion: "data-intake-repair-continuation-v2" as const } : {}) };
}

/** Read-only validation; callers restore only after explicit user consent. */
export async function readDataIntakeRepairSnapshot(
  session: ResearchSession, packet: ResearchRepairPacket,
  resolveSourcePath: SourcePathResolver = value => value,
  validationPhase: RecoveryValidationPhase = "persisted",
): Promise<DataIntakeRecoveryBindings> {
  if (packet.sourceGateId !== "data_intake_validation" || packet.status !== "active" ||
      !packet.dataIntakeContinuationSnapshot) throw new Error("No bound DIV recovery snapshot is available.");
  const binding = packet.dataIntakeContinuationSnapshot;
  const bytes = await fs.readFile(await verifiedPath(session, binding.path));
  if (bytes.length !== binding.byteSize || sha(bytes) !== binding.sha256) throw new Error("DIV recovery snapshot hash mismatch.");
  const snapshot = JSON.parse(bytes.toString("utf8")) as Snapshot;
  if (!["data-intake-repair-continuation-v1", "data-intake-repair-continuation-v2"].includes(snapshot.schemaVersion) ||
      snapshot.sessionId !== session.id || snapshot.repairId !== packet.repairId) {
    throw new Error("DIV recovery snapshot belongs to a different session or repair.");
  }
  if (snapshot.schemaVersion === "data-intake-repair-continuation-v2") {
    const rc = snapshot.rcInvalidation;
    if (!rc || packet.targetStage !== rc.targetStage || packet.targetRoute !== rc.targetRoute ||
        rc.retainedAuthoritySha256 !== retainedAuthoritySha(session.workflow) ||
        !matchesRcProjection(session.workflow, rc, routeProjectionSha, validationPhase) ||
        session.workflow.plans.length || session.workflow.derivations.length || session.workflow.programs.length) {
      throw new Error("DIV recovery authority changed outside this packet's exact RC invalidation.");
    }
    if (!rc.sourceContext || JSON.stringify(rc.sourceContext) !== JSON.stringify(await sourceContextBinding(session, resolveSourcePath))) {
      throw new Error("DIV recovery source documents, source bytes or prompt policy changed.");
    }
  } else if (snapshot.authoritySha256 !== authoritySha(session.workflow)) {
    throw new Error("DIV recovery authority changed; an old Target or contract cannot be restored.");
  }
  if (snapshot.dataBindings.dataIntakeValidation?.declaredScopeReady !== false) throw new Error("DIV recovery does not carry its original non-passing verdict.");
  for (const entry of snapshot.files) {
    const current = await fs.readFile(await verifiedPath(session, entry.path));
    if (current.length !== entry.byteSize || sha(current) !== entry.sha256) throw new Error(`DIV recovery evidence changed: ${entry.path}`);
  }
  return structuredClone({ dataBindings: snapshot.dataBindings, rcInvalidation: snapshot.rcInvalidation });
}

export function restoreDataIntakeRepairBindings(workflow: ResearchWorkflowState, bindings: DataIntakeRecoveryBindings): void {
  // Delete only the explicitly snapshotted data domain before restoring it.
  for (const key of DATA_KEYS) delete workflow[key];
  Object.assign(workflow, structuredClone(bindings.dataBindings));
  if (bindings.rcInvalidation) {
    for (const key of RC_BINDING_KEYS) delete workflow[key];
    Object.assign(workflow, structuredClone(bindings.rcInvalidation.authorityBindings));
    for (const key of COUNTER_KEYS) workflow[key] = Math.max(workflow[key] ?? 0, bindings.rcInvalidation.counterFloors[key] ?? 0);
  }
}

// A separate, narrowly eligible review snapshot. Never relax DIV's pre-derivation
// guard to accommodate this case: a failed review already owns full derivations.
const DERIVATION_BINDING_KEYS = [
  "plans", "topPlanIds", "selectedPlanId", "planFeedbackState", "pendingCustomPlan", "pendingCustomPlanText",
  "planUserFeedbackNotes", "derivations", "topDerivationId", "derivationUserFeedbackNotes", "derivationFeedbackState",
  "derivationReviewPath", "derivationReviewMarkdownPath", "derivationReviewJsonPath",
  "derivationAddendumPath", "derivationAddendumMarkdownPath", "derivationAddendumJsonPath", "derivationPlanRepairPending",
] as const satisfies readonly (keyof ResearchWorkflowState)[];
type DerivationBindings = Pick<ResearchWorkflowState, typeof DERIVATION_BINDING_KEYS[number]>;
export interface DerivationReviewRecoveryBindings extends DataIntakeRecoveryBindings {
  rcInvalidation: RcInvalidation;
  derivationBindings: DerivationBindings;
  failedReview: Record<string, unknown>;
}
interface DerivationReviewSnapshot extends DerivationReviewRecoveryBindings {
  schemaVersion: "derivation-review-repair-continuation-v1";
  sessionId: string;
  repairId: string;
  files: Snapshot["files"];
}
const derivationRouteProjectionSha = (workflow: ResearchWorkflowState) => sha(JSON.stringify(normalizedPick(workflow,
  [...RC_BINDING_KEYS.filter(key => key !== "researchTargetRepairContext"), ...DATA_KEYS, ...DERIVATION_BINDING_KEYS])));
const hasPostReviewAuthority = (workflow: ResearchWorkflowState) => Boolean(
  workflow.calculationNeedCheck || workflow.calculationNeedCheckPath || workflow.calculationNeedCheckJsonPath ||
  workflow.calculationNeedCheckMarkdownPath || workflow.programPlans.length || workflow.programs.length ||
  workflow.dataArtifacts.length || workflow.papers.length || workflow.programRun || workflow.paperRun ||
  workflow.programPlanJsonPath || workflow.programPlanningHandoffJsonPath || workflow.programDataPreparationJsonPath ||
  workflow.computationReview || workflow.evidenceLedger || workflow.finalReport,
);

/** Freeze the exact failed review and its accepted scientific chain before this RC reset. */
export async function captureDerivationReviewRepairSnapshot(
  session: ResearchSession, repairId: string,
  rcRoute: { targetRoute: string; postRouteWorkflow: ResearchWorkflowState; resolveSourcePath?: SourcePathResolver },
): Promise<ResearchRepairPacket["derivationReviewContinuationSnapshot"]> {
  const workflow = session.workflow;
  const selectedPlan = workflow.plans.find(plan => plan.id === workflow.selectedPlanId);
  const derivation = workflow.derivations.find(note => note.id === workflow.topDerivationId);
  if (!session.workspacePath || !selectedPlan || !derivation || hasPostReviewAuthority(workflow)) return undefined;
  const dataRoute = resolveDataNeedCheckContinuation(workflow.dataNeedCheck);
  if (dataRoute.kind === "invalid") return undefined;
  const noDataHandoff = Array.isArray(workflow.dataNeedCheck?.inputs) && workflow.dataNeedCheck.inputs.length === 0 &&
    dataRoute.kind === "forward" && dataRoute.stage === "plan";
  const required = [workflow.researchTargetContractJsonPath, workflow.claimEvidenceContractJsonPath,
    workflow.dataNeedCheckJsonPath,
    // The accepted no-data handoff legitimately never creates DC or DIV. Bind
    // their exact original absence instead of inventing data authority. Nonempty
    // or mechanically conflicting DNC inventories still require both artifacts.
    ...(!noDataHandoff ? [workflow.dataContractJsonPath, workflow.dataIntakeValidationJsonPath] : []),
    workflow.sourceFormulaLedgerJsonPath, workflow.derivationReviewJsonPath,
    selectedPlan.jsonPath, derivation.jsonPath];
  if (required.some(entry => !entry)) return undefined;
  if (!sameSelectionRcEligible(workflow, rcRoute.postRouteWorkflow)) {
    throw new Error("Derivation Review recovery requires the exact retained selection, scientific identity and acceptance epoch.");
  }
  const failedReview = JSON.parse(await fs.readFile(await verifiedPath(session, workflow.derivationReviewJsonPath!), "utf8")) as Record<string, unknown>;
  // The production review writer normalizes a nonpass to this status. This is a
  // mechanical admission check, not a new assessment of the review's reasoning.
  if (failedReview.status !== "needs_revision" || failedReview.repairRoute !== "research_target_contract" ||
      failedReview.selectedIdeaId !== workflow.selectedIdeaId || failedReview.selectedPlanId !== selectedPlan.id ||
      failedReview.derivationId !== derivation.id) return undefined;
  const rcInvalidation: RcInvalidation = {
    targetRoute: rcRoute.targetRoute, targetStage: "idea_selected",
    retainedAuthoritySha256: retainedAuthoritySha(workflow),
    postRouteProjectionSha256: derivationRouteProjectionSha(rcRoute.postRouteWorkflow),
    projectionWitnessVersion: "reset-and-persisted-v1",
    persistedProjectionSha256: derivationRouteProjectionSha(mergeMonotonicWorkflowCounters(workflow, rcRoute.postRouteWorkflow)),
    authorityBindings: structuredClone(pick(workflow, RC_BINDING_KEYS)) as RcBindings,
    counterFloors: Object.fromEntries(COUNTER_KEYS.map(key => [key, Math.max(0, workflow[key] ?? 0)])),
    sourceContext: await sourceContextBinding(session, rcRoute.resolveSourcePath ?? (value => value)),
  };
  const paths = new Set<string>([
    ...required as string[],
    ...[...DATA_KEYS, ...RC_BINDING_KEYS, ...RC_ANCHOR_KEYS, ...DERIVATION_BINDING_KEYS].flatMap(key =>
      key.endsWith("Path") && typeof workflow[key] === "string" ? [workflow[key] as string] : []),
    ...[...workflow.plans, ...workflow.derivations].flatMap(artifact =>
      [artifact.jsonPath, artifact.texPath, artifact.pdfPath].filter((value): value is string => Boolean(value))),
    ...(workflow.dataAutoAcquisitionCsvPaths ?? []), ...(workflow.dataAutoAcquisitionRawPaths ?? []),
    ...(workflow.dataUploadManifest?.uploads.flatMap(entry => entry.filePath ? [entry.filePath] : []) ?? []),
    ...(workflow.dataAutoAcquisitionFetchManifest?.files.flatMap(entry =>
      [entry.filePath, entry.textRepresentationPath].filter((value): value is string => Boolean(value))) ?? []),
    ...(workflow.dataContractCsvPath ? [workflow.dataContractCsvPath] : []),
  ]);
  const files: Snapshot["files"] = [];
  for (const inputPath of paths) {
    const bytes = await fs.readFile(await verifiedPath(session, inputPath));
    files.push({ path: inputPath, byteSize: bytes.length, sha256: sha(bytes) });
  }
  const snapshot: DerivationReviewSnapshot = {
    schemaVersion: "derivation-review-repair-continuation-v1", sessionId: session.id, repairId,
    dataBindings: structuredClone(pick(workflow, DATA_KEYS)) as DataBindings,
    derivationBindings: structuredClone(pick(workflow, DERIVATION_BINDING_KEYS)) as DerivationBindings,
    failedReview, rcInvalidation, files,
  };
  const filePath = path.join(session.workspacePath, "autophysicist-output", session.id, "repairs", repairId, "original-derivation-review-handoff.json");
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`);
  await fs.writeFile(filePath, bytes, { flag: "wx" });
  return { path: filePath, byteSize: bytes.length, sha256: sha(bytes), schemaVersion: snapshot.schemaVersion };
}

/** Validate all identity, reset-witness and byte guards before restoring any field. */
export async function readDerivationReviewRepairSnapshot(
  session: ResearchSession, packet: ResearchRepairPacket, resolveSourcePath: SourcePathResolver = value => value,
  validationPhase: RecoveryValidationPhase = "persisted",
): Promise<DerivationReviewRecoveryBindings> {
  const binding = packet.derivationReviewContinuationSnapshot;
  if (packet.sourceGateId !== "derivation_review" || packet.status !== "active" || packet.targetStage !== "idea_selected" ||
      binding?.schemaVersion !== "derivation-review-repair-continuation-v1") {
    throw new Error("No bound Derivation Review RC recovery snapshot is available.");
  }
  const bytes = await fs.readFile(await verifiedPath(session, binding.path));
  if (bytes.length !== binding.byteSize || sha(bytes) !== binding.sha256) throw new Error("Derivation Review recovery snapshot hash mismatch.");
  const snapshot = JSON.parse(bytes.toString("utf8")) as DerivationReviewSnapshot;
  const rc = snapshot.rcInvalidation;
  if (snapshot.schemaVersion !== binding.schemaVersion || snapshot.sessionId !== session.id || snapshot.repairId !== packet.repairId ||
      !rc || packet.targetRoute !== rc.targetRoute || packet.targetStage !== rc.targetStage ||
      rc.retainedAuthoritySha256 !== retainedAuthoritySha(session.workflow) ||
      !matchesRcProjection(session.workflow, rc, derivationRouteProjectionSha, validationPhase) || hasPostReviewAuthority(session.workflow)) {
    throw new Error("Derivation Review recovery authority changed outside this packet's exact RC invalidation.");
  }
  if (!rc.sourceContext || JSON.stringify(rc.sourceContext) !== JSON.stringify(await sourceContextBinding(session, resolveSourcePath))) {
    throw new Error("Derivation Review recovery source documents, source bytes or prompt policy changed.");
  }
  if (snapshot.failedReview?.status !== "needs_revision" || snapshot.failedReview.repairRoute !== "research_target_contract" ||
      snapshot.failedReview.selectedIdeaId !== session.workflow.selectedIdeaId ||
      snapshot.failedReview.selectedPlanId !== snapshot.derivationBindings.selectedPlanId ||
      snapshot.failedReview.derivationId !== snapshot.derivationBindings.topDerivationId ||
      !snapshot.derivationBindings.plans.some(plan => plan.id === snapshot.derivationBindings.selectedPlanId) ||
      !snapshot.derivationBindings.derivations.some(note => note.id === snapshot.derivationBindings.topDerivationId)) {
    throw new Error("Derivation Review recovery lacks its exact selected plan, derivation or original non-passing review.");
  }
  for (const entry of snapshot.files) {
    const current = await fs.readFile(await verifiedPath(session, entry.path));
    if (current.length !== entry.byteSize || sha(current) !== entry.sha256) throw new Error(`Derivation Review recovery evidence changed: ${entry.path}`);
  }
  return structuredClone({ dataBindings: snapshot.dataBindings, rcInvalidation: rc,
    derivationBindings: snapshot.derivationBindings, failedReview: snapshot.failedReview });
}

export function restoreDerivationReviewRepairBindings(workflow: ResearchWorkflowState, bindings: DerivationReviewRecoveryBindings): void {
  restoreDataIntakeRepairBindings(workflow, bindings);
  for (const key of DERIVATION_BINDING_KEYS) delete workflow[key];
  Object.assign(workflow, structuredClone(bindings.derivationBindings));
  // No run, execution epoch, budget, repair lineage, or revision counter is copied.
}
