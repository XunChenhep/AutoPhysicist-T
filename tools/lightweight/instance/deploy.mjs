// Isolated AutoPhysicist instance deployment (lightweight-flow milestone M1).
//
// Parametrized successor of .codex-tmp/adverse-synthesis-deployment-20260923/deploy.mjs.
// That script patched an existing runtime in place; this one builds a NEW instance:
//   git archive <commit> (core.autocrlf=false)  ->  <target>
//   + junctions node_modules, server/node_modules -> the source repository's
//   + shared/local-runtime.json ports rewritten (the ONLY source file changed)
//   + optional COPY of an app-data tree (never a link), secrets excluded
//   + data/models.json written without any API key (relay-only / empty / absent)
//   + npm run build inside the instance, release fingerprint recorded and re-derived.
//
// Usage (all paths absolute or relative to the current directory; Chinese paths only as arguments):
//   node tools/lightweight/instance/deploy.mjs deploy --target=<dir> [--commit=<rev>]
//        --frontend-port=5177 --backend-port=8791 --relay-port=9806
//        [--app-data=<dir>|none] [--exclude=<relative path>]... [--models=relay|empty|none]
//        [--workspace=rebase|keep] [--skip-build]
//   node tools/lightweight/instance/deploy.mjs verify --target=<dir>
//
// Records are written to <target>/.lightweight-instance/ (a dot directory: outside every release source root).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCHEMA = "autophysicist-lightweight-instance-deploy-v1";
const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
// Ports that belong to other instances. Never deploy an instance onto them.
const PROTECTED_PORTS = new Set([5174, 5175, 5176, 8788, 8789, 8790, 9803, 9804, 9805]);
const DEFAULT_EXCLUDES = ["model-key.bin"];
// Names that must never be copied into an isolated instance even when not listed explicitly.
const SECRET_NAME = /(^|\/)(model-key\.bin|[^/]*\.(pem|pfx|p12|key)|\.env(\.[^/]*)?|credentials?(\.[^/]*)?|[^/]*secret[^/]*)$/i;
// Content that indicates a stored credential. Scanned in text-like files only.
const SECRET_CONTENT = /"(apiKey|api_key|encryptedApiKey)"\s*:\s*"[^"]{8,}"|\bsk-[A-Za-z0-9]{24,}|Bearer [A-Za-z0-9._-]{20,}|enc-v1:[A-Za-z0-9+/=]+:/;
const TEXT_LIKE = /\.(json|jsonl|txt|md|log|tex|csv|tsv|yml|yaml|ini|cfg|toml)$/i;

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const gitBlobSha1 = bytes => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const now = () => new Date().toISOString();

function fail(message) { throw new Error(message); }
function inside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}
async function exists(file) { try { await fs.lstat(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } }

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const options = { mode, exclude: [] };
  for (const arg of rest) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) fail(`Unknown argument: ${arg}`);
    const [, key, value] = match;
    if (key === "exclude") { if (!value) fail("--exclude needs a relative path"); options.exclude.push(value); continue; }
    if (key === "skip-build") { options.skipBuild = true; continue; }
    if (!["target", "commit", "frontend-port", "backend-port", "relay-port", "app-data", "models", "workspace", "repo"].includes(key))
      fail(`Unknown option --${key}`);
    if (value === undefined || value === "") fail(`--${key} needs a value`);
    if (Object.hasOwn(options, key)) fail(`Duplicate option --${key}`);
    options[key] = value;
  }
  if (!["deploy", "verify"].includes(mode)) fail("First argument must be deploy or verify.");
  if (!options.target) fail("--target=<instance directory> is required.");
  return options;
}

function git(repo, args, { encoding = "utf8", maxBuffer = 512 * 1024 * 1024, optionalHistoricalRefProbe = false } = {}) {
  const result = spawnSync("git", ["-C", repo, "-c", "core.autocrlf=false", "-c", "core.eol=lf", ...args],
    { encoding: encoding === "buffer" ? undefined : encoding, maxBuffer, windowsHide: true });
  if (result.error) throw result.error;
  // Only this exact metadata probe may report an absent local historical ref.
  // Corrupt refs, repository/permission errors, signals and all other commands
  // remain fatal; an explicit commit is independently resolved below.
  if (optionalHistoricalRefProbe && result.status === 2
    && args.length === 3 && args[0] === "show-ref" && args[1] === "--exists"
    && args[2] === "refs/heads/lightweight-flow") return null;
  if (result.status !== 0) fail(`git ${args.join(" ")} failed (${result.status}): ${result.stderr?.toString()}`);
  return result.stdout;
}

// ---- tar (git archive --format=tar) --------------------------------------------------------
function cstr(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end < 0 ? slice.length : end).toString("utf8");
}
function parsePax(bytes) {
  const records = {};
  let offset = 0;
  while (offset < bytes.length) {
    const space = bytes.indexOf(0x20, offset);
    if (space < 0) break;
    const length = Number(bytes.subarray(offset, space).toString("ascii"));
    if (!Number.isSafeInteger(length) || length <= 0) fail("Malformed pax record");
    const record = bytes.subarray(space + 1, offset + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    records[record.slice(0, equals)] = record.slice(equals + 1);
    offset += length;
  }
  return records;
}
function safeRelative(name) {
  if (!name || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name)) fail(`Unsafe archive path: ${name}`);
  const parts = name.replace(/\/$/, "").split("/");
  if (parts.some(part => !part || part === "." || part === "..")) fail(`Unsafe archive path: ${name}`);
  return parts.join("/");
}
function parseTar(buffer) {
  const entries = [];
  let offset = 0, pax = {}, globalPax = {};
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    let sum = 0;
    for (let index = 0; index < 512; index += 1) sum += index >= 148 && index < 156 ? 32 : header[index];
    if (sum !== parseInt(cstr(header, 148, 8).trim(), 8)) fail(`Tar header checksum mismatch at ${offset}`);
    const size = parseInt(cstr(header, 124, 12).trim() || "0", 8);
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    const name = cstr(header, 0, 100), prefix = cstr(header, 345, 155);
    const data = buffer.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === "g") { globalPax = { ...globalPax, ...parsePax(data) }; continue; }
    if (type === "x") { pax = parsePax(data); continue; }
    const full = pax.path ?? (prefix ? `${prefix}/${name}` : name);
    pax = {};
    if (type === "5") { entries.push({ type: "dir", path: safeRelative(full) }); continue; }
    if (type !== "0") fail(`Unsupported tar entry type ${type} for ${full} (links/devices are not deployed)`);
    entries.push({ type: "file", path: safeRelative(full), mode: parseInt(cstr(header, 100, 8).trim() || "0", 8), bytes: Buffer.from(data) });
  }
  return { entries, globalPax };
}

// ---- app-data copy with manifest ------------------------------------------------------------
async function walkFiles(root) {
  const files = [], refused = [];
  async function visit(directory, relative) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const abs = path.join(directory, entry.name), rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) { refused.push({ path: rel, reason: "link_or_junction" }); continue; }
      if (entry.isDirectory()) await visit(abs, rel);
      else if (entry.isFile()) files.push(rel);
      else refused.push({ path: rel, reason: "not_a_regular_file" });
    }
  }
  await visit(root, "");
  return { files: files.sort(), refused };
}
function manifestText(rows) { return rows.map(row => `${row.path}\t${row.size}\t${row.sha256}`).sort().join("\n") + "\n"; }

async function copyAppData(source, destination, excludes, recordDir) {
  const started = Date.now();
  const { files, refused } = await walkFiles(source);
  if (refused.length) fail(`app-data source contains links or special files; refusing to copy: ${JSON.stringify(refused.slice(0, 10))}`);
  const excluded = [], copied = [], secretHits = [];
  for (const rel of files) {
    const src = path.join(source, ...rel.split("/"));
    const stat = await fs.stat(src);
    if (excludes.includes(rel)) { excluded.push({ path: rel, size: stat.size, reason: "explicit_exclude" }); continue; }
    if (SECRET_NAME.test(rel)) { excluded.push({ path: rel, size: stat.size, reason: "secret_name_pattern" }); continue; }
    const dst = path.join(destination, ...rel.split("/"));
    await fs.mkdir(path.dirname(dst), { recursive: true });
    await fs.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
    copied.push({ rel, src, dst, size: stat.size });
  }
  const copyMs = Date.now() - started;
  // Verification pass: hash source and destination independently; scan text-like files for credentials.
  const verifyStarted = Date.now();
  const rows = [], sourceRows = [];
  for (const item of copied) {
    const [srcBytes, dstBytes] = await Promise.all([fs.readFile(item.src), fs.readFile(item.dst)]);
    const srcSha = sha256(srcBytes), dstSha = sha256(dstBytes);
    if (srcSha !== dstSha || srcBytes.length !== dstBytes.length) fail(`Copy mismatch (source changed during copy?): ${item.rel}`);
    if (TEXT_LIKE.test(item.rel) && dstBytes.length <= 64 * 1024 * 1024 && SECRET_CONTENT.test(dstBytes.toString("latin1"))) secretHits.push(item.rel);
    rows.push({ path: item.rel, size: dstBytes.length, sha256: dstSha });
    sourceRows.push({ path: item.rel, size: srcBytes.length, sha256: srcSha });
  }
  if (secretHits.length) {
    for (const rel of secretHits) await fs.rm(path.join(destination, ...rel.split("/")));
    fail(`Credential-like content found and removed from the copy; review before retrying: ${JSON.stringify(secretHits.slice(0, 20))}`);
  }
  const text = manifestText(rows);
  await fs.writeFile(path.join(recordDir, "app-data-manifest.tsv"), text, "utf8");
  // Subset manifests per top-level directory make cross-checks against M0 data manifests direct.
  const topLevel = {};
  for (const row of rows) {
    const [head, ...tail] = row.path.split("/");
    const key = tail.length ? head : ".";
    (topLevel[key] ??= { files: 0, bytes: 0, rows: [] });
    topLevel[key].files += 1; topLevel[key].bytes += row.size;
    topLevel[key].rows.push({ ...row, path: tail.length ? tail.join("/") : head });
  }
  const perTopLevel = Object.fromEntries(Object.entries(topLevel).sort().map(([key, value]) =>
    [key, { files: value.files, bytes: value.bytes, manifestSha256: sha256(manifestText(value.rows)) }]));
  return {
    source, destination, mode: "copy", linkUsed: false,
    files: rows.length, bytes: rows.reduce((total, row) => total + row.size, 0),
    manifestSha256: sha256(text), sourceManifestMatches: manifestText(sourceRows) === text,
    excluded, secretContentScan: { scannedPattern: String(SECRET_CONTENT), hits: 0 }, perTopLevel,
    copyMs, verifyMs: Date.now() - verifyStarted,
  };
}

// ---- helpers ----------------------------------------------------------------------------------
async function importFresh(file) { return import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`); }
async function releaseContractOf(instanceTools, root) {
  // Always use the deployed commit's own release-contract implementation.
  const module = await importFresh(path.join(instanceTools, "release-contract.mjs"));
  return module.createReleaseContract(root);
}
async function dotEntries(directory) {
  const result = {};
  try {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (!entry.name.startsWith(".")) continue;
      const stat = await fs.lstat(path.join(directory, entry.name));
      result[entry.name] = stat.mtime.toISOString();
    }
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  return result;
}
async function sharedDependencyProbe(repo) {
  const probe = { node_modules: await dotEntries(path.join(repo, "node_modules")), "server/node_modules": await dotEntries(path.join(repo, "server", "node_modules")) };
  try { probe.viteDepsMetadataMtime = (await fs.stat(path.join(repo, "node_modules", ".vite", "deps", "_metadata.json"))).mtime.toISOString(); } catch { probe.viteDepsMetadataMtime = null; }
  return probe;
}
function runLogged(command, args, { cwd, env, logFile }) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.stderr.on("data", chunk => chunks.push(chunk));
    child.once("error", reject);
    child.once("close", async code => {
      const bytes = Buffer.concat(chunks);
      await fs.writeFile(logFile, bytes);
      resolve({ exitCode: code, durationMs: Date.now() - started, logFile, logSha256: sha256(bytes), logBytes: bytes.length });
    });
  });
}
function childEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(NODE_TEST_CONTEXT|PORT)$/i.test(key)) delete env[key];
  return env;
}
function npmCli() {
  const candidate = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  return candidate;
}

// ---- deploy -----------------------------------------------------------------------------------
async function deploy(options) {
  const timings = {};
  const t0 = Date.now();
  const repo = path.resolve(options.repo ?? SCRIPT_ROOT);
  const target = path.resolve(options.target);
  if (!await exists(path.join(repo, ".git"))) fail(`Not a git repository root: ${repo}`);
  if (!inside(path.join(repo, "output"), target)) fail("The instance directory must be inside <repo>/output/.");
  for (const forbidden of [path.join(repo, "app-data"), path.join(repo, "output", "readability-validation-20260921")])
    if (target === forbidden || inside(forbidden, target)) fail(`Refusing to deploy into a protected data root: ${forbidden}`);
  if (await exists(target)) {
    const stat = await fs.lstat(target);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (await fs.readdir(target)).length) fail("Target exists and is not an empty real directory; deployments never overwrite.");
  }
  const ports = { frontendPort: Number(options["frontend-port"]), backendPort: Number(options["backend-port"]), relayPort: Number(options["relay-port"]) };
  for (const [name, port] of Object.entries(ports)) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`--${name.replace("Port", "")}-port must be an integer port.`);
    if (PROTECTED_PORTS.has(port)) fail(`Port ${port} belongs to another instance and is refused.`);
  }
  if (new Set(Object.values(ports)).size !== 3) fail("The three ports must be distinct.");
  const modelsMode = options.models ?? "relay";
  if (!["relay", "empty", "none"].includes(modelsMode)) fail("--models must be relay, empty or none.");
  const workspaceMode = options.workspace ?? "rebase";
  if (!["rebase", "keep"].includes(workspaceMode)) fail("--workspace must be rebase or keep.");
  const appDataSource = options["app-data"] && options["app-data"] !== "none" ? path.resolve(options["app-data"]) : null;
  if (appDataSource && (appDataSource === target || inside(target, appDataSource) || inside(appDataSource, target))) fail("app-data source and target must not nest.");
  const excludes = [...new Set([...DEFAULT_EXCLUDES, ...options.exclude.map(value => value.replace(/\\/g, "/"))])];

  const commitRef = options.commit ?? "refs/heads/lightweight-flow";
  const commit = git(repo, ["rev-parse", "--verify", `${commitRef}^{commit}`]).trim();
  const tree = git(repo, ["rev-parse", "--verify", `${commit}^{tree}`]).trim();
  const historicalRefPresent = options.commit === undefined || git(repo, ["show-ref", "--exists", "refs/heads/lightweight-flow"],
    { optionalHistoricalRefProbe: true }) !== null;
  const branchHead = historicalRefPresent ? git(repo, ["rev-parse", "--verify", "refs/heads/lightweight-flow^{commit}"]).trim() : null;
  const tagsAtCommit = git(repo, ["tag", "--points-at", commit]).split("\n").filter(Boolean);

  // 1. Extract git archive.
  let t = Date.now();
  await fs.mkdir(target, { recursive: true });
  const recordDir = path.join(target, ".lightweight-instance");
  await fs.mkdir(recordDir);
  const archive = git(repo, ["archive", "--format=tar", commit], { encoding: "buffer" });
  const { entries, globalPax } = parseTar(archive);
  if (globalPax.comment && globalPax.comment !== commit) fail(`Archive global header names ${globalPax.comment}, expected ${commit}`);
  const archiveRows = [];
  for (const entry of entries) {
    const destination = path.join(target, ...entry.path.split("/"));
    if (entry.type === "dir") { await fs.mkdir(destination, { recursive: true }); continue; }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, entry.bytes, { flag: "wx" });
    archiveRows.push({ path: entry.path, size: entry.bytes.length, sha256: sha256(entry.bytes), gitSha1: gitBlobSha1(entry.bytes) });
  }
  // Verify every extracted file against the commit's tree listing.
  const listing = git(repo, ["ls-tree", "-r", "-z", "-l", "--full-tree", commit]).split("\0").filter(Boolean).map(line => {
    const [meta, file] = line.split("\t"); const [mode, type, oid, size] = meta.split(/\s+/);
    return { mode, type, oid, size: Number(size), path: file };
  });
  if (listing.some(item => item.type !== "blob" || !["100644", "100755"].includes(item.mode))) fail("Commit tree contains links/submodules; not supported.");
  const byPath = new Map(archiveRows.map(row => [row.path, row]));
  const mismatches = listing.filter(item => byPath.get(item.path)?.gitSha1 !== item.oid || byPath.get(item.path)?.size !== item.size).map(item => item.path);
  if (mismatches.length || listing.length !== archiveRows.length) fail(`Extracted tree differs from ${commit}: ${JSON.stringify(mismatches.slice(0, 20))}`);
  const archiveManifest = manifestText(archiveRows);
  await fs.writeFile(path.join(recordDir, "archive-files.tsv"), archiveManifest, "utf8");
  timings.extractMs = Date.now() - t;

  // 2. Fingerprint of the untouched exported tree.
  const instanceTools = path.join(target, "tools");
  const pristineContract = await releaseContractOf(instanceTools, target);

  // 3. The single source change: shared/local-runtime.json ports.
  const runtimeFile = path.join(target, "shared", "local-runtime.json");
  const runtimeBefore = await fs.readFile(runtimeFile);
  const profile = JSON.parse(runtimeBefore.toString("utf8"));
  const originalPorts = { frontendPort: profile.frontendPort, backendPort: profile.backendPort, relayPort: profile.relayPort };
  const rewritten = { ...profile, ...ports };
  const runtimeAfter = Buffer.from(`${JSON.stringify(rewritten, null, 2)}\n`, "utf8");
  await fs.writeFile(runtimeFile, runtimeAfter);
  const runtimeModule = await importFresh(path.join(target, "shared", "local-runtime.mjs"));
  runtimeModule.validateLocalRuntimeProfile(JSON.parse(runtimeAfter.toString("utf8")));
  const overrideContract = await releaseContractOf(instanceTools, target);
  const diffText = [`--- a/shared/local-runtime.json (commit ${commit}, sha256 ${sha256(runtimeBefore)})`,
    `+++ b/shared/local-runtime.json (instance, sha256 ${sha256(runtimeAfter)})`,
    ...runtimeBefore.toString("utf8").split("\n").map(line => `-${line}`), ...runtimeAfter.toString("utf8").split("\n").map(line => `+${line}`)].join("\n") + "\n";
  await fs.writeFile(path.join(recordDir, "local-runtime.override.diff"), diffText, "utf8");

  // 4. Junctions to the source repository's dependencies (as the 2026-09-21 isolated instance did).
  const junctions = [];
  for (const relative of ["node_modules", "server/node_modules"]) {
    const link = path.join(target, ...relative.split("/")), destination = path.join(repo, ...relative.split("/"));
    if (!(await fs.stat(destination)).isDirectory()) fail(`Dependency directory missing: ${destination}`);
    if (await exists(link)) fail(`Archive unexpectedly contains ${relative}`);
    await fs.symlink(destination, link, "junction");
    const linkStat = await fs.lstat(link);
    junctions.push({ link: relative, target: destination, isLink: linkStat.isSymbolicLink(), realpath: await fs.realpath(link) });
    if (path.resolve(await fs.realpath(link)) !== path.resolve(await fs.realpath(destination))) fail(`Junction ${relative} does not resolve to ${destination}`);
  }

  // 5. Keyless model registry.
  const capacity = await importFresh(path.join(target, "shared", "model-capacity.mjs"));
  const modelsFile = path.join(target, "data", "models.json");
  let models = null;
  if (await exists(modelsFile)) fail("The exported tree unexpectedly contains data/models.json.");
  if (modelsMode === "relay") models = [{ id: "codex-live", label: "Codex Live", provider: "openai-compatible", model: "codex-live",
    baseUrl: `http://127.0.0.1:${ports.relayPort}/v1`, contextWindowTokens: capacity.MODEL_CAPACITY_POLICY.contextTokens,
    maxOutputTokens: capacity.MODEL_CAPACITY_POLICY.maxOutputTokens }];
  if (modelsMode === "empty") models = [];
  let modelsRecord = { mode: modelsMode, file: null };
  if (models) {
    const bytes = Buffer.from(`${JSON.stringify(models, null, 2)}\n`, "utf8");
    if (SECRET_CONTENT.test(bytes.toString("utf8")) || /apiKey|apiKeyEnv/.test(bytes.toString("utf8"))) fail("Model registry must be keyless.");
    await fs.writeFile(modelsFile, bytes, { flag: "wx" });
    modelsRecord = { mode: modelsMode, file: "data/models.json", sha256: sha256(bytes), models: models.map(model => ({ id: model.id, baseUrl: model.baseUrl })), apiKeys: 0 };
  }

  // 6. app-data copy.
  t = Date.now();
  let appData = { mode: "none" };
  if (appDataSource) {
    appData = await copyAppData(appDataSource, path.join(target, "app-data"), excludes, recordDir);
    if (workspaceMode === "rebase") {
      const workspace = path.join(target, "research-workspace");
      await fs.mkdir(workspace, { recursive: true });
      appData.workspaceRebase = [];
      for (const name of ["settings.json", "settings.json.bak"]) {
        const file = path.join(target, "app-data", name);
        if (!await exists(file)) continue;
        const before = await fs.readFile(file);
        const value = JSON.parse(before.toString("utf8"));
        const previous = value.workspacePath;
        value.workspacePath = workspace;
        const after = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
        await fs.writeFile(file, after);
        appData.workspaceRebase.push({ file: `app-data/${name}`, previousWorkspacePath: previous, workspacePath: workspace,
          beforeSha256: sha256(before), afterSha256: sha256(after), otherFieldsUnchanged: true });
      }
    }
  }
  timings.appDataMs = Date.now() - t;

  // 7. Build inside the instance.
  const dependencyProbeBefore = await sharedDependencyProbe(repo);
  let build = { skipped: true };
  t = Date.now();
  if (!options.skipBuild) {
    build = await runLogged(process.execPath, [npmCli(), "run", "build"], { cwd: target, env: childEnv(), logFile: path.join(recordDir, "build.log") });
    if (build.exitCode !== 0) {
      await fs.writeFile(path.join(recordDir, "deploy-record.partial.json"), JSON.stringify({ schemaVersion: SCHEMA, failedAt: "build", build }, null, 2) + "\n");
      fail(`npm run build failed (exit ${build.exitCode}); see ${build.logFile}`);
    }
  }
  timings.buildMs = Date.now() - t;
  const dependencyProbeAfter = await sharedDependencyProbe(repo);

  // 8. Release identity of the built instance, and an independent re-derivation.
  let release = { pristine: pristineContract, expectedAfterOverride: overrideContract };
  if (!options.skipBuild) {
    const checkBuild = await runLogged(process.execPath, [path.join(target, "tools", "release-contract.mjs"), "--check-build", "--root", target],
      { cwd: target, env: childEnv(), logFile: path.join(recordDir, "release-check-build.log") });
    if (checkBuild.exitCode !== 0) fail("release-contract --check-build failed for the built instance.");
    const built = await releaseContractOf(instanceTools, target);
    // Re-derivation: a second, independent export of the same commit with only local-runtime.json replaced.
    const verifyTree = path.join(recordDir, "expected-tree");
    await fs.mkdir(verifyTree);
    for (const entry of parseTar(git(repo, ["archive", "--format=tar", commit], { encoding: "buffer" })).entries) {
      const destination = path.join(verifyTree, ...entry.path.split("/"));
      if (entry.type === "dir") { await fs.mkdir(destination, { recursive: true }); continue; }
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, entry.bytes, { flag: "wx" });
    }
    await fs.writeFile(path.join(verifyTree, "shared", "local-runtime.json"), runtimeAfter);
    const rederived = await releaseContractOf(path.join(verifyTree, "tools"), verifyTree);
    await fs.rm(verifyTree, { recursive: true, force: true });
    release = { ...release, built, rederivedFromExportPlusOverride: rederived,
      checkBuild: { exitCode: checkBuild.exitCode, output: (await fs.readFile(checkBuild.logFile, "utf8")).trim() },
      builtEqualsRederived: built.fingerprint === rederived.fingerprint,
      builtEqualsExpectedAfterOverride: built.fingerprint === overrideContract.fingerprint,
      pristineDiffersOnlyBecauseOfOverride: pristineContract.fingerprint !== built.fingerprint && pristineContract.workflowFingerprint === built.workflowFingerprint
        && pristineContract.capacityFingerprint === built.capacityFingerprint && pristineContract.sourceFileCount === built.sourceFileCount };
    if (!release.builtEqualsRederived) fail("Built instance fingerprint differs from the re-derived export+override fingerprint.");
  }

  timings.totalMs = Date.now() - t0;
  const record = {
    schemaVersion: SCHEMA, deployedAt: now(), repo, target, commit, commitRef, tree, lightweightFlowHead: branchHead, tagsAtCommit,
    archive: { format: "tar", gitConfig: { "core.autocrlf": "false", "core.eol": "lf" }, files: archiveRows.length,
      bytes: archiveRows.reduce((total, row) => total + row.size, 0), manifestSha256: sha256(archiveManifest), verifiedAgainstLsTree: true, globalHeaderCommit: globalPax.comment ?? null },
    ports, originalPorts,
    localRuntimeOverride: { file: "shared/local-runtime.json", beforeSha256: sha256(runtimeBefore), afterSha256: sha256(runtimeAfter),
      before: runtimeBefore.toString("utf8"), after: runtimeAfter.toString("utf8"),
      explanation: "shared/ is a release source root (tools/release-contract.mjs RELEASE_SOURCE_ROOTS) and .json is a source extension, so the port rewrite changes sourceFingerprint and therefore the release fingerprint. It is the only source file that differs from the commit; build outputs (release-contract.generated.*, dist, server/dist) are regenerated from the rewritten tree." },
    junctions, models: modelsRecord, appData, build, release,
    sharedDependencyProbe: { before: dependencyProbeBefore, after: dependencyProbeAfter,
      unchanged: JSON.stringify(dependencyProbeBefore) === JSON.stringify(dependencyProbeAfter) },
    timings,
  };
  await fs.writeFile(path.join(recordDir, "deploy-record.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  return record;
}

// ---- verify -----------------------------------------------------------------------------------
async function verify(options) {
  const target = path.resolve(options.target);
  const record = JSON.parse(await fs.readFile(path.join(target, ".lightweight-instance", "deploy-record.json"), "utf8"));
  const runtimeBytes = await fs.readFile(path.join(target, "shared", "local-runtime.json"));
  const current = await releaseContractOf(path.join(target, "tools"), target);
  const junctions = [];
  for (const item of record.junctions) junctions.push({ ...item, currentRealpath: await fs.realpath(path.join(target, ...item.link.split("/"))) });
  const result = {
    target, commit: record.commit, recordedFingerprint: record.release.built?.fingerprint ?? null, currentFingerprint: current.fingerprint,
    fingerprintUnchanged: current.fingerprint === record.release.built?.fingerprint,
    localRuntimeUnchanged: sha256(runtimeBytes) === record.localRuntimeOverride.afterSha256,
    junctionsUnchanged: junctions.every(item => path.resolve(item.currentRealpath) === path.resolve(item.realpath)),
    ports: record.ports,
  };
  return result;
}

const options = parseArgs(process.argv.slice(2));
try {
  const result = options.mode === "deploy" ? await deploy(options) : await verify(options);
  const printable = options.mode === "deploy" ? { ...result, localRuntimeOverride: { ...result.localRuntimeOverride, before: undefined, after: undefined } } : result;
  console.log(JSON.stringify(printable, null, 2));
  if (options.mode === "verify" && !(result.fingerprintUnchanged && result.localRuntimeUnchanged && result.junctionsUnchanged)) process.exitCode = 1;
} catch (error) {
  console.error(error.stack ?? String(error));
  process.exitCode = 1;
}
