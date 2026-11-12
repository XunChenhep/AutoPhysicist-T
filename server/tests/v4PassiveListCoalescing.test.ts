/** Synthetic in-memory concurrency tests. No filesystem, provider or science execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import type { V4SessionList, V4Store } from "../src/v4/types.js";
const empty = (): V4SessionList => ({ schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: [], issues: [] });
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture() {
  const reads: ReturnType<typeof deferred<V4SessionList>>[] = [];
  const store: V4Store = { rootPath: "synthetic-in-memory-only", list: () => { const read = deferred<V4SessionList>(); reads.push(read); return read.promise; },
    read: async () => null, create: async () => {}, commit: async () => {} };
  const controller = new V4Controller({ store, provider: { mode: "simulation", complete: async () => { throw new Error("No API allowed"); } } });
  return { store, controller, reads };
}
test("overlapping passive lists share only one scan and never share mutable results or a completed cache", async () => {
  const f = fixture(), first = f.controller.list(), second = f.controller.list();
  assert.equal(f.reads.length, 1);
  const value = empty(); value.issues.push({ sessionId: "corrupt", code: "integrity_error", message: "Visible failure" });
  f.reads[0].resolve(value);
  const [a, b] = await Promise.all([first, second]); a.issues.length = 0;
  assert.equal(b.issues.length, 1); assert.equal(value.issues.length, 1);
  const third = f.controller.list(); assert.equal(f.reads.length, 2); f.reads[1].resolve(empty()); await third;
  f.controller.dispose();
});
test("failed metadata scans reject all overlapping callers and a later call retries an actual scan", async () => {
  const f = fixture(), first = f.controller.list(), second = f.controller.list();
  const rejected = Promise.all([assert.rejects(first, /damaged/), assert.rejects(second, /damaged/)]);
  f.reads[0].reject(new Error("damaged metadata")); await rejected;
  const next = f.controller.list(); assert.equal(f.reads.length, 2); f.reads[1].resolve(empty()); await next;
  f.controller.dispose();
});
for (const failure of [false, true]) test(`publication invalidates scans before and after the write, including failure=${failure}`, async () => {
  const f = fixture(), publication = deferred<void>();
  f.store.create = () => publication.promise;
  const before = f.controller.list();
  const writing = f.controller.create({ seed: { synthetic: true } });
  const during = f.controller.list(); assert.equal(f.reads.length, 2);
  if (failure) { const rejected = assert.rejects(writing, /publication failed/); publication.reject(new Error("publication failed")); await rejected; }
  else { publication.resolve(); await writing; }
  const after = f.controller.list(); assert.equal(f.reads.length, 3);
  f.reads[0].resolve(empty()); f.reads[1].resolve(empty()); await Promise.all([before, during]);
  const overlappingAfter = f.controller.list(); assert.equal(f.reads.length, 3, "Older completion must not clear the newer scan");
  f.reads[2].resolve(empty()); await Promise.all([after, overlappingAfter]); f.controller.dispose();
});
