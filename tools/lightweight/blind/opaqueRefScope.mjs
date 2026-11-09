// One read-only operation's opaque digest facts, never a proof/verdict cache.
// Reader-owned paths/current named before+after/pin/seen checks remain mandatory.
// Every role's original end MUST still reread all seen bytes uncached. This
// helper does not establish that source-level coupling or add a union byte end.
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { ensure } from './common.mjs';

const scopes = new AsyncLocalStorage();
const need = (ok, detail) => ensure(ok, 'OPAQUE_REF_SCOPE_CHANGED', detail);
const bigintFace = value => value && typeof value.dev === 'bigint' && typeof value.ino === 'bigint'
  && typeof value.mode === 'bigint' && typeof value.nlink === 'bigint' && typeof value.size === 'bigint'
  && typeof value.birthtimeNs === 'bigint' && typeof value.mtimeNs === 'bigint' && typeof value.ctimeNs === 'bigint';
export const sameOpaqueRefFace = (a, b) => Boolean(bigintFace(a) && b && a.dev === b.dev && a.ino === b.ino
  && a.mode === b.mode && a.nlink === b.nlink && a.size === b.size && a.birthtimeNs === b.birthtimeNs
  && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs);
const snapshotFace = before => {
  need(bigintFace(before) && before.nlink === 1n && before.size >= 0n
    && Number.isSafeInteger(Number(before.size)), 'A complete current single-link BigInt before-face is required.');
  return { dev: before.dev, ino: before.ino, mode: before.mode, nlink: before.nlink, size: before.size,
    birthtimeNs: before.birthtimeNs, mtimeNs: before.mtimeNs, ctimeNs: before.ctimeNs };
};
function poison(scope, error) {
  if (scope && !scope.failedSet) { scope.failedSet = true; scope.failed = error; }
}
export function markOpaqueScopeFailed(error) { poison(scopes.getStore(), error); }
function reading(scope) {
  if (!scope) return;
  need(scope.phase === 'reading', 'Opaque scope is closing or closed.');
  // Poison refuses the *owner result*, not unrelated scheduled reads. The
  // original proofReadWindow still executes and drains its fixed work list,
  // retaining lowest-input-index errors rather than first-completion errors.
}
function observe(readOnlyJob, scope) {
  const job = (async () => {
    try {
      reading(scope);
      if (typeof readOnlyJob !== 'function') throw new TypeError('Read-only opaque job required.');
      const result = await readOnlyJob();
      reading(scope);
      return result;
    } catch (error) { poison(scope, error); throw error; }
  })();
  if (scope) {
    scope.jobs.add(job);
    // Both observation handlers settle normally; return the tracked job itself.
    void job.then(() => scope.jobs.delete(job), error => { poison(scope, error); scope.jobs.delete(job); });
  }
  return job;
}
export function observeOpaqueScopeJob(readOnlyJob) { return observe(readOnlyJob, scopes.getStore()); }
function acquiredMaterial(value, before) {
  need(value && typeof value === 'object' && Reflect.ownKeys(value).length === 3
    && ['bytes', 'sha256', 'after'].every(key => Object.hasOwn(value, key)
      && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value')), 'Exact opaque digest acquisition data required.');
  const { bytes, sha256, after } = value;
  need(Number.isSafeInteger(bytes) && bytes >= 0 && typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256)
    && BigInt(bytes) === before.size && sameOpaqueRefFace(before, after), 'Actual opaque acquisition before/after or digest differs.');
  return { bytes, sha256 };
}
export function opaqueRefDigest(file, before, acquire) {
  const scope = scopes.getStore();
  return observe(async () => {
    need(typeof file === 'string' && path.isAbsolute(file) && typeof acquire === 'function', 'Absolute opaque path and acquisition required.');
    const expected = snapshotFace(before), target = path.resolve(file);
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    if (!scope) {
      const acquired = await acquire(), material = acquiredMaterial(acquired, expected);
      return { ...material, after: acquired.after };
    }
    const found = scope.files.get(key);
    if (found) {
      need(sameOpaqueRefFace(expected, found.face), 'Opaque identity drifted inside the read-only operation.');
      const material = found.material ?? await found.pending;
      reading(scope);
      // The first caller's actual Stat object is never retained or lent to hits.
      return { bytes: material.bytes, sha256: material.sha256, after: null };
    }
    let resolve, reject;
    const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
    void pending.then(() => {}, () => {});
    const entry = { face: expected, pending, material: null };
    scope.files.set(key, entry);
    try {
      const acquired = await acquire(), material = acquiredMaterial(acquired, expected);
      reading(scope);
      entry.material = material; entry.pending = null; resolve(material);
      return { bytes: material.bytes, sha256: material.sha256, after: acquired.after };
    } catch (error) { reject(error); throw error; }
  }, scope);
}

/** Wrap only fixed, reviewed read-only captures, never a command across writes. */
export async function withOpaqueRefScope(readOnly) {
  const current = scopes.getStore();
  if (current) return observe(readOnly, current); // Nested captures borrow; do not close the owner.
  const scope = { phase: 'reading', files: new Map(), jobs: new Set(), failedSet: false, failed: undefined };
  return scopes.run(scope, async () => {
    let result, problem, problemSet = false;
    try {
      if (typeof readOnly !== 'function') throw new TypeError('Read-only opaque operation required.');
      result = await readOnly();
    } catch (error) { problemSet = true; problem = error; poison(scope, error); }
    scope.phase = 'closing';
    try {
      while (scope.jobs.size) await Promise.allSettled([...scope.jobs]);
      if (!problemSet && scope.failedSet) { problemSet = true; problem = scope.failed; }
    } finally {
      scope.phase = 'closed'; scope.files.clear(); scope.jobs.clear();
    }
    if (problemSet) throw problem;
    return result;
  });
}
