// Reuse only a canonical-path observation with its exact, freshly checked stat face.
// No file bytes, parsed proof, permission or qualification result is cached.
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { proofReadWindow } from "./proofReadWindow.mjs";

// All faces are private observations from lstat({ bigint: true }), never JSON
// or caller-supplied frames. Retain those exact primitives without allocating
// eight decimal strings for every real stat; no precision is discarded.
const face = stat => ({ dev: stat.dev, ino: stat.ino, mode: stat.mode, nlink: stat.nlink,
  size: stat.size, birthtimeNs: stat.birthtimeNs, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs });
const directoryIdentity = face => Object.fromEntries(["dev", "ino", "mode", "birthtimeNs"].map(key => [key, face[key]]));
// These operands are private real BigInt stat primitives, not JSON or caller
// frames. Compare the original file-eight / directory-four fields directly;
// the genuine end still acquires both stats and canonicality independently.
const sameEndIdentity = (stat, observed) => {
  const expected = observed.face;
  return stat.dev === expected.dev && stat.ino === expected.ino && stat.mode === expected.mode
    && (observed.directory ? stat.birthtimeNs === expected.birthtimeNs
      : stat.nlink === expected.nlink && stat.size === expected.size && stat.birthtimeNs === expected.birthtimeNs
        && stat.mtimeNs === expected.mtimeNs && stat.ctimeNs === expected.ctimeNs);
};
const sameObservation = (a, b) => a.directory === b.directory && a.face.dev === b.face.dev && a.face.ino === b.face.ino
  && a.face.mode === b.face.mode && a.face.nlink === b.face.nlink && a.face.size === b.face.size
  && a.face.birthtimeNs === b.face.birthtimeNs && a.face.mtimeNs === b.face.mtimeNs && a.face.ctimeNs === b.face.ctimeNs;

export function plainPathWindow({ need, samePath, work = null }) {
  const observations = new Map();
  const pathPlans = new Map(); // Derived syntax only, not filesystem facts.
  const resolving = new Map();
  const queuedAncestors = new Map();
  let readyAncestors = [], ancestorBatchScheduled = false;
  const statQueue = [];
  let statCursor = 0;
  let activeStats = 0;
  const jobs = new Set();
  let closed = false, ending = false, failed = null;
  function pumpStats() {
    while (activeStats < 8 && statCursor < statQueue.length) {
      const next = statQueue[statCursor]; statQueue[statCursor++] = undefined;
      if (statCursor === statQueue.length) { statQueue.length = 0; statCursor = 0; }
      activeStats++;
      let operation;
      try {
        next.onDispatch?.();
        if (work) {
          work.statChecks = (work.statChecks ?? 0) + 1;
          work.maxActiveStats = Math.max(work.maxActiveStats ?? 0, activeStats);
        }
        operation = fs.lstat(next.file, { bigint: true });
      } catch (error) { activeStats--; next.reject(error); continue; }
      void operation.then(value => { activeStats--; next.resolve(value); pumpStats(); }, error => { activeStats--; next.reject(error); pumpStats(); });
    }
  }
  function scheduleStat(file, onDispatch = null) {
    return new Promise((resolve, reject) => { statQueue.push({ file, onDispatch, resolve, reject }); pumpStats(); });
  }
  function freshStat(file, ancestor) {
    if (work) work.statRequests = (work.statRequests ?? 0) + 1;
    if (!ancestor) return scheduleStat(file);
    const waiting = queuedAncestors.get(file);
    if (waiting) {
      if (work) work.ancestorQueuedJoins = (work.ancestorQueuedJoins ?? 0) + 1;
      return waiting.promise;
    }
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const entry = { promise }; queuedAncestors.set(file, entry);
    readyAncestors.push({ file, entry, resolve, reject });
    if (!ancestorBatchScheduled) {
      ancestorBatchScheduled = true;
      setImmediate(() => {
        const ready = readyAncestors; readyAncestors = []; ancestorBatchScheduled = false;
        for (const next of ready) {
          // Remove BEFORE actual dispatch, not when the ready batch is flushed:
          // a scheduler-queued operation may still accept only pre-dispatch joiners.
          scheduleStat(next.file, () => { if (queuedAncestors.get(next.file) === next.entry) queuedAncestors.delete(next.file); }).then(next.resolve, next.reject);
        }
      });
    }
    return promise;
  }
  function check(file) {
    if (closed || ending) {
      const problem = new Error("Plain-path window is closing or closed."); failed ??= problem;
      return Promise.reject(problem);
    }
    const job = observe(file);
    jobs.add(job);
    void job.then(() => jobs.delete(job), error => { failed ??= error; jobs.delete(job); });
    return job;
  }
  async function observe(file) {
    need(!closed && typeof file === "string" && path.isAbsolute(file), "Open plain-path window and absolute evidence required.");
    try {
      const leaf = path.resolve(file);
      let entries = pathPlans.get(leaf);
      if (!entries) {
        entries = [];
        for (let at = leaf;;) {
          entries.push(at);
          const parent = path.dirname(at); if (parent === at) break; at = parent;
        }
        pathPlans.set(leaf, entries);
      }
      // Register the fixed batch before awaiting, drain all real sampling, then
      // retain original leaf-to-root guard/error priority. No content is read here.
      const sampled = await Promise.allSettled(entries.map(at => freshStat(at, at !== leaf)));
      for (const [index, at] of entries.entries()) {
        if (sampled[index].status === "rejected") throw sampled[index].reason;
        const stat = sampled[index].value;
        need(!stat.isSymbolicLink(), "Redirected evidence path.");
        const now = { face: face(stat), directory: stat.isDirectory() }, old = observations.get(at);
        if (!old || !sameObservation(old, now)) {
          if (old?.directory) need(now.directory && isDeepStrictEqual(directoryIdentity(old.face), directoryIdentity(now.face)), "Evidence ancestor identity changed in the proof window.");
          // Each caller awaits a real lstat dispatched after its request. Only
          // identical faces may join this separate canonical resolution.
          let pending = resolving.get(at);
          if (!pending || !sameObservation(pending.observation, now)) {
            const canonicalPath = at;
            const operation = (async () => {
              if (work) work.canonicalReads = (work.canonicalReads ?? 0) + 1;
              need(samePath(await fs.realpath(canonicalPath), canonicalPath), "Redirected evidence path.");
            })();
            pending = { observation: now, operation }; resolving.set(at, pending);
            const clear = () => { if (resolving.get(canonicalPath) === pending) resolving.delete(canonicalPath); };
            void operation.then(clear, clear);
          } else if (work) work.canonicalPendingJoins = (work.canonicalPendingJoins ?? 0) + 1;
          await pending.operation;
          observations.set(at, now);
        } else if (work) work.canonicalIdentityHits = (work.canonicalIdentityHits ?? 0) + 1;
      }
    } catch (error) { failed ??= error; throw error; }
  }
  async function end() {
    need(!closed && !ending, "Plain-path window was already ended.");
    ending = true;
    try {
      await Promise.allSettled([...jobs]);
      await proofReadWindow([...observations], async ([file, expected]) => {
        const stat = await fs.lstat(file, { bigint: true });
        // An ancestor such as the OS TEMP can gain unrelated children. That is not
        // a directory replacement; actual evidence namespaces are fenced by callers.
        need(!stat.isSymbolicLink() && stat.isDirectory() === expected.directory && sameEndIdentity(stat, expected)
          && samePath(await fs.realpath(file), file), "Evidence path identity/canonicality changed at the fresh end.");
        need(sameEndIdentity(await fs.lstat(file, { bigint: true }), expected), "Evidence path changed during its final canonical check.");
        if (work) work.endCanonicalReads = (work.endCanonicalReads ?? 0) + 1;
      });
      if (failed) throw failed;
    } finally { closed = true; observations.clear(); pathPlans.clear(); resolving.clear(); queuedAncestors.clear(); jobs.clear(); }
  }
  return { check, end };
}
