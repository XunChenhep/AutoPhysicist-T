// M14 focused UI acceptance. Only the explicitly approved M1 isolated COPY is read;
// the harness first copies it into its own temporary root. No scientific run, real
// provider, historical original, or persistent service is used.
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { manifest, REPO, sha256, startBrowserHarness, strictManifest, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, untilPage, view } from "./steps.ts";
import { LIGHTWEIGHT_STAGES } from "../../../../server/src/lightweight/stages.ts";

const FIXTURE_REPOSITORY = path.resolve(process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY || REPO);
const COPY = path.join(FIXTURE_REPOSITORY, "output", "lightweight-impl", "M1", "l0", "data", "isolated");
const SOURCE = "v4-9c71fb40-482f-7236-22d3-9de01c147fed";
const ROOT_KEY = "m1-isolated-copy", REVISION = 51, BOUNDARY = "evidence_synthesis";
const BOUNDARY_NUMBER = LIGHTWEIGHT_STAGES.findIndex(stage => stage.id === BOUNDARY) + 1;
const PREFIX = `/api/v4/lightweight/legacy/${ROOT_KEY}/tasks/${SOURCE}`;
const record = { file: "fp-m14-legacy-linked", checkpoints: [], source: { rootKey: ROOT_KEY, taskId: SOURCE, revision: REVISION, snapshotVerified: false } };
let h, sourceBefore, ownBefore, primaryBefore, registeredCopy;

before(async () => {
  const start = Date.now();
  sourceBefore = await manifest(COPY);
  assert.ok(Object.keys(sourceBefore).length > 1000, "the explicit M1 isolated copy is available");
  h = await startBrowserHarness({ flag: true, legacy: true, compiler: "fake", models: [], label: "m14-legacy-linked",
    legacyRoots: [{ key: ROOT_KEY, path: COPY }] });
  registeredCopy = path.join(h.root, "historical-read-only-copies", "0");
  assert.notEqual(path.resolve(registeredCopy), path.resolve(COPY));
  assert.ok(path.resolve(registeredCopy).startsWith(`${path.resolve(h.root)}${path.sep}`), "source is copied into the harness's owned temporary root");
  assert.deepEqual(await manifest(registeredCopy), sourceBefore, "copy bytes match; this is not a declared snapshot signature");
  ownBefore = await strictManifest(registeredCopy);
  primaryBefore = await manifest(path.join(h.appData, "v4"));
  record.fixture = { files: Object.keys(sourceBefore).length, setupMs: Date.now() - start, copiedIntoOwnTemporaryRoot: true };
}, { timeout: 120_000 });

after(async () => {
  if (!h) return;
  try {
    assert.deepEqual(await manifest(COPY), sourceBefore, "the provided M1 copy stayed byte-identical");
    assert.deepEqual(await strictManifest(registeredCopy), ownBefore, "historical copy files, directories and mtimes stayed unchanged");
    assert.deepEqual(await manifest(path.join(h.appData, "v4")), primaryBefore, "the normal workspace's historical bytes stayed unchanged");
    Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend,
      requests: h.requests.map(item => `${item.method} ${item.path} ${item.status}`), historicalCopiesUnchanged: true });
    await writeResult("fp-m14-legacy-linked", record);
  } finally { await h.close(); }
});

test("M14 normal workspace session is read first; session and sessionless draft show only their frozen capabilities", async () => {
  const response = await h.page.request.get(`${h.origin}/api/v4/workspace/projects/${h.legacyIds.session}`);
  assert.equal(response.status(), 200);
  const reply = await response.json();
  assert.equal(reply.session.id, h.legacyIds.session);
  assert.equal(reply.legacyStorage.fallbackUsed, false, "the original workspace reader, not storage fallback, supplied the normal session");
  assert.equal(reply.legacyStorage.storageReadOnly, true);
  await h.gotoApp(`?session=${h.legacyIds.session}`);
  await untilPage(h, "[data-lw-legacy-frozen]", "Viewing, exports and request-package exports remain available");
  assert.ok(await h.page.getByRole("button", { name: "On", exact: true }).isDisabled());
  await h.screenshot("m14-legacy-normal-frozen-banner", { locator: h.page.locator("[data-lw-legacy-frozen]") });
  await h.gotoApp(`?session=${h.legacyIds.draft}`);
  await untilPage(h, "[data-lw-legacy-frozen]", "no saved stage boundary");
  assert.equal(await h.page.locator("[data-lw-legacy-linked-run-entry]").count(), 0);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push("normal workspace read takes priority (fallbackUsed=false); old session/draft frozen banners; draft has no boundary conversion; no model call");
});

test("M14 M1-copy failed stage is a historical saved boundary: read-only preview then confirmed new LW task, Auto off, no call", { timeout: 120_000 }, async () => {
  const factsResponse = await h.page.request.get(`${h.origin}${PREFIX}/revisions/${REVISION}`);
  assert.equal(factsResponse.status(), 200);
  const facts = await factsResponse.json();
  assert.deepEqual([facts.storageReadOnly, facts.source.rootKey, facts.source.sessionId, facts.source.revision], [true, ROOT_KEY, SOURCE, REVISION]);
  assert.equal(facts.session.stages[BOUNDARY].status, "failed", "the old unaccepted/adverse status remains unchanged");
  const workspaceResponse = await h.page.request.get(`${h.origin}/api/v4/workspace/projects/${SOURCE}`);
  assert.equal(workspaceResponse.status(), 200);
  const workspace = await workspaceResponse.json();
  assert.equal(workspace.legacyStorage.fallbackUsed, true, "the externally registered M1 copy uses storage-only fallback");
  assert.equal(workspace.session.stages[BOUNDARY].status, "failed");
  await h.gotoApp(`?session=${SOURCE}`);
  await until(() => currentSessionId(h) === SOURCE, "the exact historical task is open");
  try { await untilPage(h, "[data-lw-legacy-frozen]", `${SOURCE}@r${REVISION}`); }
  catch (error) {
    const listing = await h.page.request.get(`${h.origin}/api/v4/sessions`), listed = await listing.json();
    record.openFailure = { listingStatus: listing.status(), sourceListed: listed.sessions?.some(item => item.id === SOURCE),
      sourceSummary: listed.sessions?.find(item => item.id === SOURCE), issues: listed.issues,
      alerts: await h.page.locator('[role="alert"]').allInnerTexts() };
    await h.screenshot("m14-legacy-external-open-failure");
    throw error;
  }
  await openWorkspacePage(h, "Files & Manuscript");
  const supporting = h.page.locator("details.artifact-supporting-files");
  if (await supporting.count() && !await supporting.evaluate(element => element.open)) await supporting.locator("summary").click();
  const entry = h.page.locator(`[data-lw-legacy-linked-run-entry="${BOUNDARY}"]`);
  assert.equal(await entry.count(), 1, "one entry for a saved failed stage, without requiring accepted status");
  assert.equal(await entry.getByRole("button").isDisabled(), false);
  const historicalCard = entry.locator("xpath=ancestor::article[1]");
  await until(() => historicalCard.locator(".workflow-artifact-file-row").filter({ hasText: "PDF" }).count().then(count => count === 1), "the saved external ES PDF is actually available");
  const exportBase = `${PREFIX}/revisions/${REVISION}/exports`, exportQuery = `?wireSha256=${facts.source.wireSha256}`;
  const receiptsResponse = await h.page.request.get(`${h.origin}${exportBase}/presentations/${BOUNDARY}${exportQuery}`);
  assert.equal(receiptsResponse.status(), 200);
  const receipts = await receiptsResponse.json(), saved = receipts.find(item => item.status === "succeeded");
  assert.ok(saved && saved.files.pdf); assert.equal(saved.isCurrentRecipe, false, "historical files are not relabeled as the current recipe");
  for (const kind of ["json", "tex", "text", "pdf"]) {
    const row = historicalCard.locator(".workflow-artifact-file-row").filter({ hasText: { json: "JSON", tex: "TEX", text: "TXT", pdf: "PDF" }[kind] });
    const href = await row.getByRole("link", { name: "Open", exact: true }).getAttribute("href");
    assert.equal(href, `${exportBase}/presentations/${BOUNDARY}/${saved.attemptId}/${kind}${exportQuery}`);
    const file = await h.page.request.get(`${h.origin}${href}`); assert.equal(file.status(), 200);
    const bytes = await file.body(); assert.equal(bytes.length, saved.files[kind].byteLength); assert.equal(sha256(bytes), saved.files[kind].sha256);
    if (kind === "pdf") assert.equal(bytes.subarray(0, 5).toString("ascii"), "%PDF-");
    const location = await h.page.request.get(`${h.origin}${exportBase}/presentations/${BOUNDARY}/${saved.attemptId}/${kind}/location${exportQuery}`);
    assert.equal(location.status(), 200); const where = await location.json();
    assert.equal(where.sessionId, SOURCE); assert.equal(where.stageId, BOUNDARY); assert.equal(where.authoritySha256, saved.authoritySha256);
    assert.equal(where.sha256, saved.files[kind].sha256); assert.ok(path.resolve(where.absolutePath).startsWith(`${path.resolve(registeredCopy)}${path.sep}`));
  }
  assert.equal(await h.page.getByRole("button", { name: /^(?:Generate PDF|Retry PDF)$/ }).count(), 0);
  assert.match(await historicalCard.innerText(), /Generation and retries are unavailable/);
  const artifact = facts.session.artifacts.find(item => item.id === saved.artifactId);
  const raw = await h.page.request.get(`${h.origin}${exportBase}/artifacts/${encodeURIComponent(artifact.id)}${exportQuery}`);
  assert.equal(raw.status(), 200); assert.deepEqual(await raw.json(), artifact);
  const seed = facts.session.artifacts.find(item => item.author === "user_seed"), sourceFile = seed.content.files[0];
  const original = await h.page.request.get(`${h.origin}${exportBase}/source-files/0${exportQuery}`);
  assert.equal(original.status(), 200); const originalBytes = await original.body();
  assert.equal(originalBytes.length, sourceFile.rawBytes); assert.equal(sha256(originalBytes), sourceFile.rawSha256);
  assert.equal((await h.page.request.get(`${h.origin}${exportBase}/manual-request${exportQuery}`)).status(), 409, "closed old task has no currently waiting request; GET must not reserve one");
  const finalDelivery = await h.page.request.get(`${h.origin}${exportBase}/final-delivery.txt${exportQuery}`); assert.equal(finalDelivery.status(), 200);
  record.exports = { savedAttemptId: saved.attemptId, pdfBytes: saved.files.pdf.byteLength, sourceBytes: originalBytes.length, filesHashMatched: true, sourcePin: facts.source.wireSha256, closedManualRequestStatus: 409, generationControls: 0 };
  record.checkpoints.push("external saved JSON/TEX/TXT/PDF + Copy Path GET verified against original receipts, raw artifact and source download preserved, closed request remains 409; no generation/retry controls");
  const requestMark = h.requests.length, calls = h.provider.calls.length;
  const previewResponse = h.page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === `${PREFIX}/linked-runs/preview`);
  await entry.getByRole("button", { name: "Create linked run from here…", exact: true }).click();
  const answer = await previewResponse;
  assert.equal(answer.status(), 200);
  const preview = (await answer.json()).preview;
  assert.deepEqual([preview.legacy.rootKey, preview.legacy.sessionId, preview.legacy.revision, preview.legacy.wireSha256], [ROOT_KEY, SOURCE, REVISION, facts.source.wireSha256]);
  assert.deepEqual([preview.boundary.stageId, preview.boundary.stageNumber], [BOUNDARY, BOUNDARY_NUMBER]);
  const dialog = h.page.locator(`[data-lw-legacy-linked-run-preview="${BOUNDARY}"]`);
  await untilPage(h, `[data-lw-legacy-linked-run-preview="${BOUNDARY}"]`, "Historical conclusions and limits");
  const text = await dialog.innerText();
  assert.match(text, /historical source/);
  assert.match(text, /Historical judgement, to be re-checked \(failed\)/);
  assert.match(text, /input and output tokens unknown/);
  assert.doesNotMatch(text, /0 input|0 output|delivered there|delivered in v4-/);
  assert.match(text, /New run configuration/);
  assert.match(text, /Auto off/);
  assert.deepEqual(await dialog.getByRole("button").allInnerTexts(), ["Create linked run", "Cancel"]);
  assert.equal(await dialog.getByRole("link").count(), 0);
  assert.deepEqual(h.requests.slice(requestMark).filter(item => item.method !== "GET"), [], "opening and reading preview is GET-only");
  record.checkpoints.push("explicit M1 copy r51 opens through storage fallback; failed ES remains failed; historical unknown-token preview is GET-only and bound to the exact source revision/SHA");
  await h.page.setViewportSize({ width: 1440, height: 2400 });
  await h.screenshot("m14-legacy-linked-preview", { locator: dialog });
  await h.page.setViewportSize({ width: 1440, height: 1000 });
  await h.screenshot("m14-legacy-linked-preview-visible");
  const createdResponse = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `${PREFIX}/linked-runs`);
  await dialog.getByRole("button", { name: "Create linked run", exact: true }).click();
  const created = await createdResponse;
  assert.equal(created.status(), 201);
  assert.deepEqual(created.request().postDataJSON(), { revision: REVISION, boundaryStageId: BOUNDARY, sourceWireSha256: preview.legacy.wireSha256 });
  const id = String((await created.json()).task?.taskId ?? "");
  assert.match(id, /^lw-[0-9a-f-]{36}$/);
  assert.notEqual(id, SOURCE);
  await until(() => currentSessionId(h) === id, "new lightweight linked task in the address bar");
  const value = await view(h, id);
  assert.deepEqual(value.engine.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.equal(value.runConfig.auto, false);
  assert.equal(value.task.requestCount, 0);
  assert.equal(h.provider.calls.length, calls);
  record.created = { taskId: id, auto: false, requests: 0, boundaryStage: BOUNDARY, boundaryNumber: BOUNDARY_NUMBER, originalStatus: "failed" };
  record.checkpoints.push("POST bound to revision/boundary/wire SHA returned a new LW id; waiting_user, Auto off, zero requests/calls");
  await untilPage(h, "[data-lw-linked-run]", `Inherited from ${SOURCE} after ${String(BOUNDARY_NUMBER).padStart(2, "0")} Evidence Synthesis`);
  const cards = h.page.locator("[data-lw-inherited-stage]");
  assert.equal(await cards.count(), BOUNDARY_NUMBER);
  assert.match(await h.page.locator(`[data-lw-inherited-stage="${BOUNDARY}"]`).innerText(), /stored historical record; Historical judgement, to be re-checked \(failed\)/);
  assert.doesNotMatch((await cards.allInnerTexts()).join("\n"), /delivered there/);
  const chips = await h.page.locator(".workflow-stage-chip").evaluateAll((elements, count) => elements.slice(0, count).map(element => ({ text: element.querySelector("small")?.textContent ?? "", title: element.getAttribute("title") ?? "", className: element.className })), BOUNDARY_NUMBER);
  assert.equal(chips.length, BOUNDARY_NUMBER);
  assert.ok(chips.every(chip => chip.text === "Inherited" && !/\bdone\b/.test(chip.className) && /stored historical record/.test(chip.title)));
  assert.equal(await h.page.locator("[data-lw-edit-redo]").count(), 0);
  await h.screenshot("m14-legacy-inherited-boundary", { locator: h.page.locator(`[data-lw-inherited-stage="${BOUNDARY}"]`) });
  await h.screenshot("m14-legacy-inherited-cards", { locator: h.page.locator(".artifact-actions-panel") });
  record.created.inheritedStages = BOUNDARY_NUMBER;
  record.checkpoints.push(`${BOUNDARY_NUMBER} inherited historical stages matching the navigator boundary; neutral chips, no edit/redo or delivered-there claim`);
});

test("M14 no page errors, outside-origin requests or backend external requests; no scientific call", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
  assert.equal(h.provider.calls.length, 0);
});
