import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DurableWorkflowRequestRegistry } from "../src/services/workflowRequestReceipts.js";

const command = {
  sessionId: "receipt-fixture",
  requestId: "original-command",
  operation: "workflow_turn" as const,
  payload: { content: "continue", modelIds: ["fixture-model"], chairAiModelId: "fixture-model", executionApproval: { approved: true, packageSha256: "a".repeat(64) } },
};

test("completed commands replay without redispatch across registry restart and persist only compact hashes", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-request-receipt-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const registry = new DurableWorkflowRequestRegistry(directory);
  const first = await registry.claim(command);
  assert.equal(first.replayed, false);
  await first.complete();
  await first.fail();
  const resumed = await new DurableWorkflowRequestRegistry(directory).claim(command);
  assert.equal(resumed.replayed, true);
  const files = await readdir(path.join(directory, command.sessionId));
  assert.equal(files.length, 1);
  const stored = await readFile(path.join(directory, command.sessionId, files[0]!), "utf8");
  assert.doesNotMatch(stored, /continue|fixture-model|executionApproval|original-command/);
  assert.ok(stored.length < 1000);
});

test("request identity binds payload, model, approval, endpoint, and session", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-request-scope-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const registry = new DurableWorkflowRequestRegistry(directory);
  await (await registry.claim(command)).complete();
  for (const altered of [
    { ...command, payload: { ...command.payload, content: "rerun" } },
    { ...command, payload: { ...command.payload, modelIds: ["other-model"] } },
    { ...command, payload: { ...command.payload, executionApproval: { approved: false } } },
    { ...command, operation: "messages" as const },
  ]) {
    await assert.rejects(registry.claim(altered), /different command or payload/);
  }
  const otherSession = await registry.claim({ ...command, sessionId: "other-project" });
  assert.equal(otherSession.replayed, false);
  await otherSession.complete();
  const reordered = await registry.claim({ ...command, payload: {
    executionApproval: { packageSha256: "a".repeat(64), approved: true },
    chairAiModelId: "fixture-model", modelIds: ["fixture-model"], content: "continue",
  } });
  assert.equal(reordered.replayed, true);
});

test("one session cannot run concurrent commands and an interrupted persisted claim cannot rerun after restart", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-request-pending-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const registry = new DurableWorkflowRequestRegistry(directory);
  const first = await registry.claim(command);
  await assert.rejects(registry.claim({ ...command, requestId: "second-command" }), /Another command is still running/);
  await assert.rejects(new DurableWorkflowRequestRegistry(directory).claim(command), /Inspect the saved checkpoint/);
  await first.fail();
  await assert.rejects(new DurableWorkflowRequestRegistry(directory).claim(command), /Inspect the saved checkpoint/);
  const deliberateNewAction = await registry.claim({ ...command, requestId: "new-command-after-inspection" });
  await deliberateNewAction.complete();
});

test("unsafe session identifiers are rejected before receipt filesystem access", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-request-path-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const registry = new DurableWorkflowRequestRegistry(directory);
  for (const sessionId of ["../escape", "C:\\outside", "CON", "session:stream"]) {
    await assert.rejects(registry.claim({ ...command, sessionId }), /Invalid session id/);
  }
  assert.deepEqual(await readdir(directory), []);
});
