import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";

import {
  DEFAULT_WORKFLOW_STEP_TIMEOUT_MS,
  NODE_TIMER_MAX_MS,
} from "../../shared/workflow-timeouts.mjs";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import {
  handleRequestRuntimeConflict,
  RequestRuntimeConflictError,
  RequestRuntimeRegistry,
} from "../src/services/requestRuntime.js";
import {
  ActiveRuntimeDeadline,
  getRuntimeDeadlineSnapshot,
  renewRuntimeDeadlineLease,
  RuntimeAwareNoProgressTimer,
  secondsToRuntimeMilliseconds,
} from "../src/services/runtimeDeadline.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";

test("request runtime caps its initial Node timer at the supported maximum", () => {
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("initial-cap", NODE_TIMER_MAX_MS + 60_000);

  assert.equal(runtime.snapshot().totalTimeoutMs, NODE_TIMER_MAX_MS);
  registry.release(runtime);
});

test("request runtime extensions cannot overflow the Node timer ceiling", () => {
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("extension-cap", 60_000);
  const snapshot = runtime.extend(NODE_TIMER_MAX_MS);

  assert.equal(snapshot.totalTimeoutMs, NODE_TIMER_MAX_MS);
  assert.ok(snapshot.remainingMs <= NODE_TIMER_MAX_MS);
  registry.release(runtime);
});

test("durable provider progress renews an inline request lease", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("multi-call-request", 1_000);
  const providerTimer = new RuntimeAwareNoProgressTimer(runtime.signal, 1_000, () => undefined);

  context.mock.timers.tick(900);
  providerTimer.touchProgress();
  const renewed = runtime.snapshot();

  assert.equal(renewed.totalTimeoutMs, 1_900);
  assert.equal(renewed.remainingMs, 1_000);
  context.mock.timers.tick(100);
  assert.equal(runtime.signal.aborted, false, "a completed provider turn must survive the original outer deadline");
  context.mock.timers.tick(900);
  assert.equal(runtime.signal.aborted, true, "the renewed request must still stop after one silent window");

  providerTimer.dispose();
  registry.release(runtime);
});

test("successive provider turns each renew exactly one bounded inline lease", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("successive-provider-turns", 1_000);
  const providerTimer = new RuntimeAwareNoProgressTimer(runtime.signal, 1_000, () => undefined);

  context.mock.timers.tick(900);
  providerTimer.touchProgress();
  assert.equal(runtime.snapshot().remainingMs, 1_000);
  assert.equal(getRuntimeDeadlineSnapshot(runtime.signal)?.deadlineAt, 2_900);

  context.mock.timers.tick(900);
  providerTimer.touchProgress();
  assert.equal(runtime.snapshot().remainingMs, 1_000);
  assert.equal(getRuntimeDeadlineSnapshot(runtime.signal)?.deadlineAt, 3_800);

  context.mock.timers.tick(999);
  assert.equal(runtime.signal.aborted, false, "each completed turn may continue for one fresh window");
  context.mock.timers.tick(1);
  assert.equal(runtime.signal.aborted, true, "the last turn cannot remain silent beyond that window");

  providerTimer.dispose();
  registry.release(runtime);
});

test("one provider response does not renew a concurrently silent provider call", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("concurrent-provider-calls", 1_000);
  let silentCause = "";
  const progressedTimer = new RuntimeAwareNoProgressTimer(runtime.signal, 1_000, () => undefined);
  const silentTimer = new RuntimeAwareNoProgressTimer(runtime.signal, 1_000, (cause) => {
    silentCause = cause;
  });

  context.mock.timers.tick(900);
  progressedTimer.touchProgress();
  assert.equal(runtime.snapshot().remainingMs, 1_000);

  context.mock.timers.tick(100);
  assert.equal(silentCause, "no_progress", "the untouched call must retain its original silence deadline");
  assert.equal(runtime.signal.aborted, false, "progress still renews the shared outer owner");
  assert.equal(progressedTimer.snapshot().remainingMs, 900);

  context.mock.timers.tick(900);
  assert.equal(runtime.signal.aborted, true, "the renewed outer owner remains bounded by one fresh lease");
  progressedTimer.dispose();
  silentTimer.dispose();
  registry.release(runtime);
});

test("a released request runtime cannot be renewed through its stale signal", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const registry = new RequestRuntimeRegistry();
  const runtime = registry.start("released-request", 1_000);
  const signal = runtime.signal;

  assert.equal(registry.release(runtime), true);
  assert.equal(getRuntimeDeadlineSnapshot(signal), null);
  context.mock.timers.tick(900);
  assert.equal(renewRuntimeDeadlineLease(signal), null);
  context.mock.timers.tick(1_000);
  assert.equal(signal.aborted, false, "release must not allow a stale renewal to re-arm the owner");
});

test("background workflow runtimes use the shared default step timeout", () => {
  const generationRegistry = new WorkflowGenerationRunRuntimeRegistry();
  const paperRegistry = new PaperRunRuntimeRegistry();
  const generation = generationRegistry.start("generation", "session-generation");
  const paper = paperRegistry.start("paper", "session-paper");

  assert.equal(generation.snapshot().totalTimeoutMs, DEFAULT_WORKFLOW_STEP_TIMEOUT_MS);
  assert.equal(paper.snapshot().totalTimeoutMs, DEFAULT_WORKFLOW_STEP_TIMEOUT_MS);
  generationRegistry.release("generation");
  paperRegistry.release("paper");
});

test("runtime duration conversion saturates huge values instead of overflowing into a 1ms timer", () => {
  assert.equal(secondsToRuntimeMilliseconds(1e308), NODE_TIMER_MAX_MS);
  assert.equal(secondsToRuntimeMilliseconds(Number.POSITIVE_INFINITY), NODE_TIMER_MAX_MS);

  const paperRegistry = new PaperRunRuntimeRegistry();
  const paper = paperRegistry.start("huge-extension", "huge-extension-session", 60_000);
  assert.equal(paper.extend(1e308).totalTimeoutMs, NODE_TIMER_MAX_MS);
  paperRegistry.release("huge-extension");
});

test("paper, generation, and program extensions re-arm their active hard deadlines", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const paperRegistry = new PaperRunRuntimeRegistry();
  const generationRegistry = new WorkflowGenerationRunRuntimeRegistry();
  const programRegistry = new ProgramRunRuntimeRegistry();
  const paper = paperRegistry.start("paper-deadline", "paper-session", 1_000);
  const generation = generationRegistry.start("generation-deadline", "generation-session", 1_000);
  const program = programRegistry.start("program-deadline", "program-session", 1_000);

  context.mock.timers.tick(900);
  paper.extend(2_000);
  generation.extend(2_000);
  program.extend(2_000);
  context.mock.timers.tick(200);

  assert.equal(paper.signal.aborted, false);
  assert.equal(generation.signal.aborted, false);
  assert.equal(program.signal.aborted, false);
  assert.equal(paper.snapshot().totalTimeoutMs, 3_000);
  assert.equal(generation.snapshot().totalTimeoutMs, 3_000);
  assert.equal(program.snapshot().totalTimeoutMs, 3_000);

  context.mock.timers.tick(1_900);
  assert.equal(paper.signal.aborted, true);
  assert.equal(generation.signal.aborted, true);
  assert.equal(program.signal.aborted, true);

  paperRegistry.release("paper-deadline");
  generationRegistry.release("generation-deadline");
  programRegistry.release("program-deadline");
});

test("an extension moves an already-running provider no-progress deadline", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
  const generationRegistry = new WorkflowGenerationRunRuntimeRegistry();
  const generation = generationRegistry.start("provider-deadline", "provider-session", 1_000);
  let timedOut = false;
  const providerTimer = new RuntimeAwareNoProgressTimer(generation.signal, 1_000, () => {
    timedOut = true;
  });

  context.mock.timers.tick(900);
  generation.extend(2_000);
  context.mock.timers.tick(200);
  assert.equal(timedOut, false, "the provider timer must not fire at its original deadline");
  assert.equal(providerTimer.snapshot().remainingMs, 1_900);
  assert.equal(generation.snapshot().noProgressDeadlineAt, 13_000);

  context.mock.timers.tick(1_900);
  assert.equal(timedOut, false, "the parent deadline aborts before a duplicate provider timeout callback");
  assert.equal(generation.signal.aborted, true);
  providerTimer.dispose();
  generationRegistry.release("provider-deadline");
});

test("durable provider progress renews a generation lease while activity alone does not", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const registry = new WorkflowGenerationRunRuntimeRegistry();
  const durable = registry.start("durable-progress", "durable-session", 1_000);
  const activityOnly = registry.start("activity-progress", "activity-session", 1_000);
  const providerTimer = new RuntimeAwareNoProgressTimer(durable.signal, 1_000, () => undefined);

  context.mock.timers.tick(900);
  // Mirrors the production wrapper: the call-local timer renews the owning
  // deadline, then the generation runtime records that same durable event.
  providerTimer.touchProgress();
  const durableSnapshot = durable.touchProgress();
  const activitySnapshot = activityOnly.touchProgress();

  assert.equal(durableSnapshot.deadlineAt, 2_900);
  assert.equal(durableSnapshot.noProgressDeadlineAt, 2_900);
  assert.equal(durableSnapshot.totalTimeoutMs, 1_900);
  assert.equal(activitySnapshot.deadlineAt, 2_000);
  assert.equal(activitySnapshot.noProgressDeadlineAt, 2_000);
  assert.equal(activitySnapshot.totalTimeoutMs, 1_000);

  context.mock.timers.tick(100);
  assert.equal(activityOnly.signal.aborted, true, "activity text must not renew the hard lease");
  assert.equal(durable.signal.aborted, false, "a completed provider turn gets a fresh progress window");

  context.mock.timers.tick(900);
  assert.equal(durable.signal.aborted, true, "the renewed run still stops after one silent window");
  providerTimer.dispose();
  registry.release("durable-progress");
  registry.release("activity-progress");
});

test("runtime-aware provider timeouts distinguish a clipped parent budget from genuine silence", (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
  const controller = new AbortController();
  const parentDeadline = new ActiveRuntimeDeadline(controller.signal, 1_000, () => undefined);
  let clippedCause = "";

  context.mock.timers.tick(500);
  const clippedTimer = new RuntimeAwareNoProgressTimer(controller.signal, 1_000, (cause) => {
    clippedCause = cause;
  });
  context.mock.timers.tick(500);
  assert.equal(clippedCause, "runtime_deadline");

  let naturalCause = "";
  const naturalTimer = new RuntimeAwareNoProgressTimer(undefined, 1_000, (cause) => {
    naturalCause = cause;
  });
  context.mock.timers.tick(1_000);
  assert.equal(naturalCause, "no_progress");

  clippedTimer.dispose();
  naturalTimer.dispose();
  parentDeadline.dispose();
});

test("runtime reconciliation uses dynamic deadlines instead of fixed no-output windows", () => {
  const orchestratorSource = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");

  assert.doesNotMatch(orchestratorSource, /PAPER_RUN_MAX_NO_OUTPUT_MS/);
  assert.doesNotMatch(orchestratorSource, /WORKFLOW_GENERATION_RUN_MAX_NO_OUTPUT_MS/);
  assert.match(orchestratorSource, /dynamicDeadlineIsOpen = snapshot\.deadlineAt/);
  assert.match(orchestratorSource, /dynamicNoProgressDeadlineIsOpen\s*=\s*\n?\s*snapshot\.noProgressDeadlineAt/);
  assert.doesNotMatch(orchestratorSource, /lastOutputAtMs !== null/);
});

test("request runtime rejects an active duplicate without replacing the owner", () => {
  const registry = new RequestRuntimeRegistry();
  const original = registry.start("duplicate", 60_000);

  assert.throws(
    () => registry.start("duplicate", 120_000),
    (error: unknown) =>
      error instanceof RequestRuntimeConflictError && error.requestId === "duplicate",
  );
  assert.equal(registry.extend("duplicate", 1_000)?.requestId, "duplicate");
  assert.equal(original.signal.aborted, false);
  assert.equal(registry.release(original), true);
});

test("a stale finally release cannot remove a replacement runtime", () => {
  const registry = new RequestRuntimeRegistry();
  const staleRuntime = registry.start("reused-after-stop", 60_000);

  assert.equal(registry.abort("reused-after-stop", "Stopped for retry."), true);
  const replacementRuntime = registry.start("reused-after-stop", 60_000);

  assert.equal(registry.release(staleRuntime), false);
  assert.equal(registry.extend("reused-after-stop", 1_000)?.requestId, "reused-after-stop");
  assert.equal(replacementRuntime.signal.aborted, false);
  assert.equal(registry.release(replacementRuntime), true);
});

test("concurrent HTTP requests with the same requestId fail closed with 409", async () => {
  const registry = new RequestRuntimeRegistry();
  let notifyStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  let releaseFirst: (() => void) | undefined;
  const firstCanFinish = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const app = express();
  app.use(express.json());
  app.post("/request", (request, response, next) => {
    void (async () => {
      const requestId = String(request.body?.requestId ?? "");
      const runtime = registry.start(requestId, 60_000);
      try {
        if (request.body?.hold === true) {
          notifyStarted?.();
          await firstCanFinish;
        }
        response.json({ requestId });
      } finally {
        registry.release(runtime);
      }
    })().catch(next);
  });
  app.use(handleRequestRuntimeConflict);
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    void _request;
    void _next;
    response.status(500).send(error.message);
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const firstResponsePromise = fetch(`${baseUrl}/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "http-duplicate", hold: true }),
    });
    await started;

    const conflictingResponse = await fetch(`${baseUrl}/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "http-duplicate" }),
    });
    assert.equal(conflictingResponse.status, 409);
    assert.deepEqual(await conflictingResponse.json(), {
      error: 'A request with requestId "http-duplicate" is already active.',
      requestId: "http-duplicate",
    });

    releaseFirst?.();
    assert.equal((await firstResponsePromise).status, 200);

    const afterReleaseResponse = await fetch(`${baseUrl}/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "http-duplicate" }),
    });
    assert.equal(afterReleaseResponse.status, 200);
  } finally {
    releaseFirst?.();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("all production request routes release by runtime identity and mount the 409 handler", () => {
  const serverSource = fs.readFileSync(path.resolve("src/index.ts"), "utf8");
  const identityReleases = serverSource.match(/requestRuntimeRegistry\.release\(requestRuntime\)/g) ?? [];

  assert.equal(identityReleases.length, 3);
  assert.equal((serverSource.match(/secondsToRuntimeMilliseconds\((?:additionalSeconds|timeoutSeconds)\)/g) ?? []).length, 4);
  assert.doesNotMatch(serverSource, /requestRuntimeRegistry\.release\(requestId\)/);
  assert.match(serverSource, /app\.use\(handleRequestRuntimeConflict\)/);
});

test("persisted runtime normalization uses the shared workflow timeout and the execution timeout", () => {
  const storageSource = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");

  assert.match(storageSource, /resolveWorkflowTimeoutConfigFromEnv\(process\.env\)\.workflowStepMs/);
  assert.match(storageSource, /PROGRAM_RUN_DEFAULT_TIMEOUT_SECONDS = 7_200/);
  assert.doesNotMatch(storageSource, /timeoutSeconds\s*\?\?\s*1_800/);
});
