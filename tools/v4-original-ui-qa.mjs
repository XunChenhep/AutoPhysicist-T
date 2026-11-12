import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";

const packages = process.env.AUTOPHYSICIST_QA_NODE_PACKAGES;
if (!packages) throw new Error("Explicit browser QA dependencies are required.");
const require = createRequire(path.join(packages, "playwright/package.json"));
const { chromium } = require("playwright");
const output = path.resolve(process.argv[2]);
if (!output.startsWith(path.resolve("output/qa") + path.sep)) throw new Error("Use a scoped output/qa directory.");
const id = process.argv[3];
if (!/^v4-[0-9a-f-]{36}$/i.test(id)) throw new Error("Provide the exact v4 validation session ID.");
await mkdir(output, { recursive: true });
const sessionUrl = `http://127.0.0.1:5174/api/v4/sessions/${id}`;
async function snapshot() { const response = await fetch(sessionUrl); assert.equal(response.status, 200); return response.text(); }
const before = await snapshot();
const config = { releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, models: [], settings: { workspacePath: "E:/research-workspace" }, runtime: { python: { detected: false, checkedAt: "2026-09-08T00:00:00Z" } },
  timeoutPolicy: { unit: "milliseconds", requestMs: 900000, workflowStepMs: 240000, liveRelayWaitMs: 950000, safetyMarginMs: 10000, liveRelaySocketMarginMs: 10000 } };
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-gpu"] });
const receipt = { observedAt: new Date().toISOString(), pages: [], writes: [], sourceStateSha256: createHash("sha256").update(before).digest("hex") };
try {
  for (const variant of ["v3-fixture", "v4-fixture", "v4-live"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const page = await context.newPage(); const errors = []; const calls = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const request = route.request(); const url = new URL(request.url());
      calls.push({ method: request.method(), path: url.pathname });
      if (request.method() !== "GET") {
        receipt.writes.push({ variant, method: request.method(), path: url.pathname });
        return route.fulfill({ status: 405, json: { error: "Writes are blocked during browser verification." } });
      }
      if (variant === "v3-fixture" && url.pathname === "/api/bootstrap") return route.fulfill({ json: { ...config, sessions: [] } });
      if (variant === "v4-fixture") {
        if (url.pathname === "/api/v4/workspace/config") return route.fulfill({ json: config });
        if (url.pathname === "/api/v4/workspace/metadata") return route.fulfill({ json: { revision: 0, items: [] } });
        if (url.pathname === "/api/v4/workspace/projects") return route.fulfill({ json: { drafts: [] } });
        if (url.pathname === "/api/v4/sessions") return route.fulfill({ json: { sessions: [], issues: [] } });
      }
      if (variant === "v4-live" && url.pathname.startsWith("/api/v4/")) return route.continue();
      errors.push(`Unexpected request: ${url.pathname}`);
      return route.fulfill({ status: 405, json: { error: "Unexpected read blocked." } });
    });
    await page.goto(`http://127.0.0.1:${variant === "v3-fixture" ? "5173" : "5174"}/${variant === "v4-live" ? `?session=${id}` : ""}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "New Project", exact: true }).waitFor();
    await page.waitForFunction(() => !globalThis.document.body.innerText.includes("Connecting to the local server") && !globalThis.document.body.innerText.includes("Connected. Loading"));
    assert.equal(await page.locator(".codex-shell").count(), 1);
    const geometry = {};
    for (const selector of [".left-rail", ".conversation-column", ".inspector-column", ".brand-card", ".conversation-header", ".projects-panel", ".pdf-documents-panel", ".artifact-actions-panel"]) {
      geometry[selector] = await page.locator(selector).first().boundingBox();
    }
    assert.equal(await page.locator(".workflow-stage-chip").count(), 25);
    if (variant === "v4-live") {
      assert.equal(await page.locator(".workflow-stage-chip.done").count(), 8);
      assert.match(await page.locator(".workflow-panel .section-head .subtle-badge").innerText(), /Data-Need Check.*Paused/);
      assert.match(await page.locator(".workflow-stage-chip").filter({ hasText: "Data-Need Check" }).innerText(), /Not started/i);
      assert.equal(await page.locator(".document-row").count(), 8);
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      assert.equal(await page.title(), "AutoPhysicist");
      // The original model editor is an inline left-rail form, not a dialog.
      // Add Model submits it; a read-only audit must not click the submit button.
      const modelEditor = page.locator(".model-form");
      assert.equal(await modelEditor.count(), 1);
      await modelEditor.scrollIntoViewIfNeeded();
      // New Project is now a real draft mutation. Do not click it in the live read-only audit.
      // Draft creation/upload/control actions are covered separately by injected HTTP/UI tests.
      assert.equal(await page.getByRole("button", { name: "New Project", exact: true }).count(), 1);
      assert.equal(await page.getByLabel("Context tokens", { exact: true }).count(), 0);
      assert.equal(await page.getByLabel("Output tokens", { exact: true }).count(), 0);
      await page.screenshot({ path: path.join(output, `${variant}-fixed-capacity.png`), fullPage: false, animations: "disabled" });
      const body = await page.locator("body").innerText();
      assert.doesNotMatch(body, /正在|未接入|新建|已暂停|单向研究|只读|无效|开发准备版/);
      assert.doesNotMatch(body, /Invalid Date|Could not load AutoPhysicist/);
      if (JSON.parse(before).capacityPolicyAdoption) {
        assert.match(body, /Fixed capacity adopted: 1,000,000 total context \/ 384,000 maximum output/);
        assert.match(body, /Historical pause reason \(before capacity-policy adoption\)/);
      }
    }
    await page.locator(".brand-card").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `${variant}.png`), fullPage: false, animations: "disabled" });
    await page.locator(".composer").scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(output, `${variant}-controls.png`), fullPage: false, animations: "disabled" });
    receipt.pages.push({ variant, geometry, errors, calls });
    await context.close();
  }
  // Compare original components at the same empty state, not unrelated research content.
  const original = receipt.pages[0].geometry; const current = receipt.pages[1].geometry;
  for (const selector of [".left-rail", ".conversation-column", ".inspector-column", ".brand-card", ".conversation-header", ".projects-panel", ".pdf-documents-panel", ".artifact-actions-panel"]) {
    for (const coordinate of ["x", "y", "width"]) assert.ok(Math.abs(original[selector][coordinate] - current[selector][coordinate]) <= 1, `${selector} ${coordinate} preserves the original layout`);
  }
  assert.equal(receipt.writes.length, 0);
  assert.ok(receipt.pages.every(page => page.errors.length === 0));
  const after = await snapshot(); assert.equal(after, before, "Browser interactions cannot change the research checkpoint");
  receipt.checkpointUnchanged = true;
} finally {
  await browser.close();
  await writeFile(path.join(output, `acceptance-${Date.now()}.json`), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
}
console.log(JSON.stringify(receipt, null, 2));
