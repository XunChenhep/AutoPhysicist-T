import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
const runtimePackages = process.env.AUTOPHYSICIST_QA_NODE_PACKAGES;
if (!runtimePackages) throw new Error("Explicit QA dependency directory required.");
const require = createRequire(path.join(runtimePackages, "playwright/package.json"));
const { chromium } = require("playwright");
const out = path.resolve(process.argv[2]);
if (!out.startsWith(path.resolve("output/qa") + path.sep)) throw new Error("Expected scoped QA directory.");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const result = { observedAt: new Date().toISOString(), syntheticLegacyBootstrap: true, pages: [] };
try {
  for (const legacy of [true, false]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const page = await context.newPage(); const errors = []; const apiCalls = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const req = route.request(); const u = new URL(req.url()); apiCalls.push({ method: req.method(), path: u.pathname });
      if (legacy && u.pathname === "/api/bootstrap" && req.method() === "GET") return route.fulfill({ json: { models: [], sessions: [], settings: { workspacePath: "" }, runtime: null, timeoutPolicy: { requestMs: 900000, workflowStepMs: 240000 } } });
      if (!legacy && u.pathname.startsWith("/api/v4/") && req.method() === "GET") return route.continue();
      errors.push(`Forbidden API request: ${req.method()} ${u.pathname}`); return route.fulfill({ status: 405, json: { error: "Blocked by isolated browser acceptance" } });
    });
    if (legacy) await page.route(url => url.pathname === "/src/main.tsx", route => route.fulfill({ contentType: "application/javascript", body: 'import React from "/node_modules/.vite/deps/react.js"; import ReactDOM from "/node_modules/.vite/deps/react-dom_client.js"; import App from "/src/App.tsx"; import "/src/index.css"; ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));' }));
    const sessionId = process.argv[3];
    if (sessionId && !/^v4-[A-Za-z0-9-]+$/.test(sessionId)) throw new Error("Invalid explicit QA session identity.");
    await page.goto(`http://127.0.0.1:5174/${!legacy && sessionId ? `?session=${sessionId}` : ""}`, { waitUntil: "networkidle" });
    try { await page.getByRole("button", { name: "New Project", exact: true }).first().waitFor({ timeout: 7000 }); }
    catch (error) { errors.push(`Visible workspace did not finish mounting: ${error.message}`); }
    const file = legacy ? "original-layout.png" : "v4-layout.png";
    await page.screenshot({ path: path.join(out, file), fullPage: true });
    result.pages.push({ page: legacy ? "original-ui-with-readonly-fixture" : "v4-default-live-readonly", screenshot: file, apiCalls, errors, text: await page.locator("body").innerText() });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(out, `layout-qa-${Date.now()}.json`), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(result, null, 2));
if (result.pages.some(page => page.errors.length)) process.exitCode = 1;
