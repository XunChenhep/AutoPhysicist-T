// Explicit, append-only operator instruction. No model/program/HTTP on import or
// in these evidence collectors. The separately guarded public control sends it.
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { ensure, readRegular, sha256, within, writeJsonExclusive, writeExclusive } from "./common.mjs";

export const CODEX_GOAL_CAPTURE_SCHEMA = "lightweight-codex-goal-capture-v1";
export const CODEX_GOAL_APPEND_SCHEMA = "lightweight-codex-goal-append-v1";
const parse = bytes => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
const pin = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) });
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const time = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const samePath = (a, b) => typeof a === "string" && typeof b === "string" && (process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const ref = value => value && path.isAbsolute(value.file ?? "") && digest(value.sha256)
  && equal(Object.keys(value).sort(), ["file", "sha256"]);
const head = run => ({ records: run.chain.length, sha256: run.lastSha256, runSha256: run.runSha256 });
const need = (ok, code) => ensure(ok, `CODEX_GOAL_APPEND_${code}`, "The explicit user-goal addition is not bound to its unchanged before-record. No retry or author permission.");
const key = (root, file) => path.relative(root, file).split(path.sep).join("/");
async function plain(root) {
  const info = await fs.lstat(root);
  need(info.isDirectory() && !info.isSymbolicLink() && samePath(await fs.realpath(root), root), "ROOT");
}
async function read(root, file) {
  need(within(root, file, { allowRoot: false }), "FILE_SCOPE"); await plain(root);
  for (let parent = path.dirname(file); !samePath(parent, root); parent = path.dirname(parent)) await plain(parent);
  const bytes = await readRegular(file); need(bytes.length <= 16 * 1024 * 1024, "FILE_SIZE"); return bytes;
}
const captureKeys = ["goal", "goalMeta", "control", "state", "identity", "report", "text"];
async function load(run, reference, schema) {
  need(ref(reference) && within(path.join(run.dir, "checkpoints"), reference.file, { allowRoot: false }), "REFERENCE");
  const bytes = await read(run.dir, reference.file); need(sha256(bytes) === reference.sha256, "REFERENCE_CHANGED");
  const record = parse(bytes); need(record.schemaVersion === schema && samePath(record.run, run.dir) && record.head.runSha256 === run.runSha256
    && path.isAbsolute(record.directory ?? "") && samePath(path.dirname(reference.file), record.directory)
    && within(path.join(run.dir, "checkpoints"), record.directory, { allowRoot: false }), "MANIFEST");
  return { record, bytes };
}
async function files(run, record, names) {
  need(equal(Object.keys(record.files).sort(), [...names].sort()), "FILES"); const bytes = {};
  for (const name of names) {
    const value = record.files[name]; need(value && typeof value.file === "string" && value.file.startsWith("checkpoints/")
      && !value.file.split("/").some(part => ["", ".", ".."].includes(part)) && digest(value.sha256), "FILE_REFERENCE");
    const file = path.join(run.dir, ...value.file.split("/"));
    need(within(record.directory, file, { allowRoot: false }), "FILE_REFERENCE"); bytes[name] = await read(run.dir, file);
    need(bytes[name].length === value.bytes && sha256(bytes[name]) === value.sha256, "FILE_CHANGED");
  }
  return bytes;
}
function captureShape(record, bytes, task = record.task, text = bytes.text.toString("utf8")) {
  need(/^lw-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(record.task) && record.task === task
    && path.isAbsolute(record.instance) && ref(record.predecessor) && time(record.observedAt)
    && text.trim().length > 0 && Buffer.byteLength(text) <= 100_000 && Buffer.from(text).equals(bytes.text), "CAPTURE");
  const previous = parse(bytes.report), state = parse(bytes.state), ctl = parse(bytes.control), identity = parse(bytes.identity);
  need(sha256(bytes.report) === record.predecessor.sha256 && previous.kind === "stopped"
    && previous.schemaVersion === "lightweight-auto-codex-v1" && previous.errorCode === "AUTO_CODEX_WAITING_USER_BOUNDARY"
    && previous.task === record.task && previous.passedUnattended === false && equal(previous.finalBoundary.head, record.head)
    && Array.isArray(previous.requests) && previous.requests.length > 0 && previous.requests.every(item => item.clean === true && item.published === true && item.engineUptake === true)
    && Array.isArray(previous.finalBoundary.requests) && previous.finalBoundary.requests.every(item => item.state === "audited" && item.claims === 1)
    && state.machine?.kind === "waiting_user" && state.machine.reason === "stop_boundary" && state.openCall === null
    && state.schemaVersion === 1 && state.requestShape === "full" && state.identityUnverifiedAccepted === false
    && ctl.schemaVersion === 1 && ctl.auto === true && ctl.request === "none" && identity.taskId === record.task
    && digest(identity.createdReleaseFingerprint) && previous.pins.releaseFingerprint === identity.createdReleaseFingerprint
    && state.position.delivered.at(-1) === ctl.stopAfterStageId
    && equal(previous.finalBoundary.deliveredPrefix, [...(state.position.inherited ?? []), ...state.position.delivered])
    && time(previous.endedAt) && Date.parse(previous.endedAt) <= Date.parse(record.observedAt)
    && samePath(record.predecessor.file, path.join(record.run, "auto-codex", `${previous.operationId}.json`)), "NATURAL_BOUNDARY");
  return { state, ctl, identity, previous };
}
async function storeFiles(run, directory, bytes, prefix) {
  const result = {};
  for (const [name, value] of Object.entries(bytes)) {
    const file = path.join(directory, `${prefix}-${name}.raw`); await writeExclusive(file, value);
    result[name] = { file: key(run.dir, file), ...pin(value) };
  }
  return result;
}

export async function collectCodexGoalBefore({ run, task, predecessor, text, name }) {
  need(ref(predecessor) && typeof text === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name ?? ""), "OPTIONS");
  const instance = path.resolve(run.config.tasksRoot, "../../.."), taskRoot = path.join(run.config.tasksRoot, task);
  await plain(run.dir); await plain(instance); await plain(taskRoot);
  const bytes = { text: Buffer.from(text), report: await read(run.dir, predecessor.file) };
  for (const [name, relative] of [["goal", "run/user-goal.md"], ["goalMeta", "run/user-goal.json"], ["control", "control.json"], ["state", "run/state.json"], ["identity", "task.json"]])
    bytes[name] = await read(taskRoot, path.join(taskRoot, ...relative.split("/")));
  const directory = path.join(run.dir, "checkpoints", name), record = { schemaVersion: CODEX_GOAL_CAPTURE_SCHEMA, run: run.dir,
    instance, task, predecessor, head: head(run), observedAt: new Date().toISOString(), directory };
  const captured = captureShape(record, bytes, task, text); need(captured.previous.epoch === run.latestEpoch, "EPOCH_CHANGED");
  await fs.mkdir(path.join(run.dir, "checkpoints"), { recursive: true }); await plain(path.join(run.dir, "checkpoints"));
  await fs.mkdir(directory); record.files = await storeFiles(run, directory, bytes, "before");
  const file = path.join(directory, "capture.json"); await writeJsonExclusive(file, record);
  return { reference: { file, sha256: sha256(await read(run.dir, file)) }, appWritten: false, nativeLaunches: 0, passedUnattended: false };
}

export async function replayCodexGoalCapture({ run, reference, task, text, requireLive = false }) {
  const { record } = await load(run, reference, CODEX_GOAL_CAPTURE_SCHEMA), bytes = await files(run, record, captureKeys);
  const captured = captureShape(record, bytes, task, text);
  need(samePath(record.instance, path.resolve(run.config.tasksRoot, "../../.."))
    && sha256(await read(run.dir, record.predecessor.file)) === record.predecessor.sha256, "SOURCE");
  if (requireLive) {
    need(equal(head(run), record.head) && captured.previous.epoch === run.latestEpoch, "HEAD_CHANGED"); const root = path.join(run.config.tasksRoot, record.task);
    for (const [name, relative] of [["goal", "run/user-goal.md"], ["goalMeta", "run/user-goal.json"], ["control", "control.json"], ["state", "run/state.json"], ["identity", "task.json"]])
      need((await read(root, path.join(root, ...relative.split("/")))).equals(bytes[name]), "LIVE_CHANGED");
  }
  return { qualified: true, record, bytes, reference, evidenceKeys: [key(run.dir, reference.file), ...Object.values(record.files).map(value => value.file)],
    modelCalled: false, passedUnattended: false };
}

/** Pure: accepts one real public append and the engine's exact append format;
 * never interprets the scientific content of a user instruction. */
export function codexGoalAppendProof({ capture, before, after, row, runDir, afterHead }) {
  const { ctl, identity } = captureShape(capture, before), c = row?.control;
  need(after && equal(Object.keys(after).sort(), ["control", "goal", "goalMeta", "identity", "state"])
    && ["control", "goalMeta", "identity", "state"].every(name => Buffer.isBuffer(after[name]) && after[name].equals(before[name])), "ONLY_GOAL_APPEND");
  need(row.seq === capture.head.records + 1 && row.previousSha256 === capture.head.sha256 && digest(row.sha256)
    && row.kind === "operator_input" && row.inputKind === "goal_addition" && c?.action === "goal" && c.task === capture.task
    && c.method === "PATCH" && c.path === `/api/v4/lightweight/tasks/${capture.task}/goal`
    && equal(c.body, { text: before.text.toString("utf8") }) && c.releaseHeader === identity.createdReleaseFingerprint
    && c.status >= 200 && c.status < 300 && c.accepted === true && !c.error && !c.operatorEventMissing && equal(c.operatorEvents, [])
    && time(c.requestedAt) && time(c.respondedAt) && Date.parse(c.requestedAt) <= Date.parse(c.respondedAt)
    && Date.parse(capture.observedAt) <= Date.parse(c.requestedAt) && ref(c.goalCapture)
    && /^control-intents\/intent-[A-Za-z0-9_.-]+\.json$/.test(c.intent ?? "") && digest(row.evidence?.[c.intent])
    && equal(afterHead, { records: row.seq, sha256: row.sha256, runSha256: capture.head.runSha256 }), "PUBLIC_APPEND");
  need(Buffer.isBuffer(after.goal) && after.goal.subarray(0, before.goal.length).equals(before.goal), "OLD_GOAL_REWRITTEN");
  const suffix = after.goal.subarray(before.goal.length).toString("utf8"), match = /^\n## Addition by the user \(([^\n)]+)\)\n\n/.exec(suffix);
  need(match && time(match[1]) && Date.parse(match[1]) >= Date.parse(c.requestedAt) && Date.parse(match[1]) <= Date.parse(c.respondedAt), "APPEND_TIME");
  const expected = `\n## Addition by the user (${match[1]})\n\n${before.text.toString("utf8").replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n`;
  need(Buffer.from(expected).equals(after.goal.subarray(before.goal.length)) && samePath(runDir, capture.run)
    && ctl.stopAfterStageId !== null, "APPEND_FORMAT");
  return { kind: "user-goal-append", taskId: capture.task, run: runDir, instance: capture.instance, predecessor: capture.predecessor,
    beforeHead: capture.head, afterHead, goalPath: "run/user-goal.md", oldGoal: pin(before.goal), newGoal: pin(after.goal),
    text: pin(before.text), appendAt: match[1], countersReset: false, acceptedRecordsChanged: false, passedUnattended: false };
}

export async function collectCodexGoalAfter({ run, captureReference }) {
  const captured = await replayCodexGoalCapture({ run, reference: captureReference }), root = path.join(run.config.tasksRoot, captured.record.task), after = {};
  for (const [name, relative] of [["goal", "run/user-goal.md"], ["goalMeta", "run/user-goal.json"], ["control", "control.json"], ["state", "run/state.json"], ["identity", "task.json"]])
    after[name] = await read(root, path.join(root, ...relative.split("/")));
  const row = run.chain.find(value => value.seq === captured.record.head.records + 1), afterHead = head(run);
  need(equal(row?.control?.goalCapture, captureReference), "CAPTURE_NOT_IN_INTENT");
  const proof = codexGoalAppendProof({ capture: captured.record, before: captured.bytes, after, row, runDir: run.dir, afterHead });
  const fileMap = await storeFiles(run, captured.record.directory, after, "after"), record = { schemaVersion: CODEX_GOAL_APPEND_SCHEMA,
    run: run.dir, head: afterHead, directory: captured.record.directory, capture: captureReference, files: fileMap, proof }, file = path.join(record.directory, "proof.json");
  await writeJsonExclusive(file, record); const reference = { file, sha256: sha256(await read(run.dir, file)) };
  return { reference, proof, qualified: false, nativeLaunches: 0, controlsSent: 0, passedUnattended: false };
}

export async function replayCodexGoalAppend({ run, reference, requireLiveGoal = false }) {
  const { record } = await load(run, reference, CODEX_GOAL_APPEND_SCHEMA), captured = await replayCodexGoalCapture({ run, reference: record.capture }),
    after = await files(run, record, ["goal", "goalMeta", "control", "state", "identity"]), row = run.chain.find(value => value.seq === captured.record.head.records + 1);
  need(equal(row?.control?.goalCapture, record.capture), "CAPTURE_NOT_IN_INTENT");
  const proof = codexGoalAppendProof({ capture: captured.record, before: captured.bytes, after, row, runDir: run.dir, afterHead: record.head });
  need(equal(proof, record.proof), "PROOF_CHANGED");
  const intent = parse(await read(run.dir, path.join(run.dir, ...row.control.intent.split("/"))));
  need(equal(intent.call.goalCapture, record.capture) && equal(intent.call.body, row.control.body), "INTENT_CHANGED");
  if (requireLiveGoal) need((await read(path.join(run.config.tasksRoot, proof.taskId), path.join(run.config.tasksRoot, proof.taskId, proof.goalPath))).equals(after.goal), "LIVE_GOAL_CHANGED");
  return { qualified: true, proof, reference, record, evidenceKeys: [key(run.dir, reference.file), ...Object.values(record.files).map(value => value.file), ...captured.evidenceKeys],
    passedUnattended: false, modelCalled: false };
}
