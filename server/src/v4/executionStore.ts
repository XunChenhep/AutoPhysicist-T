import { randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { executionHash, executionCanonical, validateExecutionLimits, V4ExecutionConflictError, V4ExecutionInputError, type V4ExecutionLimits } from "./programPackage.js";

export interface V4ExecutionScope {
  schemaVersion: "v4-execution-scope-v1";
  sessionId: string;
  stageId: "program_execution" | "computation_review";
  inputFingerprint: string;
  packageArtifactId: string;
  packageArtifactSha256: string;
  packageSha256: string;
  runtimeAmendment?: { artifactId: string; artifactSha256: string };
  programAmendment?: { basePackageArtifactId: string; basePackageArtifactSha256: string };
  hardDeadlineAt?: number;
  codeFiles: Array<{ relativePath: string; sha256: string; bytes: number }>;
  inputs: Array<{ evidenceArtifactId: string; selector: string; relativePath: string; sha256: string; bytes: number }>;
  outputContracts: Array<{ id: string; relativePath: string; kind: string; claimIds: string[] }>;
  interpreter: { executable: string; sha256: string };
  workspace: { sessionRoot: string; runDirectoryLayout: "run-N/work" };
  command: { entryPoint: string; arguments: string[]; argv: string[]; wrapperSha256: string; shell: false };
  environment: { inheritedNames: string[]; values: Record<string, string>; localDirectories: string[]; installDependencies: false };
  limits: V4ExecutionLimits;
  isolation: "host_execution_not_sandboxed";
  enforcement: { network: "not_authorized_not_os_enforced"; hostFilesystem: "not_isolated"; memory: "not_enforced"; processTreeTermination: "best_effort"; outputMonitoring: "periodic_not_filesystem_quota" };
  scopeSha256: string;
}

export interface V4ExecutionFileReceipt {
  relativePath: string;
  sha256: string;
  bytes: number;
  contentBase64: string;
  /** Present only when the exact bytes round-trip through strict UTF-8 without binary controls. */
  text?: string;
}

/** A bounded, non-atomic directory traversal, never a claim about the process's true peak. */
export interface V4ExecutionInventoryObservation {
  phase: "live_monitor" | "final_capture";
  startedAt: number;
  finishedAt: number;
  outcome: "complete" | "limit_exceeded" | "scan_error";
  outputBytes: number;
  outputFiles: number;
  files: Array<{ relativePath: string; bytes: number }>;
  omittedFiles: number;
  omittedBytes: number;
}

export interface V4ExecutionResourceObservations {
  schemaVersion: "v4-execution-resource-observations-v1";
  semantics: "non_atomic_samples_not_process_peak";
  intervalMs: 50;
  inventorySamples: number;
  maxObservedBytes: V4ExecutionInventoryObservation | null;
  maxObservedFiles: V4ExecutionInventoryObservation | null;
  finalInventory: V4ExecutionInventoryObservation | null;
  firstWorkspaceLimit: V4ExecutionInventoryObservation | null;
  firstInventoryError: V4ExecutionInventoryObservation | null;
  stdoutLimit: { observedAt: number; observedBytes: number; limitBytes: number } | null;
  stderrLimit: { observedAt: number; observedBytes: number; limitBytes: number } | null;
}

export interface V4ExecutionReceipt {
  schemaVersion: "v4-execution-receipt-v1";
  provenance: "engine_observed_host_execution";
  isolation: "host_execution_not_sandboxed";
  sessionId: string;
  /** Absent on historical receipts, whose execution stage was Program Execution. */
  stageId?: "program_execution" | "computation_review";
  runId: string;
  scopeSha256: string;
  inputFingerprint: string;
  packageArtifactId: string;
  packageArtifactSha256: string;
  packageSha256: string;
  runtimeAmendment?: { artifactId: string; artifactSha256: string };
  programAmendment?: { basePackageArtifactId: string; basePackageArtifactSha256: string };
  status: "completed" | "failed" | "timed_out" | "output_limit" | "cancelled" | "interrupted_unknown";
  executionTiming?: { initialDeadlineAt: number; effectiveDeadlineAt: number; extensions: V4ExecutionDeadlineExtension[]; deliveries: V4ExecutionDeadlineDelivery[] };
  /** Absent on historical receipts; never synthesized while reading or rehashed retroactively. */
  resourceObservations?: V4ExecutionResourceObservations;
  startedAt: number;
  processStarted: boolean;
  processExitConfirmed: boolean;
  finishedAt: number;
  exitCode: number | null;
  signal: string | null;
  stdout: V4ExecutionFileReceipt & { observedBytes: number; truncated: boolean };
  stderr: V4ExecutionFileReceipt & { observedBytes: number; truncated: boolean };
  codeFiles: V4ExecutionScope["codeFiles"];
  inputs: V4ExecutionScope["inputs"];
  outputs: Array<V4ExecutionFileReceipt & { outputId: string | null }>;
  missingOutputIds: string[];
  issues: string[];
  processTreeTermination: "not_requested" | "best_effort_requested";
  scientificValidation: "not_performed";
  receiptSha256: string;
}

export interface V4ExecutionAttempt {
  runId: string;
  requestIdSha256: string;
  ownerId: string;
  ownerPid: number;
  childPid: number | null;
  status: "reserved" | "running" | V4ExecutionReceipt["status"];
  scope: V4ExecutionScope;
  /** Historical per-run human approvals remain unchanged; task-intent runs never invent one. */
  approvedAt?: number;
  initiatedAt?: number;
  initiation?: "task_start_or_continue";
  startedAt: number | null;
  deadlineAt: number;
  deadlineExtensions?: V4ExecutionDeadlineExtension[];
  deadlineDeliveries?: V4ExecutionDeadlineDelivery[];
  receipt: V4ExecutionReceipt | null;
  control?: { requestIdSha256: string; kind: "recover" | "cancel" };
}

export interface V4ExecutionDeadlineExtension {
  requestIdSha256: string;
  recordedAt: number;
  additionalMs: 1800000 | 3600000;
  previousDeadlineAt: number;
  effectiveDeadlineAt: number;
  provenance: "explicit_user_extension";
  expectedExecutionRevision?: number;
  expectedDeadlineAt?: number;
  expectedResearchRevision?: number;
}

export interface V4ExecutionDeadlineDelivery {
  requestIdSha256: string;
  recordedAt: number;
  status: "applied" | "not_applied";
  reason: string | null;
}

export const executionInitiatedAt = (attempt: V4ExecutionAttempt): number => attempt.initiatedAt ?? attempt.approvedAt!;
export function executionEffectiveDeadline(attempt: V4ExecutionAttempt): number {
  let deadline = Math.min(executionInitiatedAt(attempt) + attempt.scope.limits.timeoutMs, attempt.scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER);
  for (const extension of attempt.deadlineExtensions ?? []) {
    if (!attempt.deadlineDeliveries?.some(delivery => delivery.requestIdSha256 === extension.requestIdSha256 && delivery.status === "applied")) break;
    deadline = extension.effectiveDeadlineAt;
  }
  return deadline;
}

export interface V4ExecutionJournal {
  schemaVersion: "v4-execution-journal-v1";
  sessionId: string;
  revision: number;
  attemptLimit: number;
  attempts: V4ExecutionAttempt[];
}

export function requireExecutionSessionId(value: unknown): string {
  if (typeof value !== "string" || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value) || value.length > 160)
    throw new V4ExecutionInputError("An exact safe v4 session identity is required.");
  return value;
}

const samePath = (left: string, right: string) => (process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right);
export async function requireExecutionDirectory(directory: string, create = false): Promise<boolean> {
  const absolute = path.resolve(directory);
  let current = path.parse(absolute).root;
  for (const segment of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure; }
      info = await fs.lstat(current);
    }
    if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await fs.realpath(current), current))
      throw new V4ExecutionInputError("Execution directory is not an exact non-linked directory.");
  }
  return true;
}

export async function readExecutionFile(filename: string, maxBytes: number, publishedJournal = false): Promise<Buffer> {
  if (!await requireExecutionDirectory(path.dirname(filename))) throw new V4ExecutionInputError("Required execution file directory is missing.");
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || (!publishedJournal && before.nlink !== 1) || before.size > maxBytes || !samePath(await fs.realpath(filename), path.resolve(filename)))
    throw new V4ExecutionInputError("Execution file is linked, oversized, or not a regular file.");
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || (!publishedJournal && opened.nlink !== 1))
      throw new V4ExecutionInputError("Execution file changed while opening.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      size += chunk.length;
      if (size > maxBytes) throw new V4ExecutionInputError("Execution file exceeded its byte limit while reading.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally { await handle.close(); }
}

function validateResourceObservations(receipt: Omit<V4ExecutionReceipt, "receiptSha256">, scope: Omit<V4ExecutionScope, "scopeSha256">): void {
  const observations = receipt.resourceObservations;
  if (observations === undefined) return;
  const invalid = () => { throw new V4ExecutionInputError("Execution resource observations are inconsistent with their bounded samples, limits, or receipt."); };
  const natural = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  const observedTime = (value: unknown): value is number => natural(value) && value >= receipt.startedAt && value <= receipt.finishedAt;
  const only = (value: object, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
  if (!observations || observations.schemaVersion !== "v4-execution-resource-observations-v1"
    || observations.semantics !== "non_atomic_samples_not_process_peak" || observations.intervalMs !== 50
    || !natural(observations.inventorySamples)
    || !only(observations, ["schemaVersion", "semantics", "intervalMs", "inventorySamples", "maxObservedBytes", "maxObservedFiles", "finalInventory", "firstWorkspaceLimit", "firstInventoryError", "stdoutLimit", "stderrLimit"])) invalid();
  const samples = [observations.maxObservedBytes, observations.maxObservedFiles, observations.finalInventory,
    observations.firstWorkspaceLimit, observations.firstInventoryError];
  for (const sample of samples) {
    if (sample === null) continue;
    if (!sample || !["live_monitor", "final_capture"].includes(sample.phase)
      || !observedTime(sample.startedAt) || !observedTime(sample.finishedAt) || sample.finishedAt < sample.startedAt
      || !["complete", "limit_exceeded", "scan_error"].includes(sample.outcome)
      || !natural(sample.outputBytes) || !natural(sample.outputFiles) || sample.outputFiles > scope.limits.outputFiles + 1
      || !natural(sample.omittedBytes) || !natural(sample.omittedFiles)
      || !Array.isArray(sample.files) || sample.files.length > 128
      || !only(sample, ["phase", "startedAt", "finishedAt", "outcome", "outputBytes", "outputFiles", "files", "omittedFiles", "omittedBytes"])) invalid();
    let bytes = 0; const paths = new Set<string>();
    for (const file of sample.files) {
      if (!file || typeof file.relativePath !== "string" || !file.relativePath || file.relativePath.length > 256
        || paths.has(file.relativePath) || !natural(file.bytes) || !only(file, ["relativePath", "bytes"])) invalid();
      paths.add(file.relativePath); bytes += file.bytes;
    }
    const exceeded = sample.outputBytes > scope.limits.outputBytes || sample.outputFiles > scope.limits.outputFiles;
    if (bytes + sample.omittedBytes !== sample.outputBytes || sample.files.length + sample.omittedFiles !== sample.outputFiles
      || (sample.omittedFiles === 0 && sample.omittedBytes !== 0)
      || (sample.outcome === "limit_exceeded") !== exceeded) invalid();
  }
  const present = samples.filter((sample): sample is V4ExecutionInventoryObservation => sample !== null);
  if ((observations.inventorySamples === 0) !== (present.length === 0)
    || present.length > 0 && (!observations.maxObservedBytes || !observations.maxObservedFiles)
    || observations.finalInventory && observations.finalInventory.phase !== "final_capture"
    || observations.firstWorkspaceLimit && observations.firstWorkspaceLimit.outcome !== "limit_exceeded"
    || observations.firstInventoryError && observations.firstInventoryError.outcome !== "scan_error"
    || present.some(sample => sample.outputBytes > observations.maxObservedBytes!.outputBytes || sample.outputFiles > observations.maxObservedFiles!.outputFiles
      || sample.outcome === "limit_exceeded" && !observations.firstWorkspaceLimit || sample.outcome === "scan_error" && !observations.firstInventoryError)) invalid();
  for (const name of ["stdout", "stderr"] as const) {
    const stream = receipt[name], event = observations[`${name}Limit`], limit = scope.limits[`${name}Bytes`];
    if (!natural(stream.observedBytes) || stream.observedBytes < stream.bytes || stream.bytes > limit
      || stream.truncated !== (stream.observedBytes > stream.bytes) || (event !== null) !== (stream.observedBytes > limit)) invalid();
    if (event !== null && (!event || !observedTime(event.observedAt) || !natural(event.observedBytes)
      || event.observedBytes <= limit || event.observedBytes > stream.observedBytes || event.limitBytes !== limit
      || !only(event, ["observedAt", "observedBytes", "limitBytes"]))) invalid();
  }
  if (receipt.status === "output_limit" && !observations.firstWorkspaceLimit && !observations.stdoutLimit && !observations.stderrLimit) invalid();
  if (receipt.status === "completed" && (observations.firstWorkspaceLimit || observations.firstInventoryError || observations.stdoutLimit || observations.stderrLimit)) invalid();
}

function validateJournal(journal: V4ExecutionJournal, id: string, revision: number): void {
  if (!journal || journal.schemaVersion !== "v4-execution-journal-v1" || journal.sessionId !== id || journal.revision !== revision
    || !Number.isSafeInteger(revision) || revision < 0 || revision > 1000
    || !Number.isSafeInteger(journal.attemptLimit) || journal.attemptLimit < 1 || journal.attemptLimit > 10
    || !Array.isArray(journal.attempts) || journal.attempts.length > journal.attemptLimit)
    throw new V4ExecutionInputError("Invalid versioned execution journal.");
  const requestIds = new Set<string>();
  let active = 0;
  for (const [index, attempt] of journal.attempts.entries()) {
    if (!attempt?.scope) throw new V4ExecutionInputError("Execution attempt scope is missing.");
    const { scopeSha256, ...scope } = attempt.scope;
    if (attempt.runId !== `run-${index + 1}` || !/^[a-f0-9]{64}$/.test(attempt.requestIdSha256)
      || requestIds.has(attempt.requestIdSha256) || !attempt.ownerId || !Number.isSafeInteger(attempt.ownerPid) || attempt.ownerPid < 1
      || !["reserved", "running", "completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted_unknown"].includes(attempt.status)
      || !(attempt.initiation === "task_start_or_continue"
        ? Number.isSafeInteger(attempt.initiatedAt) && attempt.approvedAt === undefined
        : attempt.initiation === undefined && attempt.initiatedAt === undefined && Number.isSafeInteger(attempt.approvedAt))
      || !Number.isSafeInteger(attempt.deadlineAt)
      || scope.schemaVersion !== "v4-execution-scope-v1" || !["program_execution", "computation_review"].includes(scope.stageId) || scope.isolation !== "host_execution_not_sandboxed"
      || scope.sessionId !== id || executionHash(executionCanonical(scope)) !== scopeSha256)
      throw new V4ExecutionInputError("Execution attempt/scope identity is invalid.");
    validateExecutionLimits(scope.limits);
    if (journal.attempts.slice(0, index).some(item => item.scope.programAmendment))
      throw new V4ExecutionInputError("No execution attempt may follow the task's single program amendment attempt.");
    if (scope.programAmendment !== undefined && (!scope.programAmendment || typeof scope.programAmendment.basePackageArtifactId !== "string"
      || !scope.programAmendment.basePackageArtifactId || !/^[a-f0-9]{64}$/.test(scope.programAmendment.basePackageArtifactSha256)
      || scope.programAmendment.basePackageArtifactId === scope.packageArtifactId || scope.runtimeAmendment !== undefined))
      throw new V4ExecutionInputError("Execution amendment scope must bind its distinct immutable original package.");
    if (scope.stageId === "computation_review" && !scope.programAmendment)
      throw new V4ExecutionInputError("Computation Review execution requires a current-stage amendment scope.");
    if (scope.programAmendment) {
      const prior = journal.attempts.slice(0, index);
      const base = prior.find(item => item.scope.packageArtifactId === scope.programAmendment!.basePackageArtifactId
        && item.scope.packageArtifactSha256 === scope.programAmendment!.basePackageArtifactSha256);
      if (!base || prior.some(item => item.receipt?.processExitConfirmed !== true || item.scope.programAmendment)
        || executionCanonical(scope.limits) !== executionCanonical(base.scope.limits))
        throw new V4ExecutionInputError("A program amendment requires confirmed original execution, unchanged limits and only one amendment attempt per task.");
    }
    requestIds.add(attempt.requestIdSha256);
    if (scope.hardDeadlineAt !== undefined && (!Number.isSafeInteger(scope.hardDeadlineAt) || scope.hardDeadlineAt <= executionInitiatedAt(attempt)))
      throw new V4ExecutionInputError("Execution hard deadline must outlive its initiation without extending the task/stage budget.");
    let deadline = Math.min(executionInitiatedAt(attempt) + scope.limits.timeoutMs, scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER);
    let recordedAt = executionInitiatedAt(attempt);
    const extensions = attempt.deadlineExtensions ?? [];
    if (!Array.isArray(extensions) || extensions.length > 100) throw new V4ExecutionInputError("Execution deadline extensions exceed their bounded journal allowance.");
    for (const extension of extensions) {
      if (!extension || !/^[a-f0-9]{64}$/.test(extension.requestIdSha256) || requestIds.has(extension.requestIdSha256)
        || extension.provenance !== "explicit_user_extension" || ![1800000, 3600000].includes(extension.additionalMs)
        || !Number.isSafeInteger(extension.recordedAt) || extension.recordedAt < recordedAt || extension.recordedAt >= deadline
        || extension.previousDeadlineAt !== deadline || !Number.isSafeInteger(extension.effectiveDeadlineAt)
        || extension.expectedExecutionRevision !== undefined && (!Number.isSafeInteger(extension.expectedExecutionRevision) || extension.expectedExecutionRevision < 0)
        || extension.expectedDeadlineAt !== undefined && extension.expectedDeadlineAt !== deadline
        || extension.expectedResearchRevision !== undefined && (!Number.isSafeInteger(extension.expectedResearchRevision) || extension.expectedResearchRevision < 0)
        || extension.effectiveDeadlineAt !== deadline + extension.additionalMs)
        throw new V4ExecutionInputError("Execution deadline extensions must be exact append-only explicit-user records before expiry.");
      requestIds.add(extension.requestIdSha256); deadline = extension.effectiveDeadlineAt; recordedAt = extension.recordedAt;
    }
    if (deadline > (scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER)) throw new V4ExecutionInputError("Execution extensions cannot renew the fixed task/stage deadline.");
    if (attempt.deadlineAt !== deadline) throw new V4ExecutionInputError("Execution deadline differs from its initial scope plus durable user extensions.");
    const deliveries = attempt.deadlineDeliveries ?? [];
    const delivered = new Set<string>();
    if (!Array.isArray(deliveries) || deliveries.length > extensions.length) throw new V4ExecutionInputError("Execution deadline delivery records are invalid.");
    for (const delivery of deliveries) {
      const extension = extensions.find(item => item.requestIdSha256 === delivery.requestIdSha256);
      if (!extension || delivered.has(delivery.requestIdSha256) || !Number.isSafeInteger(delivery.recordedAt) || delivery.recordedAt < extension.recordedAt
        || !["applied", "not_applied"].includes(delivery.status) || !(delivery.reason === null || typeof delivery.reason === "string")
        || delivery.status === "applied" && delivery.recordedAt >= extension.previousDeadlineAt)
        throw new V4ExecutionInputError("Execution deadline delivery must bind one exact grant and cannot claim application after its previous expiry.");
      delivered.add(delivery.requestIdSha256);
    }
    if (["reserved", "running"].includes(attempt.status)) {
      active++;
      if (index !== journal.attempts.length - 1 || attempt.receipt) throw new V4ExecutionInputError("Only the last execution can remain active.");
    } else if (!attempt.receipt && (!attempt.control || !/^[a-f0-9]{64}$/.test(attempt.control.requestIdSha256)
      || !((attempt.status === "cancelled" && attempt.control.kind === "cancel") || (attempt.status === "interrupted_unknown" && attempt.control.kind === "recover"))))
      throw new V4ExecutionInputError("Terminal execution requires an observed receipt or an explicit non-success control disposition.");
    if (attempt.receipt) {
      const { receiptSha256, ...receipt } = attempt.receipt;
      if (receipt.schemaVersion !== "v4-execution-receipt-v1" || receipt.provenance !== "engine_observed_host_execution"
        || receipt.sessionId !== id || receipt.runId !== attempt.runId || receipt.scopeSha256 !== scopeSha256 || receipt.status !== attempt.status
        || receipt.inputFingerprint !== scope.inputFingerprint || receipt.packageArtifactId !== scope.packageArtifactId
        || (receipt.stageId ?? "program_execution") !== scope.stageId
        || receipt.packageArtifactSha256 !== scope.packageArtifactSha256 || receipt.packageSha256 !== scope.packageSha256
        || executionCanonical(receipt.runtimeAmendment) !== executionCanonical(scope.runtimeAmendment)
        || executionCanonical(receipt.programAmendment) !== executionCanonical(scope.programAmendment)
        || receipt.isolation !== scope.isolation || receipt.scientificValidation !== "not_performed" || typeof receipt.processStarted !== "boolean" || typeof receipt.processExitConfirmed !== "boolean"
        || (receipt.status === "completed" && (!receipt.processStarted || !receipt.processExitConfirmed || receipt.exitCode !== 0))
        || executionCanonical(receipt.codeFiles) !== executionCanonical(scope.codeFiles) || executionCanonical(receipt.inputs) !== executionCanonical(scope.inputs)
        || executionHash(executionCanonical(receipt)) !== receiptSha256)
        throw new V4ExecutionInputError("Execution receipt identity/hash is invalid.");
      if (receipt.executionTiming && (receipt.executionTiming.initialDeadlineAt !== Math.min(executionInitiatedAt(attempt) + scope.limits.timeoutMs, scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER)
        || receipt.executionTiming.effectiveDeadlineAt !== executionEffectiveDeadline(attempt)
        || executionCanonical(receipt.executionTiming.extensions) !== executionCanonical(attempt.deadlineExtensions ?? [])
        || executionCanonical(receipt.executionTiming.deliveries) !== executionCanonical(attempt.deadlineDeliveries ?? [])))
        throw new V4ExecutionInputError("Execution receipt timing differs from the exact durable extension journal.");
      validateResourceObservations(receipt, scope);
      for (const file of [receipt.stdout, receipt.stderr, ...receipt.outputs]) {
        if (typeof file.contentBase64 !== "string" || !Number.isSafeInteger(file.bytes) || file.bytes < 0)
          throw new V4ExecutionInputError("Execution receipt requires exact complete file bytes.");
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.toString("base64") !== file.contentBase64 || bytes.length !== file.bytes || executionHash(bytes) !== file.sha256
          || (file.text !== undefined && (typeof file.text !== "string" || !Buffer.from(file.text, "utf8").equals(bytes))))
          throw new V4ExecutionInputError("Execution receipt file bytes/hash/text are inconsistent.");
      }
    }
  }
  if (active > 1) throw new V4ExecutionInputError("Multiple active executions are forbidden.");
}

/** Independent immutable revision journal. Only exclusive hard-link publication is authoritative. */
export class V4ExecutionStore {
  readonly rootPath: string;
  constructor(rootPath: string) {
    if (!rootPath?.trim() || !path.isAbsolute(rootPath)) throw new V4ExecutionInputError("Execution store needs an explicit absolute root.");
    this.rootPath = path.resolve(rootPath);
  }
  directory(id: string): string { return path.join(this.rootPath, requireExecutionSessionId(id)); }
  async read(id: string): Promise<V4ExecutionJournal | null> {
    const directory = this.directory(id);
    if (!await requireExecutionDirectory(directory)) return null;
    const names = await fs.readdir(directory);
    const revisions = names.filter(name => /^revision-/.test(name));
    if (revisions.some(name => !/^revision-(0|[1-9][0-9]*)\.json$/.test(name))) throw new V4ExecutionInputError("Malformed execution journal revision name.");
    revisions.sort((a, b) => Number(a.slice(9, -5)) - Number(b.slice(9, -5)));
    let current: V4ExecutionJournal | null = null;
    let previousHash: string | null = null;
    for (const [index, name] of revisions.entries()) {
      if (name !== `revision-${index}.json`) throw new V4ExecutionInputError("Execution journal revision gap.");
      const raw = await readExecutionFile(path.join(directory, name), 64 * 1024 * 1024, true);
      const envelope = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(raw)) as { schemaVersion: string; previousSha256: string | null; payloadSha256: string; journal: V4ExecutionJournal };
      if (envelope.schemaVersion !== "v4-execution-journal-envelope-v1" || envelope.previousSha256 !== previousHash
        || envelope.payloadSha256 !== executionHash(executionCanonical(envelope.journal))) throw new V4ExecutionInputError("Execution journal hash chain failed.");
      validateJournal(envelope.journal, id, index);
      if (current) this.sameAuthority(current, envelope.journal);
      current = envelope.journal; previousHash = envelope.payloadSha256;
    }
    return current;
  }
  private sameAuthority(previous: V4ExecutionJournal, next: V4ExecutionJournal): void {
    if (next.attemptLimit !== previous.attemptLimit || next.attempts.length < previous.attempts.length)
      throw new V4ExecutionInputError("Execution budget/history cannot change or be reset.");
    for (const [index, before] of previous.attempts.entries()) {
      const after = next.attempts[index];
      if (executionCanonical(before.scope) !== executionCanonical(after.scope) || before.requestIdSha256 !== after.requestIdSha256
        || before.runId !== after.runId || before.ownerId !== after.ownerId || before.ownerPid !== after.ownerPid
        || before.approvedAt !== after.approvedAt || before.initiatedAt !== after.initiatedAt || before.initiation !== after.initiation
        || (after.deadlineExtensions ?? []).length < (before.deadlineExtensions ?? []).length
        || executionCanonical((after.deadlineExtensions ?? []).slice(0, (before.deadlineExtensions ?? []).length)) !== executionCanonical(before.deadlineExtensions ?? [])
        || (after.deadlineDeliveries ?? []).length < (before.deadlineDeliveries ?? []).length
        || executionCanonical((after.deadlineDeliveries ?? []).slice(0, (before.deadlineDeliveries ?? []).length)) !== executionCanonical(before.deadlineDeliveries ?? [])
        || (!["reserved", "running"].includes(before.status) && executionCanonical(before) !== executionCanonical(after)))
        throw new V4ExecutionInputError("An execution attempt's pinned authority or completed receipt cannot be rewritten.");
    }
  }
  async commit(id: string, expectedRevision: number, next: V4ExecutionJournal): Promise<void> {
    const snapshot = structuredClone(next);
    validateJournal(snapshot, requireExecutionSessionId(id), expectedRevision + 1);
    const current = await this.read(id);
    if ((current?.revision ?? -1) !== expectedRevision) throw new V4ExecutionConflictError("Execution journal changed concurrently.");
    if (current) this.sameAuthority(current, snapshot);
    const directory = this.directory(id);
    await requireExecutionDirectory(directory, true);
    const tmp = path.join(directory, `.pending-${randomUUID()}`);
    const destination = path.join(directory, `revision-${snapshot.revision}.json`);
    const envelope = { schemaVersion: "v4-execution-journal-envelope-v1", previousSha256: current ? executionHash(executionCanonical(current)) : null,
      payloadSha256: executionHash(executionCanonical(snapshot)), journal: snapshot };
    const handle = await fs.open(tmp, "wx", 0o600);
    try {
      try { await handle.writeFile(JSON.stringify(envelope)); await handle.sync(); } finally { await handle.close(); }
      await requireExecutionDirectory(directory);
      try { await fs.link(tmp, destination); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new V4ExecutionConflictError("Execution revision already published."); throw error; }
    } finally { await fs.unlink(tmp).catch(() => undefined); }
  }
}
