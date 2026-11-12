// Task-local, declarative repair of a derived record (charter 7.4). No model text is executed.
import { createHash } from "node:crypto";
import { CallRecords, callPaths } from "./calls.js";
import { taskRuntime } from "./control.js";
import { ACTIVITY_PATH, readRunRecords } from "./events.js";
import { executionPaths } from "./executionRecords.js";
import { interpretAnswer, type ToolRoundAnswer } from "./splitter.js";
import { isManuscriptStage } from "./researchRecords.js";
import { checkToolEntries, TOOL_NAMES, type ToolLimits, type ToolName } from "./toolRequests.js";
import { readToolOp, toolRoundPaths, TOOL_OUTCOMES, type ToolRoundRecord } from "./toolRounds.js";
import { CALL_ID_PATTERN } from "./state.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import type { CallMeta } from "./types.js";
import type { DerivedRepairFile } from "./technicalRescueRecords.js";

export const REBUILD_TOOL_ROUND = "rebuild_tool_round_from_saved_answer";
export const DERIVED_CHECKPOINT_DAMAGE = "The saved derived tool-round checkpoint is missing or its outside text differs from the saved answer.";
export const rescueSha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const stable = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

export function isRepairableRoundError(error: unknown, callId: string): error is StorageIoError {
  return error instanceof StorageIoError && error.operation === "read" && error.relativePath === toolRoundPaths(callId).round
    && (error.cause instanceof SyntaxError || (error.cause instanceof Error && error.cause.message === "tool-round.json is not a valid tool round record."));
}

/** Exactly the same derivation used for a newly received tool answer. */
export function derivedToolRound(meta: CallMeta, segments: string[], answer: ToolRoundAnswer, offered: ToolName[], limits: ToolLimits, at: string): ToolRoundRecord {
  const blocksWithText = answer.blockParses.flatMap((parse, index) => parse.otherText ? [{ block: index + 1, text: answer.blocks[index] }] : []);
  return { schemaVersion: 1, callId: meta.callId, stageId: meta.stageId, segments, at,
    blockForms: answer.blockParses.map(parse => `${parse.form}${parse.repaired ? "+repaired" : ""}`),
    ...(blocksWithText.length ? { blocksWithText } : {}), entries: checkToolEntries(answer.entries, offered, limits),
    outsidePath: toolRoundPaths(meta.callId).outside, offeredTools: offered, notes: answer.notes };
}

export interface RoundRepairBinding {
  answerSha256: string;
  badRoundSha256?: string;
  derivedFiles?: DerivedRepairFile[];
  sourceBinding: string;
  record: ToolRoundRecord;
  outsideText: string;
  badBytes: Uint8Array | null;
  outsideBytes: Uint8Array | null;
}

/** ENOENT alone means absence; permissions, links, directories and other path failures remain errors. */
export async function derivedFileBytes(store: FileRunStore, relative: string): Promise<Uint8Array | null> {
  try { return await store.readBytes(relative); }
  catch (error) { if (error instanceof StorageIoError && error.code === "ENOENT") return null; throw error; }
}

/** Also covers a lost op record whose output-less side effect left genuine provenance. */
export async function hasToolCheckpointEvidence(store: FileRunStore, callId: string): Promise<boolean> {
  if (await store.exists(toolRoundPaths(callId).outside) || (await store.list(`${toolRoundPaths(callId).dir}/ops`)).length) return true;
  const prefix = `${callId}-op-`;
  for (const directory of ["run/executions", "tool-receipts"])
    if ((await store.list(directory)).some(name => name.startsWith(prefix))) return true;
  const held = taskRuntime(store.root).heldRecords;
  if (held.registrations.some(line => line.event === "registered" && line.operation?.opId.startsWith(prefix))) return true;
  for (const line of held.readings) {
    try { if (String((JSON.parse(line) as { opId?: unknown } | null)?.opId ?? "").startsWith(prefix)) return true; }
    catch { /* Unrelated unreadable diagnostics do not prove this call ever started a tool. */ }
  }
  for (const relative of ["run/files.jsonl", "run/reading.jsonl", ACTIVITY_PATH]) {
    const read = await readRunRecords<unknown>(store, relative);
    if (read.records.some(row => String(JSON.stringify(row)).includes(prefix))) return true;
  }
  return false;
}

/** Refuse unknown calls/operations, altered identities, incomplete chains and ambiguous source records. */
export async function bindRoundRepair(store: FileRunStore, calls: CallRecords, meta: CallMeta, limits: ToolLimits, at: string, expanded = false): Promise<RoundRepairBinding | null> {
  if (meta.status !== "received" || meta.technicalRescue || !meta.receipt) return null;
  const badBytes = expanded ? await derivedFileBytes(store, toolRoundPaths(meta.callId).round) : await store.readBytes(toolRoundPaths(meta.callId).round);
  // A readable foreign identity is a conflict, not repairable representation damage.
  let damaged: unknown;
  try { if (badBytes !== null) damaged = JSON.parse(Buffer.from(badBytes).toString("utf8")); } catch { /* Raw syntax damage has no usable identity assertion. */ }
  if (damaged && typeof damaged === "object" && !Array.isArray(damaged)
    && ((Object.hasOwn(damaged, "callId") && (damaged as Record<string, unknown>).callId !== meta.callId)
      || (Object.hasOwn(damaged, "stageId") && (damaged as Record<string, unknown>).stageId !== meta.stageId))) return null;
  const chain: CallMeta[] = [], texts: string[] = [], seen = new Set<string>();
  for (let current: CallMeta | null = meta; current;) {
    if (chain.length >= 64 || seen.has(current.callId) || current.stageId !== meta.stageId || current.status !== "received" || current.technicalRescue || !current.receipt) return null;
    seen.add(current.callId); chain.unshift(current);
    if (current.plan?.purpose !== "continuation") break;
    if (!current.plan.continues || !CALL_ID_PATTERN.test(current.plan.continues)) return null;
    current = await calls.readMeta(current.plan.continues);
    if (!current) return null;
  }
  const root = chain[0];
  if (!root.offeredTools?.length || root.offeredTools.some(name => !(TOOL_NAMES as readonly string[]).includes(name)) || new Set(root.offeredTools).size !== root.offeredTools.length) return null;
  for (const item of chain) texts.push(await store.readText(callPaths(item.callId).answer));
  const text = texts.join("");
  const answer = interpretAnswer(text, { toolsOffered: true, wrapUp: Boolean(root.wrapUp), manuscriptStage: isManuscriptStage(meta.stageId) });
  if (answer.kind !== "tool_round") return null;
  let record = derivedToolRound(meta, chain.map(item => item.callId), answer, root.offeredTools as ToolName[], limits, at);
  let roundDamaged = true;
  if (expanded && damaged && typeof damaged === "object" && !Array.isArray(damaged)) {
    const saved = damaged as Partial<ToolRoundRecord>;
    // A readable, complete record asserting different requests is a semantic conflict, not damage.
    if (saved.schemaVersion === 1 && Array.isArray(saved.entries)) {
      if (typeof saved.at !== "string" || !Number.isFinite(Date.parse(saved.at))
        || stable({ ...saved, at: "" }) !== stable({ ...record, at: "" })) return null;
      record = { ...record, at: saved.at };
      roundDamaged = false;
    }
  }
  const outsideBytes = expanded ? await derivedFileBytes(store, record.outsidePath) : await store.readBytes(record.outsidePath);
  const outsideDamaged = outsideBytes === null || Buffer.from(outsideBytes).toString("utf8") !== answer.outsideText;
  if (!expanded && outsideDamaged) return null;
  const opNames = await store.list(`${toolRoundPaths(meta.callId).dir}/ops`);
  if (opNames.some(name => /^\d+\.(?:json|output\.txt)$/i.test(name) && name !== name.toLowerCase())) return null;
  const operationFiles = new Set(opNames.filter(name => /^(\d+)\.json$/.test(name)));
  // In an expanded recovery, losing the whole executable prefix cannot prove that its first
  // side effect never ran. A saved first operation (including a clean prepared record) anchors it.
  const firstExecutable = record.entries.find(item => item.executable);
  if (expanded && (badBytes === null || outsideDamaged) && firstExecutable && !operationFiles.has(`${String(firstExecutable.position).padStart(2, "0")}.json`)) return null;
  const outputPositions = new Set<number>();
  for (const name of opNames) {
    const output = /^(\d+)\.output\.txt$/.exec(name);
    if (!output) continue;
    const position = Number(output[1]);
    if (!Number.isSafeInteger(position) || position < 1 || String(position).padStart(2, "0") !== output[1] || !operationFiles.has(`${output[1]}.json`)) return null;
    outputPositions.add(position);
  }
  let evidence: { ids: Set<string>; unreadable: boolean } | undefined;
  const hasExecutionEvidence = async (position: number): Promise<boolean> => {
    const opId = `${meta.callId}-op-${String(position).padStart(2, "0")}`;
    if (await store.exists(executionPaths(opId).dir) || await store.exists(`tool-receipts/${opId}`)) return true;
    const held = taskRuntime(store.root).heldRecords;
    if (held.registrations.some(line => line.event === "registered" && line.operation?.opId === opId)) return true;
    for (const line of held.readings) {
      try { if ((JSON.parse(line) as { opId?: unknown } | null)?.opId === opId) return true; }
      catch { return true; }
    }
    if (!evidence) {
      evidence = { ids: new Set<string>(), unreadable: false };
      for (const relative of ["run/files.jsonl", "run/reading.jsonl", ACTIVITY_PATH]) {
        const read = await readRunRecords<unknown>(store, relative);
        if (read.unreadableLines) evidence.unreadable = true;
        for (const value of read.records) {
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          const row = value as Record<string, unknown>;
          if (typeof row.opId === "string") evidence.ids.add(row.opId);
          const operation = row.operation;
          if (operation && typeof operation === "object" && !Array.isArray(operation) && typeof (operation as Record<string, unknown>).opId === "string")
            evidence.ids.add((operation as { opId: string }).opId);
          if (row.kind === "tool_operation" && typeof row.detail === "string")
            for (const token of row.detail.split(/[^A-Za-z0-9_-]/)) evidence.ids.add(token);
        }
      }
    }
    return evidence.unreadable || evidence.ids.has(opId);
  };
  // Execution is sequential: every earlier executable entry must have a reliable saved result.
  let reachedUnstarted = false;
  for (const entry of record.entries.filter(item => item.executable)) {
    const present = operationFiles.has(`${String(entry.position).padStart(2, "0")}.json`);
    if (present && reachedUnstarted) return null;
    if (!present) {
      if (await hasExecutionEvidence(entry.position)) return null;
      reachedUnstarted = true;
    } else {
      const op = await readToolOp(store, meta.callId, entry.position);
      if (op?.status !== "result_saved") reachedUnstarted = true;
    }
  }
  const opBindings: unknown[] = [];
  for (const name of opNames) {
    if (!name.endsWith(".json")) continue;
    const match = /^(\d+)\.json$/.exec(name), position = match ? Number(match[1]) : 0;
    if (!match || position < 1 || !Number.isSafeInteger(position) || String(position).padStart(2, "0") !== match[1]) return null;
    const op = await readToolOp(store, meta.callId, position);
    const entry = record.entries.find(item => item.position === position);
    if (!op || !entry?.executable || op.opId !== `${meta.callId}-op-${match[1]}` || op.callId !== meta.callId || op.stageId !== meta.stageId
      || op.position !== position || op.tool !== entry.tool || stable(op.params) !== stable(entry.params) || op.status === "running"
      || !Array.isArray(op.history) || !op.history.length || op.history.some((item, index) => !item || !["prepared", "running", "result_saved"].includes(item.status)
        || typeof item.at !== "string" || !Number.isFinite(Date.parse(item.at)) || (index > 0 && Date.parse(item.at) < Date.parse(op.history[index - 1].at)))
      || op.history.at(-1)?.status !== op.status
      || (op.status === "result_saved" && (!op.result || typeof op.result.summary !== "string" || !(TOOL_OUTCOMES as readonly string[]).includes(op.result.outcome)))) return null;
    if (op.status === "prepared" && (op.history.some(item => item.status !== "prepared") || op.result !== undefined || op.endedAt !== undefined
      || outputPositions.has(position) || await hasExecutionEvidence(position))) return null;
    if (outputPositions.has(position) && !op.result?.outputPath) return null;
    if (op.result?.outputPath) {
      const expectedOutput = toolRoundPaths(meta.callId).op(position).replace(/\.json$/, ".output.txt");
      if (op.result.outputPath !== expectedOutput || !Number.isSafeInteger(op.result.outputBytes) || typeof op.result.outputSha256 !== "string") return null;
      const output = await store.readBytes(expectedOutput);
      if (output.length !== op.result.outputBytes || rescueSha256(output) !== op.result.outputSha256) return null;
      opBindings.push([expectedOutput, rescueSha256(output)]);
    }
    opBindings.push([name, rescueSha256(await store.readBytes(toolRoundPaths(meta.callId).op(position)))]);
  }
  return { answerSha256: rescueSha256(text), ...(expanded ? { derivedFiles: [
    { kind: "round" as const, sha256: badBytes === null ? null : rescueSha256(badBytes), repair: roundDamaged },
    { kind: "outside" as const, sha256: outsideBytes === null ? null : rescueSha256(outsideBytes), repair: outsideDamaged },
  ] } : { badRoundSha256: rescueSha256(badBytes!) }), badBytes, outsideBytes, record, outsideText: answer.outsideText,
    sourceBinding: rescueSha256(stable({ chain: chain.map((item, i) => [item, rescueSha256(texts[i])]), ops: opBindings.sort((a, b) => stable(a).localeCompare(stable(b))), entries: record.entries })) };
}

export function rescueDecision(text: string): typeof REBUILD_TOOL_ROUND | "stop" | null {
  try {
    let json = text.trim();
    if (json.startsWith("```")) {
      const fenced = /^```json[\t ]*\r?\n([\s\S]*?)\r?\n```$/.exec(json);
      if (!fenced) return null;
      json = fenced[1].trim();
    }
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 1) return null;
    const action = (value as { action?: unknown }).action;
    return action === REBUILD_TOOL_ROUND || action === "stop" ? action : null;
  } catch { return null; }
}

/** Only neutral diagnostics are sent; the scientific answer and tool arguments stay local. */
export function rescueRequest(input: { blockedCallId: string; attempt: number; answerSha256: string; badRoundSha256?: string; derivedFiles?: DerivedRepairFile[] }): string {
  return ["Technical record recovery only. No scientific answer, data or code is requested.",
    input.derivedFiles
      ? "The current call has a reliably saved answer that locally parses as a tool round. Its derived round or outside text is missing or damaged after repeated local checks. null hashes record genuine absence. Only those canonical derived files are reconstructed locally; saved original answers and completed operation results stay unchanged and completed operations will not run again."
      : "The current call has a reliably saved answer that locally parses as a tool round. Its derived tool-round.json is corrupt after a repeated read. All existing operation identities match the local reconstruction; completed operations will not run again.",
    `Binding: ${JSON.stringify(input)}`,
    `Return exactly one JSON object with only action: {"action":"${REBUILD_TOOL_ROUND}"} to permit that local derivation, or {"action":"stop"}. No prose, program, patch, path or scientific content is accepted.`].join("\n\n");
}
