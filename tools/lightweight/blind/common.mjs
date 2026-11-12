// Blind-author harness of the lightweight flow (implementation plan M8 items 1-3 and 5;
// docs/lightweight/blind-procedure.md). Shared constants and file primitives.
//
// Adapted from .codex-tmp/strict-supplement-entry-20260923 (its packet, identity and exclusive-write
// ideas) without its pinned release, revision or author-exclusion tables: identity is taskId + callId +
// prompt sha256, taken from the relay inbox and the engine's calls/<callId>/request.md.
// No module of this directory runs anything on import.
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs, lstatSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HARNESS_VERSION = "lightweight-blind-harness-v1";
export const PACKET_FORMAT = "lightweight-blind-packet-v1";
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY = path.resolve(HERE, "..", "..", "..");

/**
 * The neutral answering instructions and the spawn prompt, by version. Every text is a fixed file next to this module;
 * its sha256 is pinned here, so an edit without a new version is refused. A run records the version it was made with
 * (run.json instruction) and keeps it: its packets are written, and its audits recompute them, with that version.
 * v1 (M8) says whom the author answers, that the request is in the packet files, and that the final message is taken
 * verbatim. v2 (M11b attempt 1, 2026-09-30: a Plan author ran about 28 Python programs on the host through its own Bash
 * tool while answering the first request that offered the python tool) keeps these three statements word for word and adds
 * that the author works from the files of the directory only and does not run programs, scripts or commands of its own;
 * when the request offers tools, the application runs them: the author requests them in its answer as the request
 * describes, and their results come back with a later request. v3 (M11b attempt 2 stop, owner decision Q2 of 2026-09-30: a Plan author
 * read packet files through a shell loop, outside the forms the audit accepts) is v2 byte for byte with one sentence added at the end of
 * its second paragraph: the author reads the files of the directory with the file-reading tools (Read with the full path of a file, Grep
 * and Glob with the full path of the directory as their path), not with a shell, not even to list or show them (worded so on 2026-10-01,
 * before any run used v3: audit rules v13 judge a Grep or Glob without a path in the packet contamination, and Glob takes a directory
 * only). v4 (M11b attempt 3 stop, owner decision R1 of 2026-10-01: a Plan author following v3 made a Grep whose look-around pattern ripgrep
 * rejects, and Claude Code's "Search failed" error is not a form audit rules v13 know, so the request was judged contaminated) is v2 byte for
 * byte, not v3, with one sentence added at the end of its second paragraph: the author reads the files of the directory with the Read tool
 * alone, giving the full path of a file each time, not with Grep, Glob or a shell, not even to list, search or show them. v4 names its reading
 * tools (readTools: Read): a run made with it needs an author self-test whose authors called no tool but those and the hand-back (owner
 * decision R2; run.mjs selftestReadOnlyTools, verifyAuthorSelftest selftestReadOnly, deploymentChecks). v1-v3 name none, and their runs are
 * read as before. None carries format, markup, section or research guidance. All use spawn prompt v1.
 */
const SPAWN_V1 = Object.freeze({ spawnFile: "spawn-prompt-v1.txt", spawnSha256: "585ce8c5ba24ed47c04ddcd57f554f200ee647bcc7cc8535e320c4b6a79282c2" });
export const INSTRUCTIONS = Object.freeze({
  "lightweight-blind-instruction-v1": Object.freeze({ version: "lightweight-blind-instruction-v1", file: "instruction-v1.txt",
    sha256: "441d96f1bb79959f4ab6165492b3bc97d59f97bb99e9abcb2c2219dc3d5ae348", ...SPAWN_V1 }),
  "lightweight-blind-instruction-v2": Object.freeze({ version: "lightweight-blind-instruction-v2", file: "instruction-v2.txt",
    sha256: "bc84fa3360dbbf4eb57414f3685d6cbff722baa5aad6bea1c0cd62403773ebeb", ...SPAWN_V1 }),
  "lightweight-blind-instruction-v3": Object.freeze({ version: "lightweight-blind-instruction-v3", file: "instruction-v3.txt",
    sha256: "304763991655a7d7a387ef098c2ecc6789578552568eff98b19838ebe65bd2f9", ...SPAWN_V1 }),
  "lightweight-blind-instruction-v4": Object.freeze({ version: "lightweight-blind-instruction-v4", file: "instruction-v4.txt",
    sha256: "019f0eed68274d3b712fffc6953c2d5e0d3c3aae45e84c7666740d2b5089d9e0", readTools: Object.freeze(["Read"]), ...SPAWN_V1 }),
});
/**
 * The instruction a new run is made with (initRun without instructionVersion; M11b attempt 3: v3; attempt 4, owner decision R1: v4). A run
 * keeps the version it was made with.
 */
export const INSTRUCTION = INSTRUCTIONS["lightweight-blind-instruction-v4"];
/**
 * The tools of the flow that run programs (M11b attempt 1): a run whose requests may offer one of them needs a passed author
 * self-test whose request offered it (run.json programToolSelftest; run.mjs verifyAuthorSelftest).
 */
export const PROGRAM_TOOLS = Object.freeze(["python"]);
export const AUTHOR_AGENT_TYPE = "Plan";
/**
 * The model the authors of a run are expected to run on (run.json authorModel; run-01: claude-opus-5-5, the
 * model the relay id blind-relay/claude-opus-5-5-plan names). A Plan subagent runs on its coordinator session's
 * model, so a coordinator session on another model gives authors of another model: publish refuses such a final
 * message and the audit checks every assistant message and model attachment of the author.
 */
export const DEFAULT_AUTHOR_MODEL = "claude-opus-5-5";

/**
 * The reading width of author-visible files: at most 1600 UTF-16 code units per line; longer lines of
 * request.txt get a byte-equivalent wrapped view (request.wrapped.txt), registered as a channel difference.
 * This is a chosen width, not a measured limit. Older Claude Code builds described their Read tool as cutting
 * lines longer than 2000 characters (READ_TOOL_DOCUMENTED_LINE_CUT); the build measured on 2026-09-26 returned
 * whole lines of 1600, 2000, 2001, 4000 and 12000 characters (blind-procedure.md section 3). The wrapped view
 * is kept so that a build that does cut long lines can still show every line whole; the audit counts only
 * the lines Read results actually returned, so it holds either way.
 */
export const READ_TOOL_DOCUMENTED_LINE_CUT = 2000;
export const READ_SAFE_WIDTH = 1600;
/** Each part holds whole lines of the reading text, at most this many UTF-8 bytes and lines (one Read each). */
export const PART_MAX_BYTES = 16384;
export const PART_MAX_LINES = 1000;
/**
 * The relay's finish-reason sidecar (tools/live-relay-response.mjs; owner consent 2026-09-26 to implementation plan
 * section 7 row 6; blind-procedure.md section 5): with the relay's switch on (the environment variable env, which
 * prepare-run.mjs puts into a new blind instance's service config), a response whose sidecar resp-<id>.finish.json the
 * harness wrote before it is returned with finish_reason length. The names are repeated here, not imported, so that
 * a copy of the harness (AP_BLIND_HARNESS_UNDER_TEST) runs on its own; a test pins them to the relay's.
 */
export const RELAY_FINISH_SIDECAR = Object.freeze({ env: "AP_LIVE_RELAY_FINISH_REASON_SIDECAR", schemaVersion: "live-relay-finish-reason-v1" });
/** The sidecar of relay request <id> in the relay's outbox (and, once the relay has read it, in done/). */
export const relayFinishSidecarName = id => `resp-${id}.finish.json`;
/** The sidecar bytes for the answer of relay request <id> (its sha256 over the published bytes): the only form the relay applies. */
export const relayFinishSidecarBytes = ({ requestId, responseSha256 }) =>
  jsonBytes({ schemaVersion: RELAY_FINISH_SIDECAR.schemaVersion, requestId: String(requestId), finishReason: "length", responseSha256 });
/** A coordinator session dispatches at most this many requests; then a new session continues from disk. */
export const DEFAULT_ROTATION = 5;
export const STATES = Object.freeze(["queued", "dispatched", "published", "audited"]);
export const CLOSED = "closed";

export const sha256 = value => createHash("sha256").update(value).digest("hex");
export const nowIso = () => new Date().toISOString();

export class BlindError extends Error {
  constructor(code, message, details) { super(message); this.name = "BlindError"; this.code = code; if (details !== undefined) this.details = details; }
}
export function ensure(condition, code, message, details) {
  if (!condition) throw new BlindError(code, message, details);
}

const windows = process.platform === "win32";
/** A path compared the way the file system compares it (case-insensitive on Windows). */
export function comparable(file) {
  const resolved = path.resolve(file);
  return windows ? resolved.toLowerCase() : resolved;
}
export const samePath = (a, b) => comparable(a) === comparable(b);
/** Only the two application-owned task layouts identify an instance; never guess its parent depth. */
export function instanceForTasksRoot(tasksRoot) {
  ensure(typeof tasksRoot === "string" && path.isAbsolute(tasksRoot), "INSTANCE_UNKNOWN", "An absolute application-owned tasks root is required.");
  const root = path.resolve(tasksRoot);
  for (const [relative, depth] of [["output/runs", 2], ["app-data/lightweight/tasks", 3]]) {
    const target = path.resolve(root, ...Array(depth).fill(".."));
    if (samePath(root, path.join(target, ...relative.split("/")))) return { target, tasksRoot: root, relative };
  }
  throw new BlindError("INSTANCE_UNKNOWN", `The tasks root ${root} is neither <instance>/output/runs nor <instance>/app-data/lightweight/tasks.`);
}
/** Historical preparations without a task-root field retain their old location; explicit roots never silently fall back. */
export function preparedTasksRoot(prepared) {
  ensure(typeof prepared?.target === "string" && path.isAbsolute(prepared.target), "INSTANCE_UNKNOWN", "The preparation must name its absolute instance.");
  const hasRun = Object.hasOwn(prepared, "run"), run = prepared.run;
  ensure(!hasRun || run !== null && typeof run === "object" && !Array.isArray(run), "INSTANCE_UNKNOWN", "An explicit prepared run must be an object.");
  const hasConfig = hasRun && Object.hasOwn(run, "config");
  ensure(!hasConfig || run.config !== null && typeof run.config === "object" && !Array.isArray(run.config), "INSTANCE_UNKNOWN", "An explicit prepared run config must be an object.");
  const hasTaskRoot = hasConfig && Object.hasOwn(run.config, "tasksRoot");
  const found = instanceForTasksRoot(hasTaskRoot ? run.config.tasksRoot : path.join(prepared.target, "app-data/lightweight/tasks"));
  ensure(samePath(found.target, prepared.target), "INSTANCE_UNKNOWN", "The prepared task root belongs to another instance.");
  plainTaskDirectoryPath(found.tasksRoot);
  return found.tasksRoot;
}
export function preparedTaskRoot(prepared, taskId) {
  ensure(typeof taskId === "string" && /^lw-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(taskId), "INVALID_OPTION", "The task must be lw-<uuid>.");
  const root = preparedTasksRoot(prepared), task = path.join(root, taskId);
  plainTaskDirectoryPath(task);
  // A duplicate is not an implicit migration: do not mask a historical task or select a different identity silently.
  const otherRoot = samePath(root, path.join(prepared.target, "output/runs"))
    ? path.join(prepared.target, "app-data/lightweight/tasks") : path.join(prepared.target, "output/runs");
  plainTaskDirectoryPath(otherRoot);
  const present = file => { try { lstatSync(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
  ensure(!(present(task) && present(path.join(otherRoot, taskId))), "INSTANCE_UNKNOWN", "The same task id exists in both task layouts; nothing was selected.");
  return task;
}
function plainTaskDirectoryPath(directory) {
  const resolved = path.resolve(directory), base = path.parse(resolved).root;
  let current = base;
  for (const part of path.relative(base, resolved).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const info = lstatSync(current);
      ensure(info.isDirectory() && !info.isSymbolicLink(), "INSTANCE_UNKNOWN", `The task directory boundary is not an ordinary directory: ${current}`);
    } catch (error) { if (error.code === "ENOENT") break; throw error; }
  }
}
/** target is root itself or lies below it. */
export function within(root, target, { allowRoot = true } = {}) {
  const relative = path.relative(comparable(root), comparable(target));
  if (relative === "") return allowRoot;
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}
/** Pure transcript paths use the recorded path syntax, independently of the audit host. */
export const recordedPaths = file => typeof file === "string" && /^(?:[A-Za-z]:[\\/]|\\\\)/.test(file) ? path.win32 : path.posix;
export function recordedWithin(root, target, { allowRoot = true } = {}) {
  const paths = recordedPaths(root);
  if (paths !== recordedPaths(target)) return false;
  const relative = paths.relative(paths.resolve(root), paths.resolve(target));
  if (relative === "") return allowRoot;
  return relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative);
}
/** Text search form of a path: lower case, forward slashes. */
export const searchForm = file => String(file).replace(/\\/g, "/").toLowerCase();

export async function exists(file) {
  try { await fs.lstat(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

/**
 * Creates the file whole, or not at all; fails with EEXIST when it exists (no overwrite). The bytes go to a
 * hidden staging file in the same directory (".<name>.<uuid>.partial"), are flushed, and the staging file is
 * hard-linked to the name (fs.link fails when the name exists), then removed. A command killed part way
 * leaves at most a hidden staging file, never an empty or partial file under the name.
 */
export async function writeExclusive(file, bytes) {
  const target = path.resolve(file);
  const staging = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.partial`);
  const handle = await fs.open(staging, "wx", 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await fs.link(staging, target);
  } finally { await fs.unlink(staging).catch(() => undefined); }
}
export const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
export async function writeJsonExclusive(file, value) {
  const bytes = jsonBytes(value);
  await writeExclusive(file, bytes);
  return bytes;
}
export async function readJson(file) {
  const text = await fs.readFile(file, "utf8");
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}
export async function readOptionalJson(file) {
  try { return await readJson(file); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

/** A regular file read without following a link (the harness never reads through links). */
export async function readRegular(file) {
  const info = await fs.lstat(file);
  ensure(info.isFile() && !info.isSymbolicLink(), "UNSAFE_FILE", `Expected a regular file: ${file}`);
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { return await handle.readFile(); } finally { await handle.close(); }
}

/** The pinned text of an instruction version (INSTRUCTIONS; default: the one new runs are made with) and the spawn prompt. */
export async function loadInstruction(version = INSTRUCTION.version) {
  const pinned = typeof version === "string" && Object.hasOwn(INSTRUCTIONS, version) ? INSTRUCTIONS[version] : null;
  ensure(pinned, "INSTRUCTION_VERSION", `Unknown instruction version ${version}; this harness carries ${Object.keys(INSTRUCTIONS).join(", ")}.`);
  const text = await fs.readFile(path.join(HERE, pinned.file));
  const spawn = await fs.readFile(path.join(HERE, pinned.spawnFile));
  ensure(sha256(text) === pinned.sha256 && sha256(spawn) === pinned.spawnSha256, "INSTRUCTION_CHANGED",
    "The neutral instruction or the spawn prompt differs from the pinned text; a changed text needs a new version.");
  return { version, text, sha256: pinned.sha256, spawnTemplate: spawn.toString("utf8"), spawnSha256: pinned.spawnSha256 };
}

/** The exact prompt the coordinator gives the Plan author: the packet path and nothing else. */
export function spawnPrompt(template, packetDir) {
  return template.split("{{PACKET}}").join(path.resolve(packetDir));
}

/** Only an explicit loopback HTTP origin without credentials or paths. */
export function loopbackOrigin(value) {
  const url = new URL(value);
  ensure(url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) && !url.username && !url.password
    && !url.search && !url.hash && (url.pathname === "/" || url.pathname === ""), "INVALID_ORIGIN", `Only a loopback HTTP origin is accepted: ${value}`);
  return url.origin;
}

export async function getJson(url, timeoutMs = 10_000) {
  const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  ensure(response.ok, "LIVE_READ_FAILED", `GET ${url} answered HTTP ${response.status}.`);
  return JSON.parse(text);
}

export const pad = (value, width) => String(value).padStart(width, "0");
export const requestLabel = number => `req-${pad(number, 4)}`;
export const REQUEST_LABEL = /^req-\d{4,}$/;
