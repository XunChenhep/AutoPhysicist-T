// Optional read-only evidence copies for new linked runs. They are not this run's executions,
// are never read by routing/accounting, and do not certify any scientific result. Missing,
// unsafe or oversized optional evidence is disclosed rather than reconstructed or required.
import { createHash } from "node:crypto";
import { EXEC_ID_PATTERN, execIdOfRecordPath, executionPaths } from "./executionRecords.js";
import { TASK_ID_PATTERN } from "./identity.js";
import { CALL_ID_PATTERN } from "./state.js";
import { isStageId, type StageId } from "./stages.js";
import { normalizeTaskPath, type FileRunStore } from "./store.js";
import type { InheritedRegisteredFile } from "./linkedRunRecords.js";

export const HISTORICAL_EXECUTION_DIRECTORY = "inherited/auditable-history";
/** Whole original files only. These affect optional export presentation, not scientific admission. */
export const HISTORICAL_EXECUTION_LIMITS = Object.freeze({ recordBytes: 64 * 1024, receiptBytes: 64 * 1024, sourceBytes: 256 * 1024, totalBytes: 2 * 1024 * 1024 });
export type HistoricalEvidenceRole = "record" | "receipt" | "source";
export interface HistoricalEvidenceFile {
  role: HistoricalEvidenceRole;
  /** Original task-relative location, not a path in the new task. */
  originPath: string;
  /** Optional immutable copy in this task; absence/availability is explicit. */
  path: string;
  bytes: number | null;
  sha256: string | null;
  recordedSha256: string | null;
  available: boolean;
  reason: string | null;
}
export interface HistoricalExecution {
  originTaskId: string; execId: string; stageId: StageId | null;
  requestedBy: "model" | "user" | null; callId: string | null;
  status: string | null; launchedAt: string | null; endedAt: string | null;
  files: HistoricalEvidenceFile[];
}
export interface HistoricalExecutionEvidence { schemaVersion: 1; runs: HistoricalExecution[]; notes: string[] }
export interface HistoricalEvidenceCopy {
  originPath: string; target: string; kind: "record" | "receipt" | "history"; size: number;
  expected: { sha256: string; against: string };
  historicalEvidence: { limitBytes: number };
}
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const time = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const limitOf = (role: HistoricalEvidenceRole) => role === "record" ? HISTORICAL_EXECUTION_LIMITS.recordBytes : role === "receipt" ? HISTORICAL_EXECUTION_LIMITS.receiptBytes : HISTORICAL_EXECUTION_LIMITS.sourceBytes;
const copyRoot = (origin: string, execId: string) => `${HISTORICAL_EXECUTION_DIRECTORY}/${origin}/${execId}`;
const safe = (relative: unknown): relative is string => {
  if (typeof relative !== "string") return false;
  try { return normalizeTaskPath(relative) === relative; } catch { return false; }
};
const errorReason = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return `the optional historical file could not be read${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? ` (${code})` : ""}; no bytes or settings were reconstructed`;
};

async function boundedRead(store: FileRunStore, relative: string, limit: number): Promise<{ bytes: Buffer | null; size: number | null; reason: string | null }> {
  try {
    const size = await store.fileSize(relative);
    if (size > limit) return { bytes: null, size, reason: `above the ${limit}-byte optional export presentation allowance; original file not truncated` };
    const bytes = await store.readBytes(relative);
    if (bytes.length > limit) return { bytes: null, size: bytes.length, reason: `grew above the ${limit}-byte optional export presentation allowance; original file not truncated` };
    return { bytes, size: bytes.length, reason: null };
  } catch (error) { return { bytes: null, size: null, reason: errorReason(error) }; }
}

/** Validate optional evidence paths independently of old inheritance records. A damaged optional
 * catalogue is disclosed, never used to guess a run, read outside the task, or pause the workflow. */
export function historicalEvidenceOf(record: { historicalExecutionEvidence?: unknown } | null): { evidence: HistoricalExecutionEvidence | null; problem: string | null } {
  if (!record || record.historicalExecutionEvidence === undefined) return { evidence: null, problem: null };
  const value = record.historicalExecutionEvidence;
  const unusable = { evidence: null, problem: "The optional historical execution evidence catalogue is unusable; no historical execution or source equivalence was inferred." };
  if (!object(value) || value.schemaVersion !== 1 || !Array.isArray(value.runs) || !Array.isArray(value.notes) || !value.notes.every(note => typeof note === "string")) return unusable;
  for (const run of value.runs) {
    if (!object(run) || typeof run.originTaskId !== "string" || !TASK_ID_PATTERN.test(run.originTaskId) || typeof run.execId !== "string" || !EXEC_ID_PATTERN.test(run.execId)
      || !(run.stageId === null || isStageId(run.stageId)) || !(run.requestedBy === null || run.requestedBy === "model" || run.requestedBy === "user")
      || !(run.callId === null || typeof run.callId === "string" && CALL_ID_PATTERN.test(run.callId))
      || !(run.status === null || typeof run.status === "string") || !(run.launchedAt === null || time(run.launchedAt))
      || !(run.endedAt === null || time(run.endedAt)) || !Array.isArray(run.files)) return unusable;
    const root = copyRoot(run.originTaskId, run.execId);
    for (const file of run.files) {
      if (!object(file) || !["record", "receipt", "source"].includes(file.role as string) || !safe(file.originPath) || !safe(file.path) || !file.path.startsWith(`${root}/`)
        || !(file.bytes === null || Number.isSafeInteger(file.bytes) && (file.bytes as number) >= 0) || !(file.sha256 === null || hash(file.sha256))
        || !(file.recordedSha256 === null || hash(file.recordedSha256)) || typeof file.available !== "boolean" || !(file.reason === null || typeof file.reason === "string")
        || file.available && (file.bytes === null || !hash(file.sha256) || (file.bytes as number) > limitOf(file.role as HistoricalEvidenceRole))) return unusable;
      const paths = executionPaths(run.execId);
      if (file.role === "record" && (file.originPath !== paths.record || file.path !== `${root}/record.json`)
        || file.role === "receipt" && (file.originPath !== paths.receipt || file.path !== `${root}/receipt.md`)
        || file.role === "source" && (!file.originPath.startsWith(`${paths.source}/`) || file.path !== `${root}/source/${file.originPath.slice(paths.source.length + 1)}`)) return unusable;
    }
  }
  return { evidence: value as unknown as HistoricalExecutionEvidence, problem: null };
}

/** Only exact operation/registration pointers of the exported deliveries are considered. Never
 * walk run/executions, follow an external ancestor, read qualification answers or inspect live settings. */
export async function collectHistoricalEvidence(store: FileRunStore, input: {
  originTaskId: string; deliveryCalls: ReadonlyMap<string, StageId>; ownStages: ReadonlySet<StageId>;
  registeredFiles: readonly InheritedRegisteredFile[]; cutoff: string | null; reservedBytes?: number;
}): Promise<{ evidence: HistoricalExecutionEvidence; copies: HistoricalEvidenceCopy[] }> {
  const evidence: HistoricalExecutionEvidence = { schemaVersion: 1, runs: [], notes: [] }, copies: HistoricalEvidenceCopy[] = [];
  if (!TASK_ID_PATTERN.test(input.originTaskId)) {
    evidence.notes.push("The source directory does not name a canonical lightweight task identity; optional historical execution copies were not exported or reconstructed.");
    return { evidence, copies };
  }
  const candidates = new Map<string, { stageId: StageId | null; requestedBy: "model" | "user"; callId: string | null }>();
  const before = (at: unknown) => input.cutoff === null || time(at) && Date.parse(at) <= Date.parse(input.cutoff);
  for (const [callId, stageId] of input.deliveryCalls) {
    if (!CALL_ID_PATTERN.test(callId)) continue;
    let names: string[];
    try { names = await store.list(`calls/${callId}/ops`); } catch { continue; }
    for (const name of names.filter(name => /^[0-9]{2,}\.json$/.test(name)).sort()) {
      const file = `calls/${callId}/ops/${name}`, read = await boundedRead(store, file, HISTORICAL_EXECUTION_LIMITS.recordBytes);
      if (!read.bytes) { evidence.notes.push(`${file}: ${read.reason}.`); continue; }
      let op: unknown;
      try { op = JSON.parse(read.bytes.toString("utf8")); } catch { evidence.notes.push(`${file}: optional operation metadata is not usable JSON.`); continue; }
      const position = Number(name.slice(0, -5)), execId = `${callId}-op-${String(position).padStart(2, "0")}`;
      if (object(op) && op.schemaVersion === 1 && op.tool === "python" && op.callId === callId && op.stageId === stageId && op.position === position && op.opId === execId)
        candidates.set(execId, { stageId, requestedBy: "model", callId });
    }
  }
  for (const file of input.registeredFiles) {
    if (file.origin !== "program_output" || file.registeredInTask !== input.originTaskId || !before(file.addedAt)) continue;
    const execId = execIdOfRecordPath(file.execution?.recordPath);
    if (execId && !candidates.has(execId)) candidates.set(execId, { stageId: null, requestedBy: file.requestedBy, callId: null });
  }
  let totalBytes = input.reservedBytes ?? 0;
  for (const [execId, candidate] of candidates) {
    const paths = executionPaths(execId), root = copyRoot(input.originTaskId, execId);
    const recordRead = await boundedRead(store, paths.record, HISTORICAL_EXECUTION_LIMITS.recordBytes);
    let record: Record<string, unknown> | null = null;
    if (recordRead.bytes) try { const parsed: unknown = JSON.parse(recordRead.bytes.toString("utf8")); if (object(parsed)) record = parsed; } catch { /* named below */ }
    const operation = record && object(record.operation) ? record.operation : null;
    const stageId = record ? operation && isStageId(operation.stageId) ? operation.stageId : null : candidate.stageId;
    const callId = record ? operation && typeof operation.callId === "string" && CALL_ID_PATTERN.test(operation.callId) ? operation.callId : null : candidate.callId;
    if (record && (record.schemaVersion !== 1 || record.execId !== execId || !operation || operation.opId !== execId || !(record.requestedBy === "model" || record.requestedBy === "user")
      || candidate.callId !== null && (record.requestedBy !== "model" || callId !== candidate.callId)
      || stageId !== null && !input.ownStages.has(stageId) || candidate.stageId !== null && stageId !== candidate.stageId
      || record.requestedBy === "model" && (!callId || input.deliveryCalls.get(callId) !== stageId || !execId.startsWith(`${callId}-op-`))
      || !time(record.registeredAt) || !before(record.registeredAt)
      || record.launchedAt !== null && record.launchedAt !== undefined && (!time(record.launchedAt) || !before(record.launchedAt))
      || record.endedAt !== null && record.endedAt !== undefined && (!time(record.endedAt) || !before(record.endedAt)))) {
      evidence.notes.push(`${paths.record}: does not establish an execution of the exported delivery before the boundary; not exported or treated as completed.`);
      continue;
    }
    const run: HistoricalExecution = { originTaskId: input.originTaskId, execId, stageId, requestedBy: record ? record.requestedBy as "model" | "user" : candidate.requestedBy,
      callId, status: record && typeof record.status === "string" ? record.status : null,
      launchedAt: record && time(record.launchedAt) ? record.launchedAt : null, endedAt: record && time(record.endedAt) ? record.endedAt : null, files: [] };
    const add = (role: HistoricalEvidenceRole, originPath: string, target: string, read: { bytes: Buffer | null; size: number | null; reason: string | null }, recordedSha256: string | null) => {
      const over = read.bytes !== null && totalBytes + read.bytes.length > HISTORICAL_EXECUTION_LIMITS.totalBytes;
      const sourceMismatch = role === "source" && read.bytes !== null && recordedSha256 !== null && digest(read.bytes) !== recordedSha256;
      const reason = sourceMismatch ? "the retained source does not match the source SHA recorded for execution; no current code was substituted"
        : over ? `the ${HISTORICAL_EXECUTION_LIMITS.totalBytes}-byte aggregate optional export presentation allowance is used; original file not truncated` : read.reason;
      const available = read.bytes !== null && !over && !sourceMismatch;
      const file: HistoricalEvidenceFile = { role, originPath, path: target, bytes: read.size, sha256: read.bytes ? digest(read.bytes) : null, recordedSha256, available, reason };
      run.files.push(file);
      if (available) {
        totalBytes += read.bytes!.length;
        copies.push({ originPath, target, kind: role === "record" ? "record" : role === "receipt" ? "receipt" : "history", size: read.bytes!.length,
          expected: { sha256: file.sha256!, against: "original optional historical evidence bytes observed during link preview" }, historicalEvidence: { limitBytes: limitOf(role) } });
      }
    };
    add("record", paths.record, `${root}/record.json`, recordRead.bytes && !record
      ? { ...recordRead, bytes: null, reason: "historical execution metadata is not usable JSON; no status was inferred" } : recordRead, null);
    if (record) {
      if (record.receipt === paths.receipt) add("receipt", paths.receipt, `${root}/receipt.md`, await boundedRead(store, paths.receipt, HISTORICAL_EXECUTION_LIMITS.receiptBytes), null);
      else add("receipt", paths.receipt, `${root}/receipt.md`, { bytes: null, size: null, reason: "the original execution record names no usable receipt; no receipt was reconstructed" }, null);
      const source = object(record.entrypointCopy) ? record.entrypointCopy : null;
      if (source && safe(source.path) && source.path.startsWith(`${paths.source}/`) && hash(source.sha256)) {
        const inner = source.path.slice(paths.source.length + 1);
        const sourceRead = hash(record.entrypointSha256) && record.entrypointSha256 !== source.sha256
          ? { bytes: null, size: null, reason: "the original execution record's entrypoint source SHA fields disagree; no source equivalence was inferred" }
          : await boundedRead(store, source.path, HISTORICAL_EXECUTION_LIMITS.sourceBytes);
        add("source", source.path, `${root}/source/${inner}`, sourceRead, source.sha256);
      } else evidence.notes.push(`${paths.record}: no usable retained entrypoint snapshot was named; current working code and environment were not substituted.`);
    }
    evidence.runs.push(run);
  }
  return { evidence, copies };
}

/** Reconcile preview observations with the actual copied bytes, including an optional file that
 * disappeared or changed. The ordinary inheritance manifest remains authoritative for export SHA. */
export function reconcileHistoricalEvidence(evidence: HistoricalExecutionEvidence, manifest: readonly { path: string; bytes: number; sha256: string }[]): HistoricalExecutionEvidence {
  const byPath = new Map(manifest.map(file => [file.path, file]));
  const notes = [...evidence.notes];
  const runs = evidence.runs.map(run => {
    const originalRecord = run.files.find(file => file.role === "record");
    const actualRecord = originalRecord ? byPath.get(originalRecord.path) : null;
    const changedRecord = originalRecord?.available === true && (!actualRecord || actualRecord.sha256 !== originalRecord.sha256);
    if (changedRecord) notes.push(`${run.originTaskId}/${run.execId}: optional execution metadata changed or was not retained at creation; preview status and times are not the actual exported record. Status and times remain unknown; inspect the saved original when available.`);
    return { ...run, ...(changedRecord ? { status: null, launchedAt: null, endedAt: null } : {}), files: run.files.map(file => {
    if (!file.available) return { ...file };
    const actual = byPath.get(file.path);
    if (!actual) return { ...file, available: false, reason: "the optional evidence copy could not be retained at creation; no bytes were substituted" };
    return { ...file, bytes: actual.bytes, sha256: actual.sha256,
      reason: actual.sha256 === file.sha256 ? file.reason : "original optional evidence changed after preview; the supplied copy is the actual exported version, not the preview version" };
    }) };
  });
  return { ...evidence, notes, runs };
}

/** Reading saved optional evidence never reconstitutes a historical environment or changes a run. */
export async function readHistoricalEvidenceFile(store: FileRunStore, file: HistoricalEvidenceFile): Promise<{ bytes: Buffer | null; size: number | null; reason: string | null }> {
  if (!file.available) return { bytes: null, size: file.bytes, reason: file.reason ?? "optional evidence was not exported" };
  if (file.role === "source" && file.recordedSha256 !== null && file.sha256 !== file.recordedSha256)
    return { bytes: null, size: file.bytes, reason: "the saved source does not match the source SHA asserted by the original execution; no source bytes were substituted" };
  const read = await boundedRead(store, file.path, limitOf(file.role));
  if (read.bytes && digest(read.bytes) !== file.sha256) return { bytes: null, size: read.size, reason: "the saved optional evidence no longer matches its export SHA; no historical bytes were reconstructed" };
  return read;
}
