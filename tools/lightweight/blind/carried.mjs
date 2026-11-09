// Engine calls carried into a new blind instance (implementation plan M10b; blind-procedure.md section "M10b 部署（带入任务）").
// prepare-run.mjs prepare --carry-from <earlier instance> --carry-task <lw-id> copies one task and the shared cache of an
// earlier instance into the new one and writes <target>/.lightweight-instance/carry-manifest.json: every engine call of
// the task, each with the sha256 of every file of its call directory. The new blind run's run.json names the manifest
// (carriedCalls: path, sha256, call count). The audit (run.mjs) reads it through this module:
//   - a carried call is reported apart (engineCalls.carried) and is not "unmatched": no request of the new run answered it,
//     an earlier blind run did (the manifest names that run's audit-final record), or one a level further back (a chained carry,
//     M11a part B: origin carried, the manifests it came through in via), or none (origin closed: the stopped call of a closed
//     request, carried as it is under owner decision H1 (b));
//   - a carried call whose recorded files changed, vanished or gained a file, or whose directory is gone, fails audit-final;
//   - a request of the new run never binds a carried call (intake, claim and the request audit refuse it).
// The engine writes into a call's directory only while that call is the task's open call (calls.ts setStatus, saveAnswer,
// switchChannel and toolRounds.ts are only called for state.openCall; engine.ts recovery and pause exits read the open
// call's meta): a carried task has no open call (prepare refuses one), so its call directories stay byte for byte as
// carried; the first request after the deployment writes only task records (run/edits.jsonl baselines, run/*, stages/*).
// No module of this directory runs anything on import.
import { promises as fs } from "node:fs";
import path from "node:path";
import { readRegular, sha256 } from "./common.mjs";

export const CARRY_MANIFEST_SCHEMA = "lightweight-blind-carry-v1";
export const CARRY_MANIFEST_NAME = "carry-manifest.json";
export const carriedKey = (taskId, callId) => `${taskId}/${callId}`;

/**
 * Every entry below root, walked without following links (lstat): regular files (path relative to root with forward
 * slashes, size, and the times), directories, links (a symbolic link or a junction: lstat isSymbolicLink) and other
 * entries (neither a file nor a directory). Nothing is read.
 */
export async function walkTree(root) {
  const files = [], directories = [], links = [], others = [];
  const walk = async (directory, prefix) => {
    const names = (await fs.readdir(directory)).sort();
    for (const name of names) {
      const full = path.join(directory, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) links.push(rel);
      else if (info.isDirectory()) { directories.push(rel); await walk(full, rel); }
      else if (info.isFile()) files.push({ path: rel, size: info.size, mtimeMs: info.mtimeMs, atimeMs: info.atimeMs });
      else others.push(rel);
    }
  };
  await walk(path.resolve(root), "");
  return { files, directories, links, others };
}

/**
 * The files of a call directory now: relative path -> sha256 (read without following links), with the links and other
 * entries found; present false when the directory does not exist.
 */
export async function callDirectoryDigests(directory) {
  const info = await fs.lstat(directory).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!info) return { present: false, files: {}, links: [], others: [], unreadable: [] };
  if (!info.isDirectory() || info.isSymbolicLink()) return { present: true, files: {}, links: info.isSymbolicLink() ? ["."] : [], others: info.isSymbolicLink() ? [] : ["."], unreadable: [] };
  const tree = await walkTree(directory);
  const files = {}, unreadable = [];
  for (const file of tree.files) {
    try { files[file.path] = sha256(await readRegular(path.join(directory, ...file.path.split("/")))); }
    catch (error) { unreadable.push({ path: file.path, error: error.code ?? error.message }); }
  }
  return { present: true, files, links: tree.links, others: tree.others, unreadable };
}

/** A recorded file map against the files now: changed, missing and added paths. */
export function compareFiles(recorded, now) {
  const changed = [], missing = [], added = [];
  for (const [name, digest] of Object.entries(recorded)) {
    if (!Object.hasOwn(now, name)) missing.push(name);
    else if (now[name] !== digest) changed.push(name);
  }
  for (const name of Object.keys(now)) if (!Object.hasOwn(recorded, name)) added.push(name);
  return { changed, missing, added, same: changed.length === 0 && missing.length === 0 && added.length === 0 };
}

/**
 * The carried calls of a run (run.json carriedCalls), or null for a run without carried calls. The manifest must be the
 * one run.json names (its sha256) and list as many calls as run.json says; otherwise problem says why and calls is empty
 * (nothing can then be told apart as carried, so every such call fails audit-final as unmatched).
 */
export async function loadCarriedCalls(config) {
  const carried = config?.carriedCalls;
  if (!carried) return null;
  const out = { manifest: typeof carried.manifest === "string" ? carried.manifest : null, expectedSha256: carried.sha256 ?? null, expectedCalls: carried.calls ?? null,
    sha256: null, problem: null, calls: new Map(), earlier: null };
  if (!out.manifest) { out.problem = "run.json carriedCalls names no manifest file"; return out; }
  let bytes;
  try { bytes = await readRegular(out.manifest); }
  catch (error) { out.problem = `the carry manifest ${out.manifest} cannot be read (${error.code ?? error.message})`; return out; }
  out.sha256 = sha256(bytes);
  if (out.sha256 !== out.expectedSha256) { out.problem = `the carry manifest ${out.manifest} has sha256 ${out.sha256}, not the ${out.expectedSha256} run.json names (it was changed after the run was made)`; return out; }
  let manifest;
  try { manifest = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); } catch { out.problem = `the carry manifest ${out.manifest} is not JSON`; return out; }
  if (manifest?.schemaVersion !== CARRY_MANIFEST_SCHEMA || !Array.isArray(manifest.calls)) { out.problem = `the carry manifest ${out.manifest} is not a ${CARRY_MANIFEST_SCHEMA} record`; return out; }
  if (manifest.calls.length !== out.expectedCalls) { out.problem = `the carry manifest lists ${manifest.calls.length} calls, run.json says ${out.expectedCalls}`; return out; }
  for (const call of manifest.calls) {
    if (typeof call?.taskId !== "string" || typeof call?.callId !== "string" || !call.files || typeof call.files !== "object") {
      out.calls.clear();
      out.problem = "the carry manifest has a call entry without taskId, callId or files";
      return out;
    }
    out.calls.set(carriedKey(call.taskId, call.callId), call);
  }
  out.earlier = { instance: manifest.earlier?.instance ?? null, blindRun: manifest.earlierBlindRun ?? null, auditFinal: manifest.auditFinal?.file ?? null };
  out.carriedAt = typeof manifest.carriedAt === "string" ? manifest.carriedAt : null;
  // M11a part B (a chained carry): what a later carry names of this manifest (the audit-final record it rests on, its task, the
  // reading versions and delivery baselines it recorded).
  out.auditFinalRecord = manifest.auditFinal ?? null;
  out.previousManifestRecord = manifest.previousManifest ?? null;
  out.taskId = manifest.task?.taskId ?? null;
  out.readingVersions = manifest.readingVersions ?? null;
  out.deliveryBaselines = manifest.deliveryBaselines ?? null;
  return out;
}

/**
 * M11a review fix, batch 8 (a chained carry): the records of the levels further back that a carry manifest names by path and sha256,
 * each once: the audit-final record it rests on (auditFinal), the manifest it chained and that manifest's audit-final record
 * (previousManifest), and for each call it carried again the manifests and audit-final records of every level it came through (via:
 * manifest and sha256, auditFinal, boundBy.auditFinal). { kind: "audit-final" | "manifest", file, sha256, where }; file or sha256 is
 * null where the manifest names none. carried: loadCarriedCalls's result.
 */
export function recordedEarlierLevels(carried) {
  const out = [], seen = new Set();
  const add = (kind, record, where, { required = true } = {}) => {
    if (!record && !required) return;
    const file = typeof record?.file === "string" ? record.file : null, digest = typeof record?.sha256 === "string" ? record.sha256 : null;
    const key = `${kind}|${file === null ? `(none: ${where})` : process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file)}|${digest}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, file, sha256: digest, where });
  };
  add("audit-final", carried.auditFinalRecord, `the audit-final record the carry manifest ${carried.manifest} rests on (auditFinal)`);
  const previous = carried.previousManifestRecord;
  if (previous) {
    add("manifest", previous, `the carry manifest ${carried.manifest} chained (previousManifest)`);
    add("audit-final", previous.auditFinal, `the audit-final record of the manifest ${carried.manifest} chained (previousManifest.auditFinal)`);
  }
  for (const call of carried.calls.values()) {
    for (const [index, via] of (Array.isArray(call.via) ? call.via : []).entries()) {
      const where = `level ${index + 1} of the way the call ${call.callId} came (via[${index}])`;
      add("manifest", { file: via?.manifest, sha256: via?.sha256 }, `the carry manifest of ${where}`);
      add("audit-final", via?.auditFinal, `the audit-final record of ${where}`);
      add("audit-final", via?.boundBy?.auditFinal, `the audit-final record that bound the call at ${where} (boundBy.auditFinal)`);
    }
  }
  return out;
}

/**
 * Each record recordedEarlierLevels lists, compared (not recomputed) with the file on disk now: [] when every one is there, a regular
 * file, with the sha256 recorded; otherwise each that is not, { ...record, now: sha256 or null, problem }. The comparison shows only that
 * the file is the one recorded when the level was carried; whether it was forged then cannot be known.
 */
export async function recordedEarlierLevelProblems(records) {
  const problems = [];
  for (const record of records) {
    if (record.file === null || record.sha256 === null) { problems.push({ ...record, now: null, problem: "the manifest names no file and sha256 for it" }); continue; }
    if (!path.isAbsolute(record.file)) { problems.push({ ...record, now: null, problem: `${record.file} is not an absolute path` }); continue; }
    let bytes;
    try { bytes = await readRegular(record.file); }
    catch (error) { problems.push({ ...record, now: null, problem: `${record.file} cannot be read (${error.code ?? error.message})` }); continue; }
    const now = sha256(bytes);
    if (now !== record.sha256) problems.push({ ...record, now, problem: `${record.file} has sha256 ${now}, not the ${record.sha256} recorded` });
  }
  return problems;
}

/** A carried call's directory now against its recorded files: unchanged, changed (with the files) or missing (the directory is gone). */
export async function carriedCallState(tasksRoot, call) {
  const now = await callDirectoryDigests(path.join(tasksRoot, call.taskId, "calls", call.callId));
  if (!now.present) return { state: "missing" };
  const difference = compareFiles(call.files, now.files);
  const unusual = [...now.links, ...now.others, ...now.unreadable.map(item => item.path)];
  if (difference.same && unusual.length === 0) return { state: "unchanged" };
  return { state: "changed", files: { changed: difference.changed, missing: difference.missing, added: difference.added, linksOrOther: [...now.links, ...now.others],
    unreadable: now.unreadable } };
}
