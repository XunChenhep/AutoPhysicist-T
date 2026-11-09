// Workspace browser regression: one persistent dashboard before/after startup and for both backend modes.
// The original M1 request groups, eleven writes, saved revision and source hash remain authoritative.
// Only the retired three-column geometry/pixel expectations were archived for the owner-approved single layout.
/* global document */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { REPO, SCREENSHOTS, sha256, startBrowserHarness, until, writeResult } from "./harness.ts";
import { WORKSPACE_PAGES, workspaceControlInventory, openWorkspacePage, currentSessionId, newProject, pageReady, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h, taskId;
const M1 = path.join(REPO, "output", "lightweight-impl", "M1", "qa", "release-browser-smoke-fresh-clone");
const record = { file: "fp-workspace", checkpoints: [], flagOff: {}, flagOn: {} };
const m1Receipt = JSON.parse(await fs.readFile(path.join(M1, "browser-smoke-receipt.json"), "utf8"));
const { WORKFLOW_DEFINITION } = await import("../../../../server/src/generated/workflowDefinition.generated.ts");
before(async () => { h = await startBrowserHarness({ flag: false, compiler: "fake", label: "workspace" }); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-workspace", record);
  await h.close();
});

const stageAppearance = () => h.page.locator(".workflow-stage-chip").evaluateAll(elements => elements.map(element => {
  const style = globalThis.getComputedStyle(element), index = globalThis.getComputedStyle(element.querySelector(".workflow-stage-index"));
  return { classes: element.className, fill: style.backgroundColor, border: style.borderTopColor, indexFill: index.backgroundColor, indexText: index.color,
    titleText: globalThis.getComputedStyle(element.querySelector("strong")).color, statusText: globalThis.getComputedStyle(element.querySelector("small")).color };
}));

/** Exact approved active-stage fill for the resolved dashboard theme. */
async function currentStageFill() {
  const theme = await h.page.locator(".dashboard-shell").getAttribute("data-theme");
  const expected = { night: "rgb(43, 59, 92)", day: "rgb(230, 237, 252)" };
  assert.ok(Object.hasOwn(expected, theme), "the dashboard resolves Appearance to Night or Day");
  return expected[theme];
}

/** Contrast of rendered text against its composited solid ancestor backgrounds, including alpha. */
async function textContrast(selector) {
  return h.page.evaluate(`((selector) => {
    const rgba = value => {
      const match = /^rgba?\\(([^)]+)\\)$/.exec(value);
      if (!match) throw new Error("Unsupported computed color: " + value);
      const parts = match[1].split(/[,\\s/]+/).filter(Boolean);
      const rgb = parts.slice(0, 3).map(part => part.endsWith("%") ? parseFloat(part) * 2.55 : Number(part));
      const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : Number(parts[3]);
      if (rgb.length !== 3 || [...rgb, alpha].some(value => !Number.isFinite(value))) throw new Error("Invalid computed color");
      return [...rgb, alpha];
    };
    const over = (foreground, background) => foreground.slice(0, 3).map((channel, i) => channel * foreground[3] + background[i] * (1 - foreground[3]));
    const luminance = color => color.map(channel => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
    return Array.from(document.querySelectorAll(selector)).map(element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element);
      const visible = box.width > 0 && box.height > 0 && style.visibility === "visible";
      if (!visible) throw new Error("Contrast target is hidden: " + selector);
      const layers = [];
      for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
        const ancestorStyle = getComputedStyle(ancestor);
        if (Number(ancestorStyle.opacity) !== 1) throw new Error("Contrast target has opacity: " + selector);
        if (ancestorStyle.backgroundImage !== "none") throw new Error("Contrast target has a non-solid background: " + selector);
        const layer = rgba(ancestorStyle.backgroundColor);
        layers.push(layer);
        if (layer[3] === 1) break;
      }
      const background = layers.reverse().reduce((color, layer) => over(layer, color), [255, 255, 255]);
      const foreground = over(rgba(style.color), background);
      const a = luminance(foreground), b = luminance(background);
      return { text: element.textContent.trim(), foreground, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
    });
  })(${JSON.stringify(selector)})`);
}

/** The M1 Q1 layout fixture page: the four startup reads answered with fixed data in this page only. */
async function fixturePage(flagOn) {
  const config = await (await h.page.request.get(`${h.origin}/api/v4/workspace/config`)).json();
  const fixtureConfig = { ...config, models: [], settings: { workspacePath: "/portable/research-workspace" }, runtime: { python: { detected: false, checkedAt: "2026-09-08T00:00:00Z" } } };
  const fixtures = { "/api/v4/workspace/config": fixtureConfig, "/api/v4/workspace/metadata": { revision: 0, items: [] }, "/api/v4/workspace/projects": { drafts: [] },
    "/api/v4/sessions": { sessions: [], issues: [] }, "/api/v4/lightweight/tasks": [] };
  const page = await h.context.newPage();
  const reads = [];
  page.on("pageerror", error => h.pageErrors.push(error.message));
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    reads.push(`${route.request().method()} ${url.pathname}`);
    if (route.request().method() === "GET" && Object.hasOwn(fixtures, url.pathname)) return route.fulfill({ json: fixtures[url.pathname] });
    return route.fulfill({ status: 405, json: { error: "The layout fixture allows only its startup reads." } });
  });
  await page.goto(h.origin, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New Project", exact: true }).waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes("Connecting to the local server"));
  const result = {
    flagOn, reads, navigation: await page.locator(".workspace-navigation button").allTextContents(), theme: await page.locator(".dashboard-shell").getAttribute("data-theme"), page: await page.locator(".dashboard-shell").getAttribute("data-workspace-page"), dashboard: await page.locator(".codex-shell.dashboard-shell").count(), lang: await page.locator("html").getAttribute("lang"), title: await page.title(), chips: await page.locator(".workflow-stage-chip").count(),
    modelForms: await page.locator(".model-form").count(), contextTokens: await page.getByLabel("Context tokens", { exact: true }).count(),
    outputTokens: await page.getByLabel("Output tokens", { exact: true }).count(), errorBanners: await page.locator(".error-banner").count(),
  };
  const file = path.join(SCREENSHOTS, `fp-w01-layout-fixture-flag-${flagOn ? "on" : "off"}.png`);
  await page.screenshot({ path: file, animations: "disabled", fullPage: false });
  await page.close();
  return { result, file };
}
test("FP-W01 the dashboard and local theme remain mounted while backend configuration is held", async () => {
  const rule = `${h.origin}/api/v4/workspace/config`;
  let release, seen = false, loading;
  const gate = new Promise(resolve => { release = resolve; });
  const mark = h.requests.length, calls = h.provider.calls.length;
  await h.page.route(rule, async route => { seen = true; await gate; await route.continue(); });
  try {
    loading = h.gotoApp();
    loading.catch(() => undefined);
    await until(() => seen, "the first configuration read is held", 10000);
    await h.page.locator(".dashboard-shell").waitFor();
    assert.deepEqual(await h.page.locator(".workspace-navigation button").allTextContents(), [...WORKSPACE_PAGES]);
    assert.ok(await h.page.getByRole("button", { name: "New Project", exact: true }).isDisabled(), "visible shell is not backend readiness");
    await h.page.getByRole("combobox", { name: "Appearance", exact: true }).selectOption("night");
    await openWorkspacePage(h, "Settings");
    const shell = h.page.locator(".dashboard-shell");
    assert.equal(await shell.getAttribute("data-theme"), "night");
    const before = await h.screenshot("fp-w01-held-config-single-layout", { fullPage: true });
    assert.equal(h.provider.calls.length, calls);
    assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), []);
    release();
    await loading;
    assert.equal(await shell.getAttribute("data-theme"), "night", "configuration does not replace the selected frontend theme");
    assert.equal(await shell.getAttribute("data-workspace-page"), "settings", "configuration does not reset the selected workspace page");
    assert.deepEqual(await h.page.locator(".workspace-navigation button").allTextContents(), [...WORKSPACE_PAGES]);
    assert.ok(await h.page.getByRole("button", { name: "New Project", exact: true }).isEnabled());
    assert.equal(currentSessionId(h), null, "configuration/navigation creates no project");
    assert.equal(h.provider.calls.length, calls);
    assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "theme/navigation/configuration send only original reads");
    record.flagOff.heldConfiguration = { before, after: await h.screenshot("fp-w01-ready-single-layout", { fullPage: true }), providerCalls: 0, writes: 0 };
  } finally {
    release();
    await loading?.catch(() => undefined);
    await h.page.unroute(rule);
    await h.page.getByRole("combobox", { name: "Appearance", exact: true }).selectOption("system");
    await openWorkspacePage(h, "Research");
  }
});

test("FP-W01 flag-off backend retains the same five-page English dashboard and original startup reads", async () => {
  await h.gotoApp();
  const off = await fixturePage(false);
  assert.equal(off.result.dashboard, 1, "backend mode never selects the retired layout");
  assert.deepEqual(off.result.navigation, [...WORKSPACE_PAGES]);
  assert.equal(off.result.page, "research");
  assert.ok(["night", "day"].includes(off.result.theme));
  assert.deepEqual([off.result.lang, off.result.title, off.result.chips, off.result.modelForms, off.result.contextTokens, off.result.outputTokens, off.result.errorBanners], ["en", "AutoPhysicist", 25, 1, 0, 0, 0]);
  assert.deepEqual(off.result.reads, m1Receipt.requests.filter(item => item.mode === "readonly-layout-fixture").map(item => `${item.method} ${item.path}`), "the same four startup reads as M1");
  record.flagOff.fixture = { ...off.result, file: off.file };
  record.checkpoints.push("flag off: same five-page dashboard, English shell, 25 chips, original model form and original four startup reads; retired M1 pixel/geometry assertions archived");
});

/** Requests as "METHOD path" in groups: each write on its own, the reads between two writes as a sorted list. */
function requestGroups(lines) {
  const groups = [];
  let reads = [];
  for (const line of lines) {
    if (line.startsWith("GET ")) { reads.push(line); continue; }
    groups.push({ reads: reads.sort() }, { write: line });
    reads = [];
  }
  groups.push({ reads: reads.sort() });
  return groups;
}

test("flag off: the M1 Q1 real-backend steps give the M1 receipt's requests (writes in order, the same reads between them), project revision and source sha in the persistent dashboard", async () => {
  const state = { draft: null, file: null };
  const mark = h.requests.length;
  const bodies = [];
  const onRequest = request => { if (request.method() !== "GET" && request.url().includes("/api/")) bodies.push(`${request.method()} ${new URL(request.url()).pathname} ${(request.postData() ?? "").slice(0, 160)}`); };
  h.page.on("request", onRequest);
  h.page.on("dialog", async dialog => {
    if (/^(Delete this model config|Delete source file "release-smoke-source\.tex"|Remove project "Release smoke renamed project")/.test(dialog.message())) await dialog.accept();
    else await dialog.dismiss();
  });
  await h.gotoApp();
  assert.equal(await h.page.title(), "AutoPhysicist");
  await h.screenshot("fp-w01-flag-off-isolated-backend-empty");
  await openWorkspacePage(h, "Models");
  await h.page.getByLabel("Provider", { exact: true }).selectOption("ollama");
  await h.page.getByLabel("Display name", { exact: true }).fill("Release smoke model");
  await h.page.getByLabel("Base URL", { exact: true }).fill(`${h.provider.base}/never-inference`);
  await h.page.getByLabel("Model ID", { exact: true }).fill("release-smoke-no-inference");
  // As the M1 smoke's mutation(): act, wait for the write's answer, then for the page to be idle again (uiReady).
  const mutate = async (method, test_, act) => {
    const answered = h.page.waitForResponse(response => response.request().method() === method && test_(new URL(response.url()).pathname));
    await act();
    const response = await answered;
    await pageReady(h);
    return response;
  };
  await mutate("POST", p => p === "/api/models", () => h.page.locator(".model-form").getByRole("button", { name: "Add Model", exact: true }).click());
  await h.page.locator(".registry-card").filter({ hasText: "Release smoke model" }).getByRole("button", { name: "Edit", exact: true }).click();
  await h.page.getByLabel("Display name", { exact: true }).fill("Release smoke edited model");
  await mutate("POST", p => p === "/api/models", () => h.page.getByRole("button", { name: "Save Model", exact: true }).click());
  await mutate("POST", p => p === "/api/models", () => h.page.locator(".registry-card").filter({ hasText: "Release smoke edited model" }).getByRole("button", { name: "Delete", exact: true }).click());
  await openWorkspacePage(h, "Settings");
  await h.page.locator("#workspace-path").fill(path.join(h.root, "release-smoke-workspace"));
  await mutate("POST", p => p === "/api/settings/workspace", () => h.page.getByRole("button", { name: "Save Workspace", exact: true }).click());
  const created = await mutate("POST", p => p === "/api/v4/workspace/projects", () => h.page.getByRole("button", { name: "New Project", exact: true }).click());
  state.draft = (await created.json()).draft.id;
  const prefix = `/api/v4/workspace/projects/${state.draft}`;
  await h.page.locator(".editable-conversation-title").click(); await h.page.locator(".conversation-title-input").fill("Release smoke renamed project");
  await mutate("PATCH", p => p === prefix, () => h.page.locator(".conversation-title-input").press("Enter"));
  await openWorkspacePage(h, "Settings");
  await h.page.locator('input[name="authors.0.name"]').fill("Release Smoke Author"); await h.page.locator('input[name="authors.0.affiliation"]').fill("Offline release validation only");
  await mutate("PATCH", p => p === prefix, () => h.page.getByRole("button", { name: "Save Authors", exact: true }).click());
  // The page has finished the save (Save Authors does not set the page busy): its status line reads exactly "Saved".
  await h.page.waitForFunction(() => document.querySelector(".author-save-status")?.textContent === "Saved");
  await h.screenshot("fp-w01-flag-off-author-settings", { fullPage: true });
  await openWorkspacePage(h, "Files & Manuscript");
  const source = Buffer.from(String.raw`\documentclass{article}\begin{document}Offline browser smoke fixture, not a scientific paper. Define \(q\) and \(r\).\begin{equation}q=2r.\end{equation}\end{document}`);
  const upload = () => h.page.locator('.upload-control input[type="file"]').setInputFiles({ name: "release-smoke-source.tex", mimeType: "application/x-tex", buffer: source });
  state.file = (await (await mutate("POST", p => p === `${prefix}/files`, upload)).json()).draft.sourceFiles[0].id;
  await h.screenshot("fp-w01-flag-off-real-draft-upload-authors");
  await mutate("DELETE", p => p.startsWith(`${prefix}/files/`), () => h.page.getByRole("button", { name: "Delete release-smoke-source.tex", exact: true }).click());
  await mutate("POST", p => p === `${prefix}/files`, upload);
  assert.equal(await h.page.getByRole("group", { name: "External Data Acquisition mode" }).count(), 0);
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal(await h.page.locator(".workflow-stage-chip.done").count(), 0);
  await h.page.locator(".composer").scrollIntoViewIfNeeded(); await h.screenshot("fp-w01-flag-off-real-draft-fixed-controls");
  await openWorkspacePage(h, "Projects");
  await mutate("PATCH", p => p === prefix, () => h.page.getByRole("button", { name: "Delete Release smoke renamed project", exact: true }).click());
  const normalize = line => line.replace(/v4-[0-9a-f-]{36}/g, "<draft>").replace(/\/files\/[0-9a-f]{64}/g, "/files/<file>");
  // Every page request of the steps, reads included: M1 lists 42 (31 reads). Wait for the page's last reads, then for a quiet second.
  const m1Requests = m1Receipt.requests.filter(item => item.mode === "real-isolated-backend").map(item => normalize(`${item.method} ${item.path}`));
  await until(() => h.requests.length - mark >= m1Requests.length, `${m1Requests.length} page requests`, 10_000).catch(() => undefined);
  for (let count = -1; count !== h.requests.length;) { count = h.requests.length; await new Promise(resolve => setTimeout(resolve, 1000)); }
  const steps = h.requests.slice(mark);
  const ours = steps.filter(item => item.method !== "GET").map(item => normalize(`${item.method} ${item.path} ${item.status}`));
  const m1 = m1Receipt.writes.map(write => normalize(`${write.method} ${write.path} ${write.status}`));
  const oursRequests = steps.map(item => normalize(`${item.method} ${item.path}`));
  h.page.off("request", onRequest);
  record.flagOff.realBackendWrites = { ours, m1, bodies };
  record.flagOff.realBackendRequests = { ours: oursRequests, m1: m1Requests, readsNotAnswered2xx: steps.filter(item => item.method === "GET" && item.status >= 300).map(item => `${item.path} ${item.status}`) };
  assert.deepEqual(ours, m1, "the same 11 writes as the M1 receipt");
  assert.deepEqual(requestGroups(oursRequests), requestGroups(m1Requests), `the same ${m1Requests.length} requests as the M1 receipt: each write in order, the same reads between two writes`);
  assert.deepEqual(record.flagOff.realBackendRequests.readsNotAnswered2xx, [], "every read answered");
  const archived = await (await h.page.request.get(`${h.origin}${prefix}`)).json();
  assert.equal(archived.draft.archived, true);
  assert.equal(archived.draft.sourceFiles.length, 1);
  // The saved project as M1 left it: the same revision (the same number of saved changes) and the same source bytes.
  assert.equal(sha256(source), m1Receipt.project.sourceSha256, "the uploaded bytes are M1's");
  assert.deepEqual([archived.draft.revision, archived.draft.sourceFiles[0].rawSha256], [m1Receipt.project.revision, m1Receipt.project.sourceSha256], "revision and source sha as in the M1 receipt");
  assert.equal(h.provider.calls.length, 0);
  record.flagOff.realBackendScreenshots = ["fp-w01-flag-off-isolated-backend-empty", "fp-w01-flag-off-author-settings", "fp-w01-flag-off-real-draft-upload-authors", "fp-w01-flag-off-real-draft-fixed-controls"].map(name => path.join(SCREENSHOTS, `${name}.png`));
  record.checkpoints.push(`flag off, real legacy backend: the M1 Q1 steps retain all ${m1Requests.length} requests (eleven writes in order and the same read groups), revision ${archived.draft.revision}, source SHA and zero provider calls in the persistent dashboard`);
});

let offInventory;
test("FP-T01 original controls remain reachable across backend modes in the same five-page shell", async () => {
  await h.gotoApp();
  offInventory = await workspaceControlInventory(h);
  await h.setFlag(true);
  const on = await fixturePage(true);
  assert.equal(on.result.dashboard, 1, "both backend modes keep the approved dashboard layout");
  assert.deepEqual(on.result.navigation, [...WORKSPACE_PAGES]);
  assert.deepEqual([on.result.lang, on.result.title, on.result.chips, on.result.modelForms, on.result.contextTokens, on.result.outputTokens], ["en", "AutoPhysicist", 25, 1, 0, 0]);
  record.flagOn.fixture = { ...on.result, file: on.file };
  await h.gotoApp();
  const onInventory = await workspaceControlInventory(h);
  const added = onInventory.filter(item => !offInventory.includes(item)), removed = offInventory.filter(item => !onInventory.includes(item));
  // M187 removes the optional goal card; UI-16's author entry remains.
  const consented = [/^summary:Author Information · default authors/, /^select:Appearance$/, /^button:(Research|Projects|Files & Manuscript|Models|Settings)$/];
  record.inventory = { flagOff: offInventory, flagOn: onInventory, added, removed };
  assert.deepEqual(removed, [], "no original control disappears with the flag on");
  assert.deepEqual(added.filter(item => !consented.some(pattern => pattern.test(item))), [], `only consented additions (UI-16, Appearance and five navigation pages): ${added.join(", ")}`);
  record.checkpoints.push("both backend modes: one dashboard and Appearance control; original controls retained across the five pages; M1 API/revision/source assertions unchanged");
});

test("FP-W01 dashboard reflows without clipping existing entries and keeps English chrome at desktop and narrow widths", async () => {
  await h.gotoApp();
  assert.equal(await h.page.locator(".codex-shell.dashboard-shell").count(), 1);
  assert.equal(await h.page.locator("html").getAttribute("lang"), "en");
  const inventory = await workspaceControlInventory(h);
  const layouts = [];
  try {
    for (const width of [1440, 1100, 820, 390]) {
      await h.page.setViewportSize({ width, height: 1000 });
      for (const page of WORKSPACE_PAGES) {
      await openWorkspacePage(h, page);
      const snapshot = await h.page.evaluate(() => {
        const columns = [".brand-card", ".workspace-navigation", ".conversation-header", ".models-panel", ".model-registry-panel",
          ".workspace-settings-panel", ".workspace-research-tools", ".conversation-body", ".workflow-panel", ".composer", ".source-upload-panel",
          ".projects-panel", ".pdf-documents-panel", ".artifact-actions-panel", ".workspace-authors-panel"].map(selector => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return { selector, x: box.x, y: box.y, width: box.width, height: box.height };
        }).filter(box => box.width > 0 && box.height > 0);
        return { viewport: globalThis.innerWidth, scrollWidth: document.documentElement.scrollWidth, columns,
          chrome: document.querySelector(".codex-shell").innerText };
      });
      assert.ok(snapshot.scrollWidth <= snapshot.viewport + 1, width + "px: no horizontal page overflow");
      assert.ok(snapshot.columns.length >= 4, width + "px: navigation, header and selected page retain layout areas");
      for (const box of snapshot.columns) {
        assert.ok(box.width > 0 && box.height > 0, width + "px: " + box.selector + " retains a layout area");
        assert.ok(box.x >= -1 && box.x + box.width <= snapshot.viewport + 1, width + "px: " + box.selector + " stays within the viewport");
      }
      for (let first = 0; first < snapshot.columns.length; first++)
        for (let second = first + 1; second < snapshot.columns.length; second++) {
          const a = snapshot.columns[first], b = snapshot.columns[second];
          const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          assert.ok(overlapX <= 1 || overlapY <= 1, width + "px: main columns do not overlap");
        }
      assert.equal(/[\u3400-\u9fff]/u.test(snapshot.chrome), false, width + "px: empty fixture chrome is English");
      const entries = {
        Research: [".brand-card", ".conversation-header", ".workflow-panel", ".composer textarea", ".auto-research-toggle", ".composer-tools", "#workspace-appearance"],
        Projects: [".projects-panel"], "Files & Manuscript": [".pdf-documents-panel", ".artifact-actions-panel"],
        Models: ["#single-model"], Settings: ["#workspace-path", "[data-lw-default-authors] summary"],
      };
      for (const selector of entries[page]) {
        const entry = h.page.locator(selector).first();
        await entry.scrollIntoViewIfNeeded();
        const box = await entry.boundingBox();
        assert.ok(await entry.isVisible(), width + "px: existing entry " + selector + " remains visible");
        assert.ok(box && box.x + box.width > 0 && box.x < width && box.y + box.height > 0 && box.y < 1000, width + "px: " + selector + " can be brought into view");
      }
      layouts.push({ width, page, scrollWidth: snapshot.scrollWidth, columns: snapshot.columns });
      }
      assert.deepEqual(await workspaceControlInventory(h), inventory, width + "px: the existing control inventory is retained across all pages");
    }
  } finally {
    await h.page.setViewportSize({ width: 1440, height: 1000 });
    await openWorkspacePage(h, "Research");
    await h.page.evaluate(() => globalThis.scrollTo(0, 0));
  }
  record.flagOn.responsive = layouts;
  record.checkpoints.push("dashboard: existing entries and control inventory retained, English empty chrome, no page overflow or overlapping main columns at 1440/1100/820/390 px");
});

test("FP-W01 five workspace pages keep drafts and model state mounted; navigation makes zero API writes", async () => {
  await h.gotoApp();
  await newProject(h);
  assert.deepEqual(await h.page.locator(".workspace-navigation button").allTextContents(), [...WORKSPACE_PAGES]);
  const composer = h.page.locator(".composer textarea");
  await composer.fill("Unsaved navigation draft (synthetic fixture).");
  await openWorkspacePage(h, "Models");
  const name = h.page.getByLabel("Display name", { exact: true });
  await name.fill("Unsaved model form draft");
  const selection = await h.page.locator("#single-model").inputValue();
  const regions = { Research: ".conversation-body, .workflow-panel, .composer, .workspace-research-tools", Projects: ".projects-panel",
    "Files & Manuscript": ".pdf-documents-panel, .artifact-actions-panel", Models: ".models-panel, .model-registry-panel", Settings: ".workspace-settings-panel, .workspace-authors-panel" };
  const regionSelector = Object.values(regions).join(", ");
  const panels = await h.page.locator(regionSelector).count();
  assert.equal(panels, 11, "all workspace page regions are mounted");
  const writes = () => h.requests.filter(item => !["GET", "HEAD", "OPTIONS"].includes(item.method)).length;
  const beforeWrites = writes(), beforeCalls = h.provider.calls.length;
  const states = [];
  for (const page of WORKSPACE_PAGES) {
    await openWorkspacePage(h, page);
    assert.equal(await h.page.locator('.workspace-navigation button[aria-current="page"]').count(), 1);
    assert.equal(await h.page.locator(regionSelector).count(), panels, "navigation never unmounts page regions");
    for (const [owner, selectors] of Object.entries(regions)) {
      for (const entry of await h.page.locator(selectors).all()) {
        assert.equal(await entry.evaluate(element => element.hidden), owner !== page, `${owner} regions have their page's exact hidden state`);
        if (!(await entry.getAttribute("class")).includes("workspace-research-tools")) assert.equal(await entry.isVisible(), owner === page, `${owner} controls are reachable only on their page`);
      }
    }
    states.push({ page, hidden: await h.page.locator(regionSelector).evaluateAll(elements => elements.map(element => ({ classes: element.className, hidden: element.hidden }))) });
  }
  await openWorkspacePage(h, "Research");
  assert.equal(await composer.inputValue(), "Unsaved navigation draft (synthetic fixture).");
  await openWorkspacePage(h, "Models");
  assert.equal(await name.inputValue(), "Unsaved model form draft");
  assert.equal(await h.page.locator("#single-model").inputValue(), selection, "ChairAI selection is unchanged by navigation");
  assert.equal(writes(), beforeWrites, "view switching has no API mutation");
  assert.equal(h.provider.calls.length, beforeCalls, "view switching sends no provider request");
  await name.fill("");
  await openWorkspacePage(h, "Research");
  await composer.fill("");
  record.flagOn.navigation = { states, apiWrites: writes() - beforeWrites, providerCalls: h.provider.calls.length - beforeCalls };
});

test("FP-W01 Appearance provides Night, Day and dynamic System themes, persists locally and never mutates the API", async () => {
  await h.gotoApp();
  const writeCount = () => h.requests.filter(item => !["GET", "HEAD", "OPTIONS"].includes(item.method)).length;
  const beforeWrites = writeCount(), beforeCalls = h.provider.calls.length;
  const appearance = h.page.getByRole("combobox", { name: "Appearance", exact: true });
  const shell = h.page.locator(".dashboard-shell");
  assert.deepEqual(await appearance.locator("option").allTextContents(), ["Night", "Day", "System"]);
  assert.equal(await appearance.inputValue(), "system");
  await h.page.emulateMedia({ colorScheme: "dark" });
  await h.page.waitForFunction(() => document.querySelector(".dashboard-shell").getAttribute("data-theme") === "night");
  await appearance.selectOption("night");
  await h.page.emulateMedia({ colorScheme: "light" });
  assert.equal(await shell.getAttribute("data-theme"), "night");
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal(await appearance.inputValue(), "night");
  assert.equal(await shell.getAttribute("data-theme"), "night");
  await appearance.selectOption("day");
  await h.page.emulateMedia({ colorScheme: "dark" });
  assert.equal(await shell.getAttribute("data-theme"), "day");
  await appearance.selectOption("system");
  await h.page.waitForFunction(() => document.querySelector(".dashboard-shell").getAttribute("data-theme") === "night");
  await h.page.emulateMedia({ colorScheme: "light" });
  await h.page.waitForFunction(() => document.querySelector(".dashboard-shell").getAttribute("data-theme") === "day");
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal(await appearance.inputValue(), "system");
  assert.equal(await shell.getAttribute("data-appearance-preference"), "system");
  assert.equal(await h.page.evaluate(() => localStorage.getItem("autophysicist:v4:appearance")), "system");
  const screenshots = [], contrast = [], spacing = [];
  try {
    for (const theme of ["night", "day"]) {
      await appearance.selectOption(theme);
      assert.equal(await shell.getAttribute("data-theme"), theme);
      for (const width of [1440, 820, 390]) {
        await h.page.setViewportSize({ width, height: 1000 });
        await h.page.evaluate(() => globalThis.scrollTo(0, 0));
        if (width === 820) {
          const chip = h.page.locator(".workflow-stage-chip").first();
          assert.match(await chip.getAttribute("class"), /\bcurrent\b/, "the tablet fixture checks the current Reference Intake stage");
          const layout = await chip.evaluate(element => {
            const rect = node => { const b = node.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
            const text = selector => {
              const node = element.querySelector(selector), range = document.createRange();
              range.selectNodeContents(node);
              return { text: node.textContent.trim(), box: rect(node), clientHeight: node.clientHeight, scrollHeight: node.scrollHeight,
                glyphs: [...range.getClientRects()].filter(b => b.width > 0 && b.height > 0).map(b => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom })) };
            };
            return { chip: rect(element), title: text(".workflow-stage-copy strong"), status: text(".workflow-stage-copy small") };
          });
          assert.equal(layout.title.text, "Reference Intake");
          assert.match(layout.status.text, /Waiting for you.*not started/i);
          for (const [name, value] of [["title", layout.title], ["status", layout.status]]) {
            assert.ok(value.box.height > 0 && value.glyphs.length > 0, theme + ": tablet " + name + " is rendered");
            assert.ok(value.scrollHeight <= value.clientHeight + 1, theme + ": tablet " + name + " has no vertical text clipping");
            for (const box of [value.box, ...value.glyphs]) assert.ok(box.left >= layout.chip.left - 1 && box.right <= layout.chip.right + 1
              && box.top >= layout.chip.top - 1 && box.bottom <= layout.chip.bottom + 1, theme + ": tablet " + name + " remains inside its stage chip");
          }
          spacing.push({ theme, width, page: "Research", kind: "current-stage-text-contained", layout });
        }
        if (width === 390) {
          const cards = await h.page.locator(".conversation-header .header-stats .stat-card").evaluateAll(elements => elements.map(element => {
            const b = element.getBoundingClientRect(); return { top: b.top, height: b.height };
          }));
          assert.equal(cards.length, 4, "the narrow header retains all four statistics");
          assert.ok(cards.every(card => card.height > 0));
          assert.ok(Math.max(...cards.map(card => card.height)) - Math.min(...cards.map(card => card.height)) <= 1, theme + ": narrow header cards have equal heights");
          assert.ok(Math.max(...cards.map(card => card.top)) - Math.min(...cards.map(card => card.top)) <= 1, theme + ": narrow header cards share one row");
          spacing.push({ theme, width, page: "Research", kind: "equal-height-header-statistics", cards });
          if (theme === "day") {
            const selector = ".conversation-header .editable-conversation-title";
            await h.page.locator(selector).hover();
            const values = await textContrast(selector);
            assert.equal(values.length, 1, "the title hover contrast is not a vacuous check");
            assert.ok(values[0].text.length > 0);
            assert.ok(values[0].ratio >= 4.5, "Day title hover contrast " + values[0].ratio + " must be at least 4.5");
            contrast.push({ theme, width, page: "Research", interaction: "title-hover", selector, values });
            await h.page.mouse.move(0, 0);
          }
        }
        const file = await h.screenshot("fp-w01-dashboard-" + theme + "-" + width, { fullPage: true });
        screenshots.push({ theme, width, page: "Research", file });
      }
      await h.page.setViewportSize({ width: 1440, height: 1000 });
      for (const page of WORKSPACE_PAGES.filter(name => name !== "Research")) {
        await openWorkspacePage(h, page);
        await h.page.setViewportSize({ width: 1440, height: 1000 });
        await h.page.evaluate(() => globalThis.scrollTo(0, 0));
        const targets = page === "Files & Manuscript" ? [
          ['[data-lw-research-state] .workflow-artifact-file-label', 2, ["Research note", "Revision record"]],
          ['[data-lw-research-state] a.button-link.ghost', 2, ["Open", "Open"]],
          ['[data-lw-raw-records] > summary > span:first-child', 1, ["Raw records & diagnostics"]],
        ] : page === "Settings" ? [['.author-card-head strong', 1, ["First Author"]]] : [];
        for (const [selector, count, labels] of targets) {
          const values = await textContrast(selector);
          assert.equal(values.length, count, theme + " " + page + ": all contrast targets are present");
          if (labels) assert.deepEqual(values.map(value => value.text), labels);
          else assert.match(values[0].text, /^Raw records & diagnostics/);
          for (const value of values) assert.ok(value.ratio >= 4.5, theme + " " + page + ": " + value.text + " contrast " + value.ratio + " must be at least 4.5");
          contrast.push({ theme, page, selector, values });
        }
        const pageId = await shell.getAttribute("data-workspace-page");
        const file = await h.screenshot("fp-w01-dashboard-" + theme + "-1440-page-" + pageId, { fullPage: true });
        screenshots.push({ theme, width: 1440, page, file });
        for (const width of [1440, 390]) {
          await h.page.setViewportSize({ width, height: 1000 });
          await h.page.evaluate(() => globalThis.scrollTo(0, 0));
          if (page === "Settings") {
            const gaps = await h.page.locator(".workspace-settings-panel").evaluate(panel => {
              const input = panel.querySelector("#workspace-path").getBoundingClientRect();
              const actions = panel.querySelector(".form-actions").getBoundingClientRect();
              const runtime = panel.querySelector(".runtime-card").getBoundingClientRect();
              return { inputHeight: input.height, actionsHeight: actions.height, runtimeHeight: runtime.height,
                inputToActions: actions.top - input.bottom, actionsToRuntime: runtime.top - actions.bottom };
            });
            assert.ok(gaps.inputHeight > 0 && gaps.actionsHeight > 0 && gaps.runtimeHeight > 0, "Settings gap targets are visible");
            assert.ok(gaps.inputToActions >= 8 && gaps.actionsToRuntime >= 8, theme + " " + width + "px: Settings controls retain at least 8px vertical separation: " + JSON.stringify(gaps));
            spacing.push({ theme, width, page, kind: "workspace-control-gaps", gaps });
          }
          if (width === 390) {
            const file = await h.screenshot("fp-w01-dashboard-" + theme + "-390-page-" + pageId, { fullPage: true });
            screenshots.push({ theme, width, page, file });
          }
        }
      }
      await openWorkspacePage(h, "Research");
    }
  } finally {
    await h.page.setViewportSize({ width: 1440, height: 1000 });
    await openWorkspacePage(h, "Research");
    await appearance.selectOption("system");
    await h.page.evaluate(() => globalThis.scrollTo(0, 0));
  }
  record.flagOn.appearanceScreenshots = screenshots;
  record.flagOn.textContrast = contrast;
  record.flagOn.spacing = spacing;
  const blocked = await h.context.newPage();
  try {
    await blocked.addInitScript(() => {
      const get = globalThis.Storage.prototype.getItem, set = globalThis.Storage.prototype.setItem;
      globalThis.Storage.prototype.getItem = function (key) { if (key === "autophysicist:v4:appearance") throw new Error("Synthetic blocked appearance storage"); return get.call(this, key); };
      globalThis.Storage.prototype.setItem = function (key, value) { if (key === "autophysicist:v4:appearance") throw new Error("Synthetic blocked appearance storage"); return set.call(this, key, value); };
    });
    await blocked.goto(h.origin, { waitUntil: "networkidle" });
    const choice = blocked.getByRole("combobox", { name: "Appearance", exact: true });
    assert.equal(await choice.inputValue(), "system");
    await choice.selectOption("day");
    assert.equal(await blocked.locator(".dashboard-shell").getAttribute("data-theme"), "day");
    await blocked.reload({ waitUntil: "networkidle" });
    assert.equal(await choice.inputValue(), "system", "blocked storage falls back to an ephemeral preference");
  } finally { await blocked.close(); }
  assert.equal(writeCount(), beforeWrites, "appearance actions create no API mutation");
  assert.equal(h.provider.calls.length, beforeCalls, "appearance actions make no provider call");
  record.checkpoints.push("Appearance: Night/Day/System, persisted reload, live system preference and blocked-storage fallback; zero API mutation or provider calls");
});

test("FP-W02 navigator shows 25 stages in definition order with lightweight status labels (UI-02 chips)", async () => {
  // An API model for the constructed run (the scripted provider on 127.0.0.1); the flag-off steps above ran with an empty registry as M1 did.
  await h.storage.saveModels([{ id: "browser-a", label: "Browser A", provider: "openai-compatible", model: "browser-a-provider-name", baseUrl: h.provider.base, apiKey: "sk-browser-harness-0000" }]);
  await h.gotoApp();
  taskId = await newProject(h);
  await uploadSyntheticSource(h, taskId);
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1");
  await untilPage(h, ".workflow-panel", "DELIVERED");
  const chips = h.page.locator(".workflow-stage-chip");
  assert.equal(await chips.count(), 25);
  const labels = await chips.locator("strong").allInnerTexts();
  assert.deepEqual(labels, WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.label));
  const statuses = await chips.locator("small").allInnerTexts();
  assert.equal(statuses[0].toLowerCase(), "delivered");
  assert.match(statuses[1], /waiting for you · between stages/i);
  assert.ok(statuses.slice(2).every(item => /not started/i.test(item)));
  const classes = await chips.evaluateAll(elements => elements.map(element => element.className));
  assert.ok(classes.every(name => !/\b(done|failed|skipped)\b/.test(name)), classes.join("|"));
  assert.match(classes[0], /\bdelivered\b/); assert.match(classes[1], /\bcurrent\b/);
  const appearance = await stageAppearance();
  assert.match(appearance[0].classes, /\bdelivered-complete\b/);
  assert.deepEqual([appearance[0].fill, appearance[0].border, appearance[0].indexFill, appearance[0].indexText, appearance[0].titleText, appearance[0].statusText],
    ["rgb(20, 63, 52)", "rgb(47, 141, 105)", "rgb(35, 114, 84)", "rgb(210, 245, 228)", "rgb(210, 245, 228)", "rgb(183, 221, 203)"]);
  assert.equal(appearance[1].fill, await currentStageFill(), "the current stage uses its resolved theme active fill");
  assert.ok(appearance.slice(2).every(item => item.fill === "rgba(255, 255, 255, 0.035)" && !item.classes.includes("delivered-complete")), "future stages retain their base fill");
  record.deliveredStageAppearance = appearance.slice(0, 3);
  record.checkpoints.push("25 chips in definition order; Delivered (neutral class), current, Not started; no done/failed/skipped classes");
  record.checkpoints.push("M205 full delivery uses solid dark green with readable index and labels; current uses the approved resolved-theme active fill and future stages retain their neutral fill");
});

test("FP-W05 inline and display math render with exact source title (lw conversation shows local record text through the same component)", async () => {
  // A provider that refuses for now (HTTP 429): its message text reaches the technical pause detail, which the conversation renders.
  h.provider.script = () => ({ status: 429, body: String.raw`Too many requests \(\alpha + \beta\) and \[E = mc^2\] (synthetic)` });
  await send(h, "continue");
  await untilView(h, taskId, value => value.engine.machine.kind === "technical_pause", "provider_unavailable pause", 60_000);
  assert.equal((await view(h, taskId)).engine.machine.cause, "provider_unavailable");
  await untilPage(h, ".message-list", "Model provider unavailable");
  const inline = h.page.locator(".message-list .math-inline");
  const block = h.page.locator(".message-list .math-block");
  await inline.first().waitFor();
  assert.equal(await inline.first().getAttribute("title"), String.raw`\alpha + \beta`);
  assert.equal(await block.first().getAttribute("title"), "E = mc^2");
  assert.ok(!(await h.page.locator(".message-list").innerText()).includes(String.raw`\(`), "no delimiters shown");
  record.checkpoints.push("technical pause detail with \\(\\alpha + \\beta\\) and \\[E = mc^2\\] renders .math-inline / .math-block with the exact source as title");
});

test("FP-W03 progress counts and badge separate waiting-user from technical pause (UI-02 badge)", async () => {
  const badge = () => h.page.locator(".workflow-panel .section-head .subtle-badge").innerText();
  assert.match(await badge(), /^Source Resolution \/ Source Digest · Technical pause · Model provider unavailable$/);
  const phase = h.page.locator(".workflow-phase-card").first();
  assert.equal(await phase.locator(".workflow-phase-count").innerText(), "1 delivered / 1 technical pause / 2 not started");
  assert.match(await h.page.locator(".workflow-stage-chip").nth(1).getAttribute("class"), /\bcurrent\b/, "a technical pause keeps the stage current (never failed)");
  assert.equal((await stageAppearance())[1].fill, await currentStageFill(), "a technical failure keeps the resolved theme active fill");
  // M6 review, batch 4: the count names what it counts (the wait between stages before this pause is a state, not a record).
  assert.match(await h.page.locator("[data-lw-pause-panel] summary").innerText(), /Run record · technical pauses 1 · user pauses, stops and boundary waits 0/);
  await h.screenshot("ui-02c-state-badge-and-chips", { locator: h.page.locator(".workflow-panel") });
  h.provider.script = (_call, number) => ({ content: `Delivery after retry ${number}.` });
  await h.page.locator("[data-lw-pause-panel]").getByRole("button", { name: "Retry", exact: true }).click();
  await untilView(h, taskId, value => value.deliveries.length === 2 && !value.engine.busy, "stage 2 after Retry");
  await send(h, "pause");
  await untilView(h, taskId, value => value.engine.machine.reason === "user_paused", "paused");
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · paused");
  assert.equal(await phase.locator(".workflow-phase-count").innerText(), "2 delivered / 1 waiting for you / 1 not started");
  const pausedAppearance = await stageAppearance();
  assert.equal(pausedAppearance[2].fill, await currentStageFill(), "user pause keeps the resolved theme active fill");
  assert.ok(pausedAppearance.slice(0, 2).every(item => item.fill === "rgb(20, 63, 52)"), "earlier full deliveries stay green while paused");
  await send(h, "resume");
  await untilView(h, taskId, value => value.engine.machine.kind === "waiting_user" && value.engine.machine.reason !== "user_paused", "resumed");
  await send(h, "stop");
  await untilView(h, taskId, value => value.engine.machine.reason === "user_stopped", "stopped");
  await send(h, "resume");
  await untilView(h, taskId, value => value.engine.machine.kind === "waiting_user" && value.engine.machine.reason !== "user_stopped" && !value.engine.busy, "resumed after stop");
  const events = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/events`)).json();
  record.eventCounts = events.countsByClass;
  assert.equal(events.events.filter(event => event.kind === "technical_pause").length, 1, "one technical pause");
  assert.equal(events.events.filter(event => event.kind === "user_control" && ["pause", "stop"].includes(event.control)).length, 2, "two waits for the user");
  // Post-M8 fix A2.1: the header's "events" count of an lw task is the readable records of run/events.jsonl and
  // run/activity.jsonl (it was always 0: the header reads the session's activity list, which the projection left empty).
  // Post-M8 review: the engine records a technical pause and an exit in both files; each counts once. The expected count is
  // derived from this file's script, not from the page's formula: the six happenings in run/events.jsonl (the technical pause
  // of FP-W05, its Retry exit, pause, resume, stop, resume), and the records of run/activity.jsonl other than the engine's
  // copies of that pause and that exit.
  assert.deepEqual(events.events.map(event => (event.kind === "user_control" ? event.control : event.kind)), ["technical_pause", "exit", "pause", "resume", "stop", "resume"]);
  const copies = events.activity.filter(item => item.kind === "technical_pause" || item.kind === "exit");
  assert.deepEqual(copies.map(item => `${item.kind} ${String(item.detail).split(":")[0]}`), ["technical_pause provider_unavailable", "exit provider_unavailable"],
    "the engine's activity copies of the pause and the exit");
  const expected = 6 + events.activity.length - copies.length;
  const headerEvents = () => h.page.evaluate(() => [...document.querySelectorAll(".header-stats .stat-card")]
    .find(card => card.querySelector("span")?.textContent === "events")?.querySelector("strong")?.textContent ?? null);
  await until(async () => (await headerEvents()) === String(expected), `the header's events count ${expected}`);
  record.headerEvents = { eventsRecords: events.events.length, activityRecords: events.activity.map(item => item.kind), activityCopiesNotCounted: copies.length,
    expected, shown: await headerEvents() };
  await h.screenshot("fp-w03-header-events-count", { locator: h.page.locator(".conversation-header") });
  // Run to the end with Auto: flow complete is not a submission approval.
  await h.page.getByRole("button", { name: "On", exact: true }).click();
  await untilView(h, taskId, value => value.engine.machine.kind === "flow_complete", "flow complete", 120_000);
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Flow complete", 30_000);
  assert.equal(await badge(), "Flow complete · all 25 stages delivered · not a submission approval");
  assert.ok((await h.page.locator(".workflow-phase-count").allInnerTexts()).every(text => /^\d+ delivered$/.test(text)));
  assert.ok(!(await h.page.locator(".workflow-panel").innerText()).match(/skipped|completed|ready to submit|accepted/i));
  const completeAppearance = await stageAppearance();
  assert.ok(completeAppearance.every(item => item.fill === "rgb(20, 63, 52)" && /\bdelivered-complete\b/.test(item.classes)), "all 25 full deliveries are dark green at flow completion");
  assert.equal(await h.page.locator(".workflow-phase-card.delivered-complete").count(), 0, "the fill class never reaches phase cards");
  record.checkpoints.push("technical pause counted apart from waits (pause, stop); badge and phase counts say 'technical pause' vs 'waiting for you'; flow complete says 'not a submission approval'; no 'skipped'");
});

test("FP-W04 conversation projects the recorded commands (pause, resume, stop, exits), deliveries, pause reasons and manual-wait prompts without raw JSON (UI-18)", async () => {
  const cards = h.page.locator(".message-list .message-card");
  const texts = await cards.allInnerTexts();
  const joined = texts.join("\n----\n");
  for (const expected of ["Reference Intake · Delivered", "Technical pause · Model provider unavailable", "Exit: Retry", "Final Report · Delivered", "Flow complete · all 25 stages delivered"])
    assert.ok(joined.includes(expected), expected);
  for (const control of ["pause", "resume", "stop"]) assert.ok(texts.some(text => text.startsWith("You") && text.trim().endsWith(control)), control);
  // M6 review, batch 4: the engine records no event for an advancement (continue, 1, Auto On; M5 records), so the page
  // shows none; it does not make one up from what it sent (UI-18 row, "M6 实际").
  assert.ok(!texts.some(text => text.startsWith("You") && ["continue", "1"].includes(text.trim().split("\n").at(-1).trim())), "no card for an unrecorded continue");
  assert.ok(!joined.includes("Synthetic delivery") && !joined.includes("Delivery after retry"), "no model answer text in the conversation");
  assert.ok(!joined.includes("{\""), "no raw JSON");
  const order = ["Reference Intake · Delivered", "Technical pause · Model provider unavailable", "Exit: Retry", "Source Resolution / Source Digest · Delivered"].map(item => joined.indexOf(item));
  assert.deepEqual([...order].sort((left, right) => left - right), order, "time order");
  const count = texts.length;
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".message-list", "Flow complete");
  assert.equal(await cards.count(), count, "a reload repeats nothing");
  await h.page.locator(".message-list").evaluate(element => { element.scrollTop = 0; });
  await h.screenshot("ui-18-conversation-projection", { locator: h.page.locator(".conversation-body") });
  record.conversation = { cards: count };
  record.checkpoints.push(`conversation from local records only: user controls, exits, technical pause, deliveries, state; no answer text or JSON; ${count} cards, the same after a reload (manual-wait card: fp-diagnostics)`);
});

test("FP-T02 backend-only capabilities have no invented buttons", async () => {
  await openWorkspacePage(h, "Files & Manuscript");
  for (const name of ["Continue", "Resume", "Manual API tools", "Run settings"])
    assert.equal(await h.page.getByRole("button", { name, exact: true }).count(), 0, name);
  // M10a added the agreed card controls: Edit and Redo stage (UI-09, part A) and Create linked run from here… (UI-13, part B).
  // They are on the delivery cards of the Artifact Actions panel only, one of each per card, and nowhere else.
  const cards = await h.page.locator("[data-lw-stage]").count();
  for (const name of ["Redo stage", "Create linked run from here…"]) {
    assert.equal(await h.page.getByRole("button", { name: new RegExp(`^${name}`) }).count(), cards, `${name}: one per delivery card`);
    assert.equal(await h.page.locator(".artifact-actions-panel").getByRole("button", { name: new RegExp(`^${name}`) }).count(), cards, `${name}: only in the Artifact Actions panel`);
  }
  assert.equal(await h.page.getByRole("group", { name: "External Data Acquisition mode" }).count(), 0);
  assert.equal(await h.page.getByLabel("Context tokens", { exact: true }).count(), 0);
  assert.equal(await h.page.getByLabel("Output tokens", { exact: true }).count(), 0);
  assert.equal(await h.page.locator('input[type="checkbox"]').count(), 0, "no execution approval checkbox");
  assert.equal(await h.page.locator("h2", { hasText: "Manual API tools" }).count(), 0);
  record.checkpoints.push("no Continue/Resume/Run settings button, no Manual API tools, no acquisition toggle, no token inputs, no approval checkbox; the agreed M10a card controls (Redo stage, Create linked run from here…) one per delivery card, only in Artifact Actions");
  void currentSessionId; void until;
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
