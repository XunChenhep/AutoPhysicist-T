import { V4Controller } from "./controller.js";
import { fingerprintForSession } from "./contract.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { V4ExecutionService, V4ExecutionConflictError, V4ExecutionInputError, validateExecutionIntent, type V4ExecutionAuthorization } from "./execution.js";
import { executionCanonical, executionHash, validateExecutionSource, type V4ExecutionSource, type V4ProgramPackage, type V4ExecutionLimits } from "./programPackage.js";
import type { V4Artifact, V4Session } from "./types.js";
import { executionEffectiveDeadline, type V4ExecutionAttempt } from "./executionStore.js";
import { currentProgramAmendment } from "./programAmendmentBindings.js";

export { V4ExecutionConflictError, V4ExecutionInputError } from "./execution.js";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
// Scientific artifacts use the controller's existing locale-sorted canonical
// contract. Execution scopes/receipts intentionally have their own pinned domain.
function artifactCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(artifactCanonical).join(",")}]`;
  if (object(value)) return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${artifactCanonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function requireArtifactHash(artifact: V4Artifact): void {
  if (executionHash(artifactCanonical(artifact.content)) !== artifact.sha256)
    throw new V4ExecutionInputError("Accepted artifact content does not match its authoritative hash.");
}

export interface V4RuntimeBudgetAmendmentInput {
  requestId: string;
  inputFingerprint: string;
  basePackageArtifactId: string;
  basePackageArtifactSha256: string;
  reason: string;
  files: Array<{ path: string; beforeSha256: string; content: string; sha256: string }>;
}

function applyRuntimeAmendment(session: V4Session, source: V4ExecutionSource): V4ExecutionSource {
  const candidates = session.artifacts.filter(artifact => artifact.kind === "external_evidence"
    && object(artifact.content.record) && artifact.content.record.schemaVersion === "v4-execution-runtime-amendment-v1");
  if (!candidates.length) return source;
  if (candidates.length !== 1) throw new V4ExecutionInputError("Multiple runtime-budget amendments are ambiguous; no code version was selected.");
  const artifact = candidates[0]; requireArtifactHash(artifact);
  const record = artifact.content.record as Record<string, unknown>;
  if (artifact.author !== "local_mechanical" || artifact.content.admission !== "engine_observed"
    || artifact.stageId !== "program_execution" || record.provenance !== "explicit_user_runtime_budget_change"
    || record.policy !== "v4-single-operation-30m-v1" || record.basePackageArtifactId !== source.packageArtifactId
    || record.basePackageArtifactSha256 !== source.packageArtifactSha256 || !Array.isArray(record.files) || !record.files.length)
    throw new V4ExecutionInputError("Runtime amendment is not an exact trusted operational change to the accepted package.");
  const paths = new Set<string>();
  for (const file of record.files) {
    if (!object(file) || Object.keys(file).sort().join() !== "beforeSha256,content,path,sha256"
      || typeof file.path !== "string" || paths.has(file.path) || typeof file.content !== "string"
      || executionHash(file.content) !== file.sha256) throw new V4ExecutionInputError("Runtime amendment requires complete, unique, hash-bound replacement file bytes.");
    const original = source.programPackage.files.find(item => item.path === file.path);
    if (!original || executionHash(original.content) !== file.beforeSha256)
      throw new V4ExecutionInputError("Runtime amendment does not match exact original code bytes; accepted code was not overwritten.");
    paths.add(file.path); original.content = file.content;
  }
  source.runtimeAmendment = { artifactId: artifact.id, artifactSha256: artifact.sha256 };
  return validateExecutionSource(source);
}

/** No filesystem selectors: only exact byte fields that already exist in accepted inputs. */
export function resolveExecutionSource(session: V4Session): V4ExecutionSource {
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider || session.mode !== "simulation"
    || !["program_execution", "computation_review"].includes(session.stageId) || session.terminal || !["ready", "paused"].includes(session.status)
    || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool || session.forwardCompletion)
    throw new V4ExecutionConflictError("Execution requires an idle manual-research Program Execution or amendment Computation Review checkpoint, before any prepared author request.");
  const now = Date.now();
  const stage = session.stages[session.stageId];
  if (!stage || now >= session.deadlineAt || (stage.startedAt !== null && now >= stage.startedAt + session.limits.stageMs))
    throw new V4ExecutionConflictError("The fixed research task/stage deadline has expired; local execution cannot renew it.");
  const preparation = session.stages.program_data_preparation;
  const packages = session.artifacts.filter(artifact => artifact.stageId === "program_data_preparation"
    && artifact.kind === "program_data_preparation" && preparation?.acceptedArtifactIds.includes(artifact.id));
  if (preparation?.status !== "accepted" || packages.length !== 1)
    throw new V4ExecutionInputError("Exactly one accepted Program Data Preparation package is required.");
  const original = packages[0]; requireArtifactHash(original);
  const amendment = currentProgramAmendment(session);
  if (amendment && !amendment.needsExecution)
    throw new V4ExecutionConflictError("The program amendment already has its observed receipt; no replacement execution may be prepared.");
  if (session.stageId === "computation_review" && !amendment)
    throw new V4ExecutionConflictError("Computation Review execution requires an explicit current-stage amendment candidate.");
  const packageArtifact = amendment?.artifact ?? original; requireArtifactHash(packageArtifact);
  const programPackage = amendment?.programPackage ?? packageArtifact.content.programPackage as V4ProgramPackage;
  if (!object(programPackage) || !Array.isArray(programPackage.inputBindings)) throw new V4ExecutionInputError("Accepted program package has no explicit input bindings.");
  const inputs = programPackage.inputBindings.map(binding => {
    if (!object(binding) || typeof binding.evidenceArtifactId !== "string" || typeof binding.selector !== "string")
      throw new V4ExecutionInputError("Program input binding is malformed.");
    const matches = session.artifacts.filter(artifact => artifact.id === binding.evidenceArtifactId);
    if (matches.length !== 1) throw new V4ExecutionInputError("Program input refers to missing or ambiguous accepted evidence.");
    const artifact = matches[0]; requireArtifactHash(artifact);
    let file: Record<string, unknown>;
    if (artifact.kind === "external_evidence" && artifact.content.schemaVersion === "v4-external-evidence-v1" && binding.selector === "/contentBase64") {
      if (!object(artifact.content.record)) throw new V4ExecutionInputError("External input has no exact byte record.");
      file = artifact.content.record;
    } else if (artifact.id === "seed" && artifact.author === "user_seed") {
      const index = /^\/files\/(0|[1-9][0-9]*)\/contentBase64$/.exec(binding.selector)?.[1];
      const files = artifact.content.files;
      if (index === undefined || !Array.isArray(files) || !object(files[Number(index)]))
        throw new V4ExecutionInputError("Seed inputs require the exact /files/N/contentBase64 field; no arbitrary path or fallback is allowed.");
      file = files[Number(index)] as Record<string, unknown>;
    } else throw new V4ExecutionInputError("Execution input selectors may only reference supplied seed or external-evidence byte fields.");
    if (typeof file.contentBase64 !== "string" || typeof file.rawSha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.rawSha256)
      || !Number.isSafeInteger(file.rawBytes) || (file.rawBytes as number) < 0)
      throw new V4ExecutionInputError("Supplied input needs exact base64, raw byte length and SHA-256, not an API path or claimed availability.");
    const bytes = Buffer.from(file.contentBase64, "base64");
    if (bytes.toString("base64") !== file.contentBase64 || bytes.length !== file.rawBytes || executionHash(bytes) !== file.rawSha256)
      throw new V4ExecutionInputError("Supplied input bytes differ from their accepted size/hash.");
    return { evidenceArtifactId: artifact.id, selector: binding.selector, relativePath: binding.relativePath,
      contentBase64: file.contentBase64, sha256: file.rawSha256 };
  });
  const source: V4ExecutionSource = { sessionId: session.id, stageId: session.stageId as V4ExecutionSource["stageId"], inputFingerprint: fingerprintForSession(session),
    packageArtifactId: packageArtifact.id, packageArtifactSha256: packageArtifact.sha256, programPackage: structuredClone(programPackage), inputs,
    ...(amendment ? { programAmendment: { basePackageArtifactId: original.id, basePackageArtifactSha256: original.sha256 } } : {}),
    hardDeadlineAt: Math.min(session.deadlineAt, stage.startedAt === null ? session.deadlineAt : stage.startedAt + session.limits.stageMs) };
  return amendment ? validateExecutionSource(source) : applyRuntimeAmendment(session, source);
}

export interface V4ExecutionBridgeResult { attempt: V4ExecutionAttempt; session: V4Session; evidenceArtifactId: string | null }

/** A trusted server-only bridge. It does not accept caller-provided receipts or invoke the scientific provider. */
export function createExecutionBridge(controller: Pick<V4Controller, "read" | "appendEvidence">,
  options: { rootPath: string; pythonExecutable: string; limits?: Partial<V4ExecutionLimits> }) {
  const required = async (id: string) => {
    const session = await controller.read(id);
    if (!session || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID) throw new V4ExecutionInputError("No matching manual-research session exists.");
    return session;
  };
  const service = new V4ExecutionService({ ...options, resolveSource: async id => resolveExecutionSource(await required(id)) });
  const evidenceIdentity = (id: string, attempt: V4ExecutionAttempt) => {
    const requestId = `local-execution:${executionHash(executionCanonical({ sessionId: id, runId: attempt.runId, requestIdSha256: attempt.requestIdSha256 }))}`;
    return { requestId, evidenceArtifactId: `external:${executionHash(JSON.stringify(requestId))}` };
  };
  const admitAttempt = async (id: string, runId: string, allowUnsealed = false): Promise<V4ExecutionBridgeResult> => {
    let session = await required(id);
    const committed = (await service.read(id))?.attempts.find(item => item.runId === runId);
    if (!committed) throw new V4ExecutionInputError("No persisted execution exists for the exact runId.");
    // An unresolved reservation or control-only cancellation/recovery is not an
    // observed receipt. Explicit admit cannot create one or label it successful.
    if (!committed.receipt) {
      if (allowUnsealed) return { attempt: committed, session, evidenceArtifactId: null };
      throw new V4ExecutionConflictError("This run has no sealed observed receipt to admit; no execution or retry was performed.");
    }
    const receipt = committed.receipt;
    const { requestId, evidenceArtifactId } = evidenceIdentity(id, committed);
    const expectedContent = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: receipt.inputFingerprint, record: receipt };
    const previous = session.artifacts.find(artifact => artifact.id === evidenceArtifactId);
    if (previous) {
      requireArtifactHash(previous);
      if (previous.kind !== "external_evidence" || previous.author !== "local_mechanical" || previous.stageId !== committed.scope.stageId
        || executionCanonical(previous.content) !== executionCanonical(expectedContent))
        throw new V4ExecutionConflictError("The immutable execution evidence key already identifies a different record.");
      return { attempt: committed, session, evidenceArtifactId };
    }
    if (session.stageId !== committed.scope.stageId || fingerprintForSession(session) !== receipt.inputFingerprint)
      throw new V4ExecutionConflictError("Execution receipt belongs to superseded research inputs; it was not admitted into the new context.");
    for (const file of [receipt.stdout, receipt.stderr, ...receipt.outputs]) await service.readReceiptFile(id, committed.runId, file.relativePath);
    session = await controller.appendEvidence(id, { requestId, inputFingerprint: receipt.inputFingerprint,
      content: structuredClone(receipt) as unknown as Record<string, unknown> }, true);
    return { attempt: committed, session, evidenceArtifactId };
  };
  const run = async (id: string, authorization: V4ExecutionAuthorization): Promise<V4ExecutionBridgeResult> => {
    validateExecutionIntent(authorization);
    const journal = await service.read(id);
    const replay = journal?.attempts.some(item => item.requestIdSha256 === executionHash(authorization.requestId));
    if (!replay && journal) {
      if (journal.attempts.some(item => item.status === "reserved" || item.status === "running"))
        throw new V4ExecutionConflictError("An execution is already reserved/running; inspect or explicitly recover it, not a new run.");
      const current = await required(id), fingerprint = fingerprintForSession(current);
      const awaitingAdmission = journal.attempts.find(item => item.receipt?.inputFingerprint === fingerprint
        && !current.artifacts.some(artifact => artifact.id === evidenceIdentity(id, item).evidenceArtifactId));
      if (awaitingAdmission) throw new V4ExecutionConflictError(`Sealed execution ${awaitingAdmission.runId} awaits explicit receipt admission. Use admit with that runId; a new requestId cannot silently rerun it.`);
    }
    const attempt = await service.execute(id, authorization);
    return admitAttempt(id, attempt.runId, true);
  };
  return {
    async read(id: string) { await required(id); return service.read(id); },
    prepare(id: string) { return service.prepare(id); },
    recover(id: string, input: { requestId: string }) { return service.recover(id, input); },
    cancel(id: string, input: { requestId: string; runId: string }) { return service.cancel(id, input); },
    extend(id: string, input: Parameters<V4ExecutionService["extend"]>[1]) { return service.extend(id, input); },
    async snapshot(id: string) {
      await required(id); const journal = await service.read(id), attempt = journal?.attempts.at(-1);
      return attempt ? { sessionId: id, revision: journal!.revision, runId: attempt.runId, status: attempt.status,
        initiatedAt: attempt.initiatedAt ?? attempt.approvedAt, startedAt: attempt.startedAt, deadlineAt: attempt.deadlineAt,
        originalDeadlineAt: Math.min((attempt.initiatedAt ?? attempt.approvedAt!) + attempt.scope.limits.timeoutMs, attempt.scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER),
        effectiveDeadlineAt: executionEffectiveDeadline(attempt), timeoutMs: attempt.scope.limits.timeoutMs, hardDeadlineAt: attempt.scope.hardDeadlineAt ?? null,
        deadlineExtensions: structuredClone(attempt.deadlineExtensions ?? []), deadlineDeliveries: structuredClone(attempt.deadlineDeliveries ?? []), scopeSha256: attempt.scope.scopeSha256,
        issues: structuredClone(attempt.receipt?.issues ?? []), receiptSha256: attempt.receipt?.receiptSha256 ?? null } : null;
    },
    async amendRuntimeBudget(id: string, input: V4RuntimeBudgetAmendmentInput) {
      if (!input || Object.keys(input).sort().join() !== "basePackageArtifactId,basePackageArtifactSha256,files,inputFingerprint,reason,requestId"
        || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
        || typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 4000)
        throw new V4ExecutionInputError("A runtime-only amendment requires exact original package identity, complete file versions and an explicit user-change reason.");
      const session = await required(id);
      const previous = session.artifacts.find(artifact => artifact.id === `external:${executionHash(artifactCanonical(input.requestId))}`);
      if (previous) {
        requireArtifactHash(previous);
        const record = previous.content.record;
        if (!object(record) || record.schemaVersion !== "v4-execution-runtime-amendment-v1" || previous.content.admission !== "engine_observed"
          || previous.content.sourceInputFingerprint !== input.inputFingerprint || record.basePackageArtifactId !== input.basePackageArtifactId
          || record.basePackageArtifactSha256 !== input.basePackageArtifactSha256 || record.reason !== input.reason
          || executionCanonical(record.files) !== executionCanonical(input.files))
          throw new V4ExecutionConflictError("The runtime amendment request identity already binds different content.");
        return session;
      }
      if (await service.read(id)) throw new V4ExecutionConflictError("Runtime code is pinned after any execution journal; a running or historical code version cannot be replaced.");
      const source = resolveExecutionSource(session);
      if (source.runtimeAmendment || input.inputFingerprint !== source.inputFingerprint
        || input.basePackageArtifactId !== source.packageArtifactId || input.basePackageArtifactSha256 !== source.packageArtifactSha256)
        throw new V4ExecutionConflictError("A runtime amendment already exists or its exact original package/input binding changed.");
      const record = { schemaVersion: "v4-execution-runtime-amendment-v1", provenance: "explicit_user_runtime_budget_change",
        policy: "v4-single-operation-30m-v1", basePackageArtifactId: input.basePackageArtifactId,
        basePackageArtifactSha256: input.basePackageArtifactSha256, reason: input.reason, files: structuredClone(input.files),
        scientificChangeAuthorized: false, semanticEquivalence: "operator_reviewed_not_machine_proven" };
      const content = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: input.inputFingerprint, record };
      const candidate = structuredClone(session);
      candidate.artifacts.push({ id: `external:${executionHash(artifactCanonical(input.requestId))}`, kind: "external_evidence", stageId: "program_execution",
        author: "local_mechanical", content, sha256: executionHash(artifactCanonical(content)) });
      applyRuntimeAmendment(candidate, source); // Fully validate exact replacement bytes before any publication.
      return controller.appendEvidence(id, { requestId: input.requestId, inputFingerprint: input.inputFingerprint, content: record }, true);
    },
    async runForTask(id: string, input: { requestId: string }) {
      if (!input || Object.keys(input).join() !== "requestId") throw new V4ExecutionInputError("Task execution accepts only its unified Start/Continue request identity.");
      validateExecutionIntent({ requestId: input.requestId, scopeSha256: "0".repeat(64), executionIntent: "task_start_or_continue" });
      const replay = (await service.read(id))?.attempts.find(attempt => attempt.requestIdSha256 === executionHash(input.requestId));
      if (replay) return run(id, { requestId: input.requestId, scopeSha256: replay.scope.scopeSha256, executionIntent: "task_start_or_continue" });
      const scope = await service.prepare(id);
      return run(id, { requestId: input.requestId, scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" });
    },
    /** Explicit journal-to-evidence recovery after browser/server restart. Never launches a process. */
    admit(id: string, input: { runId: string }): Promise<V4ExecutionBridgeResult> {
      if (!input || Object.keys(input).some(key => key !== "runId") || typeof input.runId !== "string" || !/^run-[1-9][0-9]{0,8}$/.test(input.runId))
        throw new V4ExecutionInputError("Receipt admission accepts only an exact persisted runId, never a caller-supplied receipt.");
      return admitAttempt(id, input.runId);
    },
    async interrupt(id: string, input: { requestId: string }): Promise<V4ExecutionAttempt | null> {
      await required(id); // Terminal research sessions may still need their owned process stopped.
      if (!input || Object.keys(input).some(key => key !== "requestId") || typeof input.requestId !== "string"
        || !input.requestId.trim() || input.requestId.length > 160)
        throw new V4ExecutionInputError("Explicit execution interruption requires a bounded request identity.");
      const journal = await service.read(id);
      const requestId = `control-interrupt:${executionHash(input.requestId)}`;
      const controlSha = executionHash(requestId);
      const replay = journal?.attempts.find(item => item.control?.requestIdSha256 === controlSha);
      if (replay) return replay;
      const active = journal?.attempts.find(item => item.status === "reserved" || item.status === "running");
      return active ? service.cancel(id, { requestId, runId: active.runId }) : null;
    },
    run,
    dispose() { service.dispose(); },
  };
}
