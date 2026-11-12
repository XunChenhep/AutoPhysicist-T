#!/usr/bin/env node
// Deployment of a blind-run instance (implementation plan M8 item 1, deployment; M9 run-01; M10b: a new instance with a carried
// task, declare-limit and probe-inspire; blind-procedure.md sections 8 and 13). Only prepares and verifies files: it never starts a service (services.ps1 does, with the
// config this script writes) and never calls a model.
//
//   prepare        --target DIR --commit REV --blind-run DIR --packets-root DIR [--canary-record FILE] [--transcripts DIR]... [--dry-run]
//                  [--frontend-port N --backend-port N --relay-port N] (individually optional; historical defaults 5177/8791/9806)
//                  [--legacy-roots-manifest FILE] explicit SHA-bound owned historical copies; checked before export,
//                  with a frozen index built offline in the new instance and SHA-bound for startup reuse.
//                  [--carry-from DIR --carry-task lw-... [--accept-closed-unaudited req-NNNN[,...] --accept-closed-unaudited-note TEXT]]
//                  (transcripts default: ~/.claude/projects, every project directory; the run's authors must run on
//                  claude-opus-5-5, the model the relay id names, and must be started with the Agent tool)
//                  Exports the commit with the M1 tool (tools/lightweight/instance/deploy.mjs: defaults 5177/8791/9806,
//                  empty app-data, no model registry), then writes the registered override data/models.json
//                  (id and model blind-relay/claude-opus-5-5-plan, apiKeyEnv AP_BLIND_RELAY_API_KEY), the service
//                  config for services.ps1 -ServiceConfig (AP_LIGHTWEIGHT_FLOW=1, 90 < 95 < 100 min, the relay key
//                  value local-human-relay, the relay's finish-reason sidecar switch AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1
//                  (since 2026-09-27; owner consent 2026-09-26 to plan section 7 row 6; the blind run's run.json records
//                  relayFinishReasonSidecar true with it), relay --model/--runtime, no retention variables), verifies the timeout
//                  chain, the engine's key rule and the fingerprint (= export tree with only local-runtime.json
//                  replaced; models.json is outside the release roots), and creates the blind run directory (--blind-run:
//                  a new or empty directory, checked before the export), whose
//                  packets lie in --packets-root: a new directory outside the repository and the instance with a
//                  neutral name (the spawn prompt names it; required unless --dry-run). The run's claim refuses
//                  until verify-instance and verify-first-call have both passed, and the author checks of M9 step 0
//                  too: blind.mjs verify-probes and verify-author-selftest (run.mjs DEPLOYMENT_CHECKS). The run is made with
//                  the author instruction new runs use (M11b attempt 3: v3; attempt 4, owner decision R1: v4, whose run also needs
//                  a read-only author self-test, R2; refused with INSTRUCTION_NOT_DEPLOYED, after the export, unless the export holds
//                  that instruction and its spawn prompt byte for byte: the record's deployedInstruction), programToolSelftest and (M11b attempt 3, owner decision
//                  Q3 (a), (b)) stopGates: a contaminated chained audit (D7) or a close that can never meet passedExceptClosed (D8)
//                  stops it (claim and redispatch refuse; next names the pre-written steps); and (M287 part A, owner decision H4 of
//                  2026-10-29) misjudgementHold with its harnessPin: a D7 stop by text the audit could not verify only is held (blind.mjs
//                  reaudit after the rule's fix), and the judging commands refuse a harness that differs from the pin (HARNESS_CHANGED).
//                  A Codex run gets neither.
//                  --carry-from DIR --carry-task lw-...   (M10b; both or neither) carries one task of an earlier instance
//                  prepared by this script into the new one (carry.mjs): refused, with nothing created, unless neither the
//                  target nor --blind-run or --packets-root is, contains or lies in the earlier instance or its blind run,
//                  nothing listens on its ports, the task has no engine lock and nothing in flight, its blind run's latest
//                  audit-final passed on the chain as it is and binds every call of the task to one request whose delivery
//                  the call's files still show, and nothing to be copied is a link or unreadable. Only app-data/lightweight/tasks/<lw-id>/** and
//                  app-data/lightweight/cache/** are copied: staged beside the target (<target>.carry-staging-<uuid>, every file
//                  checked against its sha256 and read back) BEFORE the export, so a failed copy leaves nothing, then moved into
//                  the new app-data/ by one rename after it (a failed rename is CARRY_COPY_FAILED); <target>/.lightweight-instance/carry-manifest.json lists the files and the task's
//                  engine calls with the sha256 of every file of each call directory. The prepare record and the new blind
//                  run's run.json (carriedCalls) name the manifest (path, sha256, call count); the audit reports those calls
//                  apart (audit rules v10). --dry-run carries too; cleanup-dry-run removes what it made.
//                  --accept-closed-unaudited req-NNNN[,...] --accept-closed-unaudited-note TEXT   (M11a review fix batch 10; both or
//                  neither, with a carry only): the owner's acceptance, by name, of closed requests of the earlier blind run whose
//                  authors its audit-final did not audit (run-02's req-0011, closed before the harness copied a closed request's
//                  authors); without it such a close fails passedExceptClosed. Naming a request that is not such a close is refused.
//                  With a carry the prepare record's beforeStart names the tool-offering self-test's generation (M11b fix of
//                  2026-09-30: scripts/m11bToolSelftestPacket.ts carries the same task again, before the services start).
//                  The target must not exist or be an empty real directory (checked first). Right after the export prepare writes
//                  <target>/.lightweight-instance/prepare-started.json; a failure after that keeps its code (a bare error becomes
//                  PREPARE_INCOMPLETE), names the target it leaves (the export with its junctions, no prepare record) and the
//                  command that removes it: abandon-prepare (M10b preparation review, fix batch 5).
//   services-command --target DIR       prints the services.ps1 start command.
//   verify-instance  --target DIR       live, after services.ps1 start: health, fingerprint, relay model/runtime,
//                                       the timeout chain as the backend and the relay report it, the relay's
//                                       finish-reason sidecar switch as the service config and the blind run's run.json say,
//                                       and (M10b) the carried calls run.json names: those of the prepare record's carry, the
//                                       manifest loadable (none without a carry); (M11b attempt 1) programToolSelftest and (M11b
//                                       attempt 3) stopGates as the prepare record's run config has them (runStopGates).
//   verify-first-call --target DIR --task lw-...   after the first call: model id, channel, deadline, no provider_unavailable; with stopGates
//                  (review fix chunk 4) the task's execution configuration names an interpreter inside the instance.
//                  Both verifications write their result to <blind run>/deployment/ and exit 1 when it did not pass. The first
//                  call is the first call of this instance: calls carried from an earlier instance (carry manifest) are left out.
//   declare-limit  --target DIR --task lw-... --input-tokens N [--note TEXT]   (M9 decision F3; M10b step 0; M11a review fix batch 9:
//                  the PUT is chained in the blind run as an operator input, kind config, in the same step) after verify-instance passed for
//                  the target's blind run: PUT /api/v4/lightweight/tasks/<lw-id>/run-config {"modelLimits": {"<blind model>":
//                  {"inputTokens": N}}} on the instance's backend, then reads back app-data/lightweight/model-limits.json,
//                  model-limits-history.jsonl and GET model-limits; writes <blind run>/deployment/declare-limit-<time>.json and
//                  exits 1 when it did not pass. Refused (INSTANCE_UNVERIFIED) before verify-instance has passed; refused before the
//                  PUT, nothing sent, unless GET /api/health on the backend port shows this instance (ready, its projectRoot the
//                  target, its fingerprint the prepare record's: BACKEND_NOT_TARGET, BACKEND_UNREACHABLE). A PUT that throws (the
//                  backend gone, a timeout after the write landed) is recorded as not passed with its error (review fix batch 5).
//   probe-inspire  --target DIR [--topical-query Q] [--collaboration-query Q]   (M9 F8 / M10a L16; M10b step 0; live network:
//                  two GETs to inspirehep.net) with inspireSearchUrl and INSPIRE_SEARCH_FIELDS imported from the DEPLOYED build
//                  (<target>/server/dist/lightweight/tools/sources.js), each sent by one get() of the build's own acquisition
//                  client (<target>/server/dist/v4/acquisitionHttp.js BoundedAcquisitionClient: the application's headers,
//                  redirects, identity encoding and per-download limit): obtained as the application requires (status ok,
//                  complete), HTTP 200, JSON hits, authors[].full_name on at least one hit, preprint_date shapes, response bytes
//                  within the limit (a record without authors or without preprint_date is accepted). Writes counts, sizes, key
//                  sets, author counts and the receipt only (no names, titles or abstracts; a body that is not JSON by the error's
//                  name and position, never its message, which quotes the body) to <blind run>/deployment/
//                  inspire-probe-<time>.json; exits 1 when it did not pass. Not a claim precondition.
//   worktree-commit [--exclude PATH]... a commit object of the working tree (temporary index; refs and index untouched).
//   cleanup-dry-run --target DIR [--evidence DIR]  copies the records, removes the junctions, removes the dry-run tree, and removes
//                  the dry run's blind run only when it is the run that prepare made (its run.json is the prepare record's
//                  run.config), holds only what the harness makes in a run directory, and holds no link, no other run.json and
//                  no .lightweight-instance/; otherwise, or when it cannot be walked, UNSAFE_CLEANUP before anything is removed.
//   abandon-prepare --target DIR [--evidence DIR]  removes a target that prepare exported and did not complete (its
//                  prepare-started.json names it, no blind-prepare-record.json; real or dry run): every link below it must be one of
//                  the export's junctions (deploy-record.json), then the records are copied to --evidence, the junctions unlinked
//                  (the dependency directories stay), the target removed, and so are the carry staging directory the record names,
//                  the blind run when it holds exactly what this prepare's init made, and an empty packets root the record names.
//                  Otherwise NOT_ABANDONABLE, UNSAFE_CLEANUP or INVALID_OPTION before anything is copied, unlinked or removed.
//   reinit-blind-run --target DIR --reason TEXT [--packets-root DIR]   re-initializes ONLY the blind run directory (and its
//                  packets root) of a prepared instance whose blind run has not begun (empty chain, no state, no lock, empty
//                  packets root), for example after a harness change that bumps HARNESS_VERSION (run.json harnessVersion, which
//                  verify-author-selftest compares). The instance is only read (its blind-prepare-record.json names the blind
//                  run); the old settings must first pass init's own checks (otherwise REINIT_REFUSED, nothing changed), then
//                  the old blind run is moved aside to <blind run>.superseded-<time> (kept, with its deployment records; a later
//                  failure is undone: REINIT_FAILED with details.restored),
//                  a new one is made at the same path with the same settings (packets root: the old, empty one unless
//                  --packets-root names a new one), and <blind run>/reinitialized.json records what was done. Every M9 step 0
//                  check is then redone for the new run (its claim reads only its own deployment/ records).
//   evidence-snapshot --out FILE --root DIR [--root DIR]... [--expect SHA256]
//   evidence-compare  --snapshot FILE [--out FILE] [--root DIR]...
//   verify-archive    --archive DIR [--expect-manifest SHA256]
//                  (M11a review fix batch 1, finding idx 17; blind-procedure.md section 14 steps 1, 8 and 15; evidence.mjs) the listing
//                  of evidence a blind run must leave unchanged (the earlier instance and its blind run, their packets root, the
//                  repository's .venv, the new instance's own .venv) before the run and again after it, and the check of the read-only
//                  archive against its manifest. They only read what they list and exit 1 when passed is false. evidence-compare
//                  lists the snapshot's roots; its --root (M11b review fix batch 2, section 15) refuses a snapshot of other roots.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { carryOptions, deployedReadingRenderer, discardStaging, placeCarry, planCarry, stageCarry, TASK_ID, writeCarryManifest } from "./carry.mjs";
import { carriedKey, loadCarriedCalls } from "./carried.mjs";
import { evidenceCompare, evidenceSnapshot, verifyArchive } from "./evidence.mjs";
import {
  BlindError, DEFAULT_ROTATION, ensure, exists, getJson, HARNESS_VERSION, INSTRUCTION, jsonBytes, loopbackOrigin, nowIso, readJson, readOptionalJson, readRegular, RELAY_FINISH_SIDECAR,
  REPOSITORY, samePath, sha256, within, writeExclusive, writeJsonExclusive, instanceForTasksRoot, preparedTaskRoot,
} from "./common.mjs";
import { checkRunOptions, initRun, loadRun, MISJUDGEMENT_HOLD, recordOperatorControl, STOP_GATES, validStopGates } from "./run.mjs";
import { CODEX_CHANNEL, CODEX_INSTRUCTION, CODEX_INSTRUCTION_SHA, CODEX_SPAWN, codexSpawnForTransport, loadCodexInstruction } from "./codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL, codexReadProtocol } from "./codexReadTransport.mjs";
import { DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA } from "./codexDirectInput.mjs";
import { codexWindowPolicyForProfile } from "./codexWindowCompatibility.mjs";
import { CODEX_MODEL_SELECTION_POLICY, validateCodexModelSelectionPolicy } from "./codexModelSelection.mjs";
import { LEGACY_INDEX_ENV, LEGACY_ROOTS_ENV, legacyRegistryEnvironment, loadLegacyRootsManifest, prepareLegacyRootIndex, verifyPreparedLegacyRoots } from "./legacyRoots.mjs";
import { CODEX_CAPTURE_SCHEMA, CODEX_STAGE_BINDING_SCHEMA, replayCodexStageBinding, replayCodexFirstCallBinding } from "./codexStageBinding.mjs";

/** The model the authors run on, and the relay id that names it (the call records say this model answered). */
export const BLIND_AUTHOR_MODEL = "claude-opus-5-5";
export const BLIND_MODEL_ID = `blind-relay/${BLIND_AUTHOR_MODEL}-plan`;
export const CODEX_BLIND_MODEL_ID = "blind-relay/gpt-6.1-sol-codex-exec";
export const codexBlindModelId = authorModel => {
  ensure(typeof authorModel === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(authorModel), "INVALID_OPTION", "The qualified Codex model must be a plain model identifier.");
  return `blind-relay/${authorModel}-codex-exec`;
};
const modelOfPrepared = prepared => prepared.run?.config?.relayModel ?? BLIND_MODEL_ID;

/** Opt-in new channel only. Historical Claude preparations keep their exact defaults. */
async function authorProfile(options) {
  const channel = options["author-channel"];
  ensure(channel === undefined || channel === CODEX_CHANNEL, "INVALID_OPTION", "Unknown author channel; existing runs are never migrated.");
  if (channel === undefined) {
    ensure(options["codex-profile"] === undefined, "INVALID_OPTION", "--codex-profile requires the explicit Codex author channel.");
    return null;
  }
  ensure(typeof options["codex-profile"] === "string" && path.isAbsolute(options["codex-profile"]), "INVALID_OPTION", "The Codex channel requires an absolute --codex-profile.");
  const file = path.resolve(options["codex-profile"]), reference = { file, sha256: sha256(await readRegular(file)) };
  const { loadCodexProfile } = await import("./codexAuthor.mjs");
  return { reference, value: await loadCodexProfile(reference) };
}
export const BLIND_KEY_ENV = "AP_BLIND_RELAY_API_KEY";
export const BLIND_KEY_VALUE = "local-human-relay";
export const PORTS = Object.freeze({ frontend: 5177, backend: 8791, relay: 9806 });
const PROTECTED_PORTS = new Set([5174, 5175, 5176, 8788, 8789, 8790, 9803, 9804, 9805]);
/** Only the ports of the new isolated deployment. No running service is inspected or changed here. */
export function blindPorts(options = {}) {
  const ports = {};
  for (const [role, fallback] of Object.entries(PORTS)) {
    const value = Object.hasOwn(options, `${role}-port`) ? options[`${role}-port`] : fallback;
    ensure((typeof value === "string" || typeof value === "number") && /^[1-9]\d*$/.test(String(value))
      && Number.isSafeInteger(Number(value)) && Number(value) <= 65535 && !PROTECTED_PORTS.has(Number(value)),
    "INVALID_OPTION", `--${role}-port must be a whole TCP port in 1..65535, outside protected instance ports.`);
    ports[role] = Number(value);
  }
  ensure(new Set(Object.values(ports)).size === 3, "INVALID_OPTION", "The frontend, backend and relay ports must be distinct.");
  return ports;
}
/** Every preparation records all three ports. Neither an absent nor a malformed record falls back. */
export function preparedBlindPorts(prepared) {
  const value = prepared?.ports;
  ensure(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === Object.keys(PORTS).sort().join(",")
    && Object.values(value).every(port => typeof port === "number"), "NOT_PREPARED", "The prepared ports must name exactly frontend, backend and relay.");
  return blindPorts(Object.fromEntries(Object.entries(value).map(([role, port]) => [`${role}-port`, port])));
}
export const BLIND_TIMEOUTS = Object.freeze({ AP_WORKFLOW_STEP_TIMEOUT_MS: String(90 * 60_000), AP_REQUEST_TIMEOUT_MS: String(95 * 60_000), AP_LIVE_RELAY_WAIT_MS: String(100 * 60_000) });
export const RELAY_RUNTIME = "app-data/live-api/blind-relay";
const RECORDS = ".lightweight-instance";
/**
 * Written into the records right after the export (M10b preparation review, fix batch 5): prepare has begun on this target. Without
 * blind-prepare-record.json beside it, prepare did not complete; abandon-prepare removes such a target (junctions first).
 */
const PREPARE_STARTED = "prepare-started.json";
const PREPARE_STARTED_SCHEMA = "lightweight-blind-prepare-started-v1";
// Every project directory: a coordinator session started from another directory writes its authors' transcripts there.
const DEFAULT_TRANSCRIPTS = path.join(os.homedir(), ".claude", "projects");
const DEFAULT_EXCLUDES = ["server/pnpm-lock.yaml", "server/pnpm-workspace.yaml"];

const importFresh = file => import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
/** The oldest CLI records had only blindRun. Their explicit command target supplies the old root in memory, never on disk. */
function preparedAtTarget(prepared, target) {
  ensure(prepared && typeof prepared === "object" && !Array.isArray(prepared), "INSTANCE_UNKNOWN", "The preparation must be an object.");
  const hasRun = Object.hasOwn(prepared, "run");
  ensure(!hasRun || prepared.run !== null && typeof prepared.run === "object" && !Array.isArray(prepared.run), "INSTANCE_UNKNOWN", "An explicit prepared run must be an object.");
  const absentTarget = !Object.hasOwn(prepared, "target"), explicitConfig = hasRun && Object.hasOwn(prepared.run, "config");
  ensure(!explicitConfig || prepared.run.config !== null && typeof prepared.run.config === "object" && !Array.isArray(prepared.run.config), "INSTANCE_UNKNOWN", "An explicit prepared run config must be an object.");
  ensure(absentTarget && !explicitConfig || typeof prepared.target === "string" && path.isAbsolute(prepared.target) && samePath(prepared.target, target),
    "INSTANCE_UNKNOWN", "The preparation's explicit instance does not match the command target.");
  return absentTarget ? { ...prepared, target } : prepared;
}
/** Ask the exported backend's path producer, not this checkout's assumptions. Older builds ignore the second argument. */
export async function deployedTasksRoot(target) {
  const application = path.resolve(target);
  const { lightweightPaths } = await importFresh(path.join(application, "server/dist/lightweight/service/paths.js"));
  const root = lightweightPaths(path.join(application, "app-data"), application).tasks;
  ensure(samePath(instanceForTasksRoot(root).target, application), "INSTANCE_UNKNOWN", "The exported backend names a task root outside this instance.");
  return root;
}
const childEnv = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.PORT; return env; };

function git(args, { env } = {}) {
  const result = spawnSync("git", ["-C", REPOSITORY, ...args], { encoding: "utf8", env: env ?? process.env, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  ensure(result.status === 0, "GIT_FAILED", `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

/**
 * Whether a blind instance prepared now has its relay's finish-reason sidecar switch on (owner consent 2026-09-26 to plan section 7
 * row 6: opt-in, off by default, on only for blind instances). The service config and the blind run's run.json both take it from here.
 */
export const BLIND_RELAY_FINISH_REASON_SIDECAR = true;

/**
 * The blind service environment of an instance prepared now: run-01's (AP_LIGHTWEIGHT_FLOW, the timeout chain, the relay key
 * variable) and, since 2026-09-27, the relay's finish-reason sidecar switch. run-01, prepared before, keeps its own config without it.
 */
export function blindEnvironment() {
  return { AP_LIGHTWEIGHT_FLOW: "1", ...BLIND_TIMEOUTS, [BLIND_KEY_ENV]: BLIND_KEY_VALUE, ...(BLIND_RELAY_FINISH_REASON_SIDECAR ? { [RELAY_FINISH_SIDECAR.env]: "1" } : {}) };
}

/** Whether a service environment turns the relay's finish-reason sidecar switch on (the relay's own reading of the variable). */
export function finishReasonSidecarOn(environment) {
  const value = typeof environment?.[RELAY_FINISH_SIDECAR.env] === "string" ? environment[RELAY_FINISH_SIDECAR.env].trim().toLowerCase() : "";
  return ["1", "true", "yes", "on"].includes(value);
}

/** The registered model registry override of a blind instance (no secret: the key is read from the environment). */
export function blindModels(capacity, relayPort = PORTS.relay, modelId = BLIND_MODEL_ID) {
  return [{ id: modelId, label: modelId, provider: "openai-compatible", model: modelId, baseUrl: `http://127.0.0.1:${relayPort}/v1`,
    apiKeyEnv: BLIND_KEY_ENV, contextWindowTokens: capacity.contextTokens, maxOutputTokens: capacity.maxOutputTokens }];
}

/** The engine's own transport (the instance build) accepts the blind registry entry only with the key variable set. */
async function transportCheck(target, entry, relayPort = PORTS.relay) {
  const transportFile = path.join(target, "server", "dist", "lightweight", "transport.js");
  const { LightweightTransport } = await importFresh(transportFile);
  const sent = [];
  const fakeFetch = async (url, init) => {
    sent.push({ url: String(url), authorization: new Headers(init.headers).get("authorization"), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: "offline check" }, finish_reason: "stop" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const request = { callId: "call-00000000-0000-4000-8000-000000000000", stageId: "reference_intake", model: { id: entry.id }, requestText: "offline transport check", signal: new AbortController().signal };
  const withKey = await new LightweightTransport({ models: [entry], fetch: fakeFetch, env: { [BLIND_KEY_ENV]: BLIND_KEY_VALUE } }).send(request);
  let withoutKey;
  try { await new LightweightTransport({ models: [entry], fetch: fakeFetch, env: {} }).send(request); withoutKey = { refused: false }; }
  catch (error) { withoutKey = { refused: true, kind: error.kind ?? null, localRefusal: error.options?.localRefusal === true, message: error.message }; }
  ensure(sent.length === 1, "TRANSPORT_CHECK", "The instance transport sent a request without the key variable, or none with it.");
  const [wire] = sent;
  const result = { transport: transportFile, transportSha256: sha256(await fs.readFile(transportFile)), withKey: { url: wire.url, authorization: wire.authorization, bodyModel: wire.body.model,
    messageRoles: wire.body.messages.map(message => message.role), bodyKeys: Object.keys(wire.body).sort(), answer: withKey.text, finishReason: withKey.finishReason }, withoutKey };
  ensure(wire.url === `http://127.0.0.1:${relayPort}/v1/chat/completions` && wire.authorization === `Bearer ${BLIND_KEY_VALUE}` && wire.body.model === entry.id,
    "TRANSPORT_CHECK", `The instance transport did not send the blind request as expected: ${JSON.stringify(result.withKey)}`);
  ensure(withoutKey.refused && withoutKey.kind === "model_unavailable" && withoutKey.localRefusal, "TRANSPORT_CHECK",
    "Without the key variable the transport must refuse locally (the id does not end in -live); it did not.");
  return result;
}

/**
 * The checks on the blind-run locations, before anything is exported. The packets root is what the spawn prompt
 * names, so it lies outside the repository and the instance (its path shows neither), does not exist yet, and is
 * required for a real prepare (a dry run may keep the packets in <blind run>/packets).
 */
export async function checkBlindLocations({ target, blindRun, packetsRoot, dryRun }) {
  ensure(!within(target, blindRun), "INVALID_OPTION", "The blind run directory must lie outside the instance (services.ps1 treats node processes naming the instance root as its own).");
  // A blind run that holds the instance is never made (init refuses a directory that is not empty, after the export) and never removed with it.
  ensure(!within(blindRun, target), "INVALID_OPTION", "The instance must not lie inside the blind run directory.");
  if (!packetsRoot) { ensure(dryRun, "INVALID_OPTION", "--packets-root is required: a new directory outside the repository and the instance, with a neutral name (for example E:\\qa\\<8 random hex digits>)."); return; }
  ensure(path.isAbsolute(packetsRoot), "INVALID_OPTION", "--packets-root must be an absolute path.");
  ensure(!within(REPOSITORY, packetsRoot), "INVALID_OPTION", `The packets root must lie outside the repository ${REPOSITORY}: the spawn prompt names it, and nothing near it may be the repository, the instance or an earlier run.`);
  ensure(!within(target, packetsRoot) && !within(packetsRoot, target), "INVALID_OPTION", "The packets root and the instance must not contain each other.");
  ensure(!within(packetsRoot, blindRun), "INVALID_OPTION", "The blind run directory must not lie inside the packets root.");
  ensure(!await exists(packetsRoot), "INVALID_OPTION", `The packets root ${packetsRoot} exists; give a new directory.`);
}

/** The M1 export: selected isolated ports, empty app-data, no model registry, build, fingerprint re-derived. */
function exportWithDeploy(target, commit, ports = PORTS) {
  return spawnSync(process.execPath, [path.join(REPOSITORY, "tools", "lightweight", "instance", "deploy.mjs"), "deploy", `--target=${target}`, `--commit=${commit}`,
    `--frontend-port=${ports.frontend}`, `--backend-port=${ports.backend}`, `--relay-port=${ports.relay}`, "--app-data=none", "--models=none"],
  { cwd: REPOSITORY, env: childEnv(), encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

/**
 * The target does not exist or is an empty real directory (deploy.mjs's own rule), checked before anything is made (M10b preparation
 * review, fix batch 5: before, prepare ran on up to deploy.mjs, which refused such a target, and wrote that refusal over the
 * prepare-deploy.log an earlier prepare of the target had left). A target that an earlier prepare exported and did not complete
 * (its prepare-started.json, no prepare record) is named, with the command that removes it.
 */
async function checkTargetNew(target) {
  let info;
  try { info = await fs.lstat(target); }
  catch (error) {
    if (error.code === "ENOENT") return;
    throw new BlindError("INVALID_OPTION", `The target ${target} cannot be read (${error.code ?? error.message}). Nothing was created.`);
  }
  if (info.isDirectory() && !info.isSymbolicLink() && (await fs.readdir(target).catch(() => [null])).length === 0) return;
  const has = name => exists(path.join(target, RECORDS, name)).catch(() => false);
  const why = await has("blind-prepare-record.json") ? "it is an instance this script prepared (blind-prepare-record.json)"
    : await has(PREPARE_STARTED) ? `a prepare that did not complete left it (${PREPARE_STARTED}, no blind-prepare-record.json): remove it with `
      + `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target "${target}" (it unlinks the export's junctions first), then prepare again`
    : "give a new directory";
  throw new BlindError("INVALID_OPTION", `The target ${target} exists and is not an empty real directory (deployments never overwrite): ${why}. Nothing was created.`);
}

/** Writes the export's output to prepare-deploy.log in the records, exclusively: a log already there is never replaced (another name is taken). */
async function writeDeployLog(records, deploy) {
  const bytes = Buffer.from(`${deploy.stdout ?? ""}\n--- stderr ---\n${deploy.stderr ?? ""}`, "utf8");
  for (const name of ["prepare-deploy.log", `prepare-deploy-${nowIso().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.log`]) {
    try { await writeExclusive(path.join(records, name), bytes); return path.join(records, name); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  throw new BlindError("DEPLOY_FAILED", `${records} already holds prepare-deploy logs under both names tried; nothing was replaced.`);
}

/**
 * Makes parent (and its missing ancestors); returns the highest directory it made, or null. (Not fs.mkdir's own return value: on
 * Windows it is a \\?\ path, which the path comparisons here do not treat as the same directory.)
 */
async function makeParent(parent) {
  let first = null;
  for (let directory = path.resolve(parent); !await exists(directory) && path.dirname(directory) !== directory; directory = path.dirname(directory)) first = directory;
  await fs.mkdir(parent, { recursive: true });
  return first;
}

/** Removes, deepest first and while they are empty, the directories makeParent made (made: the highest). */
async function removeMadeParents(made, parent) {
  if (!made) return;
  for (let directory = parent; within(made, directory); directory = path.dirname(directory)) {
    try { await fs.rmdir(directory); } catch { return; }
    if (samePath(directory, made)) return;
  }
}

/**
 * A failure after the export (M10b preparation review, fix batch 5). The target then holds the export, with its junctions into this
 * checkout's dependencies, and no prepare record. The error keeps its code (a bare error, for example the EPERM of a rename or a full
 * disk, becomes PREPARE_INCOMPLETE; before, it came out bare) and says what is left and how it is removed: abandon-prepare, which
 * unlinks the junctions first. markerWritten: whether prepare-started.json was written (abandon-prepare requires it).
 */
function incompletePrepare(error, target, markerWritten) {
  const named = error instanceof BlindError;
  const tail = `The target ${target} holds the export, with junctions into this checkout's dependencies (node_modules, server/node_modules), and no prepare record: `
    + "do not start it, and do not delete it by hand (a recursive delete can follow a junction into the dependencies). "
    + (markerWritten ? `Remove it with: node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target "${target}" (it unlinks the junctions first, then removes the target `
      + "and what this prepare made for it), then prepare again."
      : `Its ${PREPARE_STARTED} could not be written, so abandon-prepare refuses it: unlink each junction that ${path.join(target, RECORDS, "deploy-record.json")} lists (rmdir on the link itself), then remove the directory.`);
  return new BlindError(named ? error.code : "PREPARE_INCOMPLETE", `${named ? error.message : `${error.code ?? error.name ?? "Error"}: ${error.message}`} ${tail}`,
    { ...(named && error.details && typeof error.details === "object" ? error.details : {}), incomplete: { target, abandonable: markerWritten, cause: error.code ?? null } });
}

/**
 * prepare (the header). inject is for tests only (the command gives none): repository (a directory with its own output/, for the
 * location checks), exportInstance(target, commit) -> { status, stdout, stderr } in place of deploy.mjs, carry (the inject of
 * planCarry, stageCarry and placeCarry).
 *
 * Every check is made before anything is created; with --carry-from the carried files are then staged beside the target (stageCarry,
 * <target>.carry-staging-<uuid>) BEFORE the export (M10b preparation review, fix batch 5: the copy of the task and the shared cache
 * (121 MB for run-01) and its read-back checks are the step most likely to fail, and before they ran after the export). A failure up to
 * the export leaves nothing: the staging directory is removed, and so are the parent directories made for it. Right after the export,
 * prepare-started.json is written into the records; a failure after that names the target it leaves (incompletePrepare) and
 * abandon-prepare removes it.
 */
export async function prepareInstance(options, inject = {}) {
  ensure(options.target && options.commit && options["blind-run"], "INVALID_OPTION", "--target, --commit and --blind-run are required.");
  const allowed = new Set(["target", "commit", "blind-run", "packets-root", "canary-record", "transcripts", "exclude", "root", "dry-run", "legacy-roots-manifest",
    "carry-from", "carry-task", "accept-closed-unaudited", "accept-closed-unaudited-note", "author-channel", "codex-profile", "frontend-port", "backend-port", "relay-port"]);
  ensure(Object.keys(options).every(key => allowed.has(key)), "INVALID_OPTION", "prepare received an unknown option; no deployment was made.");
  const ports = blindPorts(options);
  const target = path.resolve(options.target);
  const blindRun = path.resolve(options["blind-run"]);
  const packetsRoot = options["packets-root"] ? path.resolve(options["packets-root"]) : null;
  const dryRun = options["dry-run"] === true;
  // Profile and qualification errors are checked before any export/copy is made.
  const codex = await authorProfile(options);
  const output = path.join(inject.repository ? path.resolve(inject.repository) : REPOSITORY, "output");
  ensure(within(output, target, { allowRoot: false }), "INVALID_OPTION", "The instance must lie inside <repo>/output/.");
  if (!dryRun) ensure(within(path.join(output, "lightweight-validation"), target, { allowRoot: false }), "INVALID_OPTION", "A real blind instance lies inside output/lightweight-validation/.");
  await checkBlindLocations({ target, blindRun, packetsRoot, dryRun });
  await checkTargetNew(target);
  const legacyPlan = options["legacy-roots-manifest"] === undefined ? null : await loadLegacyRootsManifest(options["legacy-roots-manifest"],
    { repository: inject.repository ?? REPOSITORY, target, blindRun, packetsRoot });
  // The blind run is made in a new or empty directory (initRun, step 8, refuses any other; checked here before anything is exported).
  const blindRunEntries = await fs.readdir(blindRun).catch(error => (error.code === "ENOENT" ? [] : null));
  ensure(blindRunEntries?.length === 0, "INVALID_OPTION", `The blind run directory ${blindRun} ${blindRunEntries ? `holds ${blindRunEntries.length} entr${blindRunEntries.length === 1 ? "y" : "ies"} `
    + `(${blindRunEntries.slice(0, 10).join(", ")})` : "is not a directory that can be read"}; --blind-run names a new or empty directory. Nothing was created.`);
  const blindRunExisted = await exists(blindRun);
  // M10b: a task carried from an earlier instance. Every check of the carry is made before anything is exported (refused: nothing
  // was created), including that neither the target nor the new blind run or packets root is, contains or lies in the earlier
  // instance or its blind run; the copy is staged beside the target before the export (step 0) and moved into the new, empty
  // app-data/ after it (step 2).
  const carry = carryOptions(options);
  const carryPlan = carry ? await planCarry({ earlier: carry.earlier, taskId: carry.taskId, target, blindRun, packetsRoot, acceptClosedUnaudited: carry.acceptClosedUnaudited ?? null }, inject.carry) : null;
  const commit = git(["rev-parse", "--verify", `${options.commit}^{commit}`]);
  const started = Date.now();

  const parent = path.dirname(target);
  const madeParent = carryPlan ? await makeParent(parent) : null;
  let staged = null, exported = false, markerWritten = false;
  try {
    // 0. With --carry-from: the carried files, staged beside the target (stageCarry: each file read again against the plan, written
    // and read back; a failure removes the staging directory and nothing else exists).
    if (carryPlan) staged = await stageCarry(carryPlan, `${target}.carry-staging-${randomUUID()}`, inject.carry);

    // 1. The M1 export: selected isolated ports, empty app-data, no model registry, build, fingerprint re-derived.
    const deploy = await (inject.exportInstance ?? exportWithDeploy)(target, commit, ports);
    const records = path.join(target, RECORDS);
    const log = await exists(records) ? await writeDeployLog(records, deploy) : null;
    ensure(deploy.status === 0, "DEPLOY_FAILED", `deploy.mjs failed (exit ${deploy.status}); see ${log ?? `its output (it made no records directory): ${String(deploy.stderr ?? "").trim().slice(-600)}`}.`);
    exported = true;
    await writeJsonExclusive(path.join(records, PREPARE_STARTED), { schemaVersion: PREPARE_STARTED_SCHEMA, startedAt: nowIso(), target, commit, dryRun, blindRun, blindRunExisted, packetsRoot,
      carry: staged ? { taskId: carryPlan.task.taskId, staging: staged.staging, files: staged.files, bytes: staged.bytes } : null, deployLog: log,
      notice: "Written by prepare-run.mjs prepare right after the export. Without blind-prepare-record.json beside it, prepare did not complete: do not start this instance; "
        + `prepare-run.mjs abandon-prepare --target "${target}" removes it (its junctions unlinked first).` });
    markerWritten = true;
    const record = await readJson(path.join(records, "deploy-record.json"));
    ensure(record.commit === commit && record.release.builtEqualsRederived === true && record.models.mode === "none" && record.appData.mode === "none", "DEPLOY_FAILED",
      "The deploy record does not show the expected export (commit, fingerprint re-derivation, no registry, no app-data).");
    // Historical miniature exports omit this field; a real alternate-port deployment must prove it.
    ensure(record.ports ? Object.entries(ports).every(([role, port]) => record.ports[`${role}Port`] === port)
      : Object.entries(PORTS).every(([role, port]) => ports[role] === port), "DEPLOY_FAILED", "The exported deployment ports differ from the requested isolated ports.");

    // 2. Empty app-data (the engine and the relay create what they need); with --carry-from, the staged task and shared cache moved
    // into app-data/lightweight/ by one rename and checked there (placeCarry), and the carry manifest in the records (carry.mjs).
    await fs.mkdir(path.join(target, "app-data"));
    let carryRecord = null;
    if (staged) {
      const copied = await placeCarry(staged, carryPlan, target, inject.carry);
      const manifest = await writeCarryManifest(carryPlan, copied, target);
      carryRecord = { manifest: { file: manifest.file, sha256: manifest.sha256 }, calls: manifest.calls, files: manifest.files, bytes: manifest.bytes, taskId: carryPlan.task.taskId,
        earlier: { instance: carryPlan.earlier.instance, commit: carryPlan.earlier.commit, releaseFingerprint: carryPlan.earlier.releaseFingerprint }, earlierBlindRun: carryPlan.earlierBlindRun,
        auditFinal: { file: carryPlan.auditFinal.file, sha256: carryPlan.auditFinal.sha256, auditRulesVersion: carryPlan.auditFinal.auditRulesVersion, acceptedBy: carryPlan.auditFinal.acceptedBy,
          passed: carryPlan.auditFinal.passed, passedExceptClosed: carryPlan.auditFinal.passedExceptClosed, closed: carryPlan.auditFinal.closed,
          // M11a review fix, batch 10: closed requests whose authors were not audited, carried by the owner's acceptance by name.
          closedUnauditedAccepted: carryPlan.auditFinal.closedUnauditedAccepted ?? [],
          // M287 part A (owner decision H4): the earlier record's reaudits and harness, as carry.mjs read them (none and null for a record before them).
          reaudits: carryPlan.auditFinal.reaudits ?? [], harness: carryPlan.auditFinal.harness ?? null }, task: carryPlan.task,
        // M11a part B: a chained carry, the calls by origin, the reading versions step 0 regenerates (F8) and the baselines the manifest records (F10).
        previousManifest: carryPlan.previousManifest ? { file: carryPlan.previousManifest.file, sha256: carryPlan.previousManifest.sha256, calls: carryPlan.previousManifest.calls } : null,
        origins: manifest.origins, deployedRenderer: manifest.deployedRenderer, staleReadings: manifest.staleReadings, lackingBaselines: manifest.lackingBaselines,
        planMs: carryPlan.planMs, stagedBeforeExport: true, stageMs: staged.stageMs, copyMs: copied.copyMs };
    }
    const legacyRoots = legacyPlan ? await prepareLegacyRootIndex(legacyPlan, target,
      { modules: inject.legacyIndexModules, repository: inject.repository ?? REPOSITORY, blindRun, packetsRoot }) : null;
    return await completePrepare({ options, target, blindRun, packetsRoot, dryRun, commit, records, record, carryRecord, started, codex, legacyRoots, ports });
  } catch (error) {
    if (staged && await exists(staged.staging).catch(() => true)) await discardStaging(staged.staging);
    if (!exported) { await removeMadeParents(madeParent, parent); throw error; }
    throw incompletePrepare(error, target, markerWritten);
  }
}

/**
 * The author instruction and the spawn prompt a new run is made with (common.mjs INSTRUCTION), as the export of the deployed commit holds
 * them (M11b attempt 4 preparation review, chunk 3, finding idx 6). The harness reads both from this checkout (loadInstruction), never
 * from the export, and the release fingerprint does not cover .txt files: a commit made without a new instruction file (git commit -a
 * leaves an untracked file out) deployed and ran as well, and every record then named a commit that cannot replay the run (loadInstruction
 * fails on a checkout of it). Refused with INSTRUCTION_NOT_DEPLOYED unless both are regular files of the export with the pinned sha256;
 * the check reads the export, so a refusal leaves the target for abandon-prepare (incompletePrepare says so). Only new runs are made
 * here (reinit-blind-run keeps a run's own version), so no earlier run is judged by it.
 */
export async function deployedCodexInstructionOf(target, commit, readerTransport) {
  codexReadProtocol(readerTransport);
  const directory = path.join(target, "tools", "lightweight", "blind");
  if (readerTransport === DIRECT_INPUT_PROTOCOL) {
    const name = "instruction-codex-direct-v1.txt", expected = await loadCodexInstruction(readerTransport);
    const bytes = await readRegular(path.join(directory, name));
    ensure(bytes.equals(expected.text) && sha256(bytes) === DIRECT_INSTRUCTION_SHA && expected.version === DIRECT_INSTRUCTION_VERSION,
      "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not contain the pinned DIRECT instruction.`);
    // The complete stdin constructor and exact protocol, not merely a matching prefix, must be in the frozen export.
    const modules = [];
    for (const module of ["codexChannel.mjs", "codexDirectInput.mjs", "codexReadTransport.mjs"]) {
      const original = await readRegular(path.join(REPOSITORY, "tools", "lightweight", "blind", module));
      const deployed = await readRegular(path.join(directory, module));
      ensure(deployed.equals(original), "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not contain the current versioned DIRECT module ${module}.`);
      modules.push({ file: `tools/lightweight/blind/${module}`, sha256: sha256(deployed) });
    }
    const deployed = await importFresh(path.join(directory, "codexChannel.mjs"));
    const instruction = await deployed.loadCodexInstruction(readerTransport), prompt = codexSpawnForTransport(readerTransport);
    ensure(instruction.version === DIRECT_INSTRUCTION_VERSION && instruction.sha256 === DIRECT_INSTRUCTION_SHA
      && instruction.text.equals(bytes) && deployed.codexSpawnForTransport(readerTransport) === prompt,
    "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not replay the versioned DIRECT instruction and metadata prefix.`);
    return { channel: CODEX_CHANNEL, version: DIRECT_INSTRUCTION_VERSION, readerTransport,
      instruction: { file: `tools/lightweight/blind/${name}`, sha256: sha256(bytes) }, modules,
      spawnPrompt: { file: "tools/lightweight/blind/codexChannel.mjs", sha256: sha256(Buffer.from(prompt)), metadataOnly: true } };
  }
    const bytes = await readRegular(path.join(directory, "instruction-codex-v1.txt"));
    const deployed = await importFresh(path.join(directory, "codexChannel.mjs"));
    ensure(sha256(bytes) === CODEX_INSTRUCTION_SHA && deployed.CODEX_INSTRUCTION === CODEX_INSTRUCTION && deployed.CODEX_SPAWN === CODEX_SPAWN,
      "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not contain the pinned Codex instruction and literal spawn.`);
    const prompt = codexSpawnForTransport(readerTransport);
    ensure(prompt === CODEX_SPAWN || typeof deployed.codexSpawnForTransport === "function" && deployed.codexSpawnForTransport(readerTransport) === prompt,
      "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not contain the profile's versioned packet-read transport.`);
    return { channel: CODEX_CHANNEL, version: CODEX_INSTRUCTION, instruction: { file: "tools/lightweight/blind/instruction-codex-v1.txt", sha256: sha256(bytes) },
      spawnPrompt: { file: "tools/lightweight/blind/codexChannel.mjs", sha256: sha256(Buffer.from(prompt)) } };
}

async function deployedInstructionOf(target, commit) {
  const directory = path.join(target, "tools", "lightweight", "blind");
  const read = async (file, pinned) => {
    let actual = null, problem = null;
    try { actual = sha256(await readRegular(path.join(directory, file))); }
    catch (error) { problem = error.code === "ENOENT" ? "is missing" : error.code === "UNSAFE_FILE" ? "is not a regular file" : `cannot be read (${error.code ?? error.message})`; }
    if (!problem && actual !== pinned) problem = `has sha256 ${actual}, not the pinned ${pinned}`;
    return { file: `tools/lightweight/blind/${file}`, sha256: actual, pinned, problem };
  };
  const files = [await read(INSTRUCTION.file, INSTRUCTION.sha256), await read(INSTRUCTION.spawnFile, INSTRUCTION.spawnSha256)];
  const wrong = files.filter(item => item.problem);
  ensure(!wrong.length, "INSTRUCTION_NOT_DEPLOYED", `The export of ${commit} does not hold the author instruction new runs are made with (${INSTRUCTION.version}): `
    + `${wrong.map(item => `${item.file} ${item.problem}`).join("; ")}. This harness reads it from its own checkout, so the run would name a commit that cannot `
    + `replay it: commit the file (git add ${wrong.map(item => item.file).join(" ")}), then prepare from that commit.`, { deployedInstruction: { version: INSTRUCTION.version, files } });
  return { version: INSTRUCTION.version, instruction: { file: files[0].file, sha256: files[0].sha256 }, spawnPrompt: { file: files[1].file, sha256: files[1].sha256 } };
}

async function instructionForPreparation(target, commit, codex) {
  if (codex) return deployedCodexInstructionOf(target, commit, codex.value.readerTransport);
  const deployedInstruction = await deployedInstructionOf(target, commit);
  return deployedInstruction;
}

/** prepare, steps 3-8 and the prepare record (after the export and the carry). */
async function completePrepare({ options, target, blindRun, packetsRoot, dryRun, commit, records, record, carryRecord, started, codex = null, legacyRoots = null, ports = PORTS }) {
  // 3. The registered model registry override.
  const capacity = (await importFresh(path.join(target, "shared", "model-capacity.mjs"))).MODEL_CAPACITY_POLICY;
  const modelId = codex ? codexBlindModelId(codex.value.authorModel) : BLIND_MODEL_ID;
  const models = blindModels(capacity, ports.relay, modelId);
  const modelsBytes = jsonBytes(models);
  await writeExclusive(path.join(target, "data", "models.json"), modelsBytes);
  const modelsOverride = { schemaVersion: "lightweight-blind-models-override-v1", file: "data/models.json", sha256: sha256(modelsBytes), bytes: modelsBytes.length, content: models,
    reason: "Blind runs record the model truthfully (plan M8 item 1): id and model are the blind-relay id; the ported local-relay key rule only waives the key for loopback ids ending in -live, so apiKeyEnv names the variable whose value is local-human-relay (not a secret).",
    capacityFieldsEqualRegistryStandard: true, releaseRoots: "data/ is not a release source root (tools/release-contract.mjs RELEASE_SOURCE_ROOTS), so the file does not enter the fingerprint (checked below)." };
  await writeJsonExclusive(path.join(records, "models.override.json"), modelsOverride);

  // 4. The service config for services.ps1 -ServiceConfig.
  const environment = blindEnvironment();
  if (legacyRoots) {
    environment[LEGACY_ROOTS_ENV] = legacyRegistryEnvironment(legacyRoots);
    environment[LEGACY_INDEX_ENV] = legacyRoots.index.sha256;
  }
  const serviceConfig = { schemaVersion: "lightweight-blind-services-v1", environment, relay: { model: modelId, name: "blind-relay", runtime: path.join(target, ...RELAY_RUNTIME.split("/")) },
    notice: "No AP_LIVE_RELAY_RETENTION_* variable: services.ps1 removes them when this config is given." };
  const serviceConfigFile = path.join(records, "blind-services.json");
  await writeJsonExclusive(serviceConfigFile, serviceConfig);

  // 5. The timeout chain, resolved by the instance's own shared policy; the engine's deadline uses the same function.
  const { resolveWorkflowTimeoutConfigFromEnv } = await importFresh(path.join(target, "shared", "workflow-timeouts.mjs"));
  const timeouts = resolveWorkflowTimeoutConfigFromEnv(environment);
  ensure(timeouts.workflowStepMs === 90 * 60_000 && timeouts.requestMs === 95 * 60_000 && timeouts.liveRelayWaitMs === 100 * 60_000
    && timeouts.workflowStepMs < timeouts.requestMs && timeouts.requestMs < timeouts.liveRelayWaitMs, "TIMEOUT_CHAIN", `Unexpected timeout chain ${JSON.stringify(timeouts)}.`);
  const builtMount = await fs.readFile(path.join(target, "server", "dist", "lightweight", "mount.js"), "utf8");
  const engineDeadline = { wiredInBuild: builtMount.includes("lightweightCallTimeoutFromEnv") && builtMount.includes("callTimeoutMs"), callTimeoutMs: timeouts.workflowStepMs,
    note: "createLightweightFlow takes the call deadline from AP_WORKFLOW_STEP_TIMEOUT_MS (server/tests/lightweight/mount.callDeadline.test.ts); the first call's service/timers record shows it." };
  ensure(engineDeadline.wiredInBuild, "TIMEOUT_CHAIN", "The instance build does not take the engine's call deadline from the environment (commit without the M8 wiring?).");

  // 6. The engine's key rule and model identity, through the instance's own transport (offline, injected fetch).
  const transport = await transportCheck(target, models[0], ports.relay);

  // 7. Fingerprint: the built instance = the re-derived export with only local-runtime.json replaced; models.json does not enter it.
  const releaseContract = await importFresh(path.join(target, "tools", "release-contract.mjs"));
  const current = await releaseContract.createReleaseContract(target);
  const fingerprint = { current: current.fingerprint, built: record.release.built.fingerprint, rederived: record.release.rederivedFromExportPlusOverride.fingerprint,
    pristineExport: record.release.pristine.fingerprint, sourceFileCount: current.sourceFileCount };
  fingerprint.equalsExportWithOnlyLocalRuntimeReplaced = fingerprint.current === fingerprint.built && fingerprint.current === fingerprint.rederived;
  fingerprint.modelsOverrideOutsideFingerprint = fingerprint.equalsExportWithOnlyLocalRuntimeReplaced;
  ensure(fingerprint.equalsExportWithOnlyLocalRuntimeReplaced, "FINGERPRINT", `Fingerprint ${fingerprint.current} differs from the export with only local-runtime.json replaced (${fingerprint.rederived}).`);

  // 8. The blind run directory (outside the instance), made with the author instruction new runs use once the export shows that the
  // deployed commit holds it byte for byte (deployedInstructionOf; M11b attempt 4 preparation review, chunk 3, finding idx 6).
  const deployedInstruction = await instructionForPreparation(target, commit, codex);
  const canaryRecord = options["canary-record"] ? path.resolve(options["canary-record"]) : null;
  const transcriptRoots = (options.transcripts ?? []).length ? options.transcripts.map(item => path.resolve(item)) : [codex ? codex.value.sessionsRoot : DEFAULT_TRANSCRIPTS];
  const run = await initRun(blindRun, { relayRuntime: serviceConfig.relay.runtime, relayOrigin: `http://127.0.0.1:${ports.relay}`, relayModel: modelId,
    // A carried historical task is kept in its original copy layout; fresh tasks use this deployment's actual producer.
    tasksRoot: carryRecord ? path.join(target, "app-data/lightweight/tasks") : await deployedTasksRoot(target), transcriptRoots, rotation: DEFAULT_ROTATION, canaryRecord, packetsRoot, requireDeploymentChecks: true,
    authorModel: codex ? codex.value.authorModel : BLIND_AUTHOR_MODEL, allowWorkflowDispatch: false, relayFinishReasonSidecar: finishReasonSidecarOn(environment),
    ...(codex ? { authorChannel: CODEX_CHANNEL, codexProfile: codex.reference, codexStageBinding: CODEX_CAPTURE_SCHEMA,
      codexModelSelectionPolicy: CODEX_MODEL_SELECTION_POLICY } : {}),
    // M11b attempt 1: every build from M11a on offers the python tool with each request whose tools are not withheld (mount.ts joins the
    // program executor to the source tools, and the engine offers all its tools), so every run prepared here may send its authors a
    // request that offers a tool that runs programs: its latest verify-author-selftest must be a tool-offering self-test.
    programToolSelftest: true,
    // M11b attempt 3 (owner decision Q3 (a), (b)): the stops D7 (a contaminated chained audit) and D8 (a close that can never meet passedExceptClosed)
    // are enforced by the harness in every run prepared here: claim and redispatch refuse, next names the pre-written steps (run.mjs STOP_GATES).
    stopGates: STOP_GATES,
    // M287 part A (owner decision H4 of 2026-10-29): the misjudgement hold of rule D7 and the pin of the harness's code it rests on (initRun pins a
    // run made with the hold), in every run prepared here but a Codex run.
    ...(codex ? {} : { misjudgementHold: MISJUDGEMENT_HOLD }),
    ...(carryRecord ? { carriedCalls: { manifest: carryRecord.manifest.file, sha256: carryRecord.manifest.sha256, calls: carryRecord.calls } } : {}) });

  const servicesCommand = servicesCommandOf(target);
  const prepareRecord = { schemaVersion: "lightweight-blind-prepare-v1", preparedAt: nowIso(), dryRun, target, commit, blindRun, packetsRoot, ports,
    deploy: { record: path.join(records, "deploy-record.json"), commit: record.commit, archiveFiles: record.archive.files, localRuntimeOverride: record.localRuntimeOverride.afterSha256 },
    deployedInstruction,
    startedRecord: path.join(records, PREPARE_STARTED),
    appData: (carryRecord ? `created by this script; app-data/lightweight/ holds only the carried task ${carryRecord.taskId} and the shared cache (carry manifest); the engine and the relay create the rest`
      : "empty (created by this script; the engine and the relay create their directories)")
      + (legacyRoots ? "; explicit historical copies remain outside this instance; app-data/lightweight/legacy/index.json is the prepare-built frozen directory, not a new scientific record" : ""), modelsOverride: { file: "data/models.json", sha256: modelsOverride.sha256, record: path.join(records, "models.override.json") },
    serviceConfig: { file: serviceConfigFile, sha256: sha256(await fs.readFile(serviceConfigFile)), environment, relay: serviceConfig.relay },
    timeouts, engineDeadline, transport, fingerprint, run: { dir: blindRun, config: run }, servicesCommand, carry: carryRecord,
    ...(legacyRoots ? { legacyRoots } : {}),
    // M11b fix (2026-09-30): the tool-offering self-test carries this instance's task again from the earlier instance, so that its request is
    // the one this instance's first author answers (but for its call id); it is generated before the services start, since the carry's check
    // refuses while anything listens on the earlier instance's ports (CARRY_EARLIER_RUNNING), and an instance carried from run-02 shares them.
    // Without a carry no comparable tool-offering self-test is defined yet (blind-procedure.md section 12).
    // M287 part B review fix: since flow 1.5.0 (F1) the generator requires --interpreter (it refuses without it, writing nothing): the instance's
    // own interpreter, the one step 0 configures (execution-config, blind-procedure.md section 14 step 8), whose installed packages the python
    // tool's note of the request lists; the instance's .venv is made before the self-test is generated (blind-procedure.md section 10).
    beforeStart: carryRecord ? [`(in server/) npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts "<new self-test directory>" "${canaryRecord ?? "<canary record>"}" "<new packets root>" `
      + `--carry-from "${carryRecord.earlier.instance}" --carry-task ${carryRecord.taskId}`
      + `${carryRecord.auditFinal.closedUnauditedAccepted.length ? ` --accept-closed-unaudited ${carryRecord.auditFinal.closedUnauditedAccepted.map(item => item.label).join(",")} --accept-closed-unaudited-note "<the note given to this prepare>"` : ""}`
      + " --expect-stage <the stage after the carried task's last delivered stage> --input-tokens 800000 --boundary <the stop boundary step 0 sets>"
      + ` --interpreter "${path.join(target, ".venv", "Scripts", "python.exe")}"   `
      + "(the tool-offering self-test: the request this instance's first author answers, but for its call id; blind-procedure.md sections 10 and 15; walked by a real Plan author and "
      + "recorded with verify-author-selftest below; the instance's .venv must exist before it is generated, and step 0 configures the same interpreter)"]
      : ["no comparable tool-offering self-test is defined for an instance that creates its task (blind-procedure.md section 12): define one before deploying such an instance"],
    // The order of step 0 (blind-procedure.md sections 8 and 13): the author checks come before Auto is turned on, since the first
    // request's deadline (90 min) runs from then while claim refuses it until all four checks have passed (review fix batch 6:
    // before, they were listed after verify-first-call).
    afterStart: [`node tools/lightweight/blind/prepare-run.mjs verify-instance --target "${target}"   (must pass; exit 1 otherwise: stop)`,
      ...(carryRecord ? [
        `node tools/lightweight/blind/prepare-run.mjs declare-limit --target "${target}" --task ${carryRecord.taskId} --input-tokens 800000   (M9 decision F3; must pass; chained as operator input kind config in the same step)`,
        `node tools/lightweight/blind/prepare-run.mjs probe-inspire --target "${target}"   (live INSPIRE probe with the deployed build; must pass; not a claim precondition)`,
        // M11a part B (M10b F8): the carried reading versions made by another renderer are regenerated before Auto is turned on.
        ...(carryRecord.staleReadings === null
          ? ["the deployed renderer was not known at the carry: regenerate every carried reading version whose renderer is not the instance's (blind.mjs control --action regenerate)"]
          : carryRecord.staleReadings.map(stage => `node tools/lightweight/blind/blind.mjs control --run "${blindRun}" --action regenerate --task ${carryRecord.taskId} --stage ${stage.stageId} --note "F8: reading version made by ${stage.renderer ?? "no renderer"}, regenerated by the deployed renderer"   (verify-first-call checks it)`)),
      ] : []),
      `node tools/lightweight/blind/blind.mjs verify-probes --run "${blindRun}" --prompt <probe-prompt.txt>   (3 probes rerun with the Agent tool after this run was created; must pass before Auto is turned on)`,
      `node tools/lightweight/blind/blind.mjs verify-author-selftest --run "${blindRun}" --selftest <new tool-offering self-test run>   (a real Plan author through claim and the Agent tool, on the request that offers the python tool which server/tests/lightweight/scripts/m11bToolSelftestPacket.ts made before the start (beforeStart), blind-procedure.md sections 10 and 15; the author must run no program, and a self-test author of this run who did is not replaced by another (D6); must pass before Auto is turned on)`,
      carryRecord ? `set the stop boundary and turn Auto on for the carried task with blind.mjs control --run "${blindRun}" --task ${carryRecord.taskId} --action boundary --stage <id> and --action auto-on (each recorded as operator input in the same step), then after the first request of this instance:`
        : "create the task and turn Auto on (each recorded with blind.mjs operator-input), then after the first request:",
      `node tools/lightweight/blind/prepare-run.mjs verify-first-call --target "${target}" --task ${carryRecord ? carryRecord.taskId : "<lw-id>"}   (must pass; exit 1 otherwise: stop; this run has stopGates, so it also requires the task's execution configuration to name an interpreter inside this instance, executionInterpreterInInstance: set it before Auto with blind.mjs control --action execution-config --python <an interpreter inside this instance>)`,
      "claim refuses (DEPLOYMENT_UNVERIFIED) until the latest record of each verification in <blind run>/deployment/ has passed (instance, first-call, probes, author-selftest); "
        + "and (run.json stopGates, M11b attempt 3) claim and redispatch refuse (CONTAMINATION_STOP, ACCEPTANCE_LOST) once rule D7 or D8 has stopped the run: next then names the pre-written steps; "
        + "they also wait (AUDIT_PENDING) while a request is published and not yet audited: audit each published request before the next claim, also after a rotation"],
    ...(codex ? { authorChannel: CODEX_CHANNEL, codexProfile: codex.reference, observedContextWindow: codex.value.observedContextWindow,
      planningInputTokens: codex.value.planningInputTokens, planningReserve: codex.value.planningReserve } : {}),
    durationMs: Date.now() - started };
  if (codex) {
    prepareRecord.beforeStart = ["Capture the exact at-rest fresh or legacy-linked source task with codex-first-request-capture-v2; carried checkpoints are not yet supported by that capture. Run a fresh Codex exec stage-capacity self-test on its exact generated first-stage packet; verify-codex-stage-selftest requires --capture-proof <first-request-source.json>. Retain all source/config/runtime snapshots and immutable native/CLI evidence. This does not publish a research answer."];
    prepareRecord.afterStart = [
      `verify-instance --target "${target}"; verify Codex qualification and stage self-test with their own schemas (not Claude probes).`,
      `declare-limit --target "${target}" --task ${carryRecord?.taskId ?? "<lw-id>"} --input-tokens ${codex.value.planningInputTokens}: a material-planning declaration, not a provider tokenizer or hard limit.`,
      "Regenerate stale carried reading versions and set execution-config to this instance's interpreter through chained operator control before Auto.",
      "Clear the selected stop boundary through chained control, turn Auto on, verify-first-call, then claim -> reserve one Codex launch -> publish exact answer -> audit before the next claim.",
      "No redispatch, author abandonment or close-dispatched fallback is supported in the first Codex adapter; technical channel failure stops and remains recorded."
    ];
  }
  await writeJsonExclusive(path.join(records, "blind-prepare-record.json"), prepareRecord);
  return prepareRecord;
}

function servicesCommandOf(target) {
  const script = path.join(REPOSITORY, "tools", "lightweight", "instance", "services.ps1");
  return `powershell -NoProfile -ExecutionPolicy Bypass -File "${script}" -Action start -InstanceRoot "${target}" -ServiceConfig "${path.join(target, RECORDS, "blind-services.json")}"`;
}

/**
 * verify-instance: the running services of the prepared instance, as they report themselves. ports is for tests
 * only (a stub on a port taken from port 0); the command always checks the instance ports 5177/8791/9806.
 * The relay's finish-reason sidecar switch (its /__status finishReasonSidecar) must be on exactly when the service config
 * turns it on (relayFinishReasonSidecar), and the blind run's run.json must agree with the config (runFinishReasonSidecar;
 * run-01, prepared before the switch, has neither: both off). M10b: run.json must name the carried calls of the prepare record's
 * carry, with a manifest that loads, or none without a carry (runCarriedCalls; carriedCallsAgreement). M11b attempt 1: run.json's
 * programToolSelftest must be the prepare record's run config's (runProgramToolSelftest; records made before it have neither).
 */
export async function verifyInstance(options, { ports = null } = {}) {
  const target = path.resolve(options.target);
  const prepared = await readJson(path.join(target, RECORDS, "blind-prepare-record.json"));
  const recordedPorts = preparedBlindPorts(prepared);
  // An explicit injection is retained for the historical socket fixtures; the CLI always reads the frozen record.
  ports ??= recordedPorts;
  const modelId = modelOfPrepared(prepared);
  const backend = await getJson(`http://127.0.0.1:${ports.backend}/api/health`);
  const frontend = await getJson(`http://127.0.0.1:${ports.frontend}/__autophysicist`);
  const relay = await getJson(`http://127.0.0.1:${ports.relay}/__status`);
  const config = await getJson(`http://127.0.0.1:${ports.backend}/api/v4/workspace/config`);
  const checks = {
    backendReady: backend.status === "ready" && typeof backend.projectRoot === "string" && samePath(backend.projectRoot, target), backendFingerprint: backend.releaseContract?.fingerprint === prepared.fingerprint.current,
    frontendReady: frontend.status === "ready" && frontend.releaseContract?.fingerprint === prepared.fingerprint.current,
    relayModel: relay.model === modelId, relayRuntime: typeof relay.runtimeRoot === "string" && samePath(relay.runtimeRoot, prepared.serviceConfig.relay.runtime),
    relayIdle: Array.isArray(relay.pending) && relay.pending.length === 0 && (relay.orphaned ?? []).length === 0,
    relayRetentionOff: relay.retention?.enabled === false,
    relayWait: relay.timeouts?.liveRelayWaitMs === 100 * 60_000 && relay.timeouts?.workflowStepMs === 90 * 60_000 && relay.timeouts?.requestMs === 95 * 60_000,
    backendTimeouts: config.timeoutPolicy?.workflowStepMs === 90 * 60_000 && config.timeoutPolicy?.requestMs === 95 * 60_000 && config.timeoutPolicy?.liveRelayWaitMs === 100 * 60_000,
    lightweightFlow: config.lightweightFlow === true, registry: Array.isArray(config.models) && config.models.length === 1 && config.models[0].id === modelId && config.models[0].model === modelId,
  };
  const sidecarExpected = finishReasonSidecarOn(prepared.serviceConfig?.environment);
  checks.relayFinishReasonSidecar = (relay.finishReasonSidecar?.enabled === true) === sidecarExpected;
  // The blind run's run.json must be read and agree (post-M8 review: a run.json that was missing or could not be read passed this
  // check); a run.json without the field (run-01, prepared before the switch) is off.
  const { runConfig, runProblem } = await blindRunConfig(prepared);
  if (prepared.run?.config?.authorChannel === CODEX_CHANNEL) {
    const policy = prepared.run.config.codexModelSelectionPolicy;
    checks.runCodexModelSelection = runProblem === null && (policy === undefined || policy === CODEX_MODEL_SELECTION_POLICY)
      && runConfig.codexModelSelectionPolicy === policy;
  }
  checks.runFinishReasonSidecar = runProblem === null && (runConfig.relayFinishReasonSidecar === true) === sidecarExpected;
  // M10b: the carried calls the blind run's run.json names are the prepare record's carry (review fix batch 6).
  const carriedCalls = await carriedCallsAgreement(prepared, runConfig, runProblem);
  checks.runCarriedCalls = carriedCalls.agree;
  // M11b attempt 1: run.json requires a tool-offering author self-test exactly when the prepare record's run config does (a prepare record
  // and run.json made before it have neither). run.json is fixed with the run's first chain record, so a missing flag is found here.
  const programToolSelftestExpected = prepared.run?.config?.programToolSelftest === true;
  checks.runProgramToolSelftest = runProblem === null && (runConfig.programToolSelftest === true) === programToolSelftestExpected;
  // M11b attempt 3 (owner decision Q3 (a), (b)): run.json has the stop gates exactly as the prepare record's run config has them (a prepare record
  // and run.json made before them have neither; a run that requires them but whose run.json lacks them would dispatch past a D7 or D8 stop).
  const stopGates = stopGatesAgreement(prepared.run?.config?.stopGates, runProblem === null ? runConfig.stopGates : undefined, runProblem);
  checks.runStopGates = stopGates.agree;
  const modelsNow = sha256(await fs.readFile(path.join(target, "data", "models.json")));
  checks.modelsOverrideUnchanged = modelsNow === prepared.modelsOverride.sha256;
  let legacyRoots = null;
  if (prepared.legacyRoots || Object.hasOwn(prepared.serviceConfig?.environment ?? {}, LEGACY_ROOTS_ENV) || Object.hasOwn(prepared.serviceConfig?.environment ?? {}, LEGACY_INDEX_ENV)) {
    let registered;
    try { registered = await getJson(`http://127.0.0.1:${ports.backend}/api/v4/lightweight/legacy/roots`); }
    catch (error) { registered = { error: error.message }; }
    legacyRoots = await verifyPreparedLegacyRoots(prepared, registered);
    checks.legacyRootsPreparedAgreement = legacyRoots.passed;
  }
  return recordVerification(prepared, "instance", { verifiedAt: nowIso(), target, passed: Object.values(checks).every(Boolean), checks,
    ...(legacyRoots ? { legacyRoots } : {}),
    relay: { pending: relay.pending, orphaned: relay.orphaned, served: relay.served, timeouts: relay.timeouts, finishReasonSidecar: relay.finishReasonSidecar ?? null },
    finishReasonSidecar: { expected: sidecarExpected, run: runProblem === null ? runConfig.relayFinishReasonSidecar === true : null, runProblem },
    carriedCalls, programToolSelftest: { expected: programToolSelftestExpected, run: runProblem === null ? runConfig.programToolSelftest === true : null, runProblem }, stopGates,
    fingerprint: backend.releaseContract?.fingerprint ?? null });
}

/**
 * M11b attempt 3: whether run.json's stopGates agree with the prepare record's run config (expected): both absent (records made before the gates),
 * or both { contamination, acceptanceLost } with the same values. A value of another shape on either side does not agree.
 */
export function stopGatesAgreement(expected, run, runProblem = null) {
  const shown = value => (value === undefined || value === null ? null : validStopGates(value) ? { contamination: value.contamination, acceptanceLost: value.acceptanceLost } : { invalid: value });
  const want = shown(expected), have = runProblem === null ? shown(run) : null;
  const problem = runProblem ?? (JSON.stringify(want) === JSON.stringify(have) ? null
    : `run.json stopGates are ${JSON.stringify(have)}, the prepare record's run config has ${JSON.stringify(want)}`);
  return { expected: want, run: have, agree: problem === null, problem };
}

/**
 * Whether the blind run's run.json names the carried calls as the prepare record does (M10b preparation review, fix batch 6). With a
 * carry (the prepare record's carry.manifest), run.json carriedCalls must be exactly { manifest, sha256, calls } of that carry and
 * the manifest must load as the audit loads it (carried.mjs: the file named, its sha256, as many calls); without a carry, run.json
 * names none. prepare gives init the carried calls and reinit-blind-run keeps them; before, a run.json without them passed every
 * step 0 check (verify-first-call reads the prepare record, and claim, intake and the audit only act on a run.json that names them),
 * and only audit-final, after the run, found the carried calls unmatched, with run.json already in the chain.
 */
async function carriedCallsAgreement(prepared, runConfig, runProblem) {
  const carry = prepared.carry;
  const expected = typeof carry?.manifest?.file === "string" && carry.manifest.file
    ? { manifest: carry.manifest.file, sha256: carry.manifest.sha256 ?? null, calls: carry.calls ?? null } : null;
  const result = (run, problem, extra = {}) => ({ expected, run, agree: problem === null, problem, ...extra });
  if (runProblem !== null) return result(null, runProblem);
  const run = runConfig.carriedCalls ?? null;
  if (!expected) return result(run, run === null ? null : "run.json names carried calls (carriedCalls); the prepare record carried none");
  if (!run || typeof run !== "object" || Array.isArray(run)) return result(run, "run.json names no carried calls (carriedCalls); the prepare record carried calls");
  const same = Object.keys(run).sort().join(",") === "calls,manifest,sha256" && typeof run.manifest === "string" && samePath(run.manifest, expected.manifest)
    && run.sha256 === expected.sha256 && run.calls === expected.calls;
  if (!same) return result(run, "run.json carriedCalls are not { manifest, sha256, calls } of the prepare record's carry");
  const loaded = await loadCarriedCalls({ carriedCalls: run });
  return result(run, loaded.problem ?? null, { callsLoaded: loaded.calls.size });
}

/** The blind run's run.json as a JSON object ({runConfig}), or why it is not one ({runProblem}: missing, unreadable, not an object). */
async function blindRunConfig(prepared) {
  if (typeof prepared.blindRun !== "string") return { runConfig: null, runProblem: "the prepare record names no blind run, so there is no run.json to compare" };
  const file = path.join(prepared.blindRun, "run.json");
  let value;
  try { value = await readJson(file); } catch (error) {
    return { runConfig: null, runProblem: `${file} ${error?.code === "ENOENT" ? "does not exist" : `cannot be read (${error?.code ?? error?.message ?? error})`}` };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { runConfig: null, runProblem: `${file} is not a JSON object` };
  return { runConfig: value, runProblem: null };
}

/**
 * Writes a verification result to <blind run>/deployment/verify-<kind>-<time>.json (exclusive; one file per run of
 * the command). The run's claim reads the latest file of each kind and refuses until both have passed. A blind run
 * directory that is gone (moved, or a reinit that could not restore it) is not made again: BLIND_RUN_MISSING, nothing recorded.
 */
async function recordVerification(prepared, kind, result) {
  return recordDeployment(prepared, `verify-${kind}`, { schemaVersion: "lightweight-blind-verification-v1", kind, ...result });
}

/** New channel verifications, replayed from native evidence rather than old probes. */
export async function verifyCodexQualification(options) {
  ensure(options.target, "INVALID_OPTION", "--target is required.");
  const prepared = await readPrepared(path.resolve(options.target));
  ensure(prepared.run?.config?.authorChannel === CODEX_CHANNEL, "INVALID_OPTION", "This is not a Codex-channel preparation.");
  const { loadCodexProfile } = await import("./codexAuthor.mjs");
  const profile = await loadCodexProfile(prepared.run.config.codexProfile, { authorModel: prepared.run.config.authorModel });
  return recordVerification(prepared, "codex-qualification", { verifiedAt: nowIso(), passed: true, profile: prepared.run.config.codexProfile,
    ...(prepared.run.config.codexModelSelectionPolicy ? { modelSelectionPolicy:prepared.run.config.codexModelSelectionPolicy } : {}),
    checks: { profilePinned: true, qualificationReplayed: true }, authorModel: profile.authorModel, observedContextWindow: profile.observedContextWindow,
    qualifications: profile.qualification.map(item => ({ record: item.record, sha256: item.sha256 })) });
}

export async function verifyCodexStageSelftest(options) {
  ensure(options.target && options.evidence && options["request-source"] && options["capture-proof"], "INVALID_OPTION", "--target, --evidence, --request-source and --capture-proof are required; an unbound historical probe is not a new qualification.");
  const prepared = await readPrepared(path.resolve(options.target));
  ensure(prepared.run?.config?.authorChannel === CODEX_CHANNEL, "INVALID_OPTION", "This is not a Codex-channel preparation.");
  ensure(prepared.run.config.codexStageBinding === CODEX_CAPTURE_SCHEMA, "CODEX_STAGE_BINDING_REQUIRED", "This preparation does not declare the new bound capture schema; historical records are not migrated.");
  validateCodexModelSelectionPolicy(prepared.run.config.codexModelSelectionPolicy);
  const expectedStage = options.stage;
  ensure(typeof expectedStage === "string" && /^[a-z_]+$/.test(expectedStage), "INVALID_OPTION", "--stage names the generated first stage.");
  const proofFile = path.resolve(options["capture-proof"]), captureProof = { file: proofFile, sha256: sha256(await readRegular(proofFile)) };
  const sourceFile = path.resolve(options["request-source"]);
  const binding = await replayCodexStageBinding({ prepared, captureProof, requestFile: sourceFile, stageId: expectedStage });
  const { loadCodexProfile } = await import("./codexAuthor.mjs");
  const profile = await loadCodexProfile(prepared.run.config.codexProfile, { authorModel: prepared.run.config.authorModel });
  const record = path.resolve(options.evidence), evidence = { record, sha256: sha256(await readRegular(record)) };
  const windowPolicy = profile.readerTransport === DIRECT_INPUT_PROTOCOL ? codexWindowPolicyForProfile(profile) : null;
  const verified = await codexStageSelftestPacket({ evidence, profile, binding, sourceFile, windowPolicy });
  ensure(profile.readerTransport !== DIRECT_INPUT_PROTOCOL || !profile.qualificationThreadIds.includes(verified.replay.transcript.threadId),
    "CODEX_STAGE_SELFTEST_INVALID", "The DIRECT actual-stage probe must be distinct from every profile qualification thread.");
  return recordVerification(prepared, "codex-stage-selftest", { verifiedAt: nowIso(), passed: true, profile: prepared.run.config.codexProfile, evidence,
    modelSelectionPolicy:CODEX_MODEL_SELECTION_POLICY,
    checks: { profilePinned: true, stagePacket: verified.stagePacket, channelReplayed: verified.replay.passed }, stageId: expectedStage,
    ...(profile.readerTransport === DIRECT_INPUT_PROTOCOL ? { readerTransport: profile.readerTransport, wholeInitialInputObserved: true,
      semanticReadingEstablished: null, windowCompatibility: verified.replay.windowCompatibility } : {}),
    bindingSchema: CODEX_STAGE_BINDING_SCHEMA, binding, request: { bytes: verified.request.length, sha256: sha256(verified.request), sourceFile }, modelCalled: true, researchAnswerPublished: false });
}

/** Read-only packet/evidence check after the caller's independent source-stage binding and strict profile replay.
 * It always replays the native qualification; a DTO, prefix, byte count or stored passed flag is never a substitute. */
export async function codexStageSelftestPacket({ evidence, profile, binding, sourceFile, windowPolicy = null, historicalReplay = false }) {
  const { replayCodexQualification, codexQualificationManifestFile } = await import("./codexAuthor.mjs");
  ensure(profile.schemaVersion !== "lightweight-codex-profile-v2" || windowPolicy === codexWindowPolicyForProfile(profile),
    "CODEX_STAGE_SELFTEST_INVALID", "A new working-floor profile requires its exact explicit actual-stage window policy.");
  const replay = await replayCodexQualification(evidence, profile.contextPin, profile.observedContextWindow, { windowPolicy, qualifiedProfile: profile, historicalReplay });
  ensure(replay.readerTransport === profile.readerTransport, "CODEX_STAGE_SELFTEST_INVALID", "The actual-stage probe must use the profile's exact packet-read transport.");
  // Compare full raw bytes, never a stage-name/keyword qualification.
  const manifestFile = codexQualificationManifestFile(replay.launch);
  const manifestBytes = await readRegular(manifestFile), manifest = JSON.parse(manifestBytes.toString("utf8").replace(/^\uFEFF/, ""));
  ensure(sha256(manifestBytes) === replay.launch.manifestSha256, "CODEX_STAGE_SELFTEST_INVALID", "The qualified packet manifest changed during stage verification.");
  const request = await readRegular(path.join(manifest.packetDir, "request.txt"));
  const sourceBytes = await readRegular(sourceFile);
  const stagePacket = request.equals(sourceBytes) && sha256(request) === binding.request.sha256 && request.length === binding.request.bytes
    && manifest.request?.sha256 === binding.request.sha256 && manifest.request?.bytes === binding.request.bytes;
  ensure(stagePacket, "CODEX_STAGE_SELFTEST_INVALID", "The full-read probe must contain the entire byte-bound generated source request.");
  if (profile.readerTransport === DIRECT_INPUT_PROTOCOL) ensure(replay.wholeInitialInputObserved === true
    && replay.reads?.allParts === false && replay.reads?.calls === 0, "CODEX_STAGE_SELFTEST_INVALID", "DIRECT qualification must show the entire exact initial stdin, without fabricated packet-tool reads.");
  ensure((await readRegular(manifestFile)).equals(manifestBytes), "CODEX_STAGE_SELFTEST_INVALID", "The qualified packet manifest changed while checking the generated source request.");
  return { replay, request, stagePacket };
}

/** Writes <blind run>/deployment/<stem>-<time>.json (exclusive); a blind run directory that is gone is not made again (BLIND_RUN_MISSING). */
async function recordDeployment(prepared, stem, value) {
  const info = typeof prepared.blindRun === "string" ? await fs.stat(prepared.blindRun).catch(() => null) : null;
  ensure(info?.isDirectory() === true, "BLIND_RUN_MISSING", `The blind run directory ${JSON.stringify(prepared.blindRun ?? null)} named by the prepare record does not exist; `
    + "nothing was recorded (a result is recorded only in the blind run it checks).", { passed: value.passed, checks: value.checks });
  const directory = path.join(prepared.blindRun, "deployment");
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `${stem}-${nowIso().replace(/[:.]/g, "-")}.json`);
  await writeJsonExclusive(file, value);
  const result = { ...value };
  delete result.schemaVersion;
  delete result.kind;
  return { ...result, record: file };
}

/** The calls carried into this instance (its prepare record's carry manifest), or null; a manifest that cannot be used is refused. */
async function carriedOfPrepared(prepared) {
  const carry = prepared.carry;
  if (!carry?.manifest?.file) return null;
  const carried = await loadCarriedCalls({ carriedCalls: { manifest: carry.manifest.file, sha256: carry.manifest.sha256, calls: carry.calls } });
  ensure(!carried.problem, "CARRY_MANIFEST_INVALID", `The instance's carried calls cannot be told apart (${carried.problem}); stop and report.`);
  return carried;
}

/**
 * verify-first-call: the first call of the task as the engine recorded it (model, channel, sent, 90 min deadline, no provider_unavailable).
 * M10b: the calls carried from an earlier instance (the prepare record's carry manifest) are not this instance's calls: they are left
 * out (carriedCallsExcluded), so the first call is the first one this instance's engine prepared.
 * Review fix, chunk 4 (finding idx 10): with stopGates in the prepare record's run config, also executionInterpreterInInstance (executionInterpreterOf).
 */
export async function verifyFirstCall(options) {
  const target = path.resolve(options.target);
  ensure(/^lw-[0-9a-f-]{36}$/.test(options.task ?? ""), "INVALID_OPTION", "--task lw-<uuid> is required.");
  const prepared = preparedAtTarget(await readJson(path.join(target, RECORDS, "blind-prepare-record.json")), target);
  const modelId = modelOfPrepared(prepared);
  const carried = await carriedOfPrepared(prepared);
  const task = preparedTaskRoot(prepared, options.task);
  const calls = [];
  let carriedCallsExcluded = 0;
  for (const name of (await fs.readdir(path.join(task, "calls"))).filter(item => /^call-/.test(item))) {
    if (carried?.calls.has(carriedKey(options.task, name))) { carriedCallsExcluded += 1; continue; }
    const meta = await readJson(path.join(task, "calls", name, "meta.json"));
    const timer = await readJson(path.join(task, "service", "timers", `${name}.json`)).catch(() => null);
    calls.push({ callId: name, preparedAt: meta.preparedAt, stageId: meta.stageId, status: meta.status, channel: meta.channel, modelId: meta.model?.id, timeoutMs: timer?.timeoutMs ?? null });
  }
  calls.sort((a, b) => a.preparedAt.localeCompare(b.preparedAt));
  ensure(calls.length > 0, "NO_CALL", `The task has no call yet${carriedCallsExcluded ? ` (its ${carriedCallsExcluded} call(s) carried from an earlier instance are not this instance's)` : ""}.`);
  const events = (await fs.readFile(path.join(task, "run", "events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line));
  // A carried task's events of the earlier instance (before the carry) are not this instance's; an event without a time counts.
  const carriedAt = carried ? Date.parse(carried.carriedAt ?? "") : NaN;
  const ofThisInstance = event => !Number.isFinite(carriedAt) || !(Date.parse(event?.at ?? "") < carriedAt);
  const providerUnavailable = events.filter(event => ofThisInstance(event) && JSON.stringify(event).includes("provider_unavailable"));
  const first = calls[0];
  const checks = { modelId: first.modelId === modelId, channel: first.channel === "api", sent: ["sent", "received"].includes(first.status),
    deadline: first.timeoutMs === 90 * 60_000, noProviderUnavailable: providerUnavailable.length === 0, everyCallBlindModel: calls.every(call => call.modelId === modelId) };
  // M11a part B (M10b F8, F10): step 0 regenerated the carried reading versions the manifest lists as stale, and the engine's first
  // baseline of each carried delivery file the manifest found without one is the carried sha256 (no change between the carry and that check).
  const readings = carried ? await carriedReadingsNow(task, carried, target) : null;
  const baselines = carried ? await carriedBaselinesNow(task, carried) : null;
  if (readings?.applied) checks.carriedReadingVersions = readings.passed;
  if (baselines?.applied) checks.carriedDeliveryBaselines = baselines.passed;
  // Review fix, chunk 4 (finding idx 10): in a run with stopGates (every run prepared from M11b attempt 3 on) the task's execution configuration
  // names an interpreter inside this instance (executionInterpreterOf). A prepare record without stopGates (every earlier run) is read as before.
  const execution = prepared.run?.config?.stopGates != null ? await executionInterpreterOf(task, target) : null;
  if (execution) checks.executionInterpreterInInstance = execution.inside;
  let codexStageBinding = null;
  if (prepared.run?.config?.authorChannel === CODEX_CHANNEL) {
    try {
      ensure(prepared.run.config.codexStageBinding === CODEX_CAPTURE_SCHEMA, "CODEX_STAGE_BINDING_REQUIRED", "An unbound historical capture does not qualify a new deployment.");
      codexStageBinding = await replayCodexFirstCallBinding({ prepared, taskId: options.task, firstCall: first });
      checks.codexFirstRequestBound = true;
    } catch (error) {
      checks.codexFirstRequestBound = false;
      codexStageBinding = { schemaVersion: CODEX_STAGE_BINDING_SCHEMA, passed: false, error: error?.code ?? "CODEX_STAGE_BINDING_INVALID" };
    }
  }
  return recordVerification(prepared, "first-call", { verifiedAt: nowIso(), target, task: options.task, passed: Object.values(checks).every(Boolean), checks, first, calls: calls.length,
    providerUnavailableEvents: providerUnavailable.length, ...(carried ? { carriedCallsExcluded, carriedAt: carried.carriedAt, carriedReadingVersions: readings, carriedDeliveryBaselines: baselines } : {}),
    ...(execution ? { executionInterpreter: execution } : {}), ...(codexStageBinding ? { codexStageBinding } : {}) });
}

/**
 * Review fix, chunk 4 (finding idx 10; blind-procedure.md section 16 step 8): the interpreter the task's execution configuration names
 * (<task>/service/execution-config.json, pythonExecutable; the engine's tools/python.ts runs a program with it, or with the interpreter the
 * settings detect when it names none) and whether it lies inside the instance, on disk with links and junctions resolved, as blind.mjs control
 * --action execution-config checks the interpreter it sends (control.mjs interpreterInInstance). The configuration is carried with the task
 * (carry.mjs CARRIED_TREES), so a task carried from an instance whose step 8 set it names that instance's interpreter (run-06 carried from
 * run-05 names run-05\.venv): a program of the new run would run in, and could change, the environment of the carry's source. Before, only the
 * procedure's step 8 and a read-back checked it; control checks only a value it sends. inside is false, with problem saying why, when the task
 * has no saved configuration or it names no interpreter (the engine would then use the one the settings detect, which the harness cannot check;
 * step 8 sets one in every segment), when it cannot be read, is not an execution configuration (schemaVersion 1), or names a path that is not
 * absolute, cannot be resolved, is not a file or lies outside the instance. Only reads.
 */
export async function executionInterpreterOf(task, target) {
  const file = path.join(task, "service", "execution-config.json");
  const out = { file, pythonExecutable: null, real: null, instance: null, inside: false, problem: null };
  const fail = problem => ({ ...out, problem });
  let value;
  try { value = await readJson(file); }
  catch (error) {
    return fail(error?.code === "ENOENT" ? "the task has no saved execution configuration: the engine would run programs with the interpreter the settings detect, which is not checked here; "
      + "set one inside the instance with blind.mjs control --action execution-config (blind-procedure.md section 16 step 8)" : `it cannot be read (${error?.code ?? error?.message ?? error})`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || value.schemaVersion !== 1) return fail("it is not an execution configuration (schemaVersion 1)");
  if (typeof value.pythonExecutable !== "string" || !value.pythonExecutable) {
    return fail("it names no interpreter (pythonExecutable is not a path): the engine would run programs with the interpreter the settings detect, which is not checked here");
  }
  out.pythonExecutable = value.pythonExecutable;
  if (!path.isAbsolute(value.pythonExecutable)) return fail("pythonExecutable is not an absolute path");
  try { out.real = await fs.realpath(value.pythonExecutable); }
  catch (error) { return fail(`pythonExecutable cannot be resolved on disk (${error?.code ?? error?.message ?? error})`); }
  if (!(await fs.stat(out.real).catch(() => null))?.isFile()) return fail("pythonExecutable is not a file");
  try { out.instance = await fs.realpath(target); }
  catch (error) { return fail(`the instance ${target} cannot be resolved on disk (${error?.code ?? error?.message ?? error})`); }
  if (!within(out.instance, out.real, { allowRoot: false })) {
    return fail(`pythonExecutable${samePath(out.real, value.pythonExecutable) ? "" : ` (on disk ${out.real})`} is not inside the instance ${out.instance}: a program would run in, and could change, `
      + "another environment (a configuration carried with the task names the environment of the instance it was carried from); set this instance's with blind.mjs control "
      + "--action execution-config --python <instance>\\.venv\\Scripts\\python.exe (blind-procedure.md section 16 step 8), then run verify-first-call again");
  }
  return { ...out, inside: true };
}

/**
 * M11a part B (M10b F8): the carried reading versions made by another renderer than the instance deploys (the carry manifest's
 * readingVersions), each of which step 0 regenerates: its current attempt now (presentations/<NN-stage>/status.json) must be by the
 * deployed renderer and available. applied false (not checked) for a manifest without readingVersions (made before M11a part B) or
 * when the deployed renderer is not known.
 */
async function carriedReadingsNow(task, carried, target) {
  if (!carried.readingVersions) return { applied: false, reason: "the carry manifest records no reading versions (made before M11a part B)" };
  const renderer = carried.readingVersions.deployedRenderer ?? await deployedReadingRenderer(target);
  if (!renderer) return { applied: false, reason: "the deployed renderer is not known (the manifest names none and the instance's build names none)" };
  const names = await fs.readdir(path.join(task, "presentations")).catch(() => []);
  const stale = (carried.readingVersions.stages ?? []).filter(stage => stage.renderer !== renderer || stage.currentStatus !== "available");
  const stages = [];
  for (const stage of stale) {
    const directory = names.find(name => /^\d+-/.test(name) && name.replace(/^\d+-/, "") === stage.stageId) ?? null;
    const status = directory ? await readOptionalJson(path.join(task, "presentations", directory, "status.json")).catch(() => null) : null;
    const current = (status?.attempts ?? []).find(item => item?.attemptId === status?.current?.attemptId) ?? null;
    stages.push({ stageId: stage.stageId, carriedRenderer: stage.renderer, currentAttempt: current?.attemptId ?? null, renderer: current?.renderer ?? null, status: current?.status ?? null,
      regenerated: current?.renderer === renderer && current?.status === "available" });
  }
  return { applied: true, deployedRenderer: renderer, stale: stages, passed: stages.every(item => item.regenerated) };
}

/**
 * M11a part B (M10b F10): each carried delivery file the carry found without a checksum baseline (the manifest's deliveryBaselines,
 * expected null) now has one in the task's run/edits.jsonl, recorded by the engine's first check in this instance, and it is the
 * carried sha256: the file did not change between the carry and that check. applied false for a manifest made before M11a part B.
 */
async function carriedBaselinesNow(task, carried) {
  if (!carried.deliveryBaselines) return { applied: false, reason: "the carry manifest records no delivery baselines (made before M11a part B)" };
  const lacking = (carried.deliveryBaselines.files ?? []).filter(item => item.expected === null);
  const firsts = new Map();
  for (const line of (await fs.readFile(path.join(task, "run", "edits.jsonl"), "utf8").catch(() => "")).split("\n")) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (typeof record?.path === "string" && !firsts.has(record.path)) firsts.set(record.path, { kind: record.kind ?? null, sha256: record.sha256 ?? null, at: record.at ?? null });
  }
  const files = lacking.map(item => { const now = firsts.get(item.path) ?? null; return { path: item.path, stageId: item.stageId, carriedSha256: item.carriedSha256, engineRecord: now,
    agrees: now !== null && now.sha256 === item.carriedSha256 }; });
  return { applied: true, files, passed: files.every(item => item.agrees) };
}

/** A commit object of the working tree through a temporary index: objects are written, refs and the index are not. */
async function worktreeCommit(options) {
  const excludes = [...new Set([...DEFAULT_EXCLUDES, ...options.exclude])];
  const gitDir = path.resolve(REPOSITORY, git(["rev-parse", "--git-dir"]));
  const indexFile = path.join(gitDir, "index");
  const before = { head: git(["rev-parse", "HEAD"]), branch: git(["rev-parse", "refs/heads/lightweight-flow"]), index: sha256(await fs.readFile(indexFile)), refs: git(["for-each-ref", "--format=%(refname) %(objectname)"]) };
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lightweight-blind-index-"));
  try {
    // A neutral identity for an object nothing refers to (the machine has no git identity configured).
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, "index"), GIT_AUTHOR_NAME: "M8 blind dry run", GIT_AUTHOR_EMAIL: "m8-dry-run@localhost.invalid",
      GIT_COMMITTER_NAME: "M8 blind dry run", GIT_COMMITTER_EMAIL: "m8-dry-run@localhost.invalid" };
    git(["read-tree", "HEAD"], { env });
    git(["add", "-A", "--", ".", ...excludes.map(item => `:(exclude)${item}`)], { env });
    const tree = git(["write-tree"], { env });
    const commit = git(["commit-tree", tree, "-p", before.head, "-m", "Temporary commit object of the working tree (blind-run dry run; not referenced)"], { env });
    const after = { head: git(["rev-parse", "HEAD"]), branch: git(["rev-parse", "refs/heads/lightweight-flow"]), index: sha256(await fs.readFile(indexFile)), refs: git(["for-each-ref", "--format=%(refname) %(objectname)"]) };
    ensure(JSON.stringify(before) === JSON.stringify(after), "GIT_CHANGED", "Refs or the index changed while making the temporary commit object.");
    const changed = git(["diff", "--name-status", before.head, commit]).split("\n").filter(Boolean);
    return { commit, tree, parent: before.head, excluded: excludes, refsAndIndexUnchanged: true, changedFromHead: changed };
  } finally { await fs.rm(scratch, { recursive: true, force: true }); }
}

/** The directories and files the harness makes directly in a run directory (init, deployment records, recovery, the lock, audit-final). */
const RUN_DIRECTORY_DIRECTORIES = Object.freeze(["chain", "heads", "packets", "state", "coordinators", "deployment", "interrupted"]);
const RUN_DIRECTORY_FILE = /^(?:run\.json|lock|audit-final-[0-9TZ-]+\.json)$/;
/** A hidden staging file of one of those files (common.mjs writeExclusive: ".<name>.<uuid>.partial"). */
const RUN_DIRECTORY_STAGING = /^\.(?:run\.json|lock|audit-final-[0-9TZ-]+\.json)\.[0-9a-f-]{36}\.partial$/;

/**
 * Every entry below root, without following a link and without swallowing an error (a directory that cannot be read throws):
 * the links (junctions and symbolic links), and the files named run.json and directories named .lightweight-instance below root's
 * own entries (another run or instance inside it).
 */
async function walkWithoutLinks(root) {
  const links = [], nestedRuns = [], nestedInstances = [];
  const walk = async (directory, depth) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) links.push(full);
      else if (entry.isDirectory()) {
        if (entry.name === RECORDS) nestedInstances.push(full);
        await walk(full, depth + 1);
      } else if (depth > 0 && entry.name === "run.json") nestedRuns.push(full);
    }
  };
  await walk(root, 0);
  return { links, nestedRuns, nestedInstances };
}

/**
 * Whether cleanup-dry-run removes the dry run's blind run (M10b preparation review, fix batch 4). It is removed only when it is
 * the run prepare made and nothing else: inside <repo>/output/ and outside the instance (which does not lie in it); a real directory
 * whose entries are all ones the harness makes in a run directory (RUN_DIRECTORY_*); its run.json byte for byte the run.json of the
 * prepare record (run.config, which initRun wrote); and no link, no other run.json and no .lightweight-instance/ anywhere below it.
 * Anything else, or a directory below it that cannot be read, is UNSAFE_CLEANUP before anything is copied, unlinked or removed:
 * before, any directory named as the blind run inside <repo>/output/ was removed whole, and the only guard was a walk for links
 * whose errors were swallowed (a parent directory given as --blind-run, holding earlier instances and runs, would go with it).
 * A blind run inside the instance goes with the instance (withInstance); one outside <repo>/output/ or already gone is left alone (left: why).
 */
async function dryRunBlindRun(prepared, target, output) {
  if (typeof prepared.blindRun !== "string" || !prepared.blindRun) return { remove: false, left: "the prepare record names no blind run" };
  const dir = path.resolve(prepared.blindRun);
  if (within(target, dir)) return { remove: false, withInstance: true, dir };
  const unsafe = (what, details) => { throw new BlindError("UNSAFE_CLEANUP", `The dry run's blind run ${dir} ${what}; nothing was copied, unlinked or removed. `
    + "Look at what it holds and remove the dry run's own directories by hand.", details); };
  if (within(dir, target)) unsafe("contains the instance");
  if (!within(output, dir, { allowRoot: false })) return { remove: false, dir, left: "it lies outside <repo>/output/ and is left in place" };
  let info;
  try { info = await fs.lstat(dir); } catch (error) {
    if (error.code === "ENOENT") return { remove: false, dir, left: "it does not exist" };
    unsafe(`cannot be read (${error.code ?? error.message})`);
  }
  if (info.isSymbolicLink() || !info.isDirectory()) unsafe("is not a real directory (a link, a junction or a file)");
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (error) { unsafe(`cannot be read (${error.code ?? error.message})`); }
  const foreign = entries.filter(entry => !(entry.isDirectory() && !entry.isSymbolicLink() && RUN_DIRECTORY_DIRECTORIES.includes(entry.name))
    && !(entry.isFile() && (RUN_DIRECTORY_FILE.test(entry.name) || RUN_DIRECTORY_STAGING.test(entry.name)))).map(entry => entry.name).sort();
  if (foreign.length) unsafe(`holds ${foreign.length} entr${foreign.length === 1 ? "y" : "ies"} that a blind run does not have (${foreign.slice(0, 20).join(", ")}): `
    + "it may be or hold other evidence (an instance, an earlier run)", { foreign });
  const config = prepared.run?.config;
  const runBytes = await fs.readFile(path.join(dir, "run.json")).catch(error => unsafe(`has no run.json that can be read (${error.code ?? error.message})`));
  if (!config || typeof config !== "object" || sha256(runBytes) !== sha256(jsonBytes(config)))
    unsafe("has a run.json other than the one this dry run's prepare wrote (the prepare record's run.config)");
  let facts;
  try { facts = await walkWithoutLinks(dir); } catch (error) { unsafe(`cannot be walked (${error.code ?? error.message}${error.path ? ` at ${error.path}` : ""}); what lies below cannot be told`); }
  if (facts.links.length) unsafe(`holds link(s) ${facts.links.slice(0, 20).join(", ")}`, { links: facts.links });
  if (facts.nestedRuns.length || facts.nestedInstances.length)
    unsafe(`holds another run or instance (${[...facts.nestedRuns, ...facts.nestedInstances].slice(0, 20).join(", ")})`, { runs: facts.nestedRuns, instances: facts.nestedInstances });
  return { remove: true, dir };
}

/**
 * Removes a dry-run instance: the blind run checked first (dryRunBlindRun), records copied out, junctions unlinked, no link left
 * (a walk that fails refuses), then the tree, the blind run when it is the dry run's own, and an empty packets root. repository is
 * for tests (a directory with its own output/); the command uses this checkout.
 */
export async function cleanupDryRun(options, { repository = REPOSITORY } = {}) {
  const target = path.resolve(options.target);
  const output = path.join(path.resolve(repository), "output");
  const prepared = await readJson(path.join(target, RECORDS, "blind-prepare-record.json"));
  ensure(prepared.dryRun === true && samePath(prepared.target, target), "NOT_DRY_RUN", "Only a dry-run instance prepared by this script is removed.");
  ensure(within(output, target, { allowRoot: false }), "INVALID_OPTION", "The dry run lies outside <repo>/output/.");
  const deployRecord = await readJson(path.join(target, RECORDS, "deploy-record.json"));
  const blind = await dryRunBlindRun(prepared, target, output);
  const evidence = options.evidence ? path.resolve(options.evidence) : null;
  ensure(!evidence || (!within(target, evidence) && !(blind.remove && within(blind.dir, evidence))), "INVALID_OPTION",
    `--evidence ${evidence} lies inside what is removed (the instance or its blind run); give a directory outside both. Nothing was copied or removed.`);
  const copied = [];
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    const extraLogs = (await fs.readdir(path.join(target, RECORDS)).catch(() => [])).filter(name => /^prepare-deploy-.+\.log$/.test(name)).sort();
    for (const name of ["deploy-record.json", "blind-prepare-record.json", "models.override.json", "blind-services.json", "local-runtime.override.diff", "prepare-deploy.log", "build.log", "release-check-build.log",
      "carry-manifest.json", PREPARE_STARTED, ...extraLogs]) {
      const source = path.join(target, RECORDS, name);
      if (!await exists(source)) continue;
      await fs.copyFile(source, path.join(evidence, name), fs.constants.COPYFILE_EXCL);
      copied.push(name);
    }
    const run = path.join(prepared.blindRun, "run.json");
    if (await exists(run)) { await fs.copyFile(run, path.join(evidence, "blind-run.json"), fs.constants.COPYFILE_EXCL); copied.push("blind-run.json"); }
  }
  const unlinked = await unlinkExportJunctions(target, deployRecord.junctions);
  // No link may be left in what is removed; a directory that cannot be read refuses (before, an error in the blind run's walk was
  // swallowed and the walk counted as clean). The blind run is walked again: it may have changed since it was checked.
  const walkOrRefuse = async (root, what) => {
    try { return await walkWithoutLinks(root); }
    catch (error) {
      throw new BlindError("UNSAFE_CLEANUP", `${what} ${root} cannot be walked (${error.code ?? error.message}${error.path ? ` at ${error.path}` : ""}); `
        + `nothing else was removed${unlinked.length ? ` (the junctions ${unlinked.join(", ")} were unlinked)` : ""}.`);
    }
  };
  const links = [...(await walkOrRefuse(target, "The instance")).links];
  if (blind.remove) {
    const again = await walkOrRefuse(blind.dir, "The blind run");
    links.push(...again.links);
    ensure(again.nestedRuns.length === 0 && again.nestedInstances.length === 0, "UNSAFE_CLEANUP",
      `The blind run ${blind.dir} now holds another run or instance (${[...again.nestedRuns, ...again.nestedInstances].join(", ")}); nothing else was removed.`);
  }
  ensure(links.length === 0, "UNSAFE_CLEANUP", `Links remain; nothing else was removed: ${links.join(", ")}`);
  await fs.rm(target, { recursive: true, force: true });
  if (blind.remove) await fs.rm(blind.dir, { recursive: true, force: true });
  // A separate packets root of a dry run holds nothing (no request was taken in); only an empty one is removed.
  let packetsRootRemoved = null;
  if (prepared.packetsRoot && (await fs.readdir(prepared.packetsRoot).catch(() => null))?.length === 0) { await fs.rmdir(prepared.packetsRoot); packetsRootRemoved = prepared.packetsRoot; }
  return { removed: target, blindRunRemoved: blind.remove || blind.withInstance ? blind.dir : null, ...(blind.left ? { blindRunLeft: blind.left } : {}), packetsRootRemoved, junctionsUnlinked: unlinked,
    evidenceCopied: copied, dependenciesIntact: await exists(path.join(repository, "node_modules")) && await exists(path.join(repository, "server", "node_modules")) };
}

/** The entries initRun makes in a run directory (run.json, and these directories empty). */
const INIT_ENTRIES = Object.freeze(["run.json", "chain", "heads", "packets", "state", "coordinators"]);

/**
 * Unlinks the export's junctions (deploy-record.json junctions) without following them: each must be a link, is gone afterwards, and
 * the dependency directory it led to is still there. Returns the links unlinked.
 */
async function unlinkExportJunctions(target, junctions) {
  const unlinked = [];
  for (const junction of junctions) {
    const link = path.join(target, ...junction.link.split("/"));
    const info = await fs.lstat(link);
    ensure(info.isSymbolicLink(), "UNSAFE_CLEANUP", `${link} is not a link; refusing to remove anything.`);
    try { await fs.unlink(link); } catch (error) { if (error.code === "EPERM" || error.code === "EISDIR") await fs.rmdir(link); else throw error; }
    ensure(!await exists(link), "UNSAFE_CLEANUP", `${link} is still there.`);
    ensure(await exists(path.join(junction.target, ".package-lock.json")) || await exists(junction.target), "UNSAFE_CLEANUP", `The dependency directory ${junction.target} is gone.`);
    unlinked.push(junction.link);
  }
  return unlinked;
}

/** A carry staging directory prepare made beside the target: <target>.carry-staging-<uuid> (prepareInstance, step 0). */
const STAGING_SUFFIX = /\.carry-staging-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isStagingNameOf = (target, name) => STAGING_SUFFIX.test(name) && comparableName(name.replace(STAGING_SUFFIX, "")) === comparableName(path.basename(target));
const comparableName = name => (process.platform === "win32" ? name.toLowerCase() : name);

/**
 * What abandon-prepare does with the blind run a failed prepare names: removes it only when it is exactly what this prepare's
 * initRun made (run.json whose tasksRoot is the target's, and initRun's five directories, all empty; the directory itself only
 * when it did not exist before prepare), leaves it alone when it does not exist or held nothing prepare made, and otherwise leaves
 * it and says why.
 */
async function abandonedBlindRun(marker, target) {
  if (typeof marker.blindRun !== "string" || !marker.blindRun) return { dir: null, action: "none", left: "the record names no blind run" };
  const dir = path.resolve(marker.blindRun);
  if (within(target, dir)) return { dir, action: "none", left: "it lies inside the target (removed with it)" };
  let info;
  try { info = await fs.lstat(dir); } catch (error) { return { dir, action: "none", left: error.code === "ENOENT" ? "it does not exist (prepare stopped before making it)" : `it cannot be read (${error.code ?? error.message})` }; }
  if (!info.isDirectory() || info.isSymbolicLink()) return { dir, action: "none", left: "it is not a real directory" };
  const entries = await fs.readdir(dir).catch(() => null);
  if (!entries) return { dir, action: "none", left: "it cannot be read" };
  if (entries.length === 0) return marker.blindRunExisted === true ? { dir, action: "none", left: "it is empty, as it was before prepare" } : { dir, action: "rmdir" };
  const foreign = entries.filter(name => !INIT_ENTRIES.includes(name));
  const full = [];
  for (const name of entries.filter(item => item !== "run.json")) if ((await fs.readdir(path.join(dir, name)).catch(() => [null])).length) full.push(name);
  const config = entries.includes("run.json") ? await readOptionalJson(path.join(dir, "run.json")).catch(() => null) : null;
  let ours = false;
  try { ours = typeof config?.tasksRoot === "string" && samePath(instanceForTasksRoot(config.tasksRoot).target, target); } catch { /* not this prepare's layout */ }
  if (foreign.length || full.length || !ours)
    return { dir, action: "none", left: `it holds what this prepare's init did not make (${[...foreign, ...full.map(name => `${name}/ not empty`), ...(ours ? [] : ["a run.json that is not this target's"])].join(", ")}); look at it and remove it by hand if it is not evidence` };
  return { dir, action: "init", entries };
}

/**
 * abandon-prepare (M10b preparation review, fix batch 5): removes a target that prepare exported and did not complete. Before, such a
 * target had no command that removed it (cleanup-dry-run and reinit-blind-run need the prepare record), and deleting it by hand needs
 * its two junctions into this checkout's dependencies unlinked first. Refused (NOT_ABANDONABLE, INVALID_OPTION or UNSAFE_CLEANUP;
 * nothing copied, unlinked or removed) unless the target lies in <repo>/output/, has prepare-started.json naming it and no
 * blind-prepare-record.json, its deploy-record.json lists the junctions, every link below it is one of them, and --evidence lies
 * outside what is removed. Then: the records are copied to --evidence (when given), the junctions unlinked (the dependency
 * directories stay), the target walked again (no link left) and removed; the carry staging directory the record names is removed when
 * it is still there (a real directory named <target>.carry-staging-<uuid>, beside the target, without links); the blind run is
 * removed only when it holds exactly what this prepare's initRun made (abandonedBlindRun), and an empty packets root the record names
 * is removed. repository is for tests (a directory with its own output/); the command uses this checkout.
 */
export async function abandonPrepare(options, { repository = REPOSITORY } = {}) {
  ensure(options.target, "INVALID_OPTION", "--target is required.");
  const target = path.resolve(options.target);
  const output = path.join(path.resolve(repository), "output");
  ensure(within(output, target, { allowRoot: false }), "INVALID_OPTION", `The target ${target} lies outside <repo>/output/; nothing was copied, unlinked or removed.`);
  const records = path.join(target, RECORDS);
  const refuse = (what, details) => { throw new BlindError("NOT_ABANDONABLE", `${what} Only a target that prepare exported and did not complete (${PREPARE_STARTED} naming it, no `
    + "blind-prepare-record.json) is abandoned; nothing was copied, unlinked or removed.", details); };
  if (await exists(path.join(records, "blind-prepare-record.json")))
    refuse(`${target} has a prepare record: prepare completed there (a dry run is removed with cleanup-dry-run; a prepared instance is never removed by this script).`);
  let marker;
  try { marker = await readJson(path.join(records, PREPARE_STARTED)); }
  catch (error) { refuse(`${path.join(records, PREPARE_STARTED)} cannot be read (${error.code ?? error.message}).`); }
  if (marker?.schemaVersion !== PREPARE_STARTED_SCHEMA || typeof marker.target !== "string" || !samePath(marker.target, target))
    refuse(`${path.join(records, PREPARE_STARTED)} is not the record prepare writes for this target.`);
  let deployRecord;
  try { deployRecord = await readJson(path.join(records, "deploy-record.json")); }
  catch (error) { refuse(`${path.join(records, "deploy-record.json")} cannot be read (${error.code ?? error.message}).`); }
  if (!Array.isArray(deployRecord?.junctions) || !deployRecord.junctions.every(item => typeof item?.link === "string" && typeof item?.target === "string"))
    refuse(`${path.join(records, "deploy-record.json")} does not list the export's junctions.`);
  const unsafe = (what, details) => { throw new BlindError("UNSAFE_CLEANUP", `${what}; nothing was copied, unlinked or removed.`, details); };
  // Everything is checked before anything is copied, unlinked or removed.
  const junctionLinks = deployRecord.junctions.map(item => path.join(target, ...item.link.split("/")));
  for (const link of junctionLinks) {
    const info = await fs.lstat(link).catch(error => (error.code === "ENOENT" ? null : unsafe(`${link} cannot be read (${error.code ?? error.message})`)));
    if (info && !info.isSymbolicLink()) unsafe(`${link}, a junction of the export, is not a link`);
  }
  let facts;
  try { facts = await walkWithoutLinks(target); }
  catch (error) { unsafe(`The target ${target} cannot be walked (${error.code ?? error.message}${error.path ? ` at ${error.path}` : ""}); what lies below cannot be told`); }
  const foreignLinks = facts.links.filter(link => !junctionLinks.some(item => samePath(item, link)));
  if (foreignLinks.length) unsafe(`The target ${target} holds link(s) the export did not make (${foreignLinks.slice(0, 20).join(", ")})`, { links: foreignLinks });
  let staging = null;
  if (typeof marker.carry?.staging === "string") {
    const candidate = path.resolve(marker.carry.staging);
    if (!samePath(path.dirname(candidate), path.dirname(target)) || !isStagingNameOf(target, path.basename(candidate)))
      unsafe(`The record names a staging directory ${candidate} that is not a carry staging directory beside the target`);
    const info = await fs.lstat(candidate).catch(error => (error.code === "ENOENT" ? null : unsafe(`The staging directory ${candidate} cannot be read (${error.code ?? error.message})`)));
    if (info) {
      if (!info.isDirectory() || info.isSymbolicLink()) unsafe(`The staging directory ${candidate} is not a real directory`);
      let stagingFacts;
      try { stagingFacts = await walkWithoutLinks(candidate); } catch (error) { unsafe(`The staging directory ${candidate} cannot be walked (${error.code ?? error.message})`); }
      if (stagingFacts.links.length) unsafe(`The staging directory ${candidate} holds link(s) (${stagingFacts.links.slice(0, 20).join(", ")})`);
      staging = candidate;
    }
  }
  const blind = await abandonedBlindRun(marker, target);
  const packetsRoot = typeof marker.packetsRoot === "string" && marker.packetsRoot ? path.resolve(marker.packetsRoot) : null;
  const evidence = options.evidence ? path.resolve(options.evidence) : null;
  if (evidence && (within(target, evidence) || (staging && within(staging, evidence)) || (blind.action !== "none" && within(blind.dir, evidence))))
    throw new BlindError("INVALID_OPTION", `--evidence ${evidence} lies inside what is removed (the target, its staging directory or its blind run); give a directory outside them. Nothing was copied, unlinked or removed.`);

  const copied = [];
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    for (const entry of (await fs.readdir(records, { withFileTypes: true })).filter(item => item.isFile()).sort((a, b) => a.name.localeCompare(b.name))) {
      await fs.copyFile(path.join(records, entry.name), path.join(evidence, entry.name), fs.constants.COPYFILE_EXCL);
      copied.push(entry.name);
    }
  }
  const unlinked = await unlinkExportJunctions(target, deployRecord.junctions.filter((item, index) => facts.links.some(link => samePath(link, junctionLinks[index]))));
  let again;
  try { again = await walkWithoutLinks(target); }
  catch (error) {
    throw new BlindError("UNSAFE_CLEANUP", `The target ${target} cannot be walked (${error.code ?? error.message}); nothing else was removed (the junctions ${unlinked.join(", ") || "(none)"} were unlinked).`);
  }
  ensure(again.links.length === 0, "UNSAFE_CLEANUP", `Links remain in ${target}; nothing else was removed (the junctions ${unlinked.join(", ") || "(none)"} were unlinked): ${again.links.join(", ")}`);
  await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  if (staging) await fs.rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  let blindRunRemoved = null;
  if (blind.action === "init") {
    for (const name of blind.entries) {
      if (name === "run.json") await fs.unlink(path.join(blind.dir, name));
      else await fs.rmdir(path.join(blind.dir, name));
    }
    blindRunRemoved = marker.blindRunExisted === true ? "emptied (it existed, empty, before prepare)" : "removed";
    if (marker.blindRunExisted !== true) await fs.rmdir(blind.dir);
  } else if (blind.action === "rmdir") { await fs.rmdir(blind.dir); blindRunRemoved = "removed"; }
  let packetsRootRemoved = null;
  if (packetsRoot && !within(target, packetsRoot) && (await fs.readdir(packetsRoot).catch(() => null))?.length === 0) { await fs.rmdir(packetsRoot); packetsRootRemoved = packetsRoot; }
  return { abandoned: target, junctionsUnlinked: unlinked, evidenceCopied: copied, stagingRemoved: staging, blindRun: blind.dir, blindRunRemoved,
    ...(blind.left ? { blindRunLeft: blind.left } : {}), packetsRootRemoved, targetGone: !await exists(target),
    dependenciesIntact: (await Promise.all(deployRecord.junctions.map(item => exists(item.target).catch(() => false)))).every(Boolean),
    next: "prepare can be run again with the same options (the target, the blind run and the packets root are new or empty again unless named above as left)." };
}

/**
 * Undoes a reinit-blind-run that failed after the old run was moved aside (M8.1 review, finding [12]): removes what init left at the
 * run path (only run.json and its empty directories; anything else stops the restore and nothing there is removed), makes the
 * removed packets root again (empty; oldPackets null: it was not removed), and moves the old run back. Returns { restored: true } or
 * throws (the caller names what is left to do by hand). Exported for the tests.
 */
export async function restoreBlindRun({ blindRun, supersededDir, oldPackets }) {
  const left = await fs.readdir(blindRun).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (left) {
    ensure(left.every(name => INIT_ENTRIES.includes(name)), "REINIT_FAILED", `${blindRun} holds ${left.filter(name => !INIT_ENTRIES.includes(name)).join(", ")}, which init does not make; nothing there was removed.`);
    for (const name of left.filter(item => item !== "run.json")) ensure((await fs.readdir(path.join(blindRun, name))).length === 0, "REINIT_FAILED", `${path.join(blindRun, name)} is not empty; nothing there was removed.`);
    if (left.includes("run.json")) await fs.unlink(path.join(blindRun, "run.json"));
    for (const name of left.filter(item => item !== "run.json")) await fs.rmdir(path.join(blindRun, name));
    await fs.rmdir(blindRun);
  }
  if (oldPackets && !await exists(oldPackets)) await fs.mkdir(oldPackets, { recursive: true });
  await fs.rename(supersededDir, blindRun);
  return { restored: true };
}

/**
 * reinit-blind-run: a new blind run in place of one that has not begun, for the same prepared instance, which is only read.
 * Refused (REINIT_REFUSED) unless the blind run's chain is valid and empty (no epoch, intake, claim or operator input), its
 * state/ and coordinators/ are empty, no command holds its lock, and its packets root is empty: a run that has begun keeps its
 * evidence and is never re-initialized (make a new instance instead). The old directory is moved aside whole (a rename in the
 * same parent directory; its deployment records go with it and no longer count), the empty old packets root is removed and
 * made again by init unless a new one is named (checked like prepare's: new, outside the repository and the instance), and the
 * new run takes the old run's settings with this harness (harnessVersion, createdAt now). The instance's own record keeps
 * naming the same blind run path; its packetsRoot field is then stale only when a new packets root was named (run.json is what
 * the harness reads). Nothing is dispatched: the new run's claim refuses until its own four deployment checks have passed.
 * M8.1 review, finding [12]: before anything is moved, the new run's settings go through init's own checks (run.mjs
 * checkRunOptions), so a setting that no longer passes (a canary record or an instruction version that is gone, a transcript root
 * that became a session directory) refuses the command (REINIT_REFUSED) with nothing changed. When the move, the removal of the old
 * packets root or init still fails afterwards (REINIT_FAILED: a failed write, or a change between the check and init),
 * restoreBlindRun undoes it: the old run is back at its path and its packets root is there again (empty), as before the command;
 * when that fails too, the error names what is left to do by hand.
 */
export async function reinitBlindRun(options) {
  ensure(options.target, "INVALID_OPTION", "--target is required.");
  ensure(typeof options.reason === "string" && options.reason.trim(), "INVALID_OPTION", "--reason is required.");
  const target = path.resolve(options.target);
  const preparedFile = path.join(target, RECORDS, "blind-prepare-record.json");
  const preparedBytes = await fs.readFile(preparedFile);
  const prepared = JSON.parse(preparedBytes.toString("utf8").replace(/^\uFEFF/, ""));
  ensure(prepared.dryRun !== true && samePath(prepared.target, target) && typeof prepared.blindRun === "string", "REINIT_REFUSED",
    `${preparedFile} does not describe a prepared (not dry-run) instance at ${target} with a blind run.`);
  const blindRun = path.resolve(prepared.blindRun);
  ensure(!within(target, blindRun), "REINIT_REFUSED", "The blind run lies inside the instance; nothing was changed.");
  const old = await loadRun(blindRun);
  const refuse = what => { throw new BlindError("REINIT_REFUSED", `The blind run ${blindRun} ${what}: a run that has begun keeps its evidence and is never re-initialized. Nothing was changed.`); };
  if (old.chain.length) refuse(`has ${old.chain.length} chain record(s)`);
  for (const name of ["state", "coordinators"]) if ((await fs.readdir(path.join(blindRun, name)).catch(() => [])).length) refuse(`has entries in ${name}/`);
  if (await exists(path.join(blindRun, "lock"))) refuse("is locked by a command (lock)");
  const c = old.config;
  ensure(typeof c.packetsRoot === "string" && c.packetsRoot, "REINIT_REFUSED", "The blind run has no separate packets root; only a prepared run-01-like blind run is re-initialized.");
  const oldPackets = path.resolve(c.packetsRoot);
  const oldEntries = await fs.readdir(oldPackets).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (oldEntries?.length) refuse(`has a packets root ${oldPackets} that holds ${oldEntries.length} entr${oldEntries.length === 1 ? "y" : "ies"}`);
  const packetsRoot = options["packets-root"] ? path.resolve(options["packets-root"]) : oldPackets;
  const reused = samePath(packetsRoot, oldPackets);
  if (!reused) await checkBlindLocations({ target, blindRun, packetsRoot, dryRun: false });
  const supersededDir = `${blindRun}.superseded-${nowIso().replace(/[:.]/g, "-")}`;
  ensure(!await exists(supersededDir), "REINIT_REFUSED", `${supersededDir} exists; run the command again.`);
  const deploymentRecords = (await fs.readdir(path.join(blindRun, "deployment")).catch(() => [])).sort();
  const initOptions = { relayRuntime: c.relayRuntime, relayOrigin: c.relayOrigin, relayModel: c.relayModel, tasksRoot: c.tasksRoot, transcriptRoots: c.transcriptRoots,
    rotation: c.rotation, canaryRecord: c.canaryRecord, packetsRoot, requireDeploymentChecks: c.deploymentChecksRequired === true, authorModel: c.authorModel,
    allowWorkflowDispatch: c.allowWorkflowDispatch === true, redispatchGraceMs: c.redispatchGraceMs, instructionVersion: c.instruction?.version,
    relayFinishReasonSidecar: c.relayFinishReasonSidecar === true, programToolSelftest: c.programToolSelftest === true, ...(c.carriedCalls ? { carriedCalls: c.carriedCalls } : {}),
    // M11b attempt 3: the stop gates are kept (a run made before them has none).
    ...(c.stopGates ? { stopGates: c.stopGates } : {}),
    // M287 part A (owner decision H4): the misjudgement hold is kept, and a pinned run is pinned again, to the harness that makes the new run
    // (a run made before them has neither).
    ...(c.misjudgementHold ? { misjudgementHold: c.misjudgementHold } : {}), ...(c.harnessPin ? { pinHarness: true } : {}),
    ...(c.authorChannel === CODEX_CHANNEL ? { authorChannel: CODEX_CHANNEL, codexProfile: c.codexProfile, ...(c.codexStageBinding ? { codexStageBinding: c.codexStageBinding } : {}) } : {}) };
  // init's own checks of the settings, before anything is changed (M8.1 review, finding [12]; the old packets root is still there).
  try { await checkRunOptions(blindRun, initOptions, { packetsRootMayExist: reused }); }
  catch (error) {
    throw new BlindError("REINIT_REFUSED", `The blind run's settings no longer pass init's checks (${error.code ?? "ERROR"}: ${error.message}). Nothing was changed; `
      + "put back what is named (for example the canary record) and run the command again, or prepare a new instance.", { cause: error.code ?? null });
  }
  try { await fs.rename(blindRun, supersededDir); }
  catch (error) {
    throw new BlindError("REINIT_FAILED", `Moving ${blindRun} aside failed (${error.code ?? "ERROR"}: ${error.message}; on Windows a file or directory in it may be open). `
      + "Nothing was changed; close what holds it and run the command again.", { cause: error.code ?? null });
  }
  // The old packets root is empty (checked above); init makes the packets root again and refuses one that exists. When a step after
  // the move fails (a failed write, or a change after the check above), what init made is removed, the packets root is made again and
  // the old run is moved back (M8.1 review, finding [12]): the state before the command, not half of it.
  let removedPackets = false, config;
  try {
    if (reused && oldEntries) { await fs.rmdir(oldPackets); removedPackets = true; }
    config = await initRun(blindRun, initOptions);
  } catch (error) {
    const restored = await restoreBlindRun({ blindRun, supersededDir, oldPackets: removedPackets ? oldPackets : null }).catch(problem => ({ restored: false, problem: problem.message }));
    throw new BlindError("REINIT_FAILED", `${removedPackets ? "Making the new blind run" : "Removing the old packets root or making the new blind run"} failed `
      + `(${error.code ?? "ERROR"}: ${error.message}). `
      + (restored.restored ? `The old run was moved back to ${blindRun}${removedPackets ? ` and its empty packets root ${oldPackets} made again` : ""}: nothing is changed; `
        + "remove the cause and run the command again."
        : `Restoring failed (${restored.problem}): the old run is at ${supersededDir}${removedPackets ? `, and its packets root ${oldPackets} was removed` : ""}. By hand: `
          + `remove what init left at ${blindRun}, if anything (only run.json and the empty directories chain, heads, packets, state, coordinators), `
          + `${removedPackets ? `make ${oldPackets} again (empty), ` : ""}and rename ${supersededDir} back to ${blindRun}.`), { cause: error.code ?? null, restored });
  }
  const record = { schemaVersion: "lightweight-blind-reinit-v1", reinitializedAt: nowIso(), reason: options.reason.trim(), target,
    instancePrepareRecord: { file: preparedFile, sha256: sha256(preparedBytes), untouched: true }, blindRun,
    previous: { movedTo: supersededDir, runSha256: old.runSha256, harnessVersion: c.harnessVersion ?? null, createdAt: c.createdAt ?? null, deploymentRecords },
    harnessVersion: { previous: c.harnessVersion ?? null, now: config.harnessVersion, changed: (c.harnessVersion ?? null) !== HARNESS_VERSION },
    packetsRoot: { previous: oldPackets, now: packetsRoot, reused, instanceRecordStale: !reused },
    next: ["Redo every M9 step 0 check for the new run (blind-procedure.md section 8): verify-probes with 3 probes rerun after its createdAt, verify-author-selftest with a self-test made after it, "
      + "and prepare-run.mjs verify-instance and verify-first-call; claim refuses until all four of the new run's records have passed."] };
  await writeJsonExclusive(path.join(blindRun, "reinitialized.json"), record);
  return record;
}

/** The latest record of a verification kind in the blind run's deployment/ (as claim reads it), or null. */
async function latestVerification(prepared, kind) {
  const directory = path.join(prepared.blindRun, "deployment");
  const pattern = new RegExp(`^verify-${kind}-.+\\.json$`);
  const name = (await fs.readdir(directory).catch(() => [])).filter(item => pattern.test(item)).sort().at(-1);
  if (!name) return null;
  const value = await readOptionalJson(path.join(directory, name)).catch(() => null);
  return { file: path.join(directory, name), passed: value?.passed === true, verifiedAt: value?.verifiedAt ?? null };
}

const readPrepared = async target => {
  const file = path.join(target, RECORDS, "blind-prepare-record.json");
  const prepared = preparedAtTarget(await readJson(file).catch(error => { throw new BlindError("NOT_PREPARED", `${file} cannot be read (${error.code ?? error.message}); the target was not prepared by this script.`); }), target);
  ensure(samePath(prepared.target ?? "", target) && typeof prepared.blindRun === "string", "NOT_PREPARED", `${file} does not describe a prepared instance at ${target} with its blind run.`);
  if (prepared.run?.config?.authorChannel === CODEX_CHANNEL)
    validateCodexModelSelectionPolicy(prepared.run.config.codexModelSelectionPolicy, { allowHistorical:true });
  return prepared;
};

/** An error as a record holds it: its name (and code) and message, and its cause's code and message (a fetch failure says why only there). */
function errorText(error) {
  const cause = error?.cause && typeof error.cause === "object" ? error.cause : null;
  const causeText = cause ? ` (cause ${[cause.code, cause.message].filter(item => typeof item === "string" && item).join(": ") || cause.name || "unknown"})` : "";
  return `${error?.name ?? "Error"}${typeof error?.code === "string" && error.code ? ` ${error.code}` : ""}: ${error?.message ?? String(error)}${causeText}`;
}

/**
 * The backend on the instance's backend port as it reports itself (GET /api/health, as verify-instance reads it), and whether it is
 * this instance: ready, its projectRoot the target and its release fingerprint the prepare record's. The release header of a write
 * only refuses another fingerprint; an instance of the same content (a dry run of the same tree, started on the same ports) has the
 * same fingerprint and would take the write (M10b preparation review, fix batch 5). Throws BACKEND_UNREACHABLE when there is no
 * answer that can be read.
 */
async function backendIdentity(origin, fetchImpl, prepared, target) {
  let health;
  try {
    const answer = await fetchImpl(`${origin}/api/health`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000) });
    health = JSON.parse(Buffer.from(await answer.arrayBuffer()).toString("utf8"));
  } catch (error) {
    throw new BlindError("BACKEND_UNREACHABLE", `GET ${origin}/api/health gave no answer that can be read (${errorText(error)}): the instance's backend is not running there. Nothing was sent.`);
  }
  const identity = { status: health?.status ?? null, projectRoot: typeof health?.projectRoot === "string" ? health.projectRoot : null, fingerprint: health?.releaseContract?.fingerprint ?? null };
  const expected = { status: "ready", projectRoot: target, fingerprint: prepared.fingerprint?.current ?? null };
  const checks = { ready: identity.status === "ready", projectRoot: identity.projectRoot !== null && samePath(identity.projectRoot, target),
    fingerprint: typeof identity.fingerprint === "string" && identity.fingerprint === expected.fingerprint };
  return { identity, expected, checks, isTarget: Object.values(checks).every(Boolean) };
}

/**
 * declare-limit (M9 decision F3, M10b step 0): declares the input limit of the blind model through the task's run
 * configuration, as the user would (PUT run-config; the engine then records it in app-data/lightweight/model-limits.json,
 * model-limits-history.jsonl and the task's activity), after verify-instance has passed for this blind run (its latest record)
 * and the backend on the port shows itself to be this instance (backendIdentity; else BACKEND_NOT_TARGET or BACKEND_UNREACHABLE and
 * nothing is sent: the latest verify-instance record may be older than the services now running). The result reads the files back
 * and asks the backend (GET model-limits); it is written to <blind run>/deployment/declare-limit-<time>.json, also when the PUT
 * throws (the backend gone, a timeout after the write landed): then response.error holds the error and the check answered200 fails,
 * while the files read back show whether the limit was written (before, such a failure left no record). backendOrigin and fetchImpl
 * are for tests (a fake backend on a port taken from port 0); the command always uses the instance's backend port.
 * M11a review fix, batch 9 (finding idx 21): the PUT is an operator input (kind config) chained in the blind run in the same step, as
 * blind.mjs control chains its calls (run.mjs recordOperatorControl, under the run lock: its intent written before the PUT, the record
 * with the call and its answer after it; the note is --note or a description of the limit); before, the input was to be recorded with
 * a separate operator-input, which nothing checked. The blind run named by the prepare record must be a run (RUN_INVALID, nothing sent).
 */
export async function declareLimit(options, { backendOrigin = null, fetchImpl = globalThis.fetch } = {}) {
  ensure(options.target, "INVALID_OPTION", "--target is required.");
  ensure(TASK_ID.test(options.task ?? ""), "INVALID_OPTION", "--task lw-<uuid> is required.");
  const tokensText = String(options["input-tokens"] ?? "");
  const inputTokens = Number(tokensText);
  ensure(/^[1-9]\d*$/.test(tokensText) && Number.isSafeInteger(inputTokens), "INVALID_OPTION", "--input-tokens must be a positive whole number (for example 800000).");
  ensure(options.note === undefined || (typeof options.note === "string" && options.note.trim()), "INVALID_OPTION", "--note, when given, says what was input and why.");
  const target = path.resolve(options.target);
  const prepared = await readPrepared(target);
  const task = preparedTaskRoot(prepared, options.task); // Root identity is checked only by consumers that actually read task files.
  const ports = preparedBlindPorts(prepared);
  backendOrigin ??= `http://127.0.0.1:${ports.backend}`;
  const modelId = modelOfPrepared(prepared);
  const instance = await latestVerification(prepared, "instance");
  ensure(instance?.passed === true, "INSTANCE_UNVERIFIED", `The limit is declared only after verify-instance has passed for this blind run (its latest record: ${instance?.file ?? "none"}, `
    + `${instance ? (instance.passed ? "passed" : "not passed") : "no record"}). Nothing was sent.`, { instance });
  const lightweight = path.join(target, "app-data", "lightweight");
  ensure((await fs.lstat(task).catch(() => null))?.isDirectory() === true, "TASK_NOT_FOUND",
    `The instance has no task ${options.task}. Nothing was sent.`);
  const origin = loopbackOrigin(backendOrigin);
  const backend = await backendIdentity(origin, fetchImpl, prepared, target);
  ensure(backend.isTarget, "BACKEND_NOT_TARGET", `The backend on ${origin} is not this instance's (${Object.entries(backend.checks).filter(([, ok]) => !ok).map(([name]) => name).join(", ")} `
    + `differ: it reports ${JSON.stringify(backend.identity)}, this instance is ${JSON.stringify(backend.expected)}); start this instance's services (services.ps1) and run verify-instance again. Nothing was sent.`, backend);
  const limitsFile = path.join(lightweight, "model-limits.json"), historyFile = path.join(lightweight, "model-limits-history.jsonl");
  const historyLines = async () => (await fs.readFile(historyFile, "utf8").catch(() => "")).split("\n").filter(line => line.trim());
  const before = { limitsSha256: await fs.readFile(limitsFile).then(sha256, () => null), historyLines: (await historyLines()).length };
  const route = `/api/v4/lightweight/tasks/${options.task}/run-config`;
  const url = `${origin}${route}`;
  const body = { modelLimits: { [modelId]: { inputTokens } } };
  const releaseHeader = prepared.fingerprint?.current ?? "";
  let response = null, answer = null, sendError = null;
  const note = options.note ?? `declare-limit: the input planning declaration of ${modelId} is ${inputTokens} tokens, through task ${options.task}'s run configuration (not a provider hard limit)`;
  const input = await recordOperatorControl(prepared.blindRun, { kind: "config", note, perform: async (_run, { intend }) => {
    const described = { action: "declare-limit", task: options.task, method: "PUT", path: route, body, releaseHeader, backend: { origin, projectRoot: backend.identity.projectRoot } };
    const requestedAt = nowIso();
    await intend({ ...described, requestedAt, engineEventLinesBefore: null });
    try {
      response = await fetchImpl(url, { method: "PUT", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { "Content-Type": "application/json", "X-AutoPhysicist-Release": releaseHeader }, body: JSON.stringify(body) });
      answer = Buffer.from(await response.arrayBuffer());
    } catch (error) { sendError = errorText(error); }
    // A run configuration causes no operator event of the engine (events.ts): nothing to account for.
    return { control: { ...described, requestedAt, respondedAt: nowIso(), status: response?.status ?? null, accepted: sendError === null && response.status >= 200 && response.status < 300,
      ...(sendError !== null ? { error: sendError } : {}), ...(answer ? { answer: { bytes: answer.length, sha256: sha256(answer) } } : {}), operatorEvents: [] } };
  } });
  let rejection = null;
  if (response && !response.ok && answer) { try { rejection = JSON.parse(answer.toString("utf8")); } catch { rejection = answer.toString("utf8").slice(0, 2000); } }
  const limitsBytes = await fs.readFile(limitsFile).catch(() => null);
  let limits;
  try { limits = limitsBytes ? JSON.parse(limitsBytes.toString("utf8")) : null; } catch { limits = null; }
  const history = (await historyLines()).map(line => { try { return JSON.parse(line); } catch { return null; } });
  const last = history.at(-1) ?? null;
  const served = await fetchImpl(`${origin}/api/v4/lightweight/model-limits`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000) })
    .then(async item => (item.ok ? item.json() : null)).catch(() => null);
  const checks = {
    instanceVerified: true, backendIsTarget: true, answered200: sendError === null && response?.status === 200,
    limitsFile: limits?.schemaVersion === 1 && limits?.models?.[modelId]?.inputTokens === inputTokens,
    historyAppended: history.length === before.historyLines + 1 && last?.taskId === options.task && last?.changes?.[modelId]?.inputTokens === inputTokens,
    backendServes: served?.models?.[modelId]?.inputTokens === inputTokens,
  };
  return recordDeployment(prepared, "declare-limit", { schemaVersion: "lightweight-blind-declare-limit-v1", declaredAt: nowIso(), target, task: options.task, modelId, inputTokens,
    passed: Object.values(checks).every(Boolean), checks, instanceVerification: instance, backend: { identity: backend.identity, checks: backend.checks },
    request: { method: "PUT", url, body, releaseHeader: prepared.fingerprint?.current ?? null },
    response: { status: response?.status ?? null, ...(answer ? { bytes: answer.length, sha256: sha256(answer) } : {}), ...(rejection !== null ? { rejection } : {}),
      ...(sendError !== null ? { error: sendError, note: "The PUT threw: whether it reached the backend is what the files read back (after) and GET model-limits show; run the command again once the backend answers (the history then holds a line per write)." } : {}) },
    before, after: { limitsFile, limitsSha256: limitsBytes ? sha256(limitsBytes) : null, limits, historyFile, historyLines: history.length, lastHistoryLine: last },
    backendModelLimits: served,
    // Review fix, batch 9: chained in the same step (before: "Record this configuration input with blind.mjs operator-input --kind config").
    operatorInput: { run: prepared.blindRun, seq: input.seq, kind: "config", intent: input.control.intent ?? null } });
}

/** The default INSPIRE probe queries (M10b step 0): a small topical one and a large-collaboration one; five records each. */
export const INSPIRE_PROBE_QUERIES = Object.freeze({ topical: "t \"critical end point\" and t holographic", collaboration: "cn ATLAS and t Higgs" });
const INSPIRE_PROBE_SIZE = 5;
const PREPRINT_DATE_SHAPE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;

/** The response headers a probe records (no location: a redirect is counted, its target is the address the client followed). */
const PROBE_HEADERS = Object.freeze(["content-type", "content-encoding", "content-length"]);

/**
 * A JSON error of a response body as a record may hold it: the error's name and the position its message gives, never the message
 * itself, which for an unexpected token quotes the text around it (M10b preparation review, fix batch 5: an author's name was written
 * into the probe record that promises none).
 */
function jsonErrorText(error) {
  const message = String(error?.message ?? "");
  const position = /\bposition (\d+)/.exec(message)?.[1];
  const where = position !== undefined ? ` (position ${position})` : /Unexpected end of JSON input/.test(message) ? " (it ends before the JSON does)" : " (the error gives no position)";
  return `${error?.name ?? "Error"}: not JSON${where}`;
}

/**
 * probe-inspire (M9 F8 / M10a L16; M10b step 0): two INSPIRE searches sent the way the DEPLOYED build sends one. The address is
 * the build's (<target>/server/dist/lightweight/tools/sources.js inspireSearchUrl and INSPIRE_SEARCH_FIELDS) and so is the request:
 * each query is one get() of the build's own acquisition client (<target>/server/dist/v4/acquisitionHttp.js
 * BoundedAcquisitionClient, as SourceTools makes it for a search: its default limits, no transport injected), so the probe has the
 * application's request headers, public-address DNS pinning, official-host redirects (at most maxRedirects), identity encoding only
 * (any other Content-Encoding is refused) and the streamed per-download limit (M10b preparation review, fix batch 4: before, the
 * probe sent its own fetch with other headers, refused every redirect and let fetch decode compressed bodies). Passes when the
 * client obtains the response as the application requires it (receipt status ok, complete) with HTTP 200, within the limit, and
 * its body is JSON hits of which at least one names authors (authors[].full_name), every preprint_date given having the shape
 * YYYY, YYYY-MM or YYYY-MM-DD; a record without authors or without a preprint date is accepted and counted. The application tries
 * a search again after HTTP 429, 502, 503 and 504 (SourceTools.get); the probe does not: such an answer is recorded as not passed.
 * Only counts, sizes, key sets, author counts and the receipt (status, HTTP status, error, three headers, bytes, requests,
 * redirects) are recorded (no names, titles or abstracts), in <blind run>/deployment/inspire-probe-<time>.json; a body that is not
 * UTF-8 or not JSON is recorded by what failed and the position, never by the error's message, which quotes the body (review fix
 * batch 5); the receipt's error is the client's (it never holds body text). fetchImpl is for
 * tests: it becomes the client's own injected_test transport (as SourceTools passes its injected fetch), so the injected
 * answer goes through the same client; the command gives none and sends two live GETs. Not a claim precondition.
 */
export async function probeInspire(options, { fetchImpl = null } = {}) {
  ensure(options.target, "INVALID_OPTION", "--target is required.");
  const target = path.resolve(options.target);
  const prepared = await readPrepared(target);
  const sourcesFile = path.join(target, "server", "dist", "lightweight", "tools", "sources.js");
  const acquisitionFile = path.join(target, "server", "dist", "v4", "acquisitionHttp.js");
  const sources = await importFresh(sourcesFile).catch(error => { throw new BlindError("DEPLOYED_BUILD", `The deployed build's ${sourcesFile} cannot be imported (${error.message}).`); });
  const acquisition = await importFresh(acquisitionFile).catch(error => { throw new BlindError("DEPLOYED_BUILD", `The deployed build's ${acquisitionFile} cannot be imported (${error.message}).`); });
  ensure(typeof sources.inspireSearchUrl === "function" && typeof sources.INSPIRE_SEARCH_FIELDS === "string", "DEPLOYED_BUILD",
    `${sourcesFile} exports no inspireSearchUrl or INSPIRE_SEARCH_FIELDS (a build before definition 0.5.0?).`);
  ensure(typeof acquisition.BoundedAcquisitionClient === "function", "DEPLOYED_BUILD", `${acquisitionFile} exports no BoundedAcquisitionClient.`);
  const dependencies = typeof fetchImpl === "function" ? { transport: { mode: "injected_test", send: (url, init) => fetchImpl(url, init) } } : {};
  const newClient = () => new acquisition.BoundedAcquisitionClient({}, dependencies);
  const { limits, transportMode } = newClient();
  const maxResponseBytes = limits?.maxResponseBytes;
  ensure(Number.isSafeInteger(maxResponseBytes) && maxResponseBytes > 0, "DEPLOYED_BUILD", `${acquisitionFile}'s client has no per-download limit (limits.maxResponseBytes).`);
  const fields = sources.INSPIRE_SEARCH_FIELDS;
  const requestedKeys = [...new Set(fields.split(",").map(item => item.trim().split(".")[0]).filter(Boolean))];
  const queries = [{ name: "topical", query: options["topical-query"] ?? INSPIRE_PROBE_QUERIES.topical }, { name: "collaboration", query: options["collaboration-query"] ?? INSPIRE_PROBE_QUERIES.collaboration }];
  const results = [];
  for (const { name, query } of queries) {
    const url = sources.inspireSearchUrl(query, INSPIRE_PROBE_SIZE);
    const address = new URL(url);
    const addressChecks = { https: address.protocol === "https:", host: address.hostname === "inspirehep.net", path: address.pathname === "/api/literature",
      size: address.searchParams.get("size") === String(INSPIRE_PROBE_SIZE), fields: address.searchParams.get("fields") === fields };
    const entry = { name, query, url, addressChecks, receiptStatus: null, httpStatus: null, error: null, headers: {}, contentType: null, bytes: null, retainedBytes: null, complete: false,
      dispatchedRequests: 0, redirects: 0, maxResponseBytes, withinLimit: null, obtained: false, json: false, readError: null, hitsTotal: null, hitsReturned: null, records: [] };
    let body = null;
    try {
      const client = newClient();
      const receipt = await client.get(url);
      const used = client.snapshot();
      Object.assign(entry, { receiptStatus: receipt.status, httpStatus: receipt.httpStatus, error: receipt.error ?? null,
        headers: Object.fromEntries(PROBE_HEADERS.filter(key => typeof receipt.headers?.[key] === "string").map(key => [key, receipt.headers[key]])),
        contentType: receipt.headers?.["content-type"] ?? null, bytes: receipt.observedBytes, retainedBytes: receipt.rawResponse.byteLength, complete: receipt.rawResponse.complete === true,
        dispatchedRequests: used.dispatchedRequests, redirects: used.observations.filter(item => item.status === "redirect").length,
        // The client refuses a response over its limit (payload_too_large, or a larger Content-Length) and counts the bytes it read.
        withinLimit: !/payload_too_large/.test(receipt.error ?? "") && receipt.observedBytes <= maxResponseBytes,
        // What the application takes as a search response (sources.ts search: status ok and complete); nothing else is read.
        obtained: receipt.status === "ok" && receipt.rawResponse.complete === true });
      if (entry.obtained) body = Buffer.from(receipt.rawResponse.contentBase64, "base64");
    } catch (error) { entry.error = errorText(error); }
    // Read as the application reads a search response: UTF-8 that must decode, then JSON. What failed is recorded without the
    // error's own message, which can quote the response around the fault (Node's JSON.parse quotes about 20 characters, an author's
    // name among them): a JSON error keeps only its position (M10b preparation review, fix batch 5).
    let value;
    if (body) {
      let text = null;
      try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body); }
      catch (error) { entry.readError = `${error.name ?? "Error"}: not UTF-8 (the application does not read it)`; }
      if (text !== null) { try { value = JSON.parse(text); } catch (error) { entry.readError = jsonErrorText(error); } }
    }
    if (value !== undefined) {
      try {
        const hits = value?.hits?.hits;
        if (Array.isArray(hits)) {
          entry.json = true;
          entry.hitsTotal = typeof value.hits.total === "number" ? value.hits.total : value.hits.total?.value ?? null;
          entry.hitsReturned = hits.length;
          entry.records = hits.map(hit => {
            const metadata = hit?.metadata && typeof hit.metadata === "object" ? hit.metadata : {};
            const authors = Array.isArray(metadata.authors) ? metadata.authors : null;
            const date = metadata.preprint_date;
            return { keys: Object.keys(metadata).sort(), authors: authors ? authors.length : null,
              authorsWithFullName: authors ? authors.filter(author => typeof author?.full_name === "string" && author.full_name.trim()).length : 0,
              preprintDate: date === undefined || date === null ? "absent" : typeof date === "string" && PREPRINT_DATE_SHAPE.test(date) ? "shape_ok" : "shape_unexpected" };
          });
        }
      } catch (error) { entry.readError = `${error.name ?? "Error"} while reading the hits (its message is not recorded: it may quote the response)`; }
    }
    const keysSeen = [...new Set(entry.records.flatMap(record => record.keys))].sort();
    entry.summary = { withAuthors: entry.records.filter(record => record.authorsWithFullName > 0).length, withoutAuthors: entry.records.filter(record => record.authors === null).length,
      maxAuthors: Math.max(0, ...entry.records.map(record => record.authors ?? 0)), withPreprintDate: entry.records.filter(record => record.preprintDate !== "absent").length,
      withoutPreprintDate: entry.records.filter(record => record.preprintDate === "absent").length, keysSeen, keysOutsideFields: keysSeen.filter(key => !requestedKeys.includes(key)) };
    entry.checks = { address: Object.values(addressChecks).every(Boolean), obtained: entry.obtained === true, http200: entry.httpStatus === 200,
      jsonHits: entry.json && entry.hitsReturned >= 1 && entry.hitsReturned <= INSPIRE_PROBE_SIZE, authorsOnAHit: entry.summary.withAuthors >= 1,
      preprintDateShapes: entry.records.every(record => record.preprintDate !== "shape_unexpected"), withinLimit: entry.withinLimit === true };
    entry.passed = Object.values(entry.checks).every(Boolean);
    results.push(entry);
  }
  return recordDeployment(prepared, "inspire-probe", { schemaVersion: "lightweight-blind-inspire-probe-v1", probedAt: nowIso(), target,
    transport: transportMode, passed: results.every(entry => entry.passed),
    request: "Each query is one get() of the deployed build's BoundedAcquisitionClient (its own headers, DNS pinning, redirects, identity encoding and limits), "
      + `as SourceTools sends an INSPIRE search; ${transportMode === "live" ? "live" : "an injected test transport in place of the network"}; no retry.`,
    deployed: { sourcesFile, sourcesSha256: sha256(await fs.readFile(sourcesFile)), fields, requestedKeys, acquisitionFile, acquisitionSha256: sha256(await fs.readFile(acquisitionFile)),
      client: "BoundedAcquisitionClient", limits: { ...limits }, maxResponseBytes },
    queries: results, recorded: "Counts, sizes, key sets, author counts and the receipt only: no names, titles, abstracts or record numbers.", claimPrecondition: false });
}

function parse(argv) {
  const [command, ...rest] = argv;
  const options = { transcripts: [], exclude: [], root: [] };
  for (let index = 0; index < rest.length; index += 1) {
    const match = /^--([a-z][a-z-]*)(?:=(.*))?$/s.exec(rest[index]);
    ensure(match, "INVALID_OPTION", `Unexpected argument ${rest[index]}`);
    const key = match[1];
    if (key === "dry-run") { options[key] = true; continue; }
    let value = match[2];
    if (value === undefined) { value = rest[index + 1]; index += 1; }
    ensure(value !== undefined && value !== "", "INVALID_OPTION", `--${key} needs a value.`);
    // M11a part B: an option given twice is refused (a second --carry-task used to replace the first without a word: one task is carried).
    if (key === "transcripts" || key === "exclude" || key === "root") options[key].push(value);
    else { ensure(!Object.hasOwn(options, key), "INVALID_OPTION", `--${key} is given twice${key === "carry-task" ? " (one task is carried per prepare)" : ""}. Nothing was done.`); options[key] = value; }
  }
  return { command, options };
}

export async function main(argv) {
  const { command, options } = parse(argv);
  switch (command) {
    case "prepare": return prepareInstance(options);
    case "services-command": ensure(options.target, "INVALID_OPTION", "--target is required."); return { command: servicesCommandOf(path.resolve(options.target)) };
    case "verify-instance": ensure(options.target, "INVALID_OPTION", "--target is required."); return verifyInstance(options);
    case "verify-first-call": ensure(options.target, "INVALID_OPTION", "--target is required."); return verifyFirstCall(options);
    case "verify-codex-qualification": return verifyCodexQualification(options);
    case "verify-codex-stage-selftest": return verifyCodexStageSelftest(options);
    case "worktree-commit": return worktreeCommit(options);
    case "cleanup-dry-run": ensure(options.target, "INVALID_OPTION", "--target is required."); return cleanupDryRun(options);
    case "abandon-prepare": return abandonPrepare(options);
    case "reinit-blind-run": return reinitBlindRun(options);
    case "declare-limit": return declareLimit(options);
    case "probe-inspire": return probeInspire(options);
    case "evidence-snapshot": return evidenceSnapshot({ roots: options.root, out: options.out, expect: options.expect });
    case "evidence-compare": return evidenceCompare({ snapshot: options.snapshot, out: options.out, roots: options.root });
    case "verify-archive": return verifyArchive({ archive: options.archive, expectManifest: options["expect-manifest"] });
    default: throw new BlindError("INVALID_COMMAND", `Unknown command ${JSON.stringify(command)}; see the header of tools/lightweight/blind/prepare-run.mjs.`);
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(result => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    // A verification that did not pass is a stop: the result is printed and recorded, and the exit code says so.
    if (result?.passed === false) process.exitCode = 1;
  }).catch(error => { process.stderr.write(`${JSON.stringify({ stopped: true, code: error.code ?? "FAILED", error: error.message })}\n`); process.exitCode = 1; });
}
