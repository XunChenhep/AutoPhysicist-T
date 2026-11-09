// AP-UX-001: ChairAI is the sole ordinary model selector. The removed Run settings / Usage presentation must not return,
// but reading the page's task view must preserve historical reviewer overrides and unreadable-storage diagnostics.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { projectLightweightTiming, type LightweightSession } from "../../../../src/lightweight/projection.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

const TASK = "lw-00000000-0000-4000-8000-0000000000c1";
const session = (reviewerModelId: string | null, extra: Record<string, unknown> = {}) =>
  ({ id: TASK, lwProjection: { runConfig: { reviewerModelId }, programRuns: [], openCall: null, stageId: "derivation_execution", ...extra } } as unknown as LightweightSession);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

test("AP-UX-001: Run settings and Usage have no normal-page mounts or replacement controls; ChairAI remains", async () => {
  const app = await fs.readFile(path.join(REPO, "src", "App.tsx"), "utf8");
  const panels = await fs.readFile(path.join(REPO, "src", "lightweight", "LightweightPanels.tsx"), "utf8");
  assert.doesNotMatch(app, /LightweightRunSettings|LightweightUsageLine|data-lw-run-settings|data-lw-usage/);
  assert.doesNotMatch(panels, /data-lw-run-settings|data-lw-reviewer-model|data-lw-limit-(?:output|transport|budget)|data-lw-budget=|data-lw-usage/);
  assert.match(app, /ChairAI/);
  assert.match(app, /id="single-model"[\s\S]*?onChange=\{\(event\) => handlePrimaryModelChange\(event\.target\.value\)\}/);
});

test("hidden reviewer settings: repeated task-view reads preserve a historical override, including an unavailable model", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  for (const chosen of ["route-env-model", "retired-reviewer"]) {
    const root = h.service.tasks.root(id);
    const file = path.join(root, "service", "run-config.json");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, reviewerModelId: chosen, savedAt: "2026-10-01T00:00:00.000Z" }));
    const before = await fs.readFile(file);
    for (let read = 0; read < 2; read++) {
      const result = await h.call("GET", `${LW}/tasks/${id}`);
      assert.equal(result.body.runConfig.reviewerModelId, chosen);
      assert.equal(result.body.runConfig.reviewerModelUnreadable, null);
      assert.deepEqual(await fs.readFile(file), before, "opening/reloading never clears the saved reviewer");
    }
  }
});

test("hidden reviewer settings: unreadable storage remains a diagnostic, never silently rewritten as same-as-ChairAI", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const file = path.join(h.service.tasks.root(id), "service", "run-config.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{unreadable");
  const before = await fs.readFile(file);
  const result = await h.call("GET", `${LW}/tasks/${id}`);
  assert.equal(result.body.runConfig.reviewerModelId, null);
  assert.match(result.body.runConfig.reviewerModelUnreadable, /service\/run-config\.json/);
  assert.deepEqual(await fs.readFile(file), before);
});

test("UI-24 (M11a): while a program runs, the existing timer shows it as a program run (kind program_execution, its execution id, its deadline with extensions); without one it shows the call timer as before", () => {
  const now = Date.parse("2026-09-29T10:00:30.000Z");
  const running = session(null, { programRuns: [{ execId: "call-00000000-0000-4000-8000-0000000000c2-op-01", stageId: "derivation_execution", requestedBy: "model", entrypoint: "working/main.py",
    launchedAt: "2026-09-29T10:00:00.000Z", deadlineAt: "2026-09-29T11:30:00.000Z", timeoutMs: 3_600_000, extensions: [{ at: "2026-09-29T10:00:20.000Z", additionalSeconds: 1800 }], recordPath: "run/executions/x/record.json" }] });
  const timing = projectLightweightTiming(running, now)!;
  assert.deepEqual([timing.kind, timing.attemptId, timing.elapsedSeconds, timing.remainingSeconds, timing.requestTimeoutMs], ["program_execution", "call-00000000-0000-4000-8000-0000000000c2-op-01", 30, 5370, 3_600_000]);
  assert.equal(timing.originalDeadlineAt, Date.parse("2026-09-29T11:00:00.000Z"));
  assert.equal(timing.deadlineAt, Date.parse("2026-09-29T11:30:00.000Z"), "the extension is in the deadline");
  assert.equal(projectLightweightTiming(session(null), now), null, "no program and no call in flight: no timer");
});
