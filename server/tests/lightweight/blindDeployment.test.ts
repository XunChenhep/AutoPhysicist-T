// Deployment checks of a blind instance (implementation plan M8 acceptance "instance" and "configuration";
// blind-procedure.md section 8; M8 review, second batch): the relay started with the run-01 service environment
// reports 90 < 95 < 100 min and no retention; verify-instance against services that report themselves in their
// real shapes (that relay, and a stub backend and frontend on a port taken from port 0); verify-first-call over
// the records the real engine writes for its first call (with the run-01 deadline, without it, and without the
// key variable); services.ps1 -Action config (the environment the services would inherit; nothing is started);
// and the model registry read the production way (StorageService, apiKeyEnv from the process environment) by
// the engine's transport. No model is called; HTTP only on 127.0.0.1 (ports from port 0).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";
import { resolveWorkflowTimeoutConfigFromEnv } from "../../../shared/workflow-timeouts.mjs";
import { lightweightCallTimeoutFromEnv } from "../../src/lightweight/mount.js";
import {
  BLIND_DIR, BLIND_KEY_ENV, BLIND_MODEL, blindUrl, constructedTaskInput, relayService, REPOSITORY, startRelay, waitForInbox, type RelayProcess,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- verification results are JSON of many shapes */
interface PrepareModule {
  blindEnvironment(): Record<string, string>;
  blindModels(capacity: { contextTokens: number; maxOutputTokens: number }, relayPort?: number): Record<string, unknown>[];
  verifyInstance(options: { target: string }, inject?: { ports: { frontend: number; backend: number; relay: number } }): Promise<any>;
  verifyFirstCall(options: { target: string; task: string }): Promise<any>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
const MINUTES = (value: number) => value * 60_000;
const FINISH_SIDECAR_ENV = "AP_LIVE_RELAY_FINISH_REASON_SIDECAR";
const RECORDS = ".lightweight-instance";
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const jsonBytes = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");

async function relayWithBlindEnvironment(t: TestContext, runtime: string, env: Record<string, string> = prepare.blindEnvironment()): Promise<RelayProcess> {
  const relay = await startRelay(runtime, BLIND_MODEL, env);
  t.after(() => relay.stop());
  return relay;
}

test("M8 run-01 relay: started with the blind service environment, the running relay reports 90 < 95 < 100 min and archive retention off", async t => {
  const root = await tempDirectory(t);
  const relay = await relayWithBlindEnvironment(t, path.join(root, "relay-runtime"));
  const status = await (await fetch(`${relay.origin}/__status`)).json() as { model: string; timeouts: Record<string, number>; retention: { enabled: boolean } };
  assert.equal(status.model, BLIND_MODEL);
  assert.deepEqual([status.timeouts.workflowStepMs, status.timeouts.requestMs, status.timeouts.liveRelayWaitMs], [MINUTES(90), MINUTES(95), MINUTES(100)]);
  assert.equal(status.retention.enabled, false, "no retention variable: every relay archive is kept");
  // The relay the M8 self-test started had its timeout variables removed: it reported the defaults, not the run-01 chain.
  const plain = await relayWithBlindEnvironment(t, path.join(root, "relay-runtime-plain"), {});
  const defaults = (await (await fetch(`${plain.origin}/__status`)).json() as { timeouts: Record<string, number> }).timeouts;
  assert.notEqual(defaults.liveRelayWaitMs, MINUTES(100));
});

/** A prepared instance as prepare-run.mjs leaves it (the records verify-instance reads) around a relay runtime. */
async function preparedInstance(root: string, runtime: string) {
  const target = path.join(root, "instance");
  const blindRun = path.join(root, "blind-run");
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.mkdir(path.join(target, "data"), { recursive: true });
  await fs.mkdir(blindRun, { recursive: true });
  // The blind run's run.json as blind.mjs init writes it for a new blind instance (prepare-run.mjs prepare: the switch on).
  await fs.writeFile(path.join(blindRun, "run.json"), JSON.stringify({ relayFinishReasonSidecar: true }));
  const models = prepare.blindModels(MODEL_CAPACITY_POLICY);
  const modelsBytes = jsonBytes(models);
  await fs.writeFile(path.join(target, "data", "models.json"), modelsBytes);
  const fingerprint = sha256("constructed instance fingerprint");
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ blindRun, target, ports: { frontend: 5177, backend: 8791, relay: 9806 },
    fingerprint: { current: fingerprint }, serviceConfig: { environment: prepare.blindEnvironment(), relay: { model: BLIND_MODEL, name: "blind-relay", runtime } },
    modelsOverride: { sha256: sha256(modelsBytes) } }));
  return { target, blindRun, models, fingerprint };
}

test("M8 verify-instance: passes on services that report the run-01 configuration in their real shapes, and fails on each thing a wrong start would change", async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "instance", "app-data", "live-api", "blind-relay");
  const relay = await relayWithBlindEnvironment(t, runtime);
  const { target, blindRun, models, fingerprint } = await preparedInstance(root, runtime);
  // The backend and frontend answer as server/src/services/serverStartup.ts, tools/stable-frontend.mjs and the
  // /api/v4/workspace/config route of server/src/index.ts do, for a backend started with the service environment.
  const display = models.map(model => ({ ...model, hasStoredApiKey: false }));
  const healthy = () => ({
    health: { ok: true, service: "autophysicist", role: "backend", projectRoot: target, pid: process.pid, status: "ready", releaseContract: { fingerprint } } as Record<string, unknown>,
    frontend: { ok: true, service: "autophysicist", role: "frontend", status: "ready", runtimeMode: "stable", projectRoot: target, releaseContract: { fingerprint } } as Record<string, unknown>,
    config: { models: display, settings: {}, runtime: {}, timeoutPolicy: resolveWorkflowTimeoutConfigFromEnv(prepare.blindEnvironment()), workspaceProjects: true,
      releaseContract: { fingerprint }, lightweightFlow: true } as Record<string, unknown>,
  });
  let shapes = healthy();
  const server = http.createServer((request, response) => {
    const body = request.url === "/api/health" ? shapes.health : request.url === "/__autophysicist" ? shapes.frontend : request.url === "/api/v4/workspace/config" ? shapes.config : null;
    response.writeHead(body ? 200 : 404, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body ?? { error: "not found" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const stub = (server.address() as AddressInfo).port;
  const ports = { frontend: stub, backend: stub, relay: relay.port };

  const passed = await prepare.verifyInstance({ target }, { ports });
  assert.equal(passed.passed, true, JSON.stringify(passed.checks));
  assert.deepEqual(Object.values(passed.checks).every(Boolean), true);
  assert.deepEqual([passed.relay.timeouts.workflowStepMs, passed.relay.timeouts.requestMs, passed.relay.timeouts.liveRelayWaitMs], [MINUTES(90), MINUTES(95), MINUTES(100)]);
  assert.equal(path.dirname(passed.record), path.join(blindRun, "deployment"), "the result is recorded in the blind run");

  const failing = async (what: string, change: () => void | Promise<void>, check: string, inject = ports) => {
    shapes = healthy();
    await change();
    const result = await prepare.verifyInstance({ target }, { ports: inject });
    assert.deepEqual([result.passed, result.checks[check]], [false, false], `${what}: ${JSON.stringify(result.checks)}`);
  };
  await failing("a backend started without the timeout variables (the default chain)", () => { shapes.config.timeoutPolicy = resolveWorkflowTimeoutConfigFromEnv({}); }, "backendTimeouts");
  await failing("a backend without AP_LIGHTWEIGHT_FLOW", () => { delete shapes.config.lightweightFlow; }, "lightweightFlow");
  await failing("a registry with a second model", () => { shapes.config.models = [...display, { ...display[0], id: "codex-live", model: "codex-live" }]; }, "registry");
  await failing("a frontend of another build", () => { shapes.frontend.releaseContract = { fingerprint: sha256("another build") }; }, "frontendReady");
  await failing("a backend serving another project root", () => { shapes.health.projectRoot = root; }, "backendReady");
  const plain = await relayWithBlindEnvironment(t, runtime.replace("blind-relay", "blind-relay-plain"), {});
  await failing("a relay started without the timeout variables", () => undefined, "relayWait", { ...ports, relay: plain.port });
  // The relay's finish-reason sidecar switch (owner consent 2026-09-26, plan section 7 row 6): on exactly when the service config turns it on.
  assert.deepEqual([passed.checks.relayFinishReasonSidecar, passed.checks.runFinishReasonSidecar, passed.finishReasonSidecar.expected, passed.relay.finishReasonSidecar?.enabled],
    [true, true, true, true]);
  const withoutSwitch = { ...prepare.blindEnvironment() };
  delete withoutSwitch[FINISH_SIDECAR_ENV];
  const noSwitch = await relayWithBlindEnvironment(t, runtime.replace("blind-relay", "blind-relay-no-switch"), withoutSwitch);
  await failing("a relay started without the finish-reason sidecar switch", () => undefined, "relayFinishReasonSidecar", { ...ports, relay: noSwitch.port });
  const runJson = path.join(blindRun, "run.json");
  const runBytes = await fs.readFile(runJson);
  assert.deepEqual(passed.finishReasonSidecar, { expected: true, run: true, runProblem: null }, "the run's switch was read and compared");
  await fs.writeFile(runJson, JSON.stringify({ relayFinishReasonSidecar: false }));
  await failing("a blind run made without the switch its service config turns on", () => undefined, "runFinishReasonSidecar");
  // Post-M8 review: a run.json that is missing or cannot be read was taken as agreeing with the service config.
  for (const [what, make] of [
    ["missing", async () => undefined],
    ["not JSON", () => fs.writeFile(runJson, "{\"relayFinishReasonSidecar\": tr")],
    ["the JSON value null", () => fs.writeFile(runJson, "null")],
    ["a directory", () => fs.mkdir(runJson)],
  ] as const) {
    await fs.rm(runJson, { recursive: true, force: true });
    await make();
    shapes = healthy();
    const result = await prepare.verifyInstance({ target }, { ports });
    assert.deepEqual([result.passed, result.checks.runFinishReasonSidecar, result.finishReasonSidecar.run], [false, false, null], `run.json ${what}: ${JSON.stringify(result.finishReasonSidecar)}`);
    assert.match(String(result.finishReasonSidecar.runProblem), /run\.json/, what);
  }
  await fs.rm(runJson, { recursive: true, force: true });
  await fs.writeFile(runJson, runBytes);
  // A blind run directory that is gone is not made again by the record of the check: nothing is recorded.
  const moved = `${blindRun}-moved`;
  await fs.rename(blindRun, moved);
  shapes = healthy();
  await assert.rejects(prepare.verifyInstance({ target }, { ports }), { code: "BLIND_RUN_MISSING" });
  assert.equal(await fs.stat(blindRun).then(() => true, () => false), false, "the blind run directory is not recreated");
  await fs.rename(moved, blindRun);
  const models2 = path.join(target, "data", "models.json");
  const original = await fs.readFile(models2);
  await failing("models.json rewritten after prepare", () => fs.writeFile(models2, jsonBytes([...models, { id: "other" }])), "modelsOverrideUnchanged");
  await fs.writeFile(models2, original);
  shapes = healthy();
  assert.equal((await prepare.verifyInstance({ target }, { ports })).passed, true);
  // M11b attempt 1: run.json requires a tool-offering author self-test exactly when the prepare record's run config does (prepare sets it
  // for every run; records made before it have neither, as this fixture's).
  assert.deepEqual([passed.checks.runProgramToolSelftest, passed.programToolSelftest], [true, { expected: false, run: false, runProblem: null }]);
  const recordFile = path.join(target, RECORDS, "blind-prepare-record.json");
  const record = JSON.parse(await fs.readFile(recordFile, "utf8"));
  await fs.writeFile(recordFile, JSON.stringify({ ...record, run: { dir: blindRun, config: { relayFinishReasonSidecar: true, programToolSelftest: true } } }));
  await failing("a blind run made without the tool-offering self-test its prepare record requires", () => undefined, "runProgramToolSelftest");
  await fs.writeFile(runJson, JSON.stringify({ relayFinishReasonSidecar: true, programToolSelftest: true }));
  shapes = healthy();
  const withFlag = await prepare.verifyInstance({ target }, { ports });
  assert.deepEqual([withFlag.passed, withFlag.programToolSelftest], [true, { expected: true, run: true, runProblem: null }], JSON.stringify(withFlag.checks));
  await fs.writeFile(recordFile, JSON.stringify(record));
  await failing("a blind run that requires a tool-offering self-test its prepare record does not", () => undefined, "runProgramToolSelftest");
  // M11b attempt 3 (owner decision Q3 (a), (b)): run.json has the stop gates exactly as the prepare record's run config has them (prepare sets them
  // for every run; records made before them have neither, as this fixture's). A run.json without them would dispatch past a D7 or D8 stop.
  assert.deepEqual([passed.checks.runStopGates, passed.stopGates], [true, { expected: null, run: null, agree: true, problem: null }]);
  const gates = { contamination: true, acceptanceLost: true };
  await fs.writeFile(recordFile, JSON.stringify({ ...record, run: { dir: blindRun, config: { relayFinishReasonSidecar: true, stopGates: gates } } }));
  await fs.writeFile(runJson, JSON.stringify({ relayFinishReasonSidecar: true }));
  await failing("a blind run made without the stop gates its prepare record gives", () => undefined, "runStopGates");
  for (const [what, value] of [["one gate off", { contamination: true, acceptanceLost: false }], ["a shape of its own", { contamination: true, acceptanceLost: true, more: true }], ["not an object", true]] as const) {
    await fs.writeFile(runJson, JSON.stringify({ relayFinishReasonSidecar: true, stopGates: value }));
    await failing(`run.json stop gates: ${what}`, () => undefined, "runStopGates");
  }
  await fs.writeFile(runJson, JSON.stringify({ relayFinishReasonSidecar: true, stopGates: gates }));
  shapes = healthy();
  const withGates = await prepare.verifyInstance({ target }, { ports });
  assert.deepEqual([withGates.passed, withGates.stopGates], [true, { expected: gates, run: gates, agree: true, problem: null }], JSON.stringify(withGates.checks));
  await fs.writeFile(recordFile, JSON.stringify(record));
  await failing("a blind run with stop gates its prepare record does not give", () => undefined, "runStopGates");
  await fs.writeFile(runJson, runBytes);
});

test("M8 verify-first-call over the real engine's records: passes with the run-01 deadline and key variable; the default deadline, a missing key variable (provider_unavailable) and another model fail it", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const relay = await relayWithBlindEnvironment(t, runtime);
  const firstCall = async (name: string, options: { callTimeoutMs?: number; env?: Record<string, string> }, sends = true) => {
    const target = path.join(root, name);
    const blindRun = path.join(root, `${name}-blind-run`);
    await fs.mkdir(path.join(target, RECORDS), { recursive: true });
    await fs.mkdir(blindRun, { recursive: true });
    await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ blindRun, target }));
    const service = relayService(path.join(target, "app-data"), relay.origin, options);
    await service.start();
    const created = await service.create(constructedTaskInput(`First call ${name}`));
    assert.ok(created.ok, JSON.stringify(created));
    const taskId = (created.value as { task: { taskId: string } }).task.taskId;
    const before = (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).filter(item => /^req-\d+\.json$/.test(item)).length;
    assert.ok((await service.advance(taskId, {})).ok);
    if (sends) await waitForInbox(runtime, before + 1);
    else await service.idle(taskId);
    try { return { taskId, target, result: await prepare.verifyFirstCall({ target, task: taskId }) }; }
    finally { await service.stop(taskId); await service.idle().catch(() => undefined); service.dispose(); }
  };
  const blindDeadline = lightweightCallTimeoutFromEnv(prepare.blindEnvironment());
  assert.equal(blindDeadline, MINUTES(90));

  const good = await firstCall("good", { callTimeoutMs: blindDeadline });
  assert.equal(good.result.passed, true, JSON.stringify(good.result));
  assert.deepEqual([good.result.first.modelId, good.result.first.channel, good.result.first.status, good.result.first.timeoutMs], [BLIND_MODEL, "api", "sent", MINUTES(90)]);

  // The M8 self-test's live leg: the engine used its default deadline (no AP_WORKFLOW_STEP_TIMEOUT_MS reached it).
  const defaultDeadline = await firstCall("default-deadline", {});
  assert.deepEqual([defaultDeadline.result.passed, defaultDeadline.result.checks.deadline], [false, false], JSON.stringify(defaultDeadline.result));
  assert.notEqual(defaultDeadline.result.first.timeoutMs, MINUTES(90));

  // services.ps1 did not pass the key variable: the transport refuses locally and the first call goes to provider_unavailable.
  const noKey = await firstCall("no-key", { callTimeoutMs: blindDeadline, env: {} }, false);
  assert.equal(noKey.result.passed, false, JSON.stringify(noKey.result));
  assert.equal(noKey.result.checks.noProviderUnavailable, false, JSON.stringify(noKey.result));

  // A first call of another model (a registry that is not the blind one).
  const call = path.join(good.target, "app-data", "lightweight", "tasks", good.taskId, "calls");
  const [callId] = (await fs.readdir(call)).filter(name => name.startsWith("call-"));
  const meta = JSON.parse(await fs.readFile(path.join(call, callId, "meta.json"), "utf8"));
  await fs.writeFile(path.join(call, callId, "meta.json"), JSON.stringify({ ...meta, model: { ...meta.model, id: "codex-live" } }));
  const other = await prepare.verifyFirstCall({ target: good.target, task: good.taskId });
  assert.deepEqual([other.passed, other.checks.modelId, other.checks.everyCallBlindModel], [false, false, false]);
});

const servicesScript = path.join(BLIND_DIR, "..", "instance", "services.ps1");
const powershell = (args: string[], env: NodeJS.ProcessEnv) => spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", servicesScript, ...args],
  { encoding: "utf8", env, windowsHide: true, timeout: 60_000 });

test("M8 services.ps1 -Action config: with the run-01 service config the services would inherit the blind environment, no retention variable and no PORT; a retention variable in the config or a runtime outside the instance is refused; nothing is started", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const target = path.join(root, "instance");
  await fs.mkdir(path.join(target, "shared"), { recursive: true });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.writeFile(path.join(target, "shared", "local-runtime.json"), JSON.stringify({ frontendPort: 5177, backendPort: 8791, relayPort: 9806 }));
  const runtime = path.join(target, "app-data", "live-api", "blind-relay");
  // As prepare-run.mjs writes it.
  const serviceConfig = (environment: Record<string, string>, relayRuntime = runtime) => ({ schemaVersion: "lightweight-blind-services-v1", environment,
    relay: { model: BLIND_MODEL, name: "blind-relay", runtime: relayRuntime }, notice: "No AP_LIVE_RELAY_RETENTION_* variable: services.ps1 removes them when this config is given." });
  const file = path.join(target, RECORDS, "blind-services.json");
  await fs.writeFile(file, JSON.stringify(serviceConfig(prepare.blindEnvironment()), null, 2));
  const env: NodeJS.ProcessEnv = { ...process.env, AP_LIVE_RELAY_RETENTION_TTL_MS: "5", AP_LIVE_RELAY_RETENTION_MAX_REQUESTS: "3", PORT: "1234", AP_WORKFLOW_STEP_TIMEOUT_MS: "60000" };
  delete env.NODE_TEST_CONTEXT;
  delete env[BLIND_KEY_ENV];

  const result = powershell(["-Action", "config", "-InstanceRoot", target, "-ServiceConfig", file], env);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const config = JSON.parse(result.stdout);
  assert.equal(config.startsNothing, true);
  assert.deepEqual(config.environment, prepare.blindEnvironment(), "each configured variable, read back from the environment the services inherit (the config wins over the caller's)");
  assert.deepEqual([...config.removedEnvironment].sort(), ["AP_LIVE_RELAY_RETENTION_MAX_REQUESTS", "AP_LIVE_RELAY_RETENTION_TTL_MS"]);
  assert.deepEqual(config.retentionVariablesLeft, []);
  assert.equal(config.portVariableLeft, false);
  assert.equal(config.serviceConfig.sha256, sha256(await fs.readFile(file)));
  assert.ok(config.relayArguments.includes(`--model=${BLIND_MODEL}`) && config.relayArguments.includes(`"--runtime=${runtime}"`) && config.relayArguments.includes("--port=9806"), config.relayArguments);

  const refused = async (what: string, value: unknown, message: RegExp) => {
    await fs.writeFile(file, JSON.stringify(value));
    const run = powershell(["-Action", "config", "-InstanceRoot", target, "-ServiceConfig", file], env);
    assert.notEqual(run.status, 0, `${what}: ${run.stdout}`);
    assert.match(`${run.stderr}${run.stdout}`, message, what);
  };
  await refused("a retention variable in the config", serviceConfig({ ...prepare.blindEnvironment(), AP_LIVE_RELAY_RETENTION_TTL_MS: "5" }), /is not allowed/);
  await refused("a relay runtime outside the instance", serviceConfig(prepare.blindEnvironment(), path.join(root, "elsewhere")), /must lie inside the instance root/);
  await refused("a variable that is not AP_*", serviceConfig({ ...prepare.blindEnvironment(), PATH: "C:\\\\" }), /is not allowed/);
});

test("M8 run-01 registry read the production way: StorageService.loadModelsForRuntime resolves apiKeyEnv from the process environment and the engine's transport sends Bearer local-human-relay to the relay; without the variable it refuses locally", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  // storage.ts takes its data root from the working directory (<cwd>/..), as the backend started in <instance>/server does.
  const app = path.join(root, "app");
  await fs.mkdir(path.join(app, "server"), { recursive: true });
  await fs.mkdir(path.join(app, "data"), { recursive: true });
  const models = prepare.blindModels(MODEL_CAPACITY_POLICY);
  await fs.writeFile(path.join(app, "data", "models.json"), jsonBytes(models));
  const script = path.join(root, "registry-check.mjs");
  await fs.writeFile(script, [
    "import { pathToFileURL } from 'node:url';",
    "const [appServer, storageFile, transportFile, keyEnv, modelId] = process.argv.slice(2);",
    "process.chdir(appServer);",
    "const { StorageService } = await import(pathToFileURL(storageFile).href);",
    "const { LightweightTransport } = await import(pathToFileURL(transportFile).href);",
    "const storage = new StorageService();",
    "const sent = [];",
    "const fetch = async (url, init) => { sent.push({ url: String(url), authorization: new Headers(init.headers).get('authorization'), model: JSON.parse(init.body).model });",
    "  return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };",
    "const request = { callId: 'call-00000000-0000-4000-8000-000000000000', stageId: 'reference_intake', model: { id: modelId }, requestText: 'x', signal: new AbortController().signal };",
    "const runtime = (await storage.loadModelsForRuntime()).map(model => ({ id: model.id, apiKeyEnv: model.apiKeyEnv, apiKeySet: typeof model.apiKey === 'string' && model.apiKey.length > 0 }));",
    "const withKey = await new LightweightTransport({ models: storage, fetch }).send(request);",
    "delete process.env[keyEnv];",
    "let withoutKey;",
    "try { await new LightweightTransport({ models: storage, fetch }).send(request); withoutKey = { refused: false }; }",
    "catch (error) { withoutKey = { refused: true, kind: error.kind ?? null, localRefusal: error.options?.localRefusal === true }; }",
    "process.stdout.write(JSON.stringify({ runtime, answer: withKey.text, sent, withoutKey }));",
  ].join("\n"));
  const env: NodeJS.ProcessEnv = { ...process.env, [BLIND_KEY_ENV]: "local-human-relay" };
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, ["--import", "tsx", script, path.join(app, "server"), path.join(REPOSITORY, "server", "src", "services", "storage.ts"),
    path.join(REPOSITORY, "server", "src", "lightweight", "transport.ts"), BLIND_KEY_ENV, BLIND_MODEL], { cwd: path.join(REPOSITORY, "server"), encoding: "utf8", env, windowsHide: true, timeout: 90_000 });
  assert.equal(child.status, 0, child.stderr);
  const out = JSON.parse(child.stdout.trim().split("\n").at(-1)!);
  assert.deepEqual(out.runtime, [{ id: BLIND_MODEL, apiKeyEnv: BLIND_KEY_ENV, apiKeySet: true }]);
  assert.equal(out.answer, "ok");
  assert.deepEqual(out.sent, [{ url: "http://127.0.0.1:9806/v1/chat/completions", authorization: "Bearer local-human-relay", model: BLIND_MODEL }]);
  assert.deepEqual(out.withoutKey, { refused: true, kind: "model_unavailable", localRefusal: true }, "nothing is sent without the variable");
  // Byte for byte: verify-instance compares models.json with the sha256 recorded at prepare, so the storage layer must not rewrite it.
  assert.deepEqual(await fs.readFile(path.join(app, "data", "models.json")), jsonBytes(models), "the registry is not rewritten");
});
