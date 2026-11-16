import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";
import { assertReleaseCompatibility } from "../shared/release-contract.mjs";
import { MODEL_CAPACITY_POLICY } from "../shared/model-capacity.mjs";

const moduleRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const hash = value => createHash("sha256").update(value).digest("hex");
const LIGHTWEIGHT = "/api/v4/lightweight";
const TASKS = `${LIGHTWEIGHT}/tasks`;
const projectId = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uploadId = /^file-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const SOURCE_NAME = "release-smoke-source.tex";
const SOURCE_TEXT = String.raw`\documentclass{article}\begin{document}Offline browser smoke fixture, not a scientific paper. Define \(q\) and \(r\).\begin{equation}q=2r.\end{equation}\end{document}`;
const SOURCE_BYTES = Buffer.from(SOURCE_TEXT);
const MODEL_NAME = "release-smoke-no-inference";
export function inside(root, target) { const relative = path.relative(path.resolve(root), path.resolve(target)); return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); }
export function parseSmokeArguments(args) {
  const result = {};
  for (const arg of args) {
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!match || !["base-url", "expected-app-root", "source-root", "output", "browser"].includes(match[1]) || Object.hasOwn(result, match[1]))
      throw new Error("Use unique --base-url=, --expected-app-root=, --source-root=, --output= and optional --browser=chromium|msedge arguments.");
    result[match[1]] = match[2];
  }
  for (const key of ["base-url", "expected-app-root", "source-root", "output"]) if (!result[key]) throw new Error(`Explicit --${key}= is required.`);
  const url = new URL(result["base-url"]);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error("Browser smoke requires one exact http://127.0.0.1:<port>/ origin, never an external or implicit live host.");
  if (result.browser && !["chromium", "msedge"].includes(result.browser)) throw new Error("The browser must be chromium or msedge.");
  return { baseUrl: url.origin, expectedAppRoot: path.resolve(result["expected-app-root"]), sourceRoot: path.resolve(result["source-root"]),
    output: path.resolve(result.output), browser: result.browser ?? "chromium" };
}
export function exampleDisplayModels(examples) {
  assert(Array.isArray(examples) && examples.length < 5, "Tracked example models must leave one synthetic smoke slot.");
  return examples.map(model => {
    assert(plain(model) && !model.apiKey && !model.apiKeyEnv && !model.encryptedApiKey && !model.hasStoredApiKey,
      "Tracked smoke defaults cannot reference credentials or an environment secret.");
    return { id: model.id, label: model.label, provider: model.provider, model: model.model, baseUrl: model.baseUrl,
      ...(model.temperatureOverride === undefined ? {} : { temperatureOverride: model.temperatureOverride }),
      contextWindowTokens: MODEL_CAPACITY_POLICY.contextTokens, maxOutputTokens: MODEL_CAPACITY_POLICY.maxOutputTokens, hasStoredApiKey: false };
  });
}
export function assertFreshCloneIdentity({ expectedAppRoot, sourceRoot, scriptRoot, exampleModels = [] }, health, config, sessions, projects, tasks, firstProject) {
  assert.notEqual(expectedAppRoot, sourceRoot, "The source checkout is never a browser mutation target.");
  assert.equal(scriptRoot, expectedAppRoot, "Run the smoke script from the fresh clone's own tool and dependencies.");
  assert.equal(path.resolve(health?.projectRoot ?? ""), expectedAppRoot, "The listening backend belongs to a different project root.");
  assert(health?.ok && health.status === "ready" && health.service === "autophysicist" && health.role === "backend", "The isolated backend must be ready.");
  assertReleaseCompatibility(FRONTEND_RELEASE_CONTRACT, health.releaseContract);
  assertReleaseCompatibility(FRONTEND_RELEASE_CONTRACT, config?.releaseContract);
  assert(config.workspaceProjects === true, "This backend does not expose the original project controls.");
  assert.equal(config.lightweightFlow, true, "The release must start in lightweight mode with no activation flag.");
  assert.deepEqual(sessions?.sessions, [], "Scientific sessions already exist; refusing to mutate a nonempty workspace.");
  assert.deepEqual(sessions?.issues, [], "Existing scientific state has integrity issues; this is not a fresh clone.");
  assert.deepEqual(projects?.drafts, [], "Project drafts already exist; refusing to touch an existing workspace.");
  assert(typeof firstProject?.taskId === "string" && projectId.test(firstProject.taskId), "A fresh clone must have a first-project receipt with a lightweight task ID.");
  assert.deepEqual(firstProject, { schemaVersion: 1, taskId: firstProject.taskId }, "The first-project receipt has an unexpected format.");
  assert(Array.isArray(tasks), "Lightweight tasks cannot be listed in this workspace.");
  assert.deepEqual(tasks.map(task => task?.taskId), [firstProject.taskId], "The first-project receipt must identify the only lightweight task in this workspace.");
  assert.deepEqual(config.models, exampleDisplayModels(exampleModels), "The registry differs from tracked keyless examples; refusing to touch existing model credentials/configuration.");
  const workspace = path.resolve(config.settings?.workspacePath ?? "");
  assert(workspace === expectedAppRoot || inside(expectedAppRoot, workspace), "Fresh-clone settings must not point outside the isolated root.");
  for (const key of ["id", "contextTokens", "maxOutputTokens", "safetyTokens"]) assert.equal(config.releaseContract.modelCapacity[key], MODEL_CAPACITY_POLICY[key]);
}
export function assertOriginalGeometry(fixture, geometry) {
  for (const [selector, expected] of Object.entries(fixture.geometry)) {
    assert(geometry[selector], `Missing original workspace component ${selector}.`);
    for (const coordinate of fixture.comparedCoordinates) assert(Math.abs(geometry[selector][coordinate] - expected[coordinate]) <= fixture.toleranceCssPixels,
      `${selector} ${coordinate}: ${geometry[selector][coordinate]} does not match original ${expected[coordinate]}.`);
  }
}
const WORKSPACE_PAGES = { Research: "research", Projects: "projects", "Files & Manuscript": "files", Models: "models", Settings: "settings" };
/** Current single-workspace layout: shared components stay mounted across the five pages. */
export function assertCurrentWorkspaceLayout(snapshot) {
  assert.equal(snapshot.dashboard, true, "The current dashboard shell must be present.");
  assert.equal(snapshot.page, "research", "The initial page must be Research.");
  assert.deepEqual(snapshot.navigation, Object.keys(WORKSPACE_PAGES), "All five workspace pages must be available.");
  assert.deepEqual(snapshot.current, ["Research"]);
  assert.equal(snapshot.navigationVisible, true, "Sidebar navigation must be visible.");
  assert(["night", "day"].includes(snapshot.theme), "Appearance must resolve to Night or Day.");
  assert(["night", "day", "system"].includes(snapshot.preference), "Appearance preference must remain available.");
  assert.equal(snapshot.lang, "en"); assert.equal(snapshot.title, "AutoPhysicist"); assert.equal(snapshot.chips, 25);
  assert(snapshot.viewportWidth > 0 && snapshot.scrollWidth <= snapshot.viewportWidth + 1, "The workspace must not overflow horizontally.");
  for (const [selector, box] of Object.entries(snapshot.geometry)) {
    assert(box && box.width > 0 && box.height > 0, "Missing visible workspace region " + selector);
    assert(box.x >= -1 && box.x + box.width <= snapshot.viewportWidth + 1, selector + " must fit within the viewport.");
  }
  const nav = snapshot.geometry[".workspace-navigation"], header = snapshot.geometry[".conversation-header"];
  if (snapshot.viewportWidth > 700) assert(nav.x + nav.width <= header.x + 1, "Desktop sidebar must not overlap content.");
  else assert(nav.y + nav.height <= header.y + 1, "Narrow navigation must precede the content header.");
}
async function currentWorkspaceLayout(page) {
  return page.evaluate(() => {
    const doc = globalThis.document, shell = doc.querySelector(".codex-shell");
    const buttons = [...doc.querySelectorAll(".workspace-navigation button")];
    const geometry = Object.fromEntries([".brand-card", ".workspace-navigation", ".conversation-header", ".conversation-body"].map(selector => {
      const box = doc.querySelector(selector)?.getBoundingClientRect();
      return [selector, box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null];
    }));
    return { dashboard: shell?.classList.contains("dashboard-shell"), page: shell?.dataset.workspacePage, theme: shell?.dataset.theme, preference: shell?.dataset.appearancePreference,
      navigation: buttons.map(button => button.textContent.trim()), current: buttons.filter(button => button.getAttribute("aria-current") === "page").map(button => button.textContent.trim()),
      navigationVisible: buttons.every(button => { const box = button.getBoundingClientRect(); return box.width > 0 && box.height > 0 && globalThis.getComputedStyle(button).visibility !== "hidden"; }),
      lang: doc.documentElement.lang, title: doc.title, chips: doc.querySelectorAll(".workflow-stage-chip").length,
      viewportWidth: globalThis.innerWidth, scrollWidth: doc.documentElement.scrollWidth, geometry };
  });
}
async function openWorkspacePage(page, name) {
  assert(Object.hasOwn(WORKSPACE_PAGES, name), "Unknown smoke workspace page.");
  await page.locator(".workspace-navigation").getByRole("button", { name, exact: true }).click();
  await page.waitForFunction(id => globalThis.document.querySelector(".dashboard-shell")?.dataset.workspacePage === id, WORKSPACE_PAGES[name]);
}
async function checkAppearance(page, preference, theme) {
  await page.getByLabel("Appearance", { exact: true }).selectOption(preference);
  await page.waitForFunction(expected => {
    const shell = globalThis.document.querySelector(".dashboard-shell");
    return shell?.dataset.appearancePreference === expected.preference && shell?.dataset.theme === expected.theme;
  }, { preference, theme });
  await page.reload({ waitUntil: "networkidle" }); await uiReady(page);
  const reloaded = await currentWorkspaceLayout(page);
  assertCurrentWorkspaceLayout(reloaded);
  assert.equal(reloaded.preference, preference);
  assert.equal(reloaded.theme, theme);
}
/** The browser can only mutate its synthetic task and local display/settings metadata. */
export function allowedSmokeWrite(method, pathname, payload, state) {
  const prefix = `${TASKS}/${state.id}`;
  if (method === "DELETE" && projectId.test(state.id ?? "") && uploadId.test(state.fileId ?? "") && pathname === `${prefix}/files/${state.fileId}`)
    return payload === null;
  if (!plain(payload)) return false;
  if (method === "POST" && pathname === TASKS) return state.allowCreate === true && Object.keys(payload).length === 0 && !state.id && !state.creationForwarded;
  if (method === "POST" && pathname === "/api/settings/workspace") return Object.keys(payload).join() === "workspacePath" && payload.workspacePath === state.workspace;
  if (method === "POST" && pathname === "/api/models") {
    const defaults = state.defaults ?? [];
    const saveIdentity = model => ({ id: model.id, label: model.label, provider: model.provider, model: model.model, baseUrl: model.baseUrl,
      ...(model.temperatureOverride === undefined ? {} : { temperatureOverride: model.temperatureOverride }) });
    return Object.keys(payload).join() === "models" && Array.isArray(payload.models) && payload.models.length >= defaults.length && payload.models.length <= defaults.length + 1
      && payload.models.every((model, index) => plain(model) && !model.apiKey && !model.apiKeyEnv && !model.hasStoredApiKey && !model.encryptedApiKey
        && (index < defaults.length ? isDeepStrictEqual(saveIdentity(model), saveIdentity(defaults[index]))
          : model.provider === "ollama" && model.model === MODEL_NAME && model.baseUrl === `${state.baseUrl}/never-inference`
            && typeof model.label === "string" && model.label.startsWith("Release smoke")));
  }
  if (!projectId.test(state.id ?? "")) return false;
  if (method === "PATCH" && pathname === prefix)
    return isDeepStrictEqual(payload, { title: "Release smoke renamed project" }) || isDeepStrictEqual(payload, { archived: true });
  if (method === "PUT" && pathname === `${prefix}/authors` && Object.keys(payload).join() === "authors" && Array.isArray(payload.authors) && payload.authors.length === 1) {
    const { id, ...profile } = payload.authors[0] ?? {};
    return typeof id === "string" && id.length > 0 && isDeepStrictEqual(profile, { name: "Release Smoke Author",
      affiliation: "Offline release validation only", address: "", email: "", orcid: "", fund: "" });
  }
  if (method === "POST" && pathname === `${prefix}/files`)
    return isDeepStrictEqual(payload, { fileName: SOURCE_NAME, mediaType: "application/x-tex", contentBase64: SOURCE_BYTES.toString("base64") });
  return false;
}
function allowedRead(pathname, state) {
  return ["/api/health", "/api/v4/workspace/config", "/api/v4/workspace/projects", "/api/v4/sessions", "/api/v4/workspace/metadata", "/api/runtime", "/api/models"].includes(pathname)
    || [TASKS, `${LIGHTWEIGHT}/status`, `${LIGHTWEIGHT}/author-defaults`].includes(pathname)
    || (projectId.test(state?.id ?? "") && ["", "/events", "/calls", "/files/content", "/executions"].some(suffix => pathname === `${TASKS}/${state.id}${suffix}`));
}
async function emptyDirectory(directory) {
  try { return (await readdir(directory)).length === 0; } catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
async function json(baseUrl, pathname, state) {
  assert(allowedRead(new URL(pathname, baseUrl).pathname, state), "Smoke HTTP reads must stay inside the bounded inspection list.");
  const response = await fetch(`${baseUrl}${pathname}`, { signal: AbortSignal.timeout(30_000), redirect: "error" });
  assert.equal(response.status, 200, `Read ${pathname} failed (${response.status}).`); return response.json();
}
async function uiReady(page) {
  await page.getByRole("button", { name: "New Project", exact: true }).waitFor();
  await page.waitForFunction(() => !globalThis.document.body.innerText.includes("Connecting to the local server")
    && !globalThis.document.body.innerText.includes("Connected. Loading")
    && [...globalThis.document.querySelectorAll("button")].some(button => button.textContent === "New Project" && !button.disabled));
  assert.equal(await page.locator(".error-banner").count(), 0, await page.locator(".error-banner").allTextContents().then(values => values.join("; ")));
}
async function screenshot(page, output, name, receipt) {
  await page.screenshot({ path: path.join(output, name), animations: "disabled", fullPage: false }); receipt.screenshots.push(name);
}
async function mutation(page, method, pathname, act) {
  const response = page.waitForResponse(item => item.request().method() === method && new URL(item.url()).pathname === pathname);
  await act(); const result = await response;
  assert(result.status() >= 200 && result.status() < 300, `${method} ${pathname} failed with ${result.status()}: ${await result.text()}`);
  const payload = await result.json(); await uiReady(page); return payload;
}
function assertIdleTask(view, id, version) {
  assert.equal(view.task.taskId, id);
  assert.equal(view.task.createdDefinitionVersion, version);
  assert.equal(view.task.requestCount, 0);
  assert.equal(view.task.auto, false);
  assert.equal(view.task.busy, false);
  assert.equal(view.engine.machine.kind, "waiting_user");
  assert.equal(view.openCall, null);
  assert.deepEqual(view.deliveries, []);
  assert.deepEqual(view.userTools, []);
  assert.deepEqual(view.programRuns, []);
}
export function assertBlankTask(view, id, version) {
  assertIdleTask(view, id, version);
  assert.equal(view.task.archived, false);
  assert.equal(view.engine.machine.reason, "not_started");
  assert.equal(view.engine.control.modelId, null);
  assert.deepEqual(view.files, []);
}
async function assertOriginalUpload(baseUrl, prefix, file) {
  assert.equal(file.originalName, SOURCE_NAME);
  assert.equal(file.sha256, hash(SOURCE_BYTES));
  assert.equal(file.bytes, SOURCE_BYTES.length);
  const download = await fetch(`${baseUrl}${prefix}/files/content?path=${encodeURIComponent(file.path)}`,
    { redirect: "error", signal: AbortSignal.timeout(30_000) });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), SOURCE_BYTES);
}
export async function fillSyntheticModelForm(page, baseUrl) {
  // The actual original UI invalidates its Model ID when Provider or Base URL changes.
  await page.getByLabel("Provider", { exact: true }).selectOption("ollama");
  await page.getByLabel("Display name", { exact: true }).fill("Release smoke model");
  await page.getByLabel("Base URL", { exact: true }).fill(`${baseUrl}/never-inference`);
  await page.getByLabel("Model ID", { exact: true }).fill(MODEL_NAME);
  assert.equal(await page.getByLabel("Provider", { exact: true }).inputValue(), "ollama");
  assert.equal(await page.getByLabel("Base URL", { exact: true }).inputValue(), `${baseUrl}/never-inference`);
  assert.equal(await page.getByLabel("Model ID", { exact: true }).inputValue(), MODEL_NAME);
}
async function guardedContext(browser, options, receipt, state, fixtureConfig) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, serviceWorkers: "block", locale: "en-US", colorScheme: "light" });
  await context.routeWebSocket("**", route => {
    const url = new URL(route.url());
    if (url.host !== new URL(options.baseUrl).host || url.protocol !== "ws:") { receipt.blocked.push({ kind: "websocket", url: route.url() }); route.close({ code: 1008, reason: "Smoke permits only the isolated frontend's own socket." }); }
    else route.connectToServer();
  });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== options.baseUrl) { receipt.blocked.push({ kind: "external", url: request.url() }); return route.abort("blockedbyclient"); }
    if (!url.pathname.startsWith("/api/")) {
      if (request.method() === "GET") return route.continue();
      receipt.blocked.push({ method: request.method(), path: url.pathname }); return route.abort("blockedbyclient");
    }
    receipt.requests.push({ mode: fixtureConfig ? "readonly-layout-fixture" : "real-isolated-backend", method: request.method(), path: url.pathname });
    if (fixtureConfig) {
      const fixtures = { "/api/v4/workspace/config": fixtureConfig, "/api/v4/workspace/metadata": { revision: 0, items: [] },
        "/api/v4/workspace/projects": { drafts: [] }, "/api/v4/sessions": { sessions: [], issues: [] },
        [TASKS]: [], [`${LIGHTWEIGHT}/author-defaults`]: { authors: [] } };
      if (request.method() === "GET" && Object.hasOwn(fixtures, url.pathname)) return route.fulfill({ json: fixtures[url.pathname] });
    } else if (request.method() === "GET" && allowedRead(url.pathname, state)) return route.continue();
    let payload; try { payload = request.postDataJSON(); } catch { payload = null; }
    if (!fixtureConfig && allowedSmokeWrite(request.method(), url.pathname, payload, state)) {
      const write = { method: request.method(), path: url.pathname, payloadSha256: hash(request.postData() ?? ""), status: null }; receipt.writes.push(write);
      const creating = request.method() === "POST" && url.pathname === TASKS;
      if (creating) state.creationForwarded = true;
      try {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }); write.status = response.status();
        if (creating && response.ok()) {
          const id = (await response.json())?.task?.taskId;
          assert.match(id ?? "", projectId, "The creation response must identify a lightweight task.");
          state.id = id;
        }
        await route.fulfill({ response });
      }
      catch (error) { receipt.errors.push(`Allowed write failed: ${error.message}`); await route.abort("failed"); }
      return;
    }
    receipt.blocked.push({ method: request.method(), path: url.pathname });
    return route.fulfill({ status: 405, json: { error: "Non-smoke mutation or read was blocked; research and provider execution are forbidden." } });
  });
  context.on("page", page => page.on("pageerror", error => receipt.errors.push(error.message)));
  return context;
}

/** Portable fresh-checkout UI acceptance. The caller, not this tool, owns isolated server launch and cleanup. */
export async function runBrowserSmoke(options) {
  options.signal?.throwIfAborted();
  const expectedAppRoot = await realpath(options.expectedAppRoot), sourceRoot = await realpath(options.sourceRoot), scriptRoot = await realpath(moduleRoot);
  assert.notEqual(expectedAppRoot, sourceRoot, "Never run mutating browser smoke against the source checkout.");
  assert.equal(scriptRoot, expectedAppRoot, "Invoke the fresh clone's own smoke tool.");
  assert(inside(expectedAppRoot, options.output), "Evidence output must be a dedicated nested directory in the fresh clone.");
  assert(await emptyDirectory(options.output), "Evidence output is not empty; earlier receipts/screenshots will not be overwritten.");
  const health = await json(options.baseUrl, "/api/health");
  // Verify identity before even reading application configuration/state from the claimed service.
  assert.equal(path.resolve(health.projectRoot), expectedAppRoot, "Backend identity differs from the isolated clone.");
  const config = await json(options.baseUrl, "/api/v4/workspace/config"), sessions = await json(options.baseUrl, "/api/v4/sessions"), projects = await json(options.baseUrl, "/api/v4/workspace/projects");
  const tasks = await json(options.baseUrl, TASKS + "?includeArchived=1");
  const exampleModels = JSON.parse(await readFile(path.join(moduleRoot, "data/models.example.json"), "utf8"));
  const firstProjectPath = path.join(expectedAppRoot, "app-data/lightweight/first-project.json");
  assert((await lstat(firstProjectPath)).isFile(), "The first-project receipt must be an ordinary file.");
  const firstProject = JSON.parse(await readFile(firstProjectPath, "utf8"));
  assertFreshCloneIdentity({ expectedAppRoot, sourceRoot, scriptRoot, exampleModels }, health, config, sessions, projects, tasks, firstProject);
  const definition = JSON.parse(await readFile(path.join(moduleRoot, "shared/lightweight-flow/definition.json"), "utf8"));
  const status = await json(options.baseUrl, `${LIGHTWEIGHT}/status`);
  assert.equal(status.enabled, true);
  assert.equal(status.flowId, definition.flowId);
  assert.equal(status.definitionVersion, definition.version);
  assert.equal(status.releaseFingerprint, health.releaseContract.fingerprint);
  try { await readFile(path.join(expectedAppRoot, "data/models.json")); throw new Error("A private model registry file already exists; a genuine fresh checkout must use its tracked example defaults."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  for (const relative of ["app-data/v4/sessions", "app-data/v4/projects/records", "app-data/v4/automatic-provider", "app-data/sessions", "app-data/lightweight/tasks"])
    assert(await emptyDirectory(path.join(expectedAppRoot, relative)), `Existing private state in ${relative} means this is not a fresh checkout.`);
  const firstId = firstProject.taskId;
  const entries = await readdir(path.join(expectedAppRoot, "output/runs"), { withFileTypes: true });
  assert.deepEqual(entries.map(entry => entry.name), [firstId], "Only the seeded project may exist in the fresh output/runs directory.");
  assert(entries[0].isDirectory(), "The seeded project must be an ordinary directory.");
  const state = { baseUrl: options.baseUrl, id: firstId, fileId: null, defaults: exampleModels, workspace: path.join(expectedAppRoot, "release-smoke-workspace") };
  const prefix = `${TASKS}/${firstId}`;
  const firstView = await json(options.baseUrl, prefix, state);
  assertBlankTask(firstView, firstId, definition.version);
  assert.equal(firstView.task.title, "New Project");
  assert.deepEqual(await json(options.baseUrl, `${prefix}/calls`, state), []);
  assert.deepEqual((await json(options.baseUrl, `${prefix}/executions`, state)).executions, []);
  await mkdir(options.output, { recursive: true });
  await mkdir(state.workspace, { recursive: true });
  const receipt = { schemaVersion: "autophysicist-release-browser-smoke-v1", startedAt: new Date().toISOString(), status: "running", browser: options.browser,
    identity: { projectRoot: health.projectRoot, pid: health.pid, releaseFingerprint: health.releaseContract.fingerprint, sourceFingerprint: health.releaseContract.sourceFingerprint },
    fixedCapacity: MODEL_CAPACITY_POLICY, coverage: [], requests: [], writes: [], blocked: [], errors: [], screenshots: [], geometry: null,
     lightweightVersion: status.definitionVersion, legacySessionsBefore: 0, legacySessionsAfter: null, limitations: ["This browser smoke does not call a research model, retrieve external literature, execute research code, compile a manuscript or establish scientific/journal readiness.",
      "The current layout checks five visible navigation entries, resolved appearance, content bounds and 25 mounted stages; screenshot filenames retain historical compatibility labels, not old geometry or pixel claims.", "Workspace settings refresh may inspect the installed Python runtime; no package installation or scientific execution is requested."] };
  let browser, activePage;
  const abortBrowser = () => { void browser?.close().catch(() => undefined); };
  options.signal?.addEventListener("abort", abortBrowser, { once: true });
  try {
    options.signal?.throwIfAborted();
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ ...(options.browser === "msedge" ? { channel: "msedge" } : {}), headless: true,
      args: ["--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-sync", "--no-first-run"] });
    options.signal?.throwIfAborted();
    const fixtureConfig = { ...config, models: [], settings: { workspacePath: "/portable/research-workspace" }, runtime: { python: { detected: false, checkedAt: "2026-09-08T00:00:00Z" } } };
    const fixtureContext = await guardedContext(browser, options, receipt, state, fixtureConfig), fixturePage = await fixtureContext.newPage();
    fixturePage.setDefaultTimeout(30_000); await fixturePage.goto(options.baseUrl, { waitUntil: "networkidle" }); await uiReady(fixturePage);
    const workspaceLayout = await currentWorkspaceLayout(fixturePage);
    assertCurrentWorkspaceLayout(workspaceLayout); receipt.workspaceLayout = workspaceLayout; receipt.geometry = workspaceLayout.geometry;
    assert.equal(await fixturePage.locator(".workflow-stage-chip").count(), 25);
    assert.equal(await fixturePage.locator(".model-form").count(), 1); assert.equal(await fixturePage.getByLabel("Context tokens", { exact: true }).count(), 0);
    assert.equal(await fixturePage.getByLabel("Output tokens", { exact: true }).count(), 0);
    // Capacity belongs to the verified runtime contract, not a new visible developer banner.
    assert.equal(fixtureConfig.releaseContract.modelCapacity.contextTokens, MODEL_CAPACITY_POLICY.contextTokens);
    assert.equal(fixtureConfig.releaseContract.modelCapacity.maxOutputTokens, MODEL_CAPACITY_POLICY.maxOutputTokens);
    await screenshot(fixturePage, options.output, "original-layout-reference-check.png", receipt);
    await fixturePage.setViewportSize({ width: 390, height: 844 });
    await checkAppearance(fixturePage, "night", "night");
    await screenshot(fixturePage, options.output, "narrow-night-workspace.png", receipt);
    await checkAppearance(fixturePage, "day", "day");
    await checkAppearance(fixturePage, "system", "day");
    await fixturePage.emulateMedia({ colorScheme: "dark" });
    await checkAppearance(fixturePage, "system", "night");
    receipt.coverage.push("current five-page English workspace, responsive sidebar, Night/Day/System retained across reload and system appearance change, 25 mounted workflow stages, existing model editor and fixed capacity controls");
    await fixtureContext.close();

    const context = await guardedContext(browser, options, receipt, state), page = await context.newPage(); activePage = page; page.setDefaultTimeout(30_000);
    page.on("dialog", async dialog => {
      if (/^(Delete this model config|Stop using "release-smoke-source\.tex" in later requests\? The original file is kept\.)/.test(dialog.message())) await dialog.accept();
      else { receipt.errors.push(`Unexpected confirmation: ${dialog.message()}`); await dialog.dismiss(); }
    });
    const secondTab = await context.newPage();
    await Promise.all([page, secondTab].map(async tab => {
      await tab.goto(options.baseUrl, { waitUntil: "networkidle" }); await uiReady(tab);
      await tab.waitForFunction(id => new URL(globalThis.location.href).searchParams.get("session") === id, firstId);
    }));
    await secondTab.close();
    await page.reload({ waitUntil: "networkidle" }); await uiReady(page);
    assert.equal(new URL(page.url()).searchParams.get("session"), firstId);
    assert.equal((await page.locator(".editable-conversation-title").innerText()).trim(), "New Project");
    assert.equal(await page.locator(".source-upload-panel").getByText("Upload Source", { exact: true }).isVisible(), true);
    assert.deepEqual((await json(options.baseUrl, TASKS + "?includeArchived=1")).map(task => task.taskId), [firstId]);
    assertBlankTask(await json(options.baseUrl, prefix, state), firstId, definition.version);
    assert.equal(await page.title(), "AutoPhysicist"); assert.equal(await page.locator("html").getAttribute("lang"), "en");
    await screenshot(page, options.output, "isolated-backend-first-project.png", receipt);
    receipt.coverage.push("the fresh release opens the same blank project in two simultaneous tabs and after reload, with Auto off and no model bound, source files, calls or executions");
    await openWorkspacePage(page, "Models");
    await fillSyntheticModelForm(page, options.baseUrl);
    await mutation(page, "POST", "/api/models", () => page.locator(".model-form").getByRole("button", { name: "Add Model", exact: true }).click());
    assert((await json(options.baseUrl, "/api/v4/workspace/config")).models.some(model => model.model === MODEL_NAME));
    await page.locator(".registry-card").filter({ hasText: "Release smoke model" }).getByRole("button", { name: "Edit", exact: true }).click(); await page.getByLabel("Display name", { exact: true }).fill("Release smoke edited model");
    await mutation(page, "POST", "/api/models", () => page.getByRole("button", { name: "Save Model", exact: true }).click());
    assert((await json(options.baseUrl, "/api/v4/workspace/config")).models.some(model => model.label === "Release smoke edited model"));
    await mutation(page, "POST", "/api/models", () => page.locator(".registry-card").filter({ hasText: "Release smoke edited model" }).getByRole("button", { name: "Delete", exact: true }).click());
    assert.deepEqual((await json(options.baseUrl, "/api/v4/workspace/config")).models, exampleDisplayModels(exampleModels)); receipt.coverage.push("real registry add/edit/remove with synthetic keyless local-provider metadata; tracked defaults preserved, no Check/catalog/provider call");
    await openWorkspacePage(page, "Settings");
    await page.locator("#workspace-path").fill(state.workspace);
    await mutation(page, "POST", "/api/settings/workspace", () => page.getByRole("button", { name: "Save Workspace", exact: true }).click());
    assert.equal((await json(options.baseUrl, "/api/v4/workspace/config")).settings.workspacePath, state.workspace); receipt.coverage.push("real workspace settings save inside isolated checkout");
    await openWorkspacePage(page, "Research");
    await page.locator(".editable-conversation-title").click(); await page.locator(".conversation-title-input").fill("Release smoke renamed project");
    await mutation(page, "PATCH", prefix, () => page.locator(".conversation-title-input").press("Enter"));
    await openWorkspacePage(page, "Settings");
    await page.locator('input[name="authors.0.name"]').fill("Release Smoke Author"); await page.locator('input[name="authors.0.affiliation"]').fill("Offline release validation only");
    for (const field of ["address", "email", "orcid", "fund"])
      await page.locator(`[name="authors.0.${field}"]`).fill("");
    await mutation(page, "PUT", `${prefix}/authors`, () => page.getByRole("button", { name: "Save Authors", exact: true }).click());
    const authored = await json(options.baseUrl, prefix, state);
    assert.equal(authored.task.title, "Release smoke renamed project");
    assert.equal(authored.authors.authors[0].name, "Release Smoke Author");
    assertIdleTask(authored, state.id, definition.version);
    receipt.coverage.push("inline rename and author save persist on the first project");
    await openWorkspacePage(page, "Files & Manuscript");
    const upload = () => page.locator('.upload-control input[type="file"]').setInputFiles({ name: SOURCE_NAME, mimeType: "application/x-tex", buffer: SOURCE_BYTES });
    const uploaded = await mutation(page, "POST", `${prefix}/files`, upload); state.fileId = uploaded.file.fileId;
    assert.match(state.fileId, uploadId);
    assert.equal(uploaded.file.status, "in_use");
    await assertOriginalUpload(options.baseUrl, prefix, uploaded.file);
    await screenshot(page, options.output, "lightweight-upload-authors.png", receipt);
    const unusedButton = page.getByRole("button", { name: `Stop using ${SOURCE_NAME} (original kept)`, exact: true });
    const unused = await mutation(page, "DELETE", `${prefix}/files/${state.fileId}`, () => unusedButton.click());
    assert.equal(unused.file.status, "unused");
    assert.equal(await unusedButton.count(), 1);
    assert.equal(await unusedButton.isDisabled(), true);
    assert.match(await page.locator(".document-row").filter({ has: unusedButton }).innerText(), /No longer used.*original kept/);
    await assertOriginalUpload(options.baseUrl, prefix, unused.file);
    const restored = await mutation(page, "POST", `${prefix}/files`, upload);
    assert.notEqual(restored.file.fileId, state.fileId);
    assert.equal(restored.file.status, "in_use");
    await assertOriginalUpload(options.baseUrl, prefix, restored.file);
    receipt.coverage.push("real source upload, exact-byte download, mark unused with original retained, and same-byte reupload");
    assert.equal(await page.getByRole("group", { name: "External Data Acquisition mode" }).count(), 0);
    assertIdleTask(await json(options.baseUrl, prefix, state), state.id, definition.version);
    receipt.coverage.push("external acquisition has no toggle, and viewing and uploading start no retrieval or model call");
    await page.reload({ waitUntil: "networkidle" }); await uiReady(page);
    assert.equal(new URL(page.url()).searchParams.get("session"), state.id);
    assert.equal((await json(options.baseUrl, prefix, state)).authors.authors[0].name, "Release Smoke Author");
    assert.equal(await page.locator(".workflow-stage-chip.done").count(), 0);
    await openWorkspacePage(page, "Research");
    await page.locator(".composer").scrollIntoViewIfNeeded(); await screenshot(page, options.output, "lightweight-fixed-controls.png", receipt);
    await openWorkspacePage(page, "Projects");
    // Archive the synthetic task through the metadata endpoint. The Delete button has a separate Recycle Bin contract.
    const archived = await page.evaluate(async ({ url, fingerprint }) => {
      const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", "X-AutoPhysicist-Release": fingerprint },
        body: JSON.stringify({ archived: true }), signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Archive failed with HTTP ${response.status}`);
      return response.json();
    }, { url: prefix, fingerprint: FRONTEND_RELEASE_CONTRACT.fingerprint });
    assert.equal(archived.task.archived, true);
    assert.equal(archived.authors.authors[0].name, "Release Smoke Author");
    assert.deepEqual(archived.files.map(file => file.status), ["unused", "in_use"]);
    for (const file of archived.files) await assertOriginalUpload(options.baseUrl, prefix, file);
    assert.deepEqual(await json(options.baseUrl, TASKS), []);
    assert.deepEqual((await json(options.baseUrl, TASKS + "?includeArchived=1")).map(task => task.taskId), [state.id]);
    await page.goto(options.baseUrl, { waitUntil: "networkidle" }); await uiReady(page);
    await openWorkspacePage(page, "Projects");
    assert.equal(await page.getByRole("button", { name: "Delete Release smoke renamed project", exact: true }).count(), 0);
    receipt.coverage.push("real lightweight archive hides the task from the active list and retains authors and exact uploaded bytes");
    assertIdleTask(await json(options.baseUrl, prefix, state), state.id, definition.version);
    assert.deepEqual(await json(options.baseUrl, `${prefix}/calls`, state), []);
    assert.deepEqual((await json(options.baseUrl, `${prefix}/executions`, state)).executions, []);
    const after = await json(options.baseUrl, "/api/v4/sessions"); assert.deepEqual(after.sessions, []); assert.deepEqual(after.issues, []); receipt.legacySessionsAfter = 0;
    assert.deepEqual((await json(options.baseUrl, "/api/v4/workspace/projects")).drafts, []);
    assert.deepEqual((await json(options.baseUrl, "/api/v4/workspace/config")).models, exampleDisplayModels(exampleModels));
    assert(await emptyDirectory(path.join(expectedAppRoot, "app-data/v4/automatic-provider")), "A provider transport journal was unexpectedly created.");
    receipt.project = { id: firstId, archived: true, sourceSha256: hash(SOURCE_BYTES), requestCount: 0, legacyDraftsCreated: 0, providerJournalCreated: false };

    state.id = null;
    state.fileId = null;
    state.allowCreate = true;
    const created = await mutation(page, "POST", TASKS, () => page.getByRole("button", { name: "New Project", exact: true }).click());
    state.allowCreate = false;
    assert.notEqual(state.id, firstId);
    assertBlankTask(created, state.id, definition.version);
    await page.waitForFunction(id => new URL(globalThis.location.href).searchParams.get("session") === id, state.id);
    assert.deepEqual((await json(options.baseUrl, TASKS)).map(task => task.taskId), [state.id]);
    assert.deepEqual(new Set((await json(options.baseUrl, TASKS + "?includeArchived=1")).map(task => task.taskId)), new Set([firstId, state.id]));
    assert.deepEqual(JSON.parse(await readFile(firstProjectPath, "utf8")), firstProject);
    receipt.manualProjectId = state.id;
    receipt.coverage.push("one explicit New Project click opens a different idle lightweight task on the installed definition");
    assert.equal(receipt.blocked.length, 0, `Unexpected attempted requests: ${JSON.stringify(receipt.blocked)}`); assert.deepEqual(receipt.errors, []);
    assert(receipt.writes.every(write => write.status >= 200 && write.status < 300)); receipt.status = "passed";
    await context.close();
  } catch (error) {
    receipt.status = "failed"; receipt.errors.push(error.stack ?? String(error));
    if (activePage && !activePage.isClosed()) try {
      // Only keyless synthetic form fields are captured; password/environment-secret inputs are never read.
      receipt.failureUi = { alerts: await activePage.locator(".error-banner").allTextContents(),
        modelForm: Object.fromEntries(await Promise.all(["Provider", "Display name", "Model ID", "Base URL"].map(async label =>
          [label, await activePage.getByLabel(label, { exact: true }).inputValue()]))), url: activePage.url() };
      await screenshot(activePage, options.output, "failure-state.png", receipt);
    } catch (captureError) { receipt.errors.push(`Failure-state capture unavailable: ${captureError.message}`); }
  }
  finally { options.signal?.removeEventListener("abort", abortBrowser); await browser?.close(); receipt.finishedAt = new Date().toISOString(); await writeFile(path.join(options.output, "browser-smoke-receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" }); }
  return receipt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const receipt = await runBrowserSmoke(parseSmokeArguments(process.argv.slice(2))); console.log(JSON.stringify(receipt, null, 2)); if (receipt.status !== "passed") process.exitCode = 1; }
  catch (error) { console.error(error.stack ?? String(error)); process.exitCode = 1; }
}
