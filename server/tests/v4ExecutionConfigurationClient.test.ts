import assert from "node:assert/strict";
import test from "node:test";
import { readExecutionConfiguration, saveExecutionConfiguration, type V4ExecutionConfiguration } from "../../src/v4ExecutionConfiguration.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import { RELEASE_REQUEST_HEADER } from "../../src/releaseRequest.js";

const id = "v4-00000000-0000-4000-8000-000000000099";
const configuration = (fields: Partial<V4ExecutionConfiguration> = {}): V4ExecutionConfiguration => ({
  schemaVersion: "v4-execution-configuration-v1", sessionId: id, configured: false,
  source: "unconfigured", revision: 0, pinnedAfterExecution: false, configuration: null, effective: null,
  approvalRequired: false, isolation: "host_execution_not_sandboxed", automaticDependencyInstall: false,
  notice: "Saving alone never runs code; explicit task Start/Continue uses the accepted package.", ...fields,
});
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

test("execution configuration reading is passive, exact-project, cancellable and never executes a program", async t => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (url, init: RequestInit = {}) => {
    calls.push({ url: String(url), init }); return response(configuration());
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await readExecutionConfiguration(id, signal), configuration());
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/v4/workspace/projects/${id}/execution-config`);
  assert.equal(calls[0].init.method, undefined); assert.equal(calls[0].init.signal, signal);
  assert.equal(calls[0].init.body, undefined); assert.equal(calls[0].init.cache, "no-store");
});

test("explicit save sends only the exact shown revisions and selected paths plus release identity, without prepare/run", async t => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const shown = configuration({ revision: 4 });
  const saved = configuration({ revision: 5, configured: true, source: "project" });
  t.mock.method(globalThis, "fetch", async (url, init: RequestInit = {}) => {
    calls.push({ url: String(url), init }); return response(saved);
  });
  assert.deepEqual(await saveExecutionConfiguration(id, 27, shown, "C:\\runtime\\python.exe", "E:\\research"), saved);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/v4/workspace/projects/${id}/execution-config`);
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { expectedRevision: 27, expectedConfigRevision: 4, pythonExecutable: "C:\\runtime\\python.exe", workspacePath: "E:\\research" });
  assert.equal(new Headers(calls[0].init.headers).get(RELEASE_REQUEST_HEADER), FRONTEND_RELEASE_CONTRACT.fingerprint);
});

test("pinned, wrong-project and invalid-revision configuration changes fail before any HTTP request", t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return response(configuration()); });
  for (const [revision, shown] of [
    [1, configuration({ pinnedAfterExecution: true })], [1, configuration({ sessionId: "another-project" })],
    [-1, configuration()], [1, configuration({ revision: Number.NaN })],
  ] as const) assert.throws(() => saveExecutionConfiguration(id, revision, shown, "python", "workspace"), /pinned|revision/);
  assert.equal(calls, 0);
});

test("configuration conflicts and uncertain transport failures never retry, refetch, prepare or run", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return response({ error: "Configuration revision conflict." }, 409); });
  await assert.rejects(saveExecutionConfiguration(id, 12, configuration(), "python", "workspace"), /revision conflict/);
  assert.equal(calls, 1);
  t.mock.method(globalThis, "fetch", async () => { calls++; throw new TypeError("connection lost"); });
  await assert.rejects(saveExecutionConfiguration(id, 12, configuration(), "python", "workspace"), /connection lost/);
  assert.equal(calls, 2);
});

test("wrong-project, incompatible approval policy, unsafe capability and malformed configuration reads are not adopted", async t => {
  let fixture: unknown;
  t.mock.method(globalThis, "fetch", async () => response(fixture));
  for (fixture of [configuration({ sessionId: "another-project" }), configuration({ revision: -1 }),
    { ...configuration(), automaticDependencyInstall: true }, { ...configuration(), approvalRequired: true },
    { ...configuration(), approvalRequired: undefined },
    { ...configuration(), isolation: "sandboxed" }, { ...configuration(), pinnedAfterExecution: undefined }])
    await assert.rejects(readExecutionConfiguration(id), /no configuration was adopted/);
});
