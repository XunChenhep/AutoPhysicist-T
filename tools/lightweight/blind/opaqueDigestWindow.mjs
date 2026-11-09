// Opaque executable digests in ONE read-only gate. Not a proof/verdict cache.
// Sampling is first bytes + fresh identity at every hit + independent end bytes.
import { AsyncLocalStorage } from "node:async_hooks";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ensure, samePath, sha256 } from "./common.mjs";
import { proofReadWindow } from "./proofReadWindow.mjs";

const windows = new AsyncLocalStorage();
const CODE = "OPAQUE_DIGEST_WINDOW_CHANGED";
const need = (ok, detail) => ensure(ok, CODE, detail);
const face = stat => Object.fromEntries(["dev", "ino", "mode", "nlink", "size", "birthtimeNs", "mtimeNs", "ctimeNs"]
  .map(key => [key, String(stat[key])]));

async function identity(file) {
  const ancestors = [];
  for (let at = path.dirname(file);;) {
    const stat = await fs.lstat(at, { bigint: true });
    need(stat.isDirectory() && !stat.isSymbolicLink() && samePath(await fs.realpath(at), at), "Executable ancestor is redirected.");
    // Directory timestamps may change independently; identity, mode and birth remain bound.
    ancestors.push({ file: at, dev: String(stat.dev), ino: String(stat.ino), mode: String(stat.mode), birthtimeNs: String(stat.birthtimeNs) });
    const parent = path.dirname(at); if (parent === at) break; at = parent;
  }
  const stat = await fs.lstat(file, { bigint: true });
  need(stat.isFile() && !stat.isSymbolicLink() && samePath(await fs.realpath(file), file), "Executable is not a plain regular file.");
  return { file: face(stat), ancestors };
}

async function acquire(file, work, phase) {
  const before = await identity(file);
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let raw;
  try {
    need(isDeepStrictEqual(face(await handle.stat({ bigint: true })), before.file), "Executable handle differs from its path.");
    raw = await handle.readFile();
    need(isDeepStrictEqual(face(await handle.stat({ bigint: true })), before.file), "Executable changed while hashed.");
  } finally { await handle.close(); }
  need(isDeepStrictEqual(await identity(file), before) && raw.length === Number(before.file.size), "Executable identity changed while hashed.");
  if (work) { work[phase] = (work[phase] ?? 0) + 1; work.bytesRead = (work.bytesRead ?? 0) + raw.length; }
  return { identity: before, sha256: sha256(raw) }; // Never retain bytes or parsed/qualified data.
}

/** Every semantic expected-hash check is still performed by the original caller. */
export function opaqueExecutableDigest(file) {
  const window = windows.getStore();
  if (window && window.phase !== "reading") {
    const problem = new Error("Digest scope is already closing or closed."); window.failed ??= problem;
    return Promise.reject(problem);
  }
  const job = digest(file, window);
  if (window) {
    window.jobs.add(job);
    void job.then(() => window.jobs.delete(job), error => { window.failed ??= error; window.jobs.delete(job); });
  }
  return job;
}
async function digest(file, window) {
  need(typeof file === "string" && path.isAbsolute(file), "Absolute executable path required.");
  const target = path.resolve(file);
  if (!window) return (await acquire(target, null, "initialReads")).sha256;
  need(window.phase === "reading", "Digest scope is already closing or closed.");
  try {
    const key = process.platform === "win32" ? target.toLowerCase() : target;
    const found = window.files.get(key);
    if (!found) {
      const pending = acquire(target, window.work, "initialReads");
      window.files.set(key, { file: target, pending });
      const observed = await pending;
      need(window.phase === "reading", "Unawaited executable read outlived its read-only gate.");
      return observed.sha256;
    }
    const observed = await found.pending;
    need(isDeepStrictEqual(await identity(found.file), observed.identity), "Executable identity drifted at a repeated reference.");
    need(window.phase === "reading", "Unawaited executable identity check outlived its read-only gate.");
    if (window.work) window.work.repeatedReferences = (window.work.repeatedReferences ?? 0) + 1;
    return observed.sha256;
  } catch (error) { window.failed ??= error; throw error; }
}

/** Call ONLY around a read-only gate; finish completes before its caller can write. */
export async function withOpaqueDigestWindow(readOnly, { work = null } = {}) {
  if (typeof readOnly !== "function") throw new TypeError("Read-only gate required.");
  const current = windows.getStore();
  if (current) { need(current.phase === "reading", "Cannot re-enter a closing digest scope."); return readOnly(); }
  const window = { phase: "reading", files: new Map(), jobs: new Set(), failed: null, work };
  return windows.run(window, async () => {
    let result, problem;
    try { result = await readOnly(); } catch (error) { problem = error; }
    window.phase = "closing";
    try {
      await Promise.allSettled([...window.jobs]);
      // Every launched initial read and every independent end read settles on failure too.
      const rows = [...window.files.values()];
      const observed = await Promise.allSettled(rows.map(row => row.pending));
      await proofReadWindow(rows, async (row, index) => {
        if (observed[index].status !== "fulfilled") throw observed[index].reason;
        const end = await acquire(row.file, work, "endReads");
        need(isDeepStrictEqual(end, observed[index].value), "Executable digest/identity changed at the fresh end.");
      });
      if (window.failed) throw window.failed;
    } catch (error) { problem ??= error; }
    finally { window.phase = "closed"; window.files.clear(); window.jobs.clear(); }
    if (problem) throw problem;
    return result;
  });
}
