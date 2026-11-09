/** Development-only, offline single-stage replay. Never mount this store in a live service. */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { V4Controller } from "../../../server/src/v4/controller.js";
import { V4SessionStore } from "../../../server/src/v4/sessionStore.js";
import { CompactSessionStore } from "../../../server/src/v4/compactSessionStore.js";
import { V4BlobStore } from "../../../server/src/v4/blobStore.js";
import { manualResearchProtocol } from "../../../server/src/v4/manualResearchProtocol.js";
import { PROVIDER_INPUT_ADMISSION_POLICY, providerInputAdmissionAdoptionBlocker,
  providerInputAdmissionSnapshotSha256 } from "../../../server/src/v4/providerInputAdmission.js";
import { PROGRAM_AMENDMENT_POLICY, programAmendmentAdoptionBlocker,
  programAmendmentSnapshotSha256 } from "../../../server/src/v4/programAmendmentPolicy.js";
import type { V4Session } from "../../../server/src/v4/types.js";
import { createReleaseContract } from "../../release-contract.mjs";
import { restoreCheckpoint, safeLabRoot, verifyCheckpoint } from "./storage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "../../..");
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const runPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const equalPath = (left: string, right: string) => process.platform === "win32"
  ? path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase() : path.resolve(left) === path.resolve(right);

export async function labVersion() {
  const release = await createReleaseContract(projectRoot);
  const harness = [];
  for (const file of (await fs.readdir(here)).filter(name => /\.(?:ts|json)$/.test(name)).sort()) {
    const bytes = await readPlain(path.join(here, file));
    harness.push({ file, sha256: hash(bytes) });
  }
  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: projectRoot, encoding: "utf8", windowsHide: true }).trim();
  const gitStatus = execFileSync("git", ["status", "--porcelain=v1"], { cwd: projectRoot, encoding: "utf8", windowsHide: true }).trim();
  return { gitHead, gitStatus, release, harness, harnessSha256: hash(JSON.stringify(harness)),
    serviceRelease: null, notice: "Source and harness measured locally; no running-service identity was queried." };
}
async function readPlain(file: string, maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes || !equalPath(await fs.realpath(file), file))
    throw Error("Unsafe or oversized replay file");
  const bytes = await fs.readFile(file);
  if (bytes.length !== stat.size) throw Error("Replay file changed while reading");
  return bytes;
}
async function exclusiveJson(file: string, value: unknown) {
  await fs.writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}
function makeStore(stateRoot: string) {
  return new CompactSessionStore({ store: new V4SessionStore(path.join(stateRoot, "sessions")),
    blobs: new V4BlobStore({ rootPath: path.join(stateRoot, "blobs") }) });
}
interface RunBinding {
  schemaVersion: "offline-stage-replay-v1";
  runId: string; checkpointId: string; sessionId: string; targetStageId: string;
  clockAt: number; initialRevision: number; initialTotalRequests: number;
  version: Awaited<ReturnType<typeof labVersion>>;
  notice: string;
}
export async function createReplay(input: { labRoot: string; checkpointId: string; runId: string; clockAt?: number }) {
  if (!runPattern.test(input.runId)) throw Error("A simple unique replay name is required");
  const version = await labVersion();
  const { stateRoot, manifest } = await restoreCheckpoint(input);
  const session = await makeStore(stateRoot).read(manifest.source.sessionId);
  if (!session) throw Error("Restored session is missing");
  const clockAt = input.clockAt ?? session.lastObservedAt;
  if (!Number.isSafeInteger(clockAt) || clockAt < session.lastObservedAt) throw Error("Test clock cannot precede captured lastObservedAt");
  const binding: RunBinding = { schemaVersion: "offline-stage-replay-v1", runId: input.runId,
    checkpointId: input.checkpointId, sessionId: session.id, targetStageId: session.stageId,
    clockAt, initialRevision: session.revision, initialTotalRequests: session.totalRequests, version,
    notice: "Isolated test copy, NOT a new live research task or scientific certification. Original IDs, usage and deadlines retained. Injected historical test clock; never import into production. No network, automatic driver, execution or retrieval adapters are installed. Archived future blobs are operator-only; give blind authors only the exact exported prompt." };
  const bindingFile = path.join(stateRoot, "..", "run.json");
  await exclusiveJson(bindingFile, binding);
  await fs.writeFile(path.join(stateRoot, "..", "run.sha256"), hash(await readPlain(bindingFile)) + "\n", { flag: "wx" });
  return binding;
}
async function loadRun(labRoot: string, runId: string) {
  if (!runPattern.test(runId)) throw Error("Invalid replay name");
  const root = await safeLabRoot(labRoot);
  const runRoot = await safeLabRoot(path.join(root, "runs", runId));
  const bindingBytes = await readPlain(path.join(runRoot, "run.json"));
  const seal = (await readPlain(path.join(runRoot, "run.sha256"), 65)).toString("utf8").trim();
  if (hash(bindingBytes) !== seal) throw Error("Replay binding checksum mismatch");
  const binding = JSON.parse(bindingBytes.toString("utf8")) as RunBinding;
  if (binding.schemaVersion !== "offline-stage-replay-v1" || binding.runId !== runId) throw Error("Invalid replay binding");
  const manifest = await verifyCheckpoint(root, binding.checkpointId);
  if (binding.sessionId !== manifest.source.sessionId || binding.initialRevision !== manifest.source.revision
    || binding.targetStageId !== manifest.boundary.stageId || binding.initialTotalRequests !== manifest.boundary.totalRequests
    || !Number.isSafeInteger(binding.clockAt))
    throw Error("Replay identity differs from its checkpoint");
  const version = await labVersion();
  if (version.release.fingerprint !== binding.version.release.fingerprint || version.harnessSha256 !== binding.version.harnessSha256)
    throw Error("Replay code/harness changed. Retain this run and create a new isolated replay for the new version.");
  const stateRoot = await safeLabRoot(path.join(runRoot, "state"));
  for (const file of manifest.files) {
    const full = path.join(stateRoot, file.path);
    await safeLabRoot(path.dirname(full));
    const bytes = await readPlain(full);
    if (bytes.length !== file.byteLength || hash(bytes) !== file.sha256) throw Error("Inherited replay bytes changed");
  }
  const store = makeStore(stateRoot);
  const session = await store.read(binding.sessionId);
  if (!session || !session.manualProvider || session.stageProtocolId !== manualResearchProtocol.id)
    throw Error("Replay requires an intact manual research profile; no fallback or policy migration");
  if (session.revision < binding.initialRevision || session.totalRequests < binding.initialTotalRequests)
    throw Error("Replay history or usage was reset");
  if (binding.clockAt < session.lastObservedAt) throw Error("Replay test clock precedes recorded state");
  return { root, runRoot, binding, store, session };
}
function snapshot(session: V4Session) {
  return { revision: session.revision, stageId: session.stageId, status: session.status,
    totalRequests: session.totalRequests, activeAttemptId: session.activeAttemptId,
    activeCommandKey: session.activeCommandKey, pendingTool: !!session.pendingWorkspaceTool,
    terminal: session.terminal, calls: session.stages[session.stageId].calls,
    stageRequests: session.stages[session.stageId].requests, deadlineAt: session.deadlineAt,
    repairIssues: session.repairIssues, stages: session.stages };
}
function operationBlock(session: V4Session, targetStageId: string): string | null {
  if (session.terminal) return "terminal_checkpoint_inspection_only";
  if (session.pendingWorkspaceTool) return "needs_external_tool_not_installed_in_offline_lab";
  if (session.activeCommandKey || session.commands.some(row => row.status === "running")) return "active_command_requires_separate_diagnosis";
  if (session.stageId !== targetStageId) return "single_stage_boundary_complete";
  if (["accepted", "failed", "skipped", "not_executed"].includes(session.stages[session.stageId].status)) return "stage_already_finished";
  const attempt = session.attempts.find(row => row.id === session.activeAttemptId);
  if (session.activeAttemptId && (!attempt || attempt.status !== "waiting_manual")) return "active_or_recorded_outcome_requires_separate_diagnosis";
  if (!attempt && session.attempts.at(-1)?.status === "outcome_unknown") return "unknown_outcome_no_automatic_recovery";
  if (session.stageId === "program_execution" && !attempt) return "execution_adapter_not_installed_in_offline_lab";
  return null;
}
async function operation<T>(labRoot: string, runId: string, kind: string,
  work: (context: Awaited<ReturnType<typeof loadRun>>, controller: V4Controller, operationId: string) => Promise<T>,
  input?: Record<string, unknown>) {
  const context = await loadRun(labRoot, runId);
  const lock = path.join(context.runRoot, "operation.lock");
  const lockHandle = await fs.open(lock, "wx");
  const operationId = randomUUID();
  let controller: V4Controller | undefined;
  let forbiddenProviderAttempts = 0;
  try {
    // Recheck after exclusive acquisition; the lock only coordinates this tool.
    const current = await loadRun(labRoot, runId);
    await exclusiveJson(path.join(current.runRoot, `${operationId}.intent.json`), {
      kind, operationId, at: new Date().toISOString(), clockAt: current.binding.clockAt, before: snapshot(current.session),
      ...(input ? { input } : {}) });
    controller = new V4Controller({ store: current.store, stageProtocols: [manualResearchProtocol], now: () => current.binding.clockAt,
      provider: { mode: "simulation", complete: async () => { forbiddenProviderAttempts++; throw Error("Provider dispatch prohibited in offline replay"); } } });
    let value: T | undefined, failure: string | undefined;
    try {
      const blocked = operationBlock(current.session, current.binding.targetStageId);
      if (blocked) throw Error(blocked);
      value = await work(current, controller, operationId);
      if (forbiddenProviderAttempts) throw Error("Unexpected provider dispatch attempt; no external call was made");
    } catch (error) { failure = error instanceof Error ? error.message : String(error); }
    const after = await current.store.read(current.binding.sessionId);
    if (!after) throw Error("Replay state lost after operation");
    await exclusiveJson(path.join(current.runRoot, `${operationId}.result.json`), { kind, operationId,
      interpretation: "Mechanical isolated replay only; not new science or measured API behavior",
      forbiddenProviderAttempts, externalProviderCalls: 0, executionRuns: 0, retrievalRequests: 0,
      after: snapshot(after), addedReservations: after.totalRequests - current.session.totalRequests,
      ...(failure ? { error: failure } : { value }) });
    if (failure) throw Error(failure);
    return value!;
  } finally {
    controller?.dispose();
    await lockHandle.close();
    await fs.unlink(lock); // Only the exact lock acquired by this invocation.
  }
}
export async function adoptProviderInputReplay(input: { labRoot: string; runId: string; expectedRevision: number;
  previousSessionSha256: string }) {
  const adoption = { expectedRevision: input.expectedRevision, policyId: PROVIDER_INPUT_ADMISSION_POLICY.id,
    version: PROVIDER_INPUT_ADMISSION_POLICY.version, previousSessionSha256: input.previousSessionSha256 };
  return operation(input.labRoot, input.runId, "adopt-provider-input", async (context, controller) => {
    const session = await controller.adoptProviderInputAdmissionPolicy(context.session.id, adoption);
    return { adoption: session.providerInputAdmissionAdoption, state: snapshot(session),
      notice: "Passive policy adoption only; no request was prepared and all historical requests, usage and deadlines remain unchanged." };
  }, adoption);
}
export async function adoptProgramAmendmentReplay(input: { labRoot: string; runId: string; expectedRevision: number;
  previousSessionSha256: string }) {
  const adoption = { expectedRevision: input.expectedRevision, policyId: PROGRAM_AMENDMENT_POLICY.id,
    version: PROGRAM_AMENDMENT_POLICY.version, previousSessionSha256: input.previousSessionSha256 };
  return operation(input.labRoot, input.runId, "adopt-program-amendment", async (context, controller) => {
    const session = await controller.adoptProgramAmendmentPolicy(context.session.id, adoption);
    return { adoption: session.programAmendmentAdoption, state: snapshot(session),
      notice: "Passive pre-program policy adoption only; no request or execution was prepared and all historical usage and deadlines remain unchanged." };
  }, adoption);
}
export async function prepareReplay(labRoot: string, runId: string) {
  return operation(labRoot, runId, "prepare", async (context, controller, operationId) => {
    let session = context.session;
    const existing = session.activeAttemptId;
    if (!existing) {
      session = await controller.setStageStopBoundary(session.id, { expectedRevision: session.revision, afterStageId: context.binding.targetStageId });
      session = await controller.command(session.id, { requestId: `lab:${operationId}`, action: "continue" });
    }
    const attempt = session.attempts.find(row => row.id === session.activeAttemptId);
    if (!attempt?.preparedInput || attempt.status !== "waiting_manual")
      return { kind: "no_request_prepared", state: snapshot(session), reason: session.stages[session.stageId].reason };
    const prepared = attempt.preparedInput;
    if (hash(prepared.prompt) !== prepared.promptSha256) throw Error("Prepared prompt hash mismatch");
    const promptName = `${operationId}.prompt.txt`, exportName = `${operationId}.request.json`;
    await fs.writeFile(path.join(context.runRoot, promptName), prepared.prompt, { flag: "wx" });
    const exported = { schemaVersion: "offline-replay-request-v1", runId, checkpointId: context.binding.checkpointId,
      sessionId: session.id, stageId: attempt.stageId, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: prepared.promptSha256,
      requestDeadlineAt: attempt.deadlineAt, clockAt: context.binding.clockAt,
      representation: existing ? "original_frozen_prepared_request" : "new_request_from_inherited_checkpoint",
      promptFile: promptName, preparedInput: prepared };
    await exclusiveJson(path.join(context.runRoot, exportName), exported);
    return { kind: "waiting_manual", promptPath: path.join(context.runRoot, promptName),
      bindingPath: path.join(context.runRoot, exportName), promptSha256: prepared.promptSha256,
      promptBytes: Buffer.byteLength(prepared.prompt), representation: exported.representation, state: snapshot(session) };
  });
}
export async function submitReplay(input: { labRoot: string; runId: string; bindingPath: string; answerPath: string;
  answerOrigin: "historical_replay" | "new_blind_answer" }) {
  if (!["historical_replay", "new_blind_answer"].includes(input.answerOrigin)) throw Error("Explicit answer provenance required");
  return operation(input.labRoot, input.runId, "submit", async (context, controller, operationId) => {
    // An already frozen request may predate this lab's per-stage boundary. The
    // production setter forbids adding a boundary to an active attempt; do not
    // bypass that rule or let finalization mechanically accept downstream stages.
    if (context.session.stageStopBoundary?.afterStageId !== context.binding.targetStageId)
      throw Error("Frozen request has no matching single-stage boundary; export for diagnosis, then replay from the preceding idle checkpoint");
    if (context.session.forwardOperatorPaused || context.session.stageStopBoundary.paused)
      throw Error("Explicitly paused prepared request is inspection-only; replay from the preceding idle checkpoint");
    if (!equalPath(path.dirname(input.bindingPath), context.runRoot)) throw Error("Binding must be an exported request in this replay");
    const binding = JSON.parse((await readPlain(input.bindingPath)).toString("utf8"));
    const attempt = context.session.attempts.find(row => row.id === context.session.activeAttemptId);
    if (binding.schemaVersion !== "offline-replay-request-v1" || binding.runId !== input.runId
      || binding.checkpointId !== context.binding.checkpointId || binding.sessionId !== context.session.id
      || !attempt?.preparedInput || binding.stageId !== attempt.stageId || binding.attemptId !== attempt.id
      || binding.inputFingerprint !== attempt.inputFingerprint || binding.promptSha256 !== attempt.preparedInput.promptSha256)
      throw Error("Answer binding is stale or from another replay/request");
    const raw = await readPlain(path.resolve(input.answerPath), 8 * 1024 * 1024);
    const response = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    if (!Buffer.from(response).equals(raw)) throw Error("Answer must be byte-equivalent UTF-8");
    const answerFile = `${operationId}.original-answer.txt`;
    await fs.writeFile(path.join(context.runRoot, answerFile), raw, { flag: "wx" });
    await exclusiveJson(path.join(context.runRoot, `${operationId}.answer-provenance.json`), {
      answerOrigin: input.answerOrigin, declaration: "Operator-reported, not proof of blind isolation",
      sourcePath: path.resolve(input.answerPath), bytes: raw.length, sha256: hash(raw), answerFile,
      historicalInterpretation: "Reusing an old response never counts as a new blind or scientific pass, even if mechanically accepted." });
    const after = await controller.submitManual(context.session.id, { requestId: `lab:${operationId}`, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256, response });
    const recorded = after.attempts.find(row => row.id === attempt.id);
    return { answerOrigin: input.answerOrigin, responseSha256: hash(raw), attemptStatus: recorded?.status,
      stageStatus: after.stages[attempt.stageId].status, error: recorded?.error ?? null, state: snapshot(after),
      interpretation: input.answerOrigin === "historical_replay" ? "mechanical_regression_only" : "operator_declared_new_answer_not_independently_certified" };
  });
}
export async function inspectReplay(labRoot: string, runId: string) {
  const { binding, session } = await loadRun(labRoot, runId);
  const blockingReason = operationBlock(session, binding.targetStageId);
  const planStartedAt = session.stages.programming_plan.startedAt;
  const programAdoptionBlock = blockingReason ?? programAmendmentAdoptionBlocker(session)
    ?? (binding.clockAt >= session.deadlineAt ? "program_amendment_task_deadline_expired"
      : planStartedAt !== null && binding.clockAt >= planStartedAt + session.limits.stageMs
        ? "program_amendment_stage_deadline_expired" : null);
  return { binding, state: snapshot(session), blockingReason,
    providerInputAdmission: { policyId: PROVIDER_INPUT_ADMISSION_POLICY.id, version: PROVIDER_INPUT_ADMISSION_POLICY.version,
      expectedRevision: session.revision, previousSessionSha256: providerInputAdmissionSnapshotSha256(session),
      blockingReason: blockingReason ?? providerInputAdmissionAdoptionBlocker(session) },
    programAmendment: { policyId: PROGRAM_AMENDMENT_POLICY.id, version: PROGRAM_AMENDMENT_POLICY.version,
      expectedRevision: session.revision, previousSessionSha256: programAmendmentSnapshotSha256(session),
      blockingReason: programAdoptionBlock } };
}
