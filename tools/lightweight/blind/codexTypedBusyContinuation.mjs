// Engineering lineage only. Importing does not write, control, retry or launch.
// A pure DTO candidate is never an authenticated production continuation.
import path from "node:path";
import { promises as fs } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { ensure, readRegular, samePath, sha256 } from "./common.mjs";
import { loadRun } from "./run.mjs";
import { replayCodexCheckpointTransition } from "./codexCheckpointTransition.mjs";
import { replayCodexSavedBoundaryTransition } from "./codexSavedStageBoundary.mjs";

const V1 = "lightweight-auto-codex-supervision-v1", V2 = "lightweight-auto-codex-supervision-v2";
const V3 = "lightweight-auto-codex-supervision-v3", V4 = "lightweight-auto-codex-supervision-v4";
const MAX_PERMIT_BYTES = 16 * 1024 * 1024;
const owned = new WeakMap();
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value) && equal(Object.keys(value).sort(), [...keys].sort());
const reference = value => exact(value, ["file", "sha256"]) && path.isAbsolute(value.file ?? "") && /^[a-f0-9]{64}$/.test(value.sha256 ?? "");
const sameReference = (a, b) => reference(a) && reference(b) && samePath(a.file, b.file) && a.sha256 === b.sha256;
const need = (value, code) => ensure(value, `CODEX_TYPED_BUSY_${code}`, "The typed continuation lineage was refused; retained evidence must not be repaired or retried automatically.");
const digest = value => /^[a-f0-9]{64}$/.test(value ?? "");
const parse = raw => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
const marker = seq => ({ action: "auto-on", seq, accepted: true });
const relativeKey = (run, file) => path.relative(run, file).split(path.sep).join("/");
const head = run => ({ records: run.chain.length, sha256: run.lastSha256, runSha256: run.runSha256 });

async function permitBytes(ref) {
  const info = await fs.lstat(ref.file);
  need(info.isFile() && !info.isSymbolicLink() && Number.isSafeInteger(info.size) && info.size <= MAX_PERMIT_BYTES, "PERMIT_FILE_BOUND");
  const raw = await readRegular(ref.file);
  need(raw.length <= MAX_PERMIT_BYTES && raw.length === info.size, "PERMIT_FILE_CHANGED"); return raw;
}

/** Named, bounded metadata read only. A shape-validated permit is not an
 * authenticated continuation and cannot mint the opaque witness. */
export async function readCodexTypedBusyPermitReference(ref) {
  need(reference(ref), "PERMIT_REFERENCE");
  const raw = await permitBytes(ref); need(sha256(raw) === ref.sha256, "DOCUMENT_PIN");
  const { validateAutoSupervisionPermit } = await import("./auto-codex.mjs");
  return validateAutoSupervisionPermit(parse(raw));
}

function checkReplay(permit, replay, chain) {
  need(replay?.qualified === true && replay.passedUnattended === false && sameReference(replay.reference, permit.checkpointProof)
    && Buffer.isBuffer(replay.recordRaw) && sha256(replay.recordRaw) === permit.checkpointProof.sha256
    && equal(parse(replay.recordRaw).proof, replay.proof), "CHECKPOINT_REPLAY");
  const proof = replay.proof, saved = permit.schemaVersion === V4;
  need(proof?.taskId === permit.task && samePath(proof.run, permit.run) && equal(proof.source, permit.source)
    && equal(proof.afterBudget, permit.budget) && proof.qualified === false && proof.passedUnattended === false
    && proof.launchAuthorized === false && proof.strictHistoricalVerdictsChanged === false
    && proof.reason === (saved ? "saved-stage-boundary-clear" : "hard-request-budget"), "CHECKPOINT_SCOPE");
  const registered = replay.registered, key = relativeKey(permit.run, permit.checkpointProof.file);
  need(registered?.kind === "recovery" && registered.action === (saved ? "codex_saved_stage_boundary_transition" : "codex_checkpoint_budget_transition")
    && registered.seq === proof.afterHead?.records + 1 && registered.previousSha256 === proof.afterHead?.sha256
    && registered.evidence?.[key] === permit.checkpointProof.sha256 && chain.some(row => equal(row, registered)), "CHECKPOINT_REGISTERED");
  const on = chain.find(row => row.seq === permit.newAutoOn.seq);
  need(on?.kind === "operator_input" && on.inputKind === "auto_on" && on.seq === registered.seq + 1
    && on.previousSha256 === registered.sha256 && on.control?.action === "auto-on" && on.control.task === permit.task
    && on.control.accepted === true && equal(on.control.body, { enabled: true }), "CHECKPOINT_AUTO_ON");
  const original = chain.find(row => row.seq === permit.autoOn.seq);
  need(digest(registered.sha256) && digest(on.sha256) && on.control.method === "POST"
    && on.control.path === `/api/v4/lightweight/tasks/${permit.task}/auto` && on.control.status >= 200 && on.control.status < 300
    && equal(on.control.operatorEvents, []) && !on.control.operatorEventMissing
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(on.control.intent ?? "") && digest(on.evidence?.[on.control.intent])
    && on.control.releaseHeader === original?.control?.releaseHeader && digest(on.control.releaseHeader)
    && equal(permit.head, { records: on.seq, sha256: on.sha256, runSha256: proof.afterHead.runSha256 }), "CHECKPOINT_PUBLIC_AUTO_ON");
}

// Both paths use the same stock shape/edge checks. Only the production path can
// supply actual stock replayers and mint a module-owned opaque witness.
async function derive({ rootReference, readPermit, replayCheckpoint, chain, maxDepth, expectedRun = null }) {
  need(reference(rootReference) && Array.isArray(chain) && Number.isSafeInteger(maxDepth) && maxDepth > 0 && maxDepth <= 64, "OPTIONS");
  const { validateAutoSupervisionPermit, validateAutoSupervisionLineage } = await import("./auto-codex.mjs");
  const frames = [], seen = new Set();
  let ref = rootReference, current = validateAutoSupervisionPermit(await readPermit(ref));
  need(current.schemaVersion === V2, "AGGREGATE_REQUIRED");
  if (expectedRun !== null) need(samePath(current.run, expectedRun), "RUN_SCOPE");
  const root = current;
  for (;;) {
    need(frames.length < maxDepth && !seen.has(ref.sha256), "DEPTH_OR_CYCLE");
    seen.add(ref.sha256);
    let checkpoint = null;
    if ([V3, V4].includes(current.schemaVersion)) {
      checkpoint = await replayCheckpoint(current);
      checkReplay(current, checkpoint, chain);
    }
    frames.push({ reference: ref, permit: current, checkpoint });
    const hasPrior = current.schemaVersion !== V1 && current.priorSupervision !== null;
    if (hasPrior) need(frames.length < maxDepth && !seen.has(current.priorSupervision.sha256), "DEPTH_OR_CYCLE");
    const prior = hasPrior ? validateAutoSupervisionPermit(await readPermit(current.priorSupervision)) : null;
    validateAutoSupervisionLineage(current, prior, checkpoint);
    if (prior === null) break;
    ref = current.priorSupervision; current = prior;
  }
  const first = frames.find(frame => frame.checkpoint !== null), markers = { autoControl: marker(root.autoOn.seq) };
  if (first?.permit.schemaVersion === V3) markers.checkpointAutoControl = marker(first.permit.newAutoOn.seq);
  if (first?.permit.schemaVersion === V4) {
    markers.savedBoundaryAutoControl = marker(first.permit.newAutoOn.seq);
    if (first.permit.priorCheckpointAutoOn !== null) {
      const index = frames.indexOf(first), prior = frames[index + 1];
      need(prior?.permit.schemaVersion === V3 && prior.checkpoint !== null
        && equal(prior.permit.newAutoOn, first.permit.priorCheckpointAutoOn), "PRIOR_CHECKPOINT_MARKER");
      markers.checkpointAutoControl = marker(prior.permit.newAutoOn.seq);
    }
  }
  const original = chain.find(row => row.seq === root.autoOn.seq);
  need(original?.kind === "operator_input" && original.inputKind === "auto_on" && original.control?.action === "auto-on"
    && original.control.task === root.task && original.control.accepted === true && equal(original.control.body, { enabled: true })
    && original.control.method === "POST" && original.control.path === `/api/v4/lightweight/tasks/${root.task}/auto`
    && digest(original.control.releaseHeader) && original.control.status >= 200 && original.control.status < 300
    && equal(original.control.operatorEvents, []) && !original.control.operatorEventMissing
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(original.control.intent ?? "")
    && digest(original.evidence?.[original.control.intent]), "ORIGINAL_AUTO_ON");
  return { rootReference, priorSupervision: root.priorSupervision, run: root.run, task: root.task, permit: root,
    releaseFingerprint: original.control.releaseHeader,
    priorPermit: frames[1]?.permit ?? null, hasTypedAncestor: Boolean(first), markers,
    frames: frames.map(frame => ({ reference: frame.reference, epoch: frame.permit.epoch })),
    proofReferences: frames.filter(frame => frame.checkpoint !== null).map(frame => frame.permit.checkpointProof) };
}

/** Pure, untrusted DTO consistency seam. This cannot mint or authorize a
 * continuation, even when supplied DTOs contain qualified:true. */
export async function inspectCodexTypedBusyContinuationDto(options) {
  need(object(options) && Object.keys(options).every(key => ["reference", "documents", "chain", "replays", "maxDepth"].includes(key))
    && Array.isArray(options.documents) && Array.isArray(options.replays), "DTO_OPTIONS");
  const { reference: rootReference, documents, replays, chain, maxDepth = 64 } = options;
  const candidate = await derive({ rootReference, chain, maxDepth,
    readPermit: async ref => {
      const matches = documents.filter(row => sameReference(row.reference, ref));
      need(matches.length === 1 && Buffer.isBuffer(matches[0].raw) && matches[0].raw.length <= MAX_PERMIT_BYTES
        && sha256(matches[0].raw) === ref.sha256, "DOCUMENT_PIN");
      return parse(matches[0].raw);
    },
    replayCheckpoint: async permit => {
      const matches = replays.filter(row => sameReference(row.reference, permit.checkpointProof));
      need(matches.length === 1, "DTO_REPLAY"); return matches[0];
    } });
  need(documents.length === candidate.frames.length && replays.length === candidate.proofReferences.length, "DTO_UNUSED_EVIDENCE");
  return { ...candidate, evidenceScope: "untrusted-dto-consistency-only", qualified: false, freshReplayEstablished: false,
    canonicalPathsEstablished: false, launchAuthorized: false, passedUnattended: false };
}

function checkMarkers(binding, { phase, previous, config }) {
  need(["startup", "rotation"].includes(phase) && config?.mode === (phase === "startup" ? "supervised" : "rotation")
    && samePath(config.run, binding.run) && config.task === binding.task && sameReference(config.supervision, binding.rootReference)
    && previous?.operationalContinuation === true && previous.passedUnattended === false
    && sameReference(previous.supervision, phase === "startup" ? binding.priorSupervision : binding.rootReference), "MARKER_SCOPE");
  for (const key of ["autoControl", "checkpointAutoControl", "savedBoundaryAutoControl"])
    need(equal(previous[key], binding.markers[key]), "EXACT_OLD_MARKERS");
}

/** Pure marker seam only; its result never grants production permission. */
export function validateCodexTypedBusyContinuationMarkerDto({ candidate, ...options }) {
  need(candidate?.evidenceScope === "untrusted-dto-consistency-only" && candidate.qualified === false
    && candidate.freshReplayEstablished === false && candidate.launchAuthorized === false, "DTO_CANDIDATE");
  checkMarkers(candidate, options);
  return { qualified: false, launchAuthorized: false, passedUnattended: false, freshReplayEstablished: false };
}

/** Read-only production loader. No externally supplied chain/replayer/verdict
 * is accepted. The original run chain and both stock registered replayers are
 * read here, then pinned references and the complete chain are fenced again. */
export async function loadCodexTypedBusyContinuation(options) {
  need(exact(options, ["run", "reference"]) && path.isAbsolute(options.run ?? "") && reference(options.reference), "LOAD_OPTIONS");
  const actual = await loadRun(options.run), beforeHead = head(actual), raws = [];
  const binding = await derive({ rootReference: options.reference, chain: actual.chain, maxDepth: 64, expectedRun: actual.dir,
    readPermit: async ref => {
      const raw = await permitBytes(ref);
      need(sha256(raw) === ref.sha256, "DOCUMENT_PIN"); raws.push({ reference: ref, raw }); return parse(raw);
    },
    replayCheckpoint: permit => permit.schemaVersion === V4
      ? replayCodexSavedBoundaryTransition({ run: actual, reference: permit.checkpointProof, requireRegistration: true })
      : replayCodexCheckpointTransition({ run: actual, reference: permit.checkpointProof, requireRegistration: true }) });
  need(samePath(binding.run, actual.dir), "RUN_SCOPE");
  for (const row of raws) need((await permitBytes(row.reference)).equals(row.raw), "PIN_CHANGED");
  const after = await loadRun(options.run);
  need(equal(head(after), beforeHead), "CHAIN_CHANGED");
  let continuation = null;
  if (binding.hasTypedAncestor) {
    continuation = Object.freeze({ kind: "internal-typed-busy-lineage", launchAuthorized: false, passedUnattended: false });
    owned.set(continuation, structuredClone({ ...binding, observedHead: beforeHead }));
  }
  return { permit: binding.permit, priorPermit: binding.priorPermit, continuation };
}

/** Additional marker gate only, AFTER unchanged stock predecessor/rotation
 * checks. External DTOs and copied witnesses can never pass this gate. */
export function assertCodexTypedBusyContinuationMarkers({ continuation, ...options }) {
  const binding = continuation && owned.get(continuation);
  need(binding, "WITNESS_NOT_OWNED");
  need(equal(options.currentHead, binding.observedHead), "CURRENT_HEAD_CHANGED");
  need(options.config?.releaseFingerprint === binding.releaseFingerprint
    && options.config?.runSha256 === binding.observedHead.runSha256, "PUBLIC_RELEASE_CHANGED");
  checkMarkers(binding, options); return options.previous;
}
