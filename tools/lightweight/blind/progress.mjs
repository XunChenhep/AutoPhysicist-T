// Engineering progress ONLY: no historical evidence, author, request, HTTP,
// Stop predicate, task control, or Native imports. This is not a chain audit.
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const RUN = "lightweight-blind-run-v1", RECORD = "lightweight-blind-chain-v1";
const HEAD = "lightweight-blind-chain-head-v1", HEX = /^[0-9a-f]{64}$/;
const NAME = /^[0-9]{6}\.json$/, REQ = /^req-[0-9]{4,12}$/;
const MAX_BYTES = 16 * 1024 * 1024;
const STAT_KEYS = ["dev", "ino", "mode", "nlink", "size", "birthtimeNs", "mtimeNs", "ctimeNs"];
const STATES = new Set(["queued", "dispatched", "published", "audited", "closed"]);
const RECOVERY = new Set(["redispatch", "abandon_author", "break_lock", "interrupted_record_moved",
  "codex_launch_reserved", "codex_profile_transition", "codex_launch_rejected",
  "codex_execution_interruption_resolved"]);
const INPUTS = new Set(["stop", "pause", "resume", "auto_on", "auto_off", "boundary", "exit",
  "archive", "restore", "regenerate", "config", "repair", "extend_time", "create", "source"]);
const sha = raw => createHash("sha256").update(raw).digest("hex");
const normalized = file => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
const same = (a, b) => normalized(a) === normalized(b);
const face = info => STAT_KEYS.map(key => String(info[key])).join("|");
function fail(code, message) { const error = new Error(message); error.name = "BlindProgressError"; error.code = code; throw error; }
function require(condition, code, message) { if (!condition) fail(code, message); }
const changed = condition => require(condition, "PROGRESS_CHANGED", "Engineering progress changed during the read; no observation was returned.");
function json(raw) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/^\uFEFF/, "");
    const value = JSON.parse(text);
    require(value && typeof value === "object" && !Array.isArray(value), "PROGRESS_INVALID", "An engineering record has an invalid shape.");
    return value;
  } catch (error) {
    if (error.name === "BlindProgressError") throw error;
    fail("PROGRESS_INVALID", "An engineering record is not valid UTF-8 JSON.");
  }
}
function ancestors(file) {
  const all = [], root = path.parse(file).root;
  let at = path.dirname(file);
  for (;;) { all.push(at); if (same(at, root)) break; const parent = path.dirname(at); require(parent !== at, "PROGRESS_UNSAFE_PATH", "Unknown path ancestry."); at = parent; }
  return all.reverse();
}

/** A fresh per-call reader. Nothing is retained for another progress observation. */
function reader() {
  const seen = new Map(), files = new Map(), directories = new Map();
  async function ancestorCheck(file) {
    for (const dir of ancestors(file)) {
      const info = await fs.lstat(dir, { bigint: true });
      require(info.isDirectory() && !info.isSymbolicLink() && same(await fs.realpath(dir), dir),
        "PROGRESS_UNSAFE_PATH", "A progress path ancestor is redirected or is not a plain directory.");
      // Ancestor contents may change for unrelated work; retain identity, not their mtime.
      const identity = [info.dev, info.ino, info.mode, info.birthtimeNs].map(String).join("|");
      if (seen.has(dir)) changed(seen.get(dir) === identity); else seen.set(dir, identity);
    }
  }
  async function regular(file) {
    await ancestorCheck(file);
    const before = await fs.lstat(file, { bigint: true });
    require(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n,
      "PROGRESS_UNSAFE_FILE", "A progress record must be a single-link regular file.");
    require(before.size > 0n && before.size <= BigInt(MAX_BYTES), "PROGRESS_SIZE", "A progress record is empty or exceeds the engineering read bound.");
    require(same(await fs.realpath(file), file), "PROGRESS_UNSAFE_PATH", "A progress record path is redirected.");
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let raw;
    try {
      const fdBefore = await handle.stat({ bigint: true }); changed(face(before) === face(fdBefore));
      raw = await handle.readFile();
      const fdAfter = await handle.stat({ bigint: true }); changed(face(fdBefore) === face(fdAfter));
    } finally { await handle.close(); }
    const after = await fs.lstat(file, { bigint: true }); changed(face(before) === face(after) && BigInt(raw.length) === before.size);
    await ancestorCheck(file);
    const entry = { identity: face(before), hash: sha(raw) };
    if (files.has(file)) changed(JSON.stringify(files.get(file)) === JSON.stringify(entry)); else files.set(file, entry);
    return raw;
  }
  async function names(dir) {
    await ancestorCheck(path.join(dir, "__names_only__"));
    const before = await fs.lstat(dir, { bigint: true });
    require(before.isDirectory() && !before.isSymbolicLink() && same(await fs.realpath(dir), dir),
      "PROGRESS_UNSAFE_PATH", "A progress namespace is redirected or is not a plain directory.");
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out = entries.map(item => item.name).sort();
    require(entries.every(item => item.isFile() && !item.isSymbolicLink() && NAME.test(item.name)),
      "PROGRESS_NAMESPACE_UNKNOWN", "A progress namespace contains an unknown name or nonregular entry.");
    for (const name of out) {
      const info = await fs.lstat(path.join(dir, name), { bigint: true });
      require(info.isFile() && !info.isSymbolicLink() && info.nlink === 1n,
        "PROGRESS_UNSAFE_FILE", "A progress namespace contains a redirected or multiply-linked record.");
    }
    const after = await fs.lstat(dir, { bigint: true }); changed(face(before) === face(after));
    const entry = { identity: face(before), names: out };
    if (directories.has(dir)) changed(JSON.stringify(directories.get(dir)) === JSON.stringify(entry)); else directories.set(dir, entry);
    return out;
  }
  async function end() {
    for (const dir of directories.keys()) await names(dir);
    for (const file of files.keys()) await regular(file);
    for (const dir of directories.keys()) await names(dir);
    for (const file of files.keys()) await ancestorCheck(file);
  }
  return { regular, names, end };
}

function projectLast(record, count, runHash) {
  require(record.schemaVersion === RECORD && record.seq === count && HEX.test(record.previousSha256 ?? ""),
    "PROGRESS_RECORD_INVALID", "The final chain record does not match its directory sequence or header.");
  if (count === 1) require(record.previousSha256 === runHash, "PROGRESS_RUN_ANCHOR_MISMATCH", "The first chain record is not anchored to these run bytes.");
  require(["transition", "epoch", "operator_input", "intake_skipped", "recovery"].includes(record.kind),
    "PROGRESS_RECORD_INVALID", "The final engineering record kind is unknown.");
  require(typeof record.at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(record.at)
    && Number.isFinite(Date.parse(record.at)) && new Date(record.at).toISOString() === record.at,
  "PROGRESS_RECORD_INVALID", "The final engineering record has no canonical event time.");
  let action = record.kind;
  if (record.kind === "transition") {
    require((record.from === null || STATES.has(record.from)) && STATES.has(record.to) && REQ.test(record.req ?? ""),
      "PROGRESS_RECORD_INVALID", "The final transition has unknown mechanical identifiers.");
    action = `${record.from ?? "none"}->${record.to}`;
  } else if (record.kind === "recovery") action = RECOVERY.has(record.action) ? record.action : "recovery";
  else if (record.kind === "operator_input") action = INPUTS.has(record.inputKind) ? record.inputKind : "operator_input";
  return { seq: count, action, label: REQ.test(record.req ?? "") ? record.req : null, at: record.at,
    epoch: Number.isSafeInteger(record.epoch) && record.epoch >= 0 ? record.epoch : null };
}

/**
 * Low-cost mechanical observation: three current files at most, plus namespace
 * metadata. Older chain bodies, evidence and author/request content are NEVER
 * opened. A matching last head is not a full hash-chain or historical audit.
 * A write in progress/unknown namespace is refused, not converted into a pass.
 */
export async function readProgress(dir) {
  require(typeof dir === "string" && dir.length > 0, "PROGRESS_INVALID_PATH", "A run directory is required.");
  const root = path.resolve(dir), r = reader();
  const runRaw = await r.regular(path.join(root, "run.json")), run = json(runRaw);
  require(run.schemaVersion === RUN && run.chainHeads === true, "PROGRESS_ANCHORS_REQUIRED", "Mechanical progress requires the original anchored-run schema.");
  const chainNames = await r.names(path.join(root, "chain")), headNames = await r.names(path.join(root, "heads"));
  require(chainNames.every((name, index) => name === `${String(index + 1).padStart(6, "0")}.json`),
    "PROGRESS_SEQUENCE_MISMATCH", "Chain names are not a contiguous engineering sequence.");
  require(JSON.stringify(chainNames) === JSON.stringify(headNames), "PROGRESS_HEAD_UNANCHORED", "The current namespace is not completely anchored; the write may be in progress.");
  let last = null, lastRecordSha256 = null;
  if (chainNames.length) {
    const name = chainNames.at(-1), raw = await r.regular(path.join(root, "chain", name));
    lastRecordSha256 = sha(raw);
    last = projectLast(json(raw), chainNames.length, sha(runRaw));
    const head = json(await r.regular(path.join(root, "heads", name)));
    require(head.schemaVersion === HEAD && head.seq === last.seq && head.sha256 === lastRecordSha256,
      "PROGRESS_HEAD_MISMATCH", "The current head does not anchor the final engineering record.");
  }
  await r.end();
  return { schemaVersion: "lightweight-blind-progress-v1", last,
    counts: { chainRecords: chainNames.length, headEntries: headNames.length },
    runSha256: sha(runRaw), lastRecordSha256,
    observationOnly: true, historyAudited: false, qualificationEstablished: false,
    authorMutationAuthorized: false, atomicSnapshot: false };
}
