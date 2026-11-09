import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { V4Controller, V4CommandConflictError } from "../src/v4/controller.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4Command, V4Session, V4Store } from "../src/v4/types.js";

/** Transparent test-only CAS store; it never imports legacy storage or writes a file. */
class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-v4-command-cap";
  private session: V4Session | null = null;
  commits = 0;
  async create(session: V4Session): Promise<void> {
    if (this.session) throw new V4StoreConflictError();
    assert.equal(session.revision, 0);
    this.session = structuredClone(session);
  }
  async read(id: string): Promise<V4Session | null> {
    return this.session?.id === id ? structuredClone(this.session) : null;
  }
  async commit(id: string, revision: number, next: V4Session): Promise<void> {
    if (this.session?.id !== id || this.session.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.id, id);
    assert.equal(next.revision, revision + 1);
    this.session = structuredClone(next);
    this.commits++;
  }
}

const hashString = (value: string) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function fixture() {
  const store = new MemoryStore();
  let providerCalls = 0;
  const controller = new V4Controller({ store, provider: { mode: "simulation", async complete() {
    providerCalls++; throw new Error("No provider call is permitted at the control-receipt cap");
  } } });
  const created = await controller.create({ seed: { description: "Isolated receipt-cap fixture, not scientific material" } });
  const existingCommand: V4Command = { requestId: "existing-pause", action: "pause" };
  const paused = await controller.command(created.id, existingCommand);
  assert.equal(paused.commands.length, 1);
  const template = paused.commands[0];
  assert.equal(template.status, "completed");
  // Construct a bounded persisted-history fixture instead of executing 1000 disk
  // transactions. The first receipt is production-authored; the remaining 999
  // have distinct exact command keys and the same valid completed-pause payload.
  const capped = structuredClone(paused);
  for (let index = 1; index < 1000; index++) {
    capped.commands.push({ ...template, key: hashString(`earlier-pause-${index}`) });
  }
  capped.revision++;
  await store.commit(created.id, paused.revision, capped);
  assert.equal(capped.commands.length, 1000);
  assert.equal(new Set(capped.commands.map(receipt => receipt.key)).size, 1000);
  return { store, controller, capped, existingCommand, providerCalls: () => providerCalls };
}

test("new continue at the command-history cap durably closes technical without a provider or receipt 1001", async t => {
  const f = await fixture();
  t.after(() => f.controller.dispose());
  const ended = await f.controller.command(f.capped.id, { requestId: "over-cap-continue", action: "continue" });
  assert.equal(ended.status, "terminal");
  assert.equal(ended.terminal?.kind, "technical_stop");
  assert.equal(ended.terminal?.decisionAttemptId, null);
  assert.equal(ended.terminal?.simulation, true);
  assert.equal(ended.terminal?.publicationReady, false);
  assert.equal(ended.totalRequests, 0);
  assert.equal(f.providerCalls(), 0);
  assert.equal(ended.revision, f.capped.revision + 1);
  assert.deepEqual(ended.commands, f.capped.commands);
  assert.equal(ended.commands.length, 1000);
  assert.deepEqual(ended.artifacts, f.capped.artifacts);
  assert.deepEqual(await f.store.read(f.capped.id), ended);
});

test("new stop at the command-history cap remains available and durably cancels", async t => {
  const f = await fixture();
  t.after(() => f.controller.dispose());
  const ended = await f.controller.command(f.capped.id, { requestId: "over-cap-stop", action: "stop" });
  assert.equal(ended.status, "terminal");
  assert.equal(ended.terminal?.kind, "cancelled");
  assert.equal(ended.terminal?.decisionAttemptId, null);
  assert.equal(ended.terminal?.publicationReady, false);
  assert.equal(ended.totalRequests, 0);
  assert.equal(f.providerCalls(), 0);
  assert.deepEqual(ended.commands, f.capped.commands);
  assert.deepEqual(ended.artifacts, f.capped.artifacts);
  assert.deepEqual(await f.store.read(f.capped.id), ended);
});

test("existing same-key replay at the cap stays a passive idempotent replay, not a new technical closure", async t => {
  const f = await fixture();
  t.after(() => f.controller.dispose());
  const commitsBefore = f.store.commits;
  const replayed = await f.controller.command(f.capped.id, f.existingCommand);
  assert.deepEqual(replayed, f.capped);
  assert.equal(replayed.terminal, null);
  assert.equal(f.store.commits, commitsBefore);
  assert.equal(f.providerCalls(), 0);
  await assert.rejects(f.controller.command(f.capped.id, { ...f.existingCommand, action: "continue" }), V4CommandConflictError);
  assert.deepEqual(await f.store.read(f.capped.id), f.capped);
  assert.equal(f.store.commits, commitsBefore);
});

test("cap terminal is immutable across new/replayed controls and does not dispatch after reconstruction", async t => {
  const f = await fixture();
  t.after(() => f.controller.dispose());
  const closing: V4Command = { requestId: "cap-terminal", action: "auto" };
  const ended = await f.controller.command(f.capped.id, closing);
  assert.equal(ended.terminal?.kind, "technical_stop");
  f.controller.dispose();
  const restarted = new V4Controller({ store: f.store, provider: { mode: "simulation", async complete() {
    throw new Error("Terminal control attempted provider dispatch after reconstruction");
  } } });
  t.after(() => restarted.dispose());
  const commitsBefore = f.store.commits;
  assert.deepEqual(await restarted.command(f.capped.id, closing), ended);
  for (const action of ["continue", "auto", "pause", "recover", "stop"] as const) {
    assert.deepEqual(await restarted.command(f.capped.id, { requestId: `after-terminal-${action}`, action }), ended);
  }
  assert.deepEqual(await restarted.command(f.capped.id, f.existingCommand), ended);
  assert.equal(f.store.commits, commitsBefore);
  assert.equal(f.providerCalls(), 0);
  assert.equal(ended.commands.length, 1000);
  assert.deepEqual(await f.store.read(f.capped.id), ended);
});
