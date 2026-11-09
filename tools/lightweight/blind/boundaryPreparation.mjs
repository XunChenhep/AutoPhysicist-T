// Read-only preparation observation only. No filesystem, effect/admission, retry
// of an author, deadline reset, scientific parsing or CLI capability lives here.
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";

export const PREPARATION_SAMPLE_LIMITS = Object.freeze({ attempts: 3, wallMs: 10_000 });
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, expected) => object(value) && equal(Object.keys(value).sort(), [...expected].sort());
const callId = value => typeof value === "string" && /^call-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const parse = raw => { try { return Buffer.isBuffer(raw) ? JSON.parse(raw.toString("utf8")) : null; } catch { return null; } };
const sameBytes = (a, b) => a === null ? b === null : Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);
function copy(value) {
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (Array.isArray(value)) return value.map(copy);
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
  return value;
}

/** Each producer owns an independent private brand. A same-code error, foreign
 * store or edited diagnostic cannot manufacture that producer's raw witness. */
export function createBoundaryWitnessStore() {
  const saved = new WeakMap();
  return Object.freeze({
    remember(value, witness) { saved.set(value, copy(witness)); return value; },
    read(value) { const found = object(value) ? saved.get(value) : null; return found ? copy(found) : null; },
  });
}

export function declaredLimitNote(call, model, walk) {
  if (!keys(walk, ["modelId", "declaredInputTokens", "estimatedTokens", "steps", "stillOver"]) || walk.modelId !== model
    || !Number.isSafeInteger(walk.declaredInputTokens) || walk.declaredInputTokens <= 0 || !Number.isSafeInteger(walk.estimatedTokens) || walk.estimatedTokens < 0
    || !Array.isArray(walk.steps) || !walk.steps.every(step => typeof step === "string" && !/[\r\n\0]/.test(step))
    || typeof walk.stillOver !== "boolean" || walk.stillOver !== (walk.estimatedTokens > walk.declaredInputTokens)
    || !walk.steps.length && !walk.stillOver) return null;
  return `The local estimate of the request of call ${call} was over the input limit declared for model ${walk.modelId} (${walk.declaredInputTokens} tokens): `
    + (walk.steps.length ? `${walk.steps.length} shrink-ladder step${walk.steps.length === 1 ? "" : "s"} arranged how materials are provided (${walk.steps.join(", ")}); ` : "")
    + (walk.stillOver ? `the estimate (${walk.estimatedTokens} tokens) is still over it, and the request is sent as it is (an estimate never withholds a request).`
      : `the estimate is now ${walk.estimatedTokens} tokens.`);
}

function validMeta(meta, id, stage, context) {
  if (!object(meta) || !Object.keys(meta).every(key => ["schemaVersion", "callId", "stageId", "channel", "status", "history", "preparedAt", "model", "modelRole", "author", "requestShape",
    "definitionVersion", "definitionContentSha256", "releaseFingerprint", "plan", "offeredTools", "wrapUp", "wrapUpDetail", "sentWith"].includes(key))
    || meta.schemaVersion !== 1 || meta.callId !== id || meta.stageId !== stage || meta.channel !== "api" || meta.model?.id !== context.modelId
    || meta.releaseFingerprint !== context.releaseFingerprint || meta.author?.kind !== "api" || meta.author.declared !== false || meta.requestShape !== "full"
    || !iso(meta.preparedAt) || !["prepared", "sent"].includes(meta.status) || !object(meta.plan) || meta.plan.resendOf
    || !Array.isArray(meta.offeredTools) || typeof meta.definitionVersion !== "string" || !/^[a-f0-9]{64}$/.test(meta.definitionContentSha256 ?? "")
    || !Array.isArray(meta.history) || meta.history.length !== (meta.status === "prepared" ? 1 : 2)
    || !keys(meta.history[0], ["status", "at"]) || meta.history[0].status !== "prepared" || meta.history[0].at !== meta.preparedAt) return false;
  if (meta.status === "prepared") return !Object.hasOwn(meta, "sentWith");
  return keys(meta.sentWith, ["definitionVersion", "definitionContentSha256", "releaseFingerprint", "at"])
    && ["definitionVersion", "definitionContentSha256", "releaseFingerprint"].every(key => meta.sentWith[key] === meta[key])
    && iso(meta.sentWith.at) && Date.parse(meta.sentWith.at) >= Date.parse(meta.preparedAt)
    && keys(meta.history[1], ["status", "at"]) && meta.history[1].status === "sent" && iso(meta.history[1].at)
    && Date.parse(meta.history[1].at) >= Date.parse(meta.sentWith.at);
}
const immutableMeta = meta => Object.fromEntries(Object.entries(meta).filter(([key]) => !["status", "history", "sentWith"].includes(key)));
function notesForward(before, after, candidate, inputs, context, meta) {
  if (!Array.isArray(before) || !Array.isArray(after) || after.length < before.length || !equal(after.slice(0, before.length), before)) return false;
  const added = after.slice(before.length);
  if (!added.length) return true;
  if (added.length !== 1 || inputs?.schemaVersion !== 1 || inputs.callId !== candidate || inputs.stageId !== context.stageId || inputs.requestShape !== "full") return false;
  const note = added[0], text = declaredLimitNote(candidate, context.modelId, inputs.limitWalk);
  return text !== null && keys(note, ["kind", "text", "at"]) && note.kind === "declared_limit" && note.text === text && iso(note.at)
    && (!meta || Date.parse(note.at) <= Date.parse(meta.preparedAt));
}

/** No generic BOUNDARY_CHANGED catch: only the producer's complete, branded
 * before/end witness can establish this narrowly enumerated forward movement. */
export function classifyPreparationWitness(witness, { now = Date.now() } = {}) {
  try {
    if (!witness?.complete || !witness.preparation || !Array.isArray(witness.changes) || witness.changes.some(change => change.kind.startsWith("static"))) return null;
    const context = witness.preparation, root = context.root, file = target => witness.files.find(row => row.file === target);
    const stateFile = path.join(root, "run", "state.json"), states = file(stateFile), before = parse(states?.before), after = parse(states?.after);
    const stateKeys = ["schemaVersion", "machine", "position", "openCall", "requestShape", "pendingNotes", "identityUnverifiedAccepted", "updatedAt"];
    if (!keys(before, stateKeys) || !keys(after, stateKeys) || before.schemaVersion !== 1 || after.schemaVersion !== 1
      || before.identityUnverifiedAccepted !== false || after.identityUnverifiedAccepted !== false || before.requestShape !== "full" || after.requestShape !== "full"
      || !equal(before.position, after.position) || !iso(before.updatedAt) || !iso(after.updatedAt) || Date.parse(after.updatedAt) < Date.parse(before.updatedAt)
      || !keys(after.machine, ["kind", "activity"]) || after.machine.kind !== "executing" || after.machine.activity !== "model_call"
      || !callId(after.openCall?.callId) || after.openCall.stageId !== after.position.stageId || witness.boundCalls.includes(after.openCall.callId)) return null;
    const candidate = after.openCall.callId, stage = after.position.stageId, call = path.join(root, "calls", candidate), metaFile = path.join(call, "meta.json");
    const timerFile = path.join(root, "service", "timers", `${candidate}.json`), inputsFile = path.join(call, "inputs.json");
    const metaRow = file(metaFile), timerRow = file(timerFile), inputRow = file(inputsFile), aMeta = parse(metaRow?.before), bMeta = parse(metaRow?.after);
    if (!metaRow || !timerRow || !inputRow || metaRow.before !== null && (!validMeta(aMeta, candidate, stage, context) || !equal(aMeta.plan, after.openCall.plan))
      || metaRow.after !== null && (!validMeta(bMeta, candidate, stage, context) || !equal(bMeta.plan, after.openCall.plan))
      || metaRow.before !== null && (metaRow.after === null || !equal(immutableMeta(aMeta), immutableMeta(bMeta))
        || aMeta.status === bMeta.status && !sameBytes(metaRow.before, metaRow.after) || aMeta.status === "sent" && bMeta.status !== "sent")
      || inputRow.before !== null && !sameBytes(inputRow.before, inputRow.after)) return null;
    if (before.openCall?.callId === candidate) {
      if (!equal(before.openCall, after.openCall) || !keys(before.machine, ["kind", "activity"]) || before.machine.kind !== "executing" || before.machine.activity !== "model_call") return null;
    } else {
      const old = before.openCall?.callId, oldRow = file(path.join(root, "calls", old ?? "invalid", "meta.json")), oldMeta = parse(oldRow?.before);
      if (!callId(old) || !witness.boundCalls.includes(old) || !sameBytes(oldRow?.before, oldRow?.after) || oldMeta?.status !== "received"
        || oldMeta.callId !== old || oldMeta.stageId !== stage || oldMeta.releaseFingerprint !== context.releaseFingerprint || oldMeta.model?.id !== context.modelId
        || !keys(before.machine, ["kind", "activity"]) || before.machine.kind !== "executing" || before.machine.activity !== "tools"
        || !keys(after.openCall.plan, ["purpose", "afterToolRound"]) || after.openCall.plan.purpose !== "stage" || after.openCall.plan.afterToolRound !== old) return null;
    }
    if (!notesForward(before.pendingNotes, after.pendingNotes, candidate, parse(inputRow.after), { ...context, stageId: stage }, bMeta)) return null;
    if (after.pendingNotes.slice(before.pendingNotes.length).some(note => Date.parse(note.at) < Date.parse(before.updatedAt) || Date.parse(note.at) > Date.parse(after.updatedAt))) return null;
    if (timerRow.before !== null && !sameBytes(timerRow.before, timerRow.after)) return null;
    if (timerRow.after !== null) {
      const timer = parse(timerRow.after), sent = Date.parse(bMeta?.sentWith?.at ?? ""), start = Date.parse(timer?.startedAt ?? ""), end = Date.parse(timer?.deadlineAt ?? "");
      if (bMeta?.status !== "sent" || timer?.schemaVersion !== 1 || timer.callId !== candidate || timer.timeoutMs !== 5_400_000 || timer.ended !== null || timer.endedAt !== null
        || !equal(timer.extensions, []) || !Number.isFinite(sent) || !Number.isFinite(start) || !Number.isFinite(end) || sent > start || start > now
        || end !== start + timer.timeoutMs || Math.min(end, sent + timer.timeoutMs) <= now) return null;
    }
    const callsRoot = path.join(root, "calls"), allowedNames = new Set(["records-summary.md", "request.md", "inputs.json", "meta.json"]);
    for (const directory of witness.directories) {
      if (directory.directory === callsRoot) {
        const a = directory.before ?? [], b = directory.after ?? [];
        if (![...a, ...b].every(name => callId(name) && (name === candidate || witness.boundCalls.includes(name)))
          || !a.every(name => b.includes(name)) || b.some(name => !a.includes(name) && name !== candidate)) return null;
      } else if (directory.directory === call) {
        const a = directory.before ?? [], b = directory.after ?? [];
        if (![...a, ...b].every(name => allowedNames.has(name)) || !a.every(name => b.includes(name))) return null;
      } else if (!equal(directory.before, directory.after)) return null;
    }
    const mutable = new Set([stateFile, metaFile, timerFile, inputsFile]);
    if (witness.files.some(row => !mutable.has(row.file) && !sameBytes(row.before, row.after))) return null;
    const dirs = new Set([callsRoot, call]);
    const immutable = {
      preparation: context, head: witness.head,
      files: witness.files.filter(row => !mutable.has(row.file)).map(row => [row.file, row.before]),
      directories: witness.directories.filter(row => !dirs.has(row.directory)).map(row => [row.directory, row.before]),
      state: { ...before, machine: null, openCall: null, updatedAt: null, pendingNotes: null },
      originalNotes: before.pendingNotes, calls: witness.directories.find(row => row.directory === callsRoot)?.before ?? [],
    };
    return { candidate, immutable, state: after, meta: bMeta, metaRaw: metaRow.after, inputs: inputRow.after, timer: timerRow.after,
      priorState: before, priorMeta: aMeta, priorMetaRaw: metaRow.before, priorInputs: inputRow.before, priorTimer: timerRow.before,
      names: witness.directories.find(row => row.directory === call)?.after ?? [], priorNames: witness.directories.find(row => row.directory === call)?.before ?? [] };
  } catch { return null; }
}

function sameEnvelope(anchor, current, candidate) {
  // Candidate material did not exist in the original image; never rebaseline a
  // configuration, received history, root, control, chain or unknown namespace.
  return equal(anchor.preparation, current.preparation) && equal(anchor.head, current.head) && equal(anchor.state, current.state)
    && equal(anchor.files, current.files) && equal(anchor.directories, current.directories)
    && equal(anchor.calls.filter(name => name !== candidate), current.calls.filter(name => name !== candidate));
}
function progressForward(previous, current) {
  if (!equal(current.priorState.openCall, previous.state.openCall) || Date.parse(current.priorState.updatedAt) < Date.parse(previous.state.updatedAt)
    || !previous.names.every(name => current.priorNames.includes(name))) return false;
  if (previous.metaRaw !== null && (current.priorMetaRaw === null || !equal(immutableMeta(previous.meta), immutableMeta(current.priorMeta))
    || previous.meta.status === current.priorMeta.status && !sameBytes(previous.metaRaw, current.priorMetaRaw) || previous.meta.status === "sent" && current.priorMeta.status !== "sent")) return false;
  if (previous.inputs !== null && !sameBytes(previous.inputs, current.priorInputs) || previous.timer !== null && !sameBytes(previous.timer, current.priorTimer)) return false;
  return notesForward(previous.state.pendingNotes, current.priorState.pendingNotes, previous.candidate, parse(current.priorInputs),
    { ...current.immutable.preparation, stageId: current.priorState.position.stageId }, current.priorMeta);
}

export async function resamplePreparationBoundary(sample, { witnessOf, signal = null, now = Date.now } = {}) {
  const started = now(); let anchor = null, candidate = null, previous = null, last = null;
  for (let attempt = 1; attempt <= PREPARATION_SAMPLE_LIMITS.attempts; attempt++) {
    if (signal?.aborted) throw Object.assign(new Error("Boundary observation interrupted."), { code: "AUTO_CODEX_INTERRUPTED" });
    if (attempt > 1 && now() - started >= PREPARATION_SAMPLE_LIMITS.wallMs) throw last;
    let result;
    try { result = await sample(); }
    catch (error) {
      const raw = witnessOf?.(error), classified = raw && classifyPreparationWitness(raw, { now: now() });
      if (!classified || !raw.changes.length || anchor && (candidate !== classified.candidate || !sameEnvelope(anchor, classified.immutable, candidate) || !progressForward(previous, classified))) throw error;
      anchor ??= classified.immutable; candidate ??= classified.candidate; previous = classified; last = error;
      if (attempt === PREPARATION_SAMPLE_LIMITS.attempts || now() - started >= PREPARATION_SAMPLE_LIMITS.wallMs) throw error;
      continue;
    }
    if (signal?.aborted) throw Object.assign(new Error("Boundary observation interrupted."), { code: "AUTO_CODEX_INTERRUPTED" });
    if (anchor) {
      const classified = classifyPreparationWitness(witnessOf?.(result.boundary), { now: now() });
      if (!classified || candidate !== classified.candidate || !sameEnvelope(anchor, classified.immutable, candidate) || !progressForward(previous, classified)
        || now() - started >= PREPARATION_SAMPLE_LIMITS.wallMs) throw last;
    }
    return result;
  }
  throw last;
}
