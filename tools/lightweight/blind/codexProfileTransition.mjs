// Append-only author-channel migration. This module never launches, publishes or edits a run.
import { promises as fs } from "node:fs";
import path from "node:path";
import { CLOSED, ensure, readRegular, samePath, sha256 } from "./common.mjs";
import { codexCompletionFindings } from "./codexProcess.mjs";
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";

export const CODEX_PROFILE_TRANSITION_SCHEMA = "lightweight-codex-profile-transition-v1";
export const CODEX_PROFILE_TRANSITION_AUTHORIZATION_SCHEMA = "lightweight-codex-profile-transition-authorization-v1";
export const CODEX_PROFILE_TRANSITION_ACTION = "codex_profile_transition";
const CODE = "CODEX_PROFILE_TRANSITION_INVALID";
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const labelNumber = label => /^req-[0-9]{4,}$/.test(label ?? "") ? Number(label.slice(4)) : NaN;
const decode = bytes => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
const equalReference = (a, b) => a?.sha256 === b?.sha256 && samePath(a?.file ?? "", b?.file ?? "");

async function bound(reference, { sized = false } = {}) {
  ensure(reference && path.isAbsolute(reference.file ?? "") && digest(reference.sha256)
    && (!sized || Number.isSafeInteger(reference.bytes) && reference.bytes >= 0), CODE, "A migration reference needs an absolute pinned regular file.");
  const bytes = await readRegular(reference.file);
  ensure(samePath(await fs.realpath(reference.file), reference.file) && sha256(bytes) === reference.sha256
    && (!sized || bytes.length === reference.bytes), "CODEX_PROFILE_TRANSITION_CHANGED", "A migration evidence file changed or redirects its path.");
  return bytes;
}

export function codexProfileHistoryPrefix(run, count = run.chain.length) {
  ensure(Array.isArray(run.chain) && Number.isSafeInteger(count) && count >= 0 && count <= run.chain.length, CODE, "Invalid migration chain prefix.");
  return { count, sha256: sha256(Buffer.from(JSON.stringify(run.chain.slice(0, count)), "utf8")) };
}

export async function readCodexProfileTransition(run) {
  const records = (run.chain ?? []).filter(record => record.kind === "recovery" && record.action === CODEX_PROFILE_TRANSITION_ACTION);
  ensure(records.length <= 1, CODE, "Multiple author profile transitions require a separately defined migration chain; no last-write-wins profile selection.");
  if (!records.length) return null;
  const chainRecord = records[0], reference = chainRecord.transition;
  ensure(reference?.file === "state/author-transition-000001.json" && digest(reference.sha256)
    && chainRecord.evidence?.[reference.file] === reference.sha256, CODE, "The recovery record must explicitly chain its migration file and hash.");
  const file = path.join(run.dir, reference.file), bytes = await bound({ file, sha256: reference.sha256 });
  return { record: decode(bytes), chainRecord, reference: { file, sha256: reference.sha256 } };
}

function assertRegistrationBoundary(run, record, chainRecord) {
  const count = chainRecord ? chainRecord.seq - 1 : run.chain.length;
  ensure(record.historyPrefix?.count === count && record.historyPrefix.sha256 === codexProfileHistoryPrefix(run, count).sha256,
    "CODEX_PROFILE_TRANSITION_HISTORY_CHANGED", "The migration does not append immediately after its exact recorded history prefix.");
  const boundaryNumber = labelNumber(record.boundary?.label);
  ensure(Number.isSafeInteger(boundaryNumber) && boundaryNumber > 0, CODE, "The migration needs an exact future request label.");
  const states = new Map();
  for (const entry of run.chain.slice(0, count)) {
    if (entry.kind === "transition") {
      const number = labelNumber(entry.req);
      ensure(Number.isSafeInteger(number), CODE, "A request in the migration prefix has an invalid label.");
      if (number >= boundaryNumber) ensure(number === boundaryNumber && entry.from === null && entry.to === "queued", CODE,
        "No claim, reservation or publication may cross the migration boundary.");
      states.set(entry.req, entry.to);
    }
    if (entry.kind === "recovery" && labelNumber(entry.req) >= boundaryNumber) ensure(entry.action !== "redispatch" && entry.action !== "abandon_author", CODE,
      "A future author attempt cannot precede the migration.");
  }
  for (const [label, state] of states) if (labelNumber(label) < boundaryNumber)
    ensure(state === "audited" || state === CLOSED, CODE, "Every earlier request must be audited or closed before profile migration.");
  ensure(states.get(record.boundary.label) === "queued", CODE, "The exact current-stage boundary must already be queued with no author claim.");
}

async function assertNoUnchainedBoundaryAuthor(run, record, chainRecord) {
  // During replay a correctly chained post-migration author is expected. At registration none may exist,
  // including a reservation or claim whose chain publication was interrupted.
  if (chainRecord) return;
  const folder = path.join(run.dir, "state", record.boundary.label);
  const names = await fs.readdir(folder).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  ensure(!names.some(name => /^dispatch\.claim(?:-[0-9]+)?\.json$/.test(name) || name === "codex.launch.claim.json"
    || name === "codex-launch" || /^publish(?:\.|-)/.test(name) || name === "codex-author.jsonl"), CODE,
  "An unchained claim, launch reservation or publication already exists at the boundary.");
}

function assertMetaIdentity(meta, boundary) {
  ensure(meta?.callId === boundary.callId && meta.stageId === boundary.stageId && meta.channel === "api"
    && meta.model?.id === boundary.relayModel && meta.releaseFingerprint === boundary.releaseFingerprint
    && (!meta.sentWith || meta.sentWith.releaseFingerprint === boundary.releaseFingerprint),
  "CODEX_PROFILE_TRANSITION_STAGE_CHANGED", "The engine call's stable identity and sending release differ from the stage qualification.");
}

/** Validate either a candidate immediately before append, or its immutable chained recovery record. */
export async function validateCodexProfileTransition(run, record, { chainRecord = null, loadStrictProfile, loadHistoricalProfile, replayQualification } = {}) {
  ensure(record?.schemaVersion === CODEX_PROFILE_TRANSITION_SCHEMA && Number.isFinite(Date.parse(record.recordedAt)), CODE, "Unknown profile migration record.");
  ensure(typeof loadStrictProfile === "function" && typeof loadHistoricalProfile === "function" && typeof replayQualification === "function", CODE, "Migration replay requires the original channel validators.");
  const runBytes = await bound(record.oldRun);
  ensure(samePath(record.oldRun.file, path.join(run.dir, "run.json")) && record.oldRun.sha256 === run.runSha256
    && JSON.stringify(decode(runBytes)) === JSON.stringify(run.config) && equalReference(record.oldProfile, run.config.codexProfile), CODE,
  "The original immutable run and profile must remain exactly the migration's starting point.");
  ensure(!equalReference(record.oldProfile, record.newProfile), CODE, "A migration must name a distinct newly qualified profile.");
  assertRegistrationBoundary(run, record, chainRecord);
  await assertNoUnchainedBoundaryAuthor(run, record, chainRecord);
  const authorization = decode(await bound(record.authorization));
  ensure(authorization.schemaVersion === CODEX_PROFILE_TRANSITION_AUTHORIZATION_SCHEMA && authorization.source === "direct-user"
    && authorization.authorized === true && authorization.taskId === record.boundary.taskId && authorization.authorModel === run.config.authorModel
    && equalReference(authorization.oldProfile, record.oldProfile) && equalReference(authorization.newProfile, record.newProfile),
  "CODEX_PROFILE_TRANSITION_UNAUTHORIZED", "A pinned direct user authorization must bind this task, model and exact old/new profiles.");
  const oldProfile = await loadHistoricalProfile(record.oldProfile, { authorModel: run.config.authorModel });
  const newProfile = await loadStrictProfile(record.newProfile, { authorModel: run.config.authorModel });
  ensure(oldProfile.authorModel === newProfile.authorModel && newProfile.authorModel === run.config.authorModel,
    "CODEX_PROFILE_TRANSITION_MODEL_CHANGED", "Profile migration cannot silently change the author model.");
  const boundary = record.boundary;
  ensure(typeof boundary.taskId === "string" && /^lw-[0-9a-f-]{36}$/.test(boundary.taskId)
    && typeof boundary.callId === "string" && /^call-[0-9a-f-]{36}$/.test(boundary.callId)
    && /^[a-z_]+$/.test(boundary.stageId ?? "") && boundary.relayModel === run.config.relayModel && digest(boundary.releaseFingerprint), CODE,
  "The migration needs the exact engine task, call, stage, relay and deployed release.");
  const callRoot = path.join(run.config.tasksRoot, boundary.taskId, "calls", boundary.callId);
  ensure(samePath(boundary.request?.file ?? "", path.join(callRoot, "request.md"))
    && samePath(boundary.inputs?.file ?? "", path.join(callRoot, "inputs.json"))
    && samePath(boundary.engineMetaFile ?? "", path.join(callRoot, "meta.json"))
    && !samePath(boundary.metaSnapshot?.file ?? "", boundary.engineMetaFile), CODE,
  "Stage qualification must pin the actual engine files and a separate immutable metadata snapshot.");
  const requestBytes = await bound(boundary.request, { sized: true });
  await bound(boundary.inputs, { sized: true });
  const snapshot = decode(await bound(boundary.metaSnapshot, { sized: true }));
  assertMetaIdentity(snapshot, boundary);
  assertMetaIdentity(decode(await readRegular(boundary.engineMetaFile)), boundary);
  const target = path.dirname(path.dirname(path.dirname(run.config.tasksRoot)));
  const deployed = decode(await readRegular(path.join(target, ".lightweight-instance", "deploy-record.json")));
  ensure(deployed?.release?.built?.fingerprint === boundary.releaseFingerprint, "CODEX_PROFILE_TRANSITION_STAGE_CHANGED", "The migration names a different frozen deployed release.");
  const stage = await replayQualification(record.stageQualification, newProfile.contextPin, newProfile.observedContextWindow);
  ensure(stage.readerTransport === newProfile.readerTransport, CODE,
    "The actual-stage qualification must use the new profile's exact packet-read transport.");
  ensure(stage.launch.executableSha256 === newProfile.executableSha256 && samePath(stage.launch.executable, newProfile.executable), CODE,
    "The actual-stage qualification must use the newly qualified executable.");
  ensure(!newProfile.qualification.some(reference => reference.sha256 === record.stageQualification.sha256), CODE,
    "The real-stage qualification must be separate from the three generic profile qualifications.");
  ensure(!newProfile.qualificationThreadIds.includes(stage.transcript.threadId), CODE,
    "The actual-stage qualification requires a separate native thread from the generic profile qualifications.");
  const direct = stage.readerTransport === DIRECT_INPUT_PROTOCOL;
  const specification = stage.launch.args.find(argument => argument.startsWith("mcp_servers.ap_packet.args="));
  let manifestFile;
  if (direct) manifestFile = stage.launch.manifestFile;
  else try { [, manifestFile] = JSON.parse(specification.slice("mcp_servers.ap_packet.args=".length)); } catch { /* refused below */ }
  ensure(typeof manifestFile === "string" && path.isAbsolute(manifestFile), CODE, "The stage qualification has no bound packet manifest.");
  ensure(!direct || stage.wholeInitialInputObserved === true && stage.launch.requireAllParts === true,
    CODE, "The direct actual-stage qualification must witness the entire exact initial input.");
  const manifest = decode(await readRegular(manifestFile));
  ensure((await readRegular(path.join(manifest.packetDir, "request.txt"))).equals(requestBytes),
    "CODEX_PROFILE_TRANSITION_STAGE_CHANGED", "The fully read stage packet must equal the exact actual engine request bytes.");
  const stageDir = path.dirname(record.stageQualification.record);
  ensure(codexCompletionFindings(stage.completion, { launchSha256: sha256(await readRegular(path.join(stageDir, "launch.json"))),
    stdoutBytes: await readRegular(path.join(stageDir, "stdout.jsonl")), stderrBytes: await readRegular(path.join(stageDir, "stderr.txt")) }).length === 0,
  CODE, "The stage qualification must have a complete bounded native launch and cleanup record.");
  const identityFile = path.join(run.dir, "state", boundary.label, "identity.json");
  const identity = decode(await readRegular(identityFile));
  ensure(identity.engine?.taskId === boundary.taskId && identity.engine.callId === boundary.callId && identity.engine.stageId === boundary.stageId
    && identity.engine.requestMdSha256 === boundary.request.sha256 && identity.engine.modelId === boundary.relayModel && identity.engine.channel === "api"
    && identity.prompt?.sha256 === boundary.request.sha256 && identity.prompt.bytes === boundary.request.bytes, CODE,
  "The queued boundary request is not the engine call whose full stage packet was qualified.");
  return { record, oldProfile, newProfile, qualified: true, stageQualified: true, firstCallRequalified: false,
    reference: chainRecord ? { file: path.join(run.dir, chainRecord.transition.file), sha256: chainRecord.transition.sha256 } : null };
}
