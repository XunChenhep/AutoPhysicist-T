// Page steps shared by the lightweight browser tests (implementation plan M6 item 7). Every step acts through
// the original page's own controls (New Project, the composer, Send, the project list), then reads the result
// from the backend service directly (no HTTP GET), so a test's own reads never count as page requests.
import assert from "node:assert/strict";
import type { BrowserHarness } from "./harness.ts";
import { until } from "./harness.ts";

/* eslint-disable @typescript-eslint/no-explicit-any -- views are the server's own JSON shapes */
type Any = any;

export const LW_ID = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const currentSessionId = (h: BrowserHarness): string | null => new URL(h.page.url()).searchParams.get("session");
export const SYNTHETIC_SOURCE = Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic upload for the browser layer, not a paper. \(x = 1\).\end{document}` + "\n");

export const WORKSPACE_PAGES = ["Research", "Projects", "Files & Manuscript", "Models", "Settings"] as const;
export type WorkspacePage = typeof WORKSPACE_PAGES[number];
const workspacePageIds: Record<WorkspacePage, string> = { Research: "research", Projects: "projects", "Files & Manuscript": "files", Models: "models", Settings: "settings" };

/** Uses the approved navigation when present; legacy shells keep their original controls and geometry. */
export async function openWorkspacePage(h: BrowserHarness, name: WorkspacePage): Promise<void> {
  const navigation = h.page.locator(".workspace-navigation");
  if (!await navigation.count()) return;
  const button = navigation.getByRole("button", { name, exact: true });
  if (await button.getAttribute("aria-current") !== "page") await button.click();
  assert.equal(await button.getAttribute("aria-current"), "page", `${name} is the selected workspace page`);
  assert.equal(await h.page.locator(".dashboard-shell").getAttribute("data-workspace-page"), workspacePageIds[name]);
}

/** Aggregates reachable controls by actually visiting all five pages, without changing DOM visibility. */
export async function workspaceControlInventory(h: BrowserHarness): Promise<string[]> {
  if (!await h.page.locator(".workspace-navigation").count()) return controlInventory(h);
  const current = await h.page.locator('.workspace-navigation button[aria-current="page"]').innerText() as WorkspacePage;
  const names = new Set<string>();
  try {
    for (const name of WORKSPACE_PAGES) {
      await openWorkspacePage(h, name);
      for (const control of await controlInventory(h)) names.add(control);
    }
  } finally { await openWorkspacePage(h, current); }
  return [...names].sort();
}

/**
 * Clicks the original New Project button and returns the new lw task id (flag on). The id is the one the
 * backend created (the POST /tasks answer), and the step waits until the address bar shows exactly that id:
 * a project switch still settling when New Project is clicked moves the address bar to that other project
 * first, so "the first lw id different from before" can name an older task (M6 review, batch 2).
 * M187: the button creates immediately; the default research objective is recorded by the backend.
 */
export async function newProject(h: BrowserHarness): Promise<string> {
  await pageReady(h);
  const created = h.page.waitForResponse((response: Any) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v4/lightweight/tasks");
  await h.page.getByRole("button", { name: "New Project", exact: true }).click();
  const answer = await created;
  assert.equal(answer.status(), 201);
  const id = String((await answer.json())?.task?.taskId ?? "");
  assert.match(id, LW_ID, "the POST /tasks answer names the new lw task");
  await until(() => currentSessionId(h) === id, `the new lw task ${id} in the address bar`);
  await openWorkspacePage(h, "Research");
  await h.page.locator(".editable-conversation-title").waitFor();
  await pageReady(h);
  return id;
}

/** Supplies the neutral source fixture through the page before a test's first research action. */
export async function uploadSyntheticSource(h: BrowserHarness, taskId: string): Promise<void> {
  await openWorkspacePage(h, "Research");
  const registered = h.page.waitForResponse((response: Any) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${taskId}/files`);
  await h.page.locator('.upload-control input[type="file"]').setInputFiles({
    name: "synthetic-source.tex", mimeType: "application/x-tex", buffer: SYNTHETIC_SOURCE,
  });
  assert.equal((await registered).status(), 201);
  await h.page.locator(".source-upload-panel .upload-control").getByText("Upload Source", { exact: true }).waitFor();
}

/** Types into the original composer and clicks Send; waits for the answer to the chat POST. */
export async function send(h: BrowserHarness, text: string, options: { keyboard?: boolean } = {}): Promise<number> {
  await openWorkspacePage(h, "Research");
  await pageReady(h);
  await h.page.locator(".composer textarea").fill(text);
  if (!options.keyboard) await h.page.locator(".composer button[type=submit]:not([disabled])").waitFor();
  const answered = h.page.waitForResponse((response: Any) => response.request().method() === "POST" && /\/api\/v4\/lightweight\/tasks\/[^/]+\/(messages|workflow\/turn|tools|pause|stop|resume|advance)$/.test(new URL(response.url()).pathname));
  // Send is disabled while a request runs (original page), except for pause and stop on a lightweight task (M6 review);
  // Shift+Enter is the original page's other way to send.
  if (options.keyboard) await h.page.locator(".composer textarea").press("Shift+Enter");
  else await h.page.locator(".composer button[type=submit]").click();
  try { return (await answered).status(); }
  catch (error) { await h.screenshot(`failure-send-${Date.now()}`, { fullPage: true }).catch(() => undefined); throw error; }
}

/** The task view as the backend has it (service call, not an HTTP GET). */
export const view = (h: BrowserHarness, taskId: string): Promise<Any> => h.service().view(taskId);

/** Waits until the backend's view of the task satisfies check (the page polls on its own). */
export function untilView(h: BrowserHarness, taskId: string, check: (value: Any) => boolean, what: string, timeoutMs = 60_000): Promise<Any> {
  return until(async () => { const value = await view(h, taskId); return check(value) ? value : null; }, what, timeoutMs);
}

/** Waits until the page shows text inside a selector (the page's own 2-5 s polling brings it). */
export async function untilPage(h: BrowserHarness, selector: string, text: string | RegExp, timeoutMs = 20_000): Promise<void> {
  if (/projects-panel|data-lw-list-notice/.test(selector)) await openWorkspacePage(h, "Projects");
  else if (/artifact-actions-panel|pdf-documents-panel|data-lw-(?:stage|inherited-stage|research-state|supporting|raw-records|linked-run|edit-line)/.test(selector)) await openWorkspacePage(h, "Files & Manuscript");
  else if (/author-metadata|data-lw-default-authors|runtime-card/.test(selector)) await openWorkspacePage(h, "Settings");
  else if (/workflow-panel|workflow-stage-chip|message-list|data-lw-(?:pause-panel|manual-wait|hint)|composer/.test(selector)) await openWorkspacePage(h, "Research");
  const source = typeof text === "string" ? { string: text } : { regex: text.source, flags: text.flags };
  await h.page.waitForFunction(({ selector: css, source: wanted }: Any) => {
    const content = Array.from(document.querySelectorAll(css)).map(element => (element as HTMLElement).innerText).join("\n");
    return wanted.string !== undefined ? content.includes(wanted.string) : new RegExp(wanted.regex, wanted.flags).test(content);
  }, { selector, source }, { timeout: timeoutMs });
}

/** Opens a project from the Projects list by its title. */
export async function openProject(h: BrowserHarness, title: string): Promise<void> {
  await openWorkspacePage(h, "Projects");
  // The card's title starts a rename; the time line selects the project (as a user clicks it).
  await h.page.locator("button.session-card").filter({ hasText: title }).first().locator("span").first().click();
  await openWorkspacePage(h, "Research");
}

/** The accessible names of the visible controls of the page (FP-T01 inventory). Evaluated as text: tsx would wrap named inner functions with a helper the page does not have. */
export async function controlInventory(h: BrowserHarness): Promise<string[]> {
  return h.page.evaluate(`(() => {
    const names = Array.from(document.querySelectorAll("button, a[href], select, summary, input[type=file]")).filter(element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
    }).map(element => {
      const label = element.getAttribute("aria-label") || element.innerText || element.getAttribute("title") || "";
      return element.tagName.toLowerCase() + ":" + label.replace(/\\s+/g, " ").trim();
    });
    return [...new Set(names)].sort();
  })()`);
}

/** Waits for startup to settle and the original New Project button to be enabled. Technical pauses are not startup failures. */
export async function pageReady(h: BrowserHarness): Promise<void> {
  const settled = await h.page.waitForFunction(() => {
    const startup = document.querySelector("main.conversation-column > .workspace-global-message");
    const startupError = startup?.querySelector(':scope > .error-banner[role="alert"] > p')?.textContent ?? "";
    if (startupError.startsWith("Could not load AutoPhysicist.")) return { error: startupError };
    const connecting = startup?.querySelector(':scope > .panel[role="status"][aria-live="polite"]');
    const connected = [...document.querySelectorAll("button")].some(button => button.textContent === "New Project" && !(button as HTMLButtonElement).disabled);
    return startup && connected && !connecting ? { error: "" } : false;
  }, undefined, { timeout: 30_000 });
  try {
    const state = await settled.jsonValue();
    if (state.error) throw new Error(state.error);
  } finally { await settled.dispose(); }
}
