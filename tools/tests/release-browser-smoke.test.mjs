import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import { allowedSmokeWrite, assertBlankTask, assertCurrentWorkspaceLayout, assertFreshCloneIdentity, assertOriginalGeometry, exampleDisplayModels, fillSyntheticModelForm, inside, parseSmokeArguments, runBrowserSmoke } from "../release-browser-smoke.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const expectedAppRoot = path.join(root, "output", "synthetic-fresh-clone"), sourceRoot = root;
const options = { expectedAppRoot, sourceRoot, scriptRoot: expectedAppRoot };
const firstId = "lw-00000000-0000-0000-0000-000000000001";
const valid = () => ({ health: { ok: true, status: "ready", service: "autophysicist", role: "backend", projectRoot: expectedAppRoot, releaseContract: structuredClone(FRONTEND_RELEASE_CONTRACT) },
  config: { workspaceProjects: true, lightweightFlow: true, models: [], settings: { workspacePath: path.join(expectedAppRoot, "research-workspace") }, releaseContract: structuredClone(FRONTEND_RELEASE_CONTRACT) },
  sessions: { sessions: [], issues: [] }, projects: { drafts: [] }, tasks: [{ taskId: firstId }], firstProject: { schemaVersion: 1, taskId: firstId } });
function check(value, overridden = options) { assertFreshCloneIdentity(overridden, value.health, value.config, value.sessions, value.projects, value.tasks, value.firstProject); }

test("portable browser smoke rejects live-root, nonempty-state and release-identity mismatches before writes", () => {
  check(valid());
  assert.throws(() => check(valid(), { ...options, sourceRoot: expectedAppRoot }), /source checkout/);
  assert.throws(() => check(valid(), { ...options, scriptRoot: sourceRoot }), /fresh clone/);
  const wrongRoot = valid(); wrongRoot.health.projectRoot = sourceRoot; assert.throws(() => check(wrongRoot), /different project root/);
  const inactive = valid(); inactive.health.status = "starting"; assert.throws(() => check(inactive), /must be ready/);
  const oldRelease = valid(); oldRelease.config.releaseContract.sourceFingerprint = "0".repeat(64); assert.throws(() => check(oldRelease), /do not match/);
  const history = valid(); history.sessions.sessions.push({ id: "historical" }); assert.throws(() => check(history), /Scientific sessions already exist/);
  const corrupt = valid(); corrupt.sessions.issues.push("corrupt state"); assert.throws(() => check(corrupt), /integrity issues/);
  const draft = valid(); draft.projects.drafts.push({ id: "draft" }); assert.throws(() => check(draft), /drafts already exist/);
  const oldMode = valid(); delete oldMode.config.lightweightFlow; assert.throws(() => check(oldMode), /lightweight mode/);
  const task = valid(); task.tasks.push({ taskId: "lw-existing" }); assert.throws(() => check(task), /only lightweight task/);
  const missing = valid(); missing.tasks = []; assert.throws(() => check(missing), /only lightweight task/);
  const other = valid(); other.tasks[0].taskId = "lw-00000000-0000-0000-0000-000000000002"; assert.throws(() => check(other), /only lightweight task/);
  const missingList = valid(); delete missingList.tasks; assert.throws(() => check(missingList), /cannot be listed/);
  const noSeed = valid(); noSeed.firstProject.taskId = null; assert.throws(() => check(noSeed), /first-project receipt with a lightweight task ID/);
  const badReceipt = valid(); badReceipt.firstProject.schemaVersion = 2; assert.throws(() => check(badReceipt), /unexpected format/);
  const registry = valid(); registry.config.models.push({ id: "do-not-touch" }); assert.throws(() => check(registry), /registry differs/);
  const workspace = valid(); workspace.config.settings.workspacePath = sourceRoot; assert.throws(() => check(workspace), /outside the isolated root/);
});

test("portable browser smoke accepts a blank startup task with Auto off and no model bound", () => {
  const version = "test-flow-version";
  const view = {
    task: { taskId: firstId, createdDefinitionVersion: version, requestCount: 0, auto: false, busy: false, archived: false },
    engine: { machine: { kind: "waiting_user", reason: "not_started" }, control: { modelId: null } },
    openCall: null, deliveries: [], userTools: [], programRuns: [], files: [],
  };
  assertBlankTask(view, firstId, version);
  assert.throws(() => assertBlankTask({ ...view, files: [{ status: "unused" }] }, firstId, version));
  assert.throws(() => assertBlankTask({ ...view, task: { ...view.task, requestCount: 1 } }, firstId, version));
  assert.throws(() => assertBlankTask({ ...view, task: { ...view.task, auto: true } }, firstId, version));
  assert.throws(() => assertBlankTask({ ...view, engine: { ...view.engine, control: { modelId: "test-model" } } }, firstId, version));
  assert.throws(() => assertBlankTask({ ...view, engine: { ...view.engine, machine: { kind: "waiting_user", reason: "paused" } } }, firstId, version));
});

test("portable browser smoke accepts only exact tracked keyless model defaults and preserves them around the synthetic registry test", () => {
  const example = { id: "codex-live", label: "Codex Live", provider: "openai-compatible", model: "codex-live", baseUrl: "http://127.0.0.1:9803/v1" };
  const current = valid(); current.config.models = exampleDisplayModels([example]); check(current, { ...options, exampleModels: [example] });
  current.config.models[0].baseUrl = "https://unexpected.example"; assert.throws(() => check(current, { ...options, exampleModels: [example] }), /registry differs/);
  assert.throws(() => exampleDisplayModels([{ ...example, apiKeyEnv: "DO_NOT_READ" }]), /credentials/);
  const state = { defaults: [example], baseUrl: "http://127.0.0.1:5174" };
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [example] }, state), true);
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [] }, state), false, "Tracked defaults cannot be removed to bypass fresh-install behavior.");
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [{ ...example, model: "different" }] }, state), false);
});

test("portable browser smoke requires explicit isolated loopback origin and supports repository-local browser selection", () => {
  const args = [`--base-url=http://127.0.0.1:5174/`, `--expected-app-root=${expectedAppRoot}`, `--source-root=${sourceRoot}`, `--output=${path.join(expectedAppRoot, "output", "browser")}`];
  assert.equal(parseSmokeArguments(args).browser, "chromium"); assert.equal(parseSmokeArguments([...args, "--browser=msedge"]).browser, "msedge");
  for (const url of ["https://example.com", "http://localhost:5174", "http://127.0.0.1", "http://user@127.0.0.1:5174", "http://127.0.0.1:5174/path", "http://127.0.0.1:5174/?session=old"])
    assert.throws(() => parseSmokeArguments([`--base-url=${url}`, ...args.slice(1)]), /exact http/);
  assert.throws(() => parseSmokeArguments(args.slice(1)), /base-url/); assert.throws(() => parseSmokeArguments([...args, "--browser=external"]), /chromium or msedge/);
  assert.throws(() => parseSmokeArguments([...args, "--base-url=http://127.0.0.1:5175"]), /unique/);
  assert.equal(inside(expectedAppRoot, expectedAppRoot), false); assert.equal(inside(expectedAppRoot, sourceRoot), false);
  assert.equal(inside(expectedAppRoot, `${expectedAppRoot}-lookalike`), false); assert.equal(inside(expectedAppRoot, path.join(expectedAppRoot, "output")), true);
});

test("portable browser smoke respects an already-aborted runner without starting filesystem or browser work", async () => {
  const abort = new AbortController(); abort.abort(new Error("Synthetic runner cancellation."));
  await assert.rejects(runBrowserSmoke({ signal: abort.signal }), /Synthetic runner cancellation/);
});

test("portable browser smoke fills Model ID after Base URL because the original form invalidates the selected model", async () => {
  const values = {}, order = [];
  const page = { getByLabel: label => ({
    selectOption: async value => { values[label] = value; if (label === "Provider") values["Model ID"] = ""; order.push(label); },
    fill: async value => { values[label] = value; if (label === "Base URL") values["Model ID"] = ""; order.push(label); },
    inputValue: async () => values[label],
  }) };
  await fillSyntheticModelForm(page, "http://127.0.0.1:5174");
  assert.equal(values["Model ID"], "release-smoke-no-inference");
  assert(order.indexOf("Base URL") < order.indexOf("Model ID")); assert.equal(values.Provider, "ollama");
});

test("portable browser smoke mutation allowlist never authorizes model calls, execution, legacy research or another project", () => {
  const id = "lw-00000000-0000-0000-0000-000000000001", fileId = "file-00000000-0000-0000-0000-000000000002";
  const state = { id, fileId, workspace: path.join(expectedAppRoot, "smoke-workspace"), baseUrl: "http://127.0.0.1:5174" };
  const tasks = "/api/v4/lightweight/tasks", prefix = `${tasks}/${id}`;
  assert.equal(allowedSmokeWrite("POST", tasks, {}, { ...state, id: null, allowCreate: true }), true);
  assert.equal(allowedSmokeWrite("POST", tasks, {}, { ...state, id: null, allowCreate: true, creationForwarded: true }), false);
  assert.equal(allowedSmokeWrite("POST", tasks, {}, { ...state, id: null }), false, "Only the explicit creation step may forward a POST.");
  assert.equal(allowedSmokeWrite("POST", tasks, {}, { ...state, allowCreate: true }), false, "No hidden fallback may create a second project.");
  assert.equal(allowedSmokeWrite("PATCH", prefix, { title: "Release smoke renamed project" }, state), true);
  assert.equal(allowedSmokeWrite("PATCH", prefix, { archived: true }, state), true);
  assert.equal(allowedSmokeWrite("PUT", `${prefix}/authors`, { authors: [{ id: "author-fixture", name: "Release Smoke Author",
    affiliation: "Offline release validation only", address: "", email: "", orcid: "", fund: "" }] }, state), true);
  assert.equal(allowedSmokeWrite("DELETE", `${prefix}/files/${fileId}`, null, state), true);
  assert.equal(allowedSmokeWrite("DELETE", `${prefix}/files/${fileId}`, { unknown: true }, state), false);
  assert.equal(allowedSmokeWrite("DELETE", `${prefix}/files/file-00000000-0000-0000-0000-000000000003`, null, state), false);
  for (const enabled of [true, false]) assert.equal(allowedSmokeWrite("POST", `${prefix}/action`, { expectedRevision: 1, action: "external-data", enabled }, state), false);
  for (const action of ["turn", "auto", "resume", "model", "stop", "pause"])
    assert.equal(allowedSmokeWrite("POST", `${prefix}/action`, { expectedRevision: 1, action, enabled: true }, state), false);
  for (const pathname of ["/api/models/fetch", "/api/models/scan-local", `${prefix}/search`, `${prefix}/execution-config`,
    `${prefix}/messages`, `${prefix}/advance`, `${prefix}/tools`, `${prefix}/linked-runs`, "/api/v4/workspace/projects",
    "/api/v4/sessions", "/api/sessions", "/api/sessions/old/messages"])
    assert.equal(allowedSmokeWrite("POST", pathname, { expectedRevision: 1 }, state), false);
  assert.equal(allowedSmokeWrite("PATCH", `${prefix}2`, { archived: true }, state), false);
  assert.equal(allowedSmokeWrite("PATCH", prefix, { limits: { taskRequests: 999 } }, state), false);
  assert.equal(allowedSmokeWrite("POST", "/api/settings/workspace", { workspacePath: sourceRoot }, state), false);
  assert.equal(allowedSmokeWrite("POST", "/api/settings/workspace", { workspacePath: state.workspace }, state), true);
  const model = { id: "smoke", label: "Release smoke model", provider: "ollama", model: "release-smoke-no-inference", baseUrl: `${state.baseUrl}/never-inference` };
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [model] }, state), true);
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [{ ...model, apiKey: "not-allowed" }] }, state), false);
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [{ ...model, baseUrl: "https://external.example" }] }, state), false);
  assert.equal(allowedSmokeWrite("POST", "/api/models", { models: [] }, state), true);
});

test("portable original layout reference compares component geometry without a running v3 server or machine-specific dependency path", async () => {
  const fixture = JSON.parse(await readFile(path.join(root, "tools/fixtures/original-workspace-layout.json"), "utf8"));
  assertOriginalGeometry(fixture, fixture.geometry); assert.deepEqual(fixture.viewport, { width: 1440, height: 1000 });
  const moved = structuredClone(fixture.geometry); moved[".conversation-column"].x += 2; assert.throws(() => assertOriginalGeometry(fixture, moved), /does not match original/);
  const resized = structuredClone(fixture.geometry); resized[".left-rail"].height = 9999; assertOriginalGeometry(fixture, resized);
  const script = await readFile(path.join(root, "tools/release-browser-smoke.mjs"), "utf8");
  assert.match(script, /import\("playwright"\)/); assert.doesNotMatch(script, /AUTOPHYSICIST_QA_NODE_PACKAGES|createRequire|CodexData|v3-fixture|127\.0\.0\.1:5173/);
});

test("current workspace layout keeps five visible pages, appearance and bounded content instead of the retired three-column reference", () => {
  const valid = { dashboard: true, page: "research", navigation: ["Research", "Projects", "Files & Manuscript", "Models", "Settings"], current: ["Research"],
    navigationVisible: true, theme: "day", preference: "system", lang: "en", title: "AutoPhysicist", chips: 25, viewportWidth: 1440, scrollWidth: 1440,
    geometry: { ".brand-card": { x: 20, y: 24, width: 200, height: 160 }, ".workspace-navigation": { x: 16, y: 214, width: 208, height: 268 },
      ".conversation-header": { x: 268, y: 24, width: 1144, height: 150 }, ".conversation-body": { x: 268, y: 196, width: 1144, height: 400 } } };
  assertCurrentWorkspaceLayout(valid);
  assertCurrentWorkspaceLayout({ ...valid, theme: "night", preference: "night" });
  for (const changed of [{ dashboard: false }, { navigation: valid.navigation.slice(1) }, { navigationVisible: false }, { theme: "unknown" }, { chips: 24 }, { scrollWidth: 1500 }])
    assert.throws(() => assertCurrentWorkspaceLayout({ ...valid, ...changed }));
  const overlap = structuredClone(valid); overlap.geometry[".conversation-header"].x = 100;
  assert.throws(() => assertCurrentWorkspaceLayout(overlap), /sidebar must not overlap/);
  const narrow = { ...valid, viewportWidth: 390, scrollWidth: 390, geometry: {
    ".brand-card": { x: 16, y: 16, width: 358, height: 44 }, ".workspace-navigation": { x: 16, y: 76, width: 358, height: 86 },
    ".conversation-header": { x: 16, y: 178, width: 358, height: 240 }, ".conversation-body": { x: 16, y: 434, width: 358, height: 400 } } };
  assertCurrentWorkspaceLayout(narrow);
  narrow.geometry[".conversation-header"].y = 120; assert.throws(() => assertCurrentWorkspaceLayout(narrow), /navigation must precede/);
});
