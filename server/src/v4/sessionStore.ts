import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { requireSafeSessionId, resolveSessionStorageTarget } from "../services/sessionIdentity.js";
import type { V4Session, V4SessionList, V4Store } from "./types.js";
import { manualProviderHash, validManualProvider, validCapacityPolicyAdoption, V4_STAGE_IDS } from "./contract.js";
import { emptySessionList, projectSessionSummary } from "./workspaceViews.js";
import { validForwardRuntimePolicyBinding } from "./forwardRuntimePolicy.js";
import { validContextRecoveryPolicy } from "./contextRecoveryPolicy.js";
import { validFlowHardeningPolicy } from "./flowHardeningPolicy.js";
import { validProgramAmendmentSession, validProgramAmendmentAdoptionTransition } from "./programAmendmentPolicy.js";
import { validContextEconomyPolicy } from "./contextEconomyPolicy.js";
import { validDataSourceDiscoveryPolicy } from "./dataSourceDiscoveryPolicy.js";
import { validRetrievalIncrementPolicy } from "./retrievalIncrementPolicy.js";
import { validDataSupplySession } from "./dataSupplyPolicy.js";
import { validContextAdmissionSession, contextAdmissionHash } from "./contextAdmissionPolicy.js";
import { validProviderInputAdmissionSession, validProviderInputAdmissionAdoptionTransition } from "./providerInputAdmission.js";
import { validContributionEvidenceBinding } from "./contributionEvidencePolicy.js";
import { validSessionRetrievalBudget } from "./workspaceRetrievalBudget.js";
import { validResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { validStageContinuityPolicy } from "./stageContinuityPolicy.js";
import { validEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { validSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";
import { validLiteratureAssessmentPolicy } from "./literatureAssessmentPolicy.js";
import { validIdeaAssessmentPolicy } from "./ideaAssessmentPolicy.js";
import { validDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { validDataDerivationAssessmentAdoptionSession, validDataDerivationAssessmentAdoptionTransition } from "./dataDerivationAssessmentAdoption.js";
import { validUnacceptedStageRecoveries, validUnacceptedStageRecoveryTransition } from "./unacceptedStageRecovery.js";
import { validMaintenanceStageRecoveries, validMaintenanceStageRecoveryTransition } from "./maintenanceStageRecovery.js";
import { validMaintenanceContextProbeHistory, validMaintenanceContextProbeTransition } from "./maintenanceContextProbe.js";

const JOURNAL_SCHEMA = "autophysicist-v4-session-revision-v1";
const SHA256 = /^[a-f0-9]{64}$/;
const REVISION_NAME = /^revision-(0|[1-9][0-9]*)\.json$/;
const LIST_MAX_SESSIONS = 1_000;
const LIST_MAX_REVISIONS = 10_000;
const LIST_MAX_REVISION_BYTES = 64 * 1024 * 1024;
const LIST_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
type ReadBudget = { remainingBytes: number };

interface RevisionRecord {
  schemaVersion: typeof JOURNAL_SCHEMA;
  sessionId: string;
  revision: number;
  previousSha256: string | null;
  payloadSha256: string;
  session: V4Session;
}

export class V4StoreConflictError extends Error {
  constructor(message = "The v4 session revision changed. Refresh before committing.") {
    super(message);
    this.name = "V4StoreConflictError";
  }
}

export class V4StoreIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "V4StoreIntegrityError";
  }
}

function requireV4Id(value: unknown): string {
  const id = requireSafeSessionId(value);
  if (!/^v4-[A-Za-z0-9]/.test(id)) throw new V4StoreIntegrityError("A v4-prefixed session id is required.");
  return id;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function requireJson(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (!value || typeof value !== "object" || ancestors.has(value)) {
    throw new V4StoreIntegrityError("Session snapshots must contain finite, non-cyclic JSON values.");
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new V4StoreIntegrityError("Session snapshots must contain plain JSON records.");
  }
  ancestors.add(value);
  for (const entry of Array.isArray(value) ? value : Object.values(value)) requireJson(entry, ancestors);
  ancestors.delete(value);
}

function validateSession(value: unknown, id: string, revision?: number): asserts value is V4Session {
  if (!value || typeof value !== "object") throw new V4StoreIntegrityError("Missing v4 session snapshot.");
  const session = value as V4Session;
  if (session.schemaVersion !== "autophysicist-v4-session-v1" || session.engine !== "v4-forward" || session.mode !== "simulation") {
    throw new V4StoreIntegrityError("Unsupported v4 session schema, engine or execution mode.");
  }
  if (requireV4Id(session.id) !== id || !Number.isSafeInteger(session.revision) || session.revision < 0
      || (revision !== undefined && session.revision !== revision)) {
    throw new V4StoreIntegrityError("Session id/revision does not match its journal identity.");
  }
  if (!SHA256.test(session.definitionSha256 ?? "") ||
      [session.workflowVersion, session.artifactProtocolVersion, session.budgetVersion].some((version) => typeof version !== "string" || !version.trim())) {
    throw new V4StoreIntegrityError("Missing version-bound v4 workflow definition.");
  }
  if ((session.stageProtocolId !== undefined || session.stageProtocolSha256 !== undefined) &&
      (typeof session.stageProtocolId !== "string" || !session.stageProtocolId.trim() || !SHA256.test(session.stageProtocolSha256 ?? ""))) {
    throw new V4StoreIntegrityError("Incomplete stage protocol identity.");
  }
  if ((session.manualProvider !== undefined || session.manualProviderSha256 !== undefined) &&
      (!session.stageProtocolId || !validManualProvider(session.manualProvider)
        || session.manualProviderSha256 !== manualProviderHash(session.manualProvider))) {
    throw new V4StoreIntegrityError("Invalid manual provider declaration or identity binding.");
  }
  requireJson(session);
  if (!validCapacityPolicyAdoption(session)) throw new V4StoreIntegrityError("Invalid fixed capacity policy adoption receipt.");
  if (!validForwardRuntimePolicyBinding(session)) throw new V4StoreIntegrityError("Invalid pinned forward runtime policy.");
  if (!validContextRecoveryPolicy(session.contextRecoveryPolicy)) throw new V4StoreIntegrityError("Invalid context recovery policy.");
  if (!validFlowHardeningPolicy(session.flowHardeningPolicy)) throw new V4StoreIntegrityError("Invalid flow hardening policy.");
  if (!validProgramAmendmentSession(session)) throw new V4StoreIntegrityError("Invalid program amendment policy or adoption receipt.");
  if (!validContextEconomyPolicy(session.contextEconomyPolicy)) throw new V4StoreIntegrityError("Invalid context economy policy.");
  if (!validDataSourceDiscoveryPolicy(session.dataSourceDiscoveryPolicy) || !validRetrievalIncrementPolicy(session.retrievalIncrementPolicy)) throw new V4StoreIntegrityError("Invalid discovery or retrieval increment policy.");
  if (!validDataSupplySession(session)) throw new V4StoreIntegrityError("Invalid data supply policy.");
  if (!validResponseRecoveryPolicy(session.responseRecoveryPolicy)) throw new V4StoreIntegrityError("Invalid response recovery policy.");
  if (!validStageContinuityPolicy(session.stageContinuityPolicy)) throw new V4StoreIntegrityError("Invalid stage continuity policy.");
  if (!validEvidenceIntegrityPolicy(session.evidenceIntegrityPolicy)) throw new V4StoreIntegrityError("Invalid evidence integrity policy.");
  if (!validSourceAssessmentPolicy(session.sourceAssessmentPolicy)) throw new V4StoreIntegrityError("Invalid Source assessment policy.");
  if (!validLiteratureAssessmentPolicy(session.literatureAssessmentPolicy)) throw new V4StoreIntegrityError("Invalid Literature assessment policy.");
  if (!validIdeaAssessmentPolicy(session.ideaAssessmentPolicy)) throw new V4StoreIntegrityError("Invalid Idea assessment policy.");
  if (!validDataDerivationAssessmentPolicy(session.dataDerivationAssessmentPolicy)) throw new V4StoreIntegrityError("Invalid Data and Derivation assessment policy.");
  if (!validDataDerivationAssessmentAdoptionSession(session)) throw new V4StoreIntegrityError("Invalid Data and Derivation assessment adoption receipt.");
  if (!validUnacceptedStageRecoveries(session)) throw new V4StoreIntegrityError("Invalid unaccepted-stage recovery receipt.");
  if (!validMaintenanceStageRecoveries(session)) throw new V4StoreIntegrityError("Invalid maintenance-stage recovery receipt.");
  if (!validMaintenanceContextProbeHistory(session)) throw new V4StoreIntegrityError("Invalid exact maintenance context probe history.");
  if (session.contributionEvidencePolicy !== undefined && !validContributionEvidenceBinding(session.contributionEvidencePolicy))
    throw new V4StoreIntegrityError("Invalid contribution evidence policy.");
  for (const [index, attempt] of session.attempts.entries()) if (!validSessionRetrievalBudget(attempt.workspaceRetrievalBudget, session, index))
    throw new V4StoreIntegrityError("Invalid frozen request retrieval budget.");
  if (!validContextAdmissionSession(session)) throw new V4StoreIntegrityError("Invalid context admission policy.");
  if (!validProviderInputAdmissionSession(session)) throw new V4StoreIntegrityError("Invalid provider input admission policy or adoption receipt.");
  if (session.stageStopBoundary !== undefined && (!session.stageStopBoundary
    || Object.keys(session.stageStopBoundary).sort().join() !== "afterStageId,paused"
    || !V4_STAGE_IDS.includes(session.stageStopBoundary.afterStageId) || typeof session.stageStopBoundary.paused !== "boolean"))
    throw new V4StoreIntegrityError("Invalid persisted operator stage boundary.");
}

function requireSameIdentity(previous: V4Session, next: V4Session): void {
  const historyKinds = ["supplement_history_record", "supplement_history_manifest", "supplement_history_reading_note"];
  const compact = (session: V4Session) => (session as V4Session & { __v4CompactStorage?: { schemaVersion: string; slots: Array<{ kind: string; index: number; blob: unknown }> } }).__v4CompactStorage;
  // Parent primary admissions use stable identities even when their large content is compacted into blobs.
  const primary = (artifact: V4Session["artifacts"][number]) => artifact.id.startsWith("parent-primary:") || artifact.kind === "parent_primary_reuse_manifest";
  for (const artifact of previous.artifacts.filter(primary)) {
    const retained = next.artifacts.find(item => item.id === artifact.id);
    const originalBlob = compact(previous)?.slots.find(slot => slot.kind === "artifact_content" && slot.index === previous.artifacts.indexOf(artifact))?.blob;
    const retainedBlob = retained && compact(next)?.slots.find(slot => slot.kind === "artifact_content" && slot.index === next.artifacts.indexOf(retained))?.blob;
    if (!retained || JSON.stringify(retained) !== JSON.stringify(artifact) || JSON.stringify(originalBlob) !== JSON.stringify(retainedBlob))
      throw new V4StoreIntegrityError("Admitted parent primary originals, descriptors and manifest are immutable and cannot be removed.");
  }
  const primaryAdditions = next.artifacts.filter(item => primary(item) && !previous.artifacts.some(old => old.id === item.id));
  if (primaryAdditions.length) {
    if (previous.artifacts.some(primary) || !previous.forkedFrom || previous.status !== "paused" || !previous.forwardOperatorPaused
      || previous.terminal || previous.totalRequests || previous.attempts.length || previous.activeAttemptId || previous.activeCommandKey
      || previous.pendingWorkspaceTool || previous.commands.some(item => item.status === "running")
      || !["data_need_check", "data_contract"].includes(previous.stageId) || previous.stageId !== previous.forkedFrom.startStageId
      || primaryAdditions.filter(item => item.kind === "parent_primary_reuse_manifest").length !== 1)
      throw new V4StoreIntegrityError("Parent primary admission belongs only to a pristine paused Data fork with one manifest.");
    const restored = structuredClone(next);
    restored.artifacts = restored.artifacts.filter(item => !primaryAdditions.some(added => added.id === item.id));
    restored.revision = previous.revision;
    const wire = compact(restored);
    if (wire) wire.slots = wire.slots.filter(slot => slot.kind !== "artifact_content" || slot.index < previous.artifacts.length);
    if (JSON.stringify(restored) !== JSON.stringify(previous))
      throw new V4StoreIntegrityError("Parent primary admission cannot change science, requests, state, time or budgets.");
  }
  for (const artifact of previous.artifacts.filter(item => historyKinds.includes(item.kind))) {
    const retained = next.artifacts.find(item => item.id === artifact.id);
    const originalBlob = compact(previous)?.slots.find(slot => slot.kind === "artifact_content" && slot.index === previous.artifacts.indexOf(artifact))?.blob;
    const retainedBlob = retained && compact(next)?.slots.find(slot => slot.kind === "artifact_content" && slot.index === next.artifacts.indexOf(retained))?.blob;
    if (!retained || JSON.stringify(retained) !== JSON.stringify(artifact) || JSON.stringify(originalBlob) !== JSON.stringify(retainedBlob))
      throw new V4StoreIntegrityError("Admitted supplement history and reading notes are immutable and cannot be removed.");
  }
  const admissionKinds = historyKinds.slice(0, 2);
  const additions = next.artifacts.filter(item => admissionKinds.includes(item.kind) && !previous.artifacts.some(old => old.id === item.id));
  if (additions.length) {
    if (previous.artifacts.some(item => admissionKinds.includes(item.kind)) || !previous.forkedFrom || previous.status !== "paused"
      || !previous.forwardOperatorPaused || previous.terminal || previous.totalRequests || previous.attempts.length
      || previous.activeAttemptId || previous.activeCommandKey || previous.pendingWorkspaceTool
      || previous.commands.some(item => item.status === "running") || !["data_need_check", "data_contract"].includes(previous.stageId))
      throw new V4StoreIntegrityError("Supplement history admission belongs only to a pristine paused Data fork.");
    const restored = structuredClone(next);
    restored.artifacts = restored.artifacts.filter(item => !additions.some(added => added.id === item.id));
    restored.revision = previous.revision;
    const wire = compact(restored);
    if (wire) wire.slots = wire.slots.filter(slot => slot.kind !== "artifact_content" || slot.index < previous.artifacts.length);
    if (JSON.stringify(restored) !== JSON.stringify(previous))
      throw new V4StoreIntegrityError("History admission cannot change science, requests, state, time or budgets.");
  }
  if (!validProviderInputAdmissionAdoptionTransition(previous, next))
    throw new V4StoreIntegrityError("Provider input admission must preserve its creation binding, immutable adoption receipt and exact paused checkpoint.");
  if (!validMaintenanceContextProbeTransition(previous, next)) throw new V4StoreIntegrityError("A saved maintenance request and its one-probe binding cannot be changed.");
  if (!validMaintenanceStageRecoveryTransition(previous, next))
    throw new V4StoreIntegrityError("Maintenance-stage recovery must preserve its exact paused checkpoint, immutable history and explicitly bounded grant.");
  if (!validUnacceptedStageRecoveryTransition(previous, next))
    throw new V4StoreIntegrityError("Unaccepted-stage recovery must preserve its exact paused checkpoint, rejected history, scientific authorities and existing budgets.");
  if (!validDataDerivationAssessmentAdoptionTransition(previous, next))
    throw new V4StoreIntegrityError("Data and Derivation adoption requires an immutable receipt and the exact paused snapshot; science, calls, state and deadlines cannot change.");
  if (JSON.stringify(previous.dataDerivationAssessmentPolicy) !== JSON.stringify(next.dataDerivationAssessmentPolicy))
    throw new V4StoreIntegrityError("Data and Derivation assessment policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.ideaAssessmentPolicy) !== JSON.stringify(next.ideaAssessmentPolicy))
    throw new V4StoreIntegrityError("Idea assessment policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.literatureAssessmentPolicy) !== JSON.stringify(next.literatureAssessmentPolicy))
    throw new V4StoreIntegrityError("Literature assessment policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.sourceAssessmentPolicy) !== JSON.stringify(next.sourceAssessmentPolicy))
    throw new V4StoreIntegrityError("Source assessment policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.evidenceIntegrityPolicy) !== JSON.stringify(next.evidenceIntegrityPolicy))
    throw new V4StoreIntegrityError("Evidence integrity policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.stageContinuityPolicy) !== JSON.stringify(next.stageContinuityPolicy))
    throw new V4StoreIntegrityError("Stage continuity policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.responseRecoveryPolicy) !== JSON.stringify(next.responseRecoveryPolicy))
    throw new V4StoreIntegrityError("Response recovery policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.contributionEvidencePolicy) !== JSON.stringify(next.contributionEvidencePolicy))
    throw new V4StoreIntegrityError("Contribution evidence policy is creation-only and immutable, including historical absence.");
  for (const attempt of previous.attempts) {
    const current = next.attempts.find(item => item.id === attempt.id);
    if (!current || JSON.stringify(attempt.workspaceRetrievalBudget) !== JSON.stringify(current.workspaceRetrievalBudget))
      throw new V4StoreIntegrityError("A prepared request's retrieval budget is immutable, including historical absence.");
  }
  if (previous.contextAdmissionPolicy !== undefined || previous.contextAdmissionAdoption !== undefined) {
    if (JSON.stringify(previous.contextAdmissionPolicy) !== JSON.stringify(next.contextAdmissionPolicy)
      || JSON.stringify(previous.contextAdmissionAdoption) !== JSON.stringify(next.contextAdmissionAdoption))
      throw new V4StoreIntegrityError("Context admission policy and its adoption are immutable after binding.");
  } else if (next.contextAdmissionPolicy !== undefined || next.contextAdmissionAdoption !== undefined) {
    const a = next.contextAdmissionAdoption;
    if (!a || previous.terminal || previous.status !== "paused" || !previous.forwardOperatorPaused || previous.activeAttemptId
      || previous.activeCommandKey || previous.pendingWorkspaceTool || previous.commands.some(c => c.status === "running")
      || a.previousRevision !== previous.revision || a.adoptedAt < previous.lastObservedAt
      || !Object.hasOwn(previous, "__v4CompactStorage") && a.previousSessionSha256 !== contextAdmissionHash(previous))
      throw new V4StoreIntegrityError("Context admission adoption requires an exact immutable paused checkpoint.");
    // Compact slots bind their exact blobs through the journal; the controller
    // records the hydrated hash. No scientific payload slot may change here.
    const restored = structuredClone(next); delete restored.contextAdmissionPolicy; delete restored.contextAdmissionAdoption; restored.revision = previous.revision;
    if (JSON.stringify(restored) !== JSON.stringify(previous)) throw new V4StoreIntegrityError("Context adoption cannot rewrite science, calls, execution or deadlines.");
  }
  if (JSON.stringify(previous.linkedContinuation) !== JSON.stringify(next.linkedContinuation))
    throw new V4StoreIntegrityError("Linked continuation origin is creation-only and immutable.");
  if (JSON.stringify(previous.forkedFrom) !== JSON.stringify(next.forkedFrom))
    throw new V4StoreIntegrityError("Forked checkpoint origin is creation-only and immutable.");
  if (JSON.stringify(previous.flowHardeningPolicy) !== JSON.stringify(next.flowHardeningPolicy))
    throw new V4StoreIntegrityError("An existing session cannot change its flow hardening policy.");
  if (!validProgramAmendmentAdoptionTransition(previous, next))
    throw new V4StoreIntegrityError("Program amendment policy adoption must preserve the exact paused checkpoint and immutable history.");
  if (JSON.stringify(previous.contextRecoveryPolicy) !== JSON.stringify(next.contextRecoveryPolicy))
    throw new V4StoreIntegrityError("Context recovery policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.contextEconomyPolicy) !== JSON.stringify(next.contextEconomyPolicy))
    throw new V4StoreIntegrityError("Context economy policy is creation-only and immutable, including historical absence.");
  for (const key of ["dataSourceDiscoveryPolicy", "retrievalIncrementPolicy"] as const) if (JSON.stringify(previous[key]) !== JSON.stringify(next[key]))
    throw new V4StoreIntegrityError(`${key} is creation-only and immutable, including historical absence.`);
  if (JSON.stringify(previous.dataSupplyPolicy) !== JSON.stringify(next.dataSupplyPolicy))
    throw new V4StoreIntegrityError("Data supply policy is creation-only and immutable, including historical absence.");
  if (JSON.stringify(previous.forwardRuntimePolicy) !== JSON.stringify(next.forwardRuntimePolicy))
    throw new V4StoreIntegrityError("Forward runtime policy is creation-only and immutable, including historical absence.");
  if (previous.forwardCompletion && (!next.forwardCompletion
    || JSON.stringify(previous.forwardCompletion.issues) !== JSON.stringify(next.forwardCompletion.issues.slice(0, previous.forwardCompletion.issues.length))))
    throw new V4StoreIntegrityError("Forward degradation records are append-only.");
  for (const key of ["id", "definitionSha256", "workflowVersion", "artifactProtocolVersion", "budgetVersion", "stageProtocolId", "stageProtocolSha256", "manualProviderSha256", "createdAt"] as const) {
    if (previous[key] !== next[key]) throw new V4StoreIntegrityError(`An existing session cannot change ${key}.`);
  }
  if (previous.capacityPolicyAdoption !== undefined) {
    if (JSON.stringify(previous.capacityPolicyAdoption) !== JSON.stringify(next.capacityPolicyAdoption))
      throw new V4StoreIntegrityError("An existing capacity policy adoption receipt is immutable.");
  } else if (next.capacityPolicyAdoption !== undefined) {
    if (next.capacityPolicyAdoption.previousRevision !== previous.revision
      || next.capacityPolicyAdoption.adoptedAt < previous.lastObservedAt
      || previous.terminal || !["ready", "paused"].includes(previous.status)
      || previous.stageId === "program_execution"
      || previous.activeAttemptId !== null || previous.activeCommandKey !== null || previous.commands.some(command => command.status === "running"))
      throw new V4StoreIntegrityError("Capacity adoption requires an exact idle, nonterminal checkpoint.");
    const restored = structuredClone(next);
    delete restored.capacityPolicyAdoption;
    restored.revision = previous.revision;
    if (JSON.stringify(restored) !== JSON.stringify(previous))
      throw new V4StoreIntegrityError("Capacity adoption cannot rewrite research history, state or budgets.");
  }
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  return normalize(left) === normalize(right);
}

/** Reject existing symlinks/junctions in every path component, not just the leaf. */
async function requireDirectoryChain(directory: string, create: boolean): Promise<boolean> {
  const resolved = path.resolve(directory);
  const root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) {
      if (!isMissing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); }
      catch (mkdirError) { if ((mkdirError as NodeJS.ErrnoException).code !== "EEXIST") throw mkdirError; }
      info = await fs.lstat(current);
    }
    if (info.isSymbolicLink() || !info.isDirectory() || !samePath(await fs.realpath(current), current)) {
      throw new V4StoreIntegrityError(`Unsafe session directory: ${current}`);
    }
  }
  return true;
}

async function readPlainFile(filename: string, budget?: ReadBudget): Promise<string> {
  const before = await fs.lstat(filename);
  if (before.isSymbolicLink() || !before.isFile() || !samePath(await fs.realpath(filename), filename)) {
    throw new V4StoreIntegrityError(`Unsafe revision file: ${filename}`);
  }
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new V4StoreIntegrityError("Revision file changed while opening it.");
    }
    if (budget && (opened.size > LIST_MAX_REVISION_BYTES || opened.size > budget.remainingBytes))
      throw new V4StoreIntegrityError("Passive metadata listing exceeded its bounded journal read allowance.");
    const bytes = await handle.readFile();
    if (budget) {
      if (bytes.byteLength > LIST_MAX_REVISION_BYTES || bytes.byteLength > budget.remainingBytes)
        throw new V4StoreIntegrityError("Passive metadata listing exceeded its bounded journal read allowance.");
      budget.remainingBytes -= bytes.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally { await handle.close(); }
}

/**
 * Append-only snapshots: no mutable HEAD, no delete-before-rename, no instance-only
 * lock. Publishing revision N uses an exclusive hard link on the same filesystem;
 * concurrent processes targeting N have exactly one winner. The application must
 * still treat this directory as engine-owned, not as an adversarial filesystem sandbox.
 */
export class V4SessionStore implements V4Store {
  readonly rootPath: string;

  constructor(rootPath: string) {
    if (typeof rootPath !== "string" || !rootPath.trim()) throw new V4StoreIntegrityError("An explicit store root is required.");
    this.rootPath = path.resolve(rootPath);
  }

  private directory(id: string): string {
    return resolveSessionStorageTarget(this.rootPath, requireV4Id(id));
  }

  private async readLatest(id: string, budget?: ReadBudget): Promise<RevisionRecord | null> {
    const directory = this.directory(id);
    if (!await requireDirectoryChain(directory, false)) return null;
    const names = await fs.readdir(directory);
    if (budget && names.length > LIST_MAX_REVISIONS) throw new V4StoreIntegrityError("Session journal exceeds the passive listing revision allowance.");
    const revisions: Array<{ name: string; revision: number }> = [];
    for (const name of names) {
      const match = REVISION_NAME.exec(name);
      if (!match) {
        if (/^revision-/i.test(name)) throw new V4StoreIntegrityError("Malformed revision filename.");
        continue; // Unpublished .pending-* files never become accepted state.
      }
      const revision = Number(match[1]);
      if (!Number.isSafeInteger(revision)) throw new V4StoreIntegrityError("Invalid journal revision number.");
      revisions.push({ name, revision });
    }
    revisions.sort((left, right) => left.revision - right.revision);
    let previous: RevisionRecord | null = null;
    for (let index = 0; index < revisions.length; index += 1) {
      const entry = revisions[index];
      if (entry.revision !== index) throw new V4StoreIntegrityError("The session revision journal has a gap.");
      await requireDirectoryChain(directory, false);
      let record: RevisionRecord;
      try { record = JSON.parse(await readPlainFile(path.join(directory, entry.name), budget)) as RevisionRecord; }
      catch (error) {
        if (error instanceof V4StoreIntegrityError) throw error;
        throw new V4StoreIntegrityError(`Unreadable revision ${entry.revision}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!record || record.schemaVersion !== JOURNAL_SCHEMA || record.sessionId !== id || record.revision !== entry.revision
          || record.previousSha256 !== (previous?.payloadSha256 ?? null) || !SHA256.test(record.payloadSha256 ?? "")) {
        throw new V4StoreIntegrityError("Invalid revision envelope or previous-snapshot binding.");
      }
      validateSession(record.session, id, entry.revision);
      if (hash(JSON.stringify(record.session)) !== record.payloadSha256) throw new V4StoreIntegrityError("Session snapshot hash mismatch.");
      if (previous) requireSameIdentity(previous.session, record.session);
      previous = record;
    }
    return previous;
  }

  async read(id: string): Promise<V4Session | null> {
    return (await this.readLatest(id))?.session ?? null;
  }

  async list(): Promise<V4SessionList> {
    const result = emptySessionList();
    if (!await requireDirectoryChain(this.rootPath, false)) return result;
    const names = (await fs.readdir(this.rootPath)).filter(name => name.startsWith("v4-"));
    if (names.length > LIST_MAX_SESSIONS) throw new V4StoreIntegrityError("Too many session entries for one bounded passive listing; no partial list was returned.");
    const budget: ReadBudget = { remainingBytes: LIST_MAX_TOTAL_BYTES };
    for (const name of names.sort()) {
      let id = "v4-unrecognized-entry";
      try {
        id = requireV4Id(name);
        const latest = await this.readLatest(id, budget);
        if (!latest) throw new V4StoreIntegrityError("No committed revision found for an existing session entry.");
        result.sessions.push(projectSessionSummary(latest.session));
      } catch {
        // Do not expose OS paths or silently turn damaged, unreadable or oversized records into an empty list.
        result.issues.push({ sessionId: id, code: "integrity_error",
          message: "Session metadata could not be safely verified within the listing bounds. Open/repair explicitly; it was not recovered or modified." });
      }
    }
    result.sessions.sort((a, b) => b.lastObservedAt - a.lastObservedAt || a.id.localeCompare(b.id));
    return result;
  }

  async create(session: V4Session): Promise<void> {
    const id = requireV4Id(session.id);
    validateSession(session, id, 0);
    // Take an owned JSON copy before any await; callers cannot mutate a pending write.
    const snapshot = JSON.parse(JSON.stringify(session)) as V4Session;
    if (await this.readLatest(id)) throw new V4StoreConflictError("The v4 session already exists.");
    await this.publish(snapshot, null);
  }

  async commit(id: string, expectedRevision: number, next: V4Session): Promise<void> {
    requireV4Id(id);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !Number.isSafeInteger(expectedRevision + 1)) {
      throw new V4StoreIntegrityError("An exact non-negative expected revision is required.");
    }
    validateSession(next, id, expectedRevision + 1);
    const snapshot = JSON.parse(JSON.stringify(next)) as V4Session;
    const previous = await this.readLatest(id);
    if (!previous || previous.revision !== expectedRevision) throw new V4StoreConflictError();
    requireSameIdentity(previous.session, snapshot);
    await this.publish(snapshot, previous.payloadSha256);
  }

  private async publish(session: V4Session, previousSha256: string | null): Promise<void> {
    const directory = this.directory(session.id);
    await requireDirectoryChain(directory, true);
    const temporary = path.join(directory, `.pending-${randomUUID()}`);
    const destination = path.join(directory, `revision-${session.revision}.json`);
    const record: RevisionRecord = {
      schemaVersion: JOURNAL_SCHEMA, sessionId: session.id, revision: session.revision,
      previousSha256, payloadSha256: hash(JSON.stringify(session)), session,
    };
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      try { await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8"); await handle.sync(); }
      finally { await handle.close(); }
      await requireDirectoryChain(directory, false);
      const temporaryInfo = await fs.lstat(temporary);
      if (!temporaryInfo.isFile() || temporaryInfo.isSymbolicLink() || !samePath(await fs.realpath(temporary), temporary)) {
        throw new V4StoreIntegrityError("Unsafe unpublished revision file.");
      }
      try { await fs.link(temporary, destination); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new V4StoreConflictError();
        throw error; // Unsupported/failed publication leaves the old revision authoritative.
      }
    } finally {
      // Remove only our own unpublished name; never delete/overwrite a revision.
      // A locked leftover is harmless and is ignored by every reader.
      await fs.unlink(temporary).catch(() => undefined);
    }
  }
}
