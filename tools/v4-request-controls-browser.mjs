import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";
import { createHash } from "node:crypto";

function selectBrowser(args, platform) {
  if (args.length > 1 || args.length === 1 && !/^--browser=(chromium|msedge)$/.test(args[0]))
    throw new Error("Use one optional --browser=chromium|msedge argument. Default: msedge on Windows, chromium elsewhere.");
  return args.length ? args[0].slice("--browser=".length) : platform === "win32" ? "msedge" : "chromium";
}
const selectedBrowser = selectBrowser(process.argv.slice(2), process.platform);

// Serve the built, real App entirely through browser interception. No listener or
// real API endpoint is contacted; all session/transport data below are synthetic.
const repo = fileURLToPath(new URL("../", import.meta.url));
const definition = JSON.parse(await readFile(path.join(repo, "workflow-definition.json"), "utf8"));
const dist = path.join(repo, "dist"), origin = "http://127.0.0.1:5199";
const now = Date.parse("2026-09-08T22:00:00Z");
const id = "v4-00000000-0000-4000-8000-000000000901", attemptId = "synthetic-browser-current", hash = "a".repeat(64);
const userText = "Please start from arXiv:2512.01836.\nKeep the source convention \\(\\gamma\\) explicit.";
const sourceSummary = "Accepted source summary: this synthetic paper defines \\(\\alpha + \\beta\\) and leaves its assumptions explicit.";
const decisionSummary = "Accepted decision summary: preserve unresolved assumptions for the Ledger.";
const rejectedScience = "REJECTED_FAKE_SCIENCE_MUST_NOT_APPEAR";
const rawOnlyMarker = "RAW_JSON_SENTINEL_MUST_NOT_APPEAR";
const output = path.join(repo, "output/qa", `v4-request-controls-dom-${Date.now()}`);
await mkdir(output, { recursive: true });

function fixture() {
  const stageId = "source_formula_ledger";
  const session = {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id,
    revision: 5, definitionSha256: hash, workflowVersion: "browser-fixture", artifactProtocolVersion: "autophysicist-v4-stage-result-v1",
    budgetVersion: "browser-fixture", stageProtocolId: "manual-research-v1", stageProtocolSha256: hash,
    manualProvider: { modelId: "synthetic-ui", contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000 },
    createdAt: now - 86400000, lastObservedAt: now - 1000, deadlineAt: now + 86400000, status: "paused", stageId,
    stages: Object.fromEntries(definition.navigatorStages.map(stage => [stage.id, {
      status: stage.id === stageId ? "active" : "not_started", startedAt: stage.id === stageId ? now - 180000 : null,
      requests: stage.id === stageId ? 1 : 0, acceptedArtifactIds: [], reason: null,
      calls: { author: stage.id === stageId ? 1 : 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
    }])),
    limits: definition.forwardWorkflow.manualValidationLimits, totalRequests: 3,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [], activeAttemptId: attemptId, activeCommandKey: null, commands: [], nextCallKind: "author",
    nextEligibleAt: 0, repairIssues: [], terminal: null,
    attempts: [{ id: attemptId, commandKey: "synthetic-command", stageId, kind: "author", modelId: "synthetic-ui", ownerId: "synthetic-owner", ownerPid: 1,
      status: "waiting_manual", inputFingerprint: hash, subject: { kind: "source_scope", artifactId: "seed:source" },
      startedAt: now - 180000, deadlineAt: now + 86400000, response: null, responseSha256: null, error: null }],
  };
  const digestId = "source_resolution_digest:source_resolution_digest";
  const digest = { id: digestId, stageId: "source_resolution_digest", kind: "source_resolution_digest", author: "externally_supplied", sha256: hash,
    content: { status: "complete", conciseSummary: sourceSummary, sourceRepresentation: "synthetic_tex", limitationsAndUnknowns: ["Synthetic browser fixture only."] } };
  const intakeId = "reference_intake:reference_intake";
  session.artifacts.push({ id: intakeId, stageId: "reference_intake", kind: "reference_intake", author: "local_mechanical", sha256: hash,
    content: { providerCalls: 0, scientificInterpretation: "not_performed" } }, digest);
  Object.assign(session.stages.reference_intake, { status: "accepted", startedAt: now - 400000, acceptedArtifactIds: [intakeId] });
  Object.assign(session.stages.source_resolution_digest, { status: "accepted", startedAt: now - 340000, requests: 2, acceptedArtifactIds: [digestId] });
  session.stages.source_resolution_digest.calls.author = 1;
  session.stages.source_resolution_digest.calls.format_repair = 1;
  const scientificReply = (conciseSummary, summary) => JSON.stringify({
    schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "source_resolution_digest", disposition: "advance",
    artifacts: [{ kind: digest.kind, content: { ...digest.content, conciseSummary } }],
    decision: { summary, evidenceIds: [intakeId], readArtifactIds: [intakeId], unresolvedIssues: [], blockingIssues: [],
      reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" },
    debugOnly: rawOnlyMarker,
  });
  const historical = { ...session.attempts[0], stageId: "source_resolution_digest", deadlineAt: now - 200000, responseSha256: hash };
  session.attempts.unshift(
    { ...historical, id: "synthetic-rejected-digest", commandKey: "synthetic-rejected-command", status: "rejected", startedAt: now - 340000,
      response: scientificReply(rejectedScience, rejectedScience), error: "Synthetic response did not pass its structure check." },
    { ...historical, id: "synthetic-accepted-digest", commandKey: "synthetic-accepted-command", status: "accepted", startedAt: now - 300000,
      response: scientificReply(sourceSummary, decisionSummary), error: null },
  );
  const runtime = {
    busy: true, autoResearchEnabled: false, externalDataAcquisitionEnabled: false, selectedModelId: "synthetic-ui", error: null,
    automatic: { sessionId: id, revision: 3, dispatchCount: 1, notice: "Synthetic DOM fixture: no provider or inference.", binding: { enabled: true },
      receipts: [{ attemptId, model: { model: "synthetic-ui-model", id: "synthetic-ui" }, status: "dispatching", error: null,
        startedAt: now - 120000, deadlineAt: now + 780000, effectiveDeadlineAt: now + 780000,
        requestTimeoutMs: 900000, completedAt: null, responseSha256: null, requestExtensions: [] }] },
  };
  return { session, runtime, draft: null,
    conversation: { sessionId: id, projectRevision: 5, messages: [{ id: "synthetic-user-prompt", content: userText, createdAt: now - 500000 }] } };
}
const cases = [
  { name: "active", timer: /2:00 elapsed.*13:00 left/, configure: () => {} },
  { name: "idle-checkpoint", configure: data => { data.runtime.busy = false; data.session.status = "ready"; data.session.activeAttemptId = null; } },
  { name: "manual-handoff-only", configure: data => { data.runtime.busy = false; data.runtime.automatic = null; } },
  { name: "paused-retained-claim", configure: data => { data.runtime.busy = false; } },
  { name: "old-attempt", configure: data => { data.runtime.automatic.receipts[0].attemptId = "prior-request"; } },
  { name: "response-recorded", configure: data => { data.runtime.automatic.receipts[0].status = "response_recorded"; data.runtime.automatic.receipts[0].completedAt = now; } },
  { name: "outcome-unknown", configure: data => { data.runtime.automatic.receipts[0].status = "outcome_unknown"; } },
  { name: "duplicate-current-receipt", configure: data => { data.runtime.automatic.receipts.push({ ...data.runtime.automatic.receipts[0] }); } },
  { name: "missing-recorded-start", configure: data => { delete data.runtime.automatic.receipts[0].startedAt; } },
  { name: "expired", timer: /16:00 elapsed.*0:00 left/, expired: true, configure: data => {
    data.session.attempts.find(attempt => attempt.id === attemptId).startedAt = now - 1000000;
    Object.assign(data.runtime.automatic.receipts[0], { startedAt: now - 960000, deadlineAt: now - 60000, effectiveDeadlineAt: now - 60000 });
  } },
  { name: "recorded-30-minute-extension", timer: /2:00 elapsed.*43:00 left/, configure: data => {
    const receipt = data.runtime.automatic.receipts[0];
    receipt.requestExtensions = [{ requestId: "synthetic-authorized-extension", payloadSha256: hash, recordedAt: now - 60000,
      previousDeadlineAt: receipt.deadlineAt, effectiveDeadlineAt: receipt.deadlineAt + 1800000,
      requestedAdditionalMs: 1800000, addedMs: 1800000, hardDeadlineAt: data.session.attempts.find(attempt => attempt.id === attemptId).deadlineAt }];
    receipt.effectiveDeadlineAt += 1800000;
  } },
];
function executionFixture(data, options = {}) {
  data.session.stageId = "program_execution"; data.session.activeAttemptId = null;
  data.runtime.automatic = null; data.runtime.busy = true;
  Object.assign(data.session.stages.program_execution, { status: "not_started", startedAt: now - 120000, requests: 0 });
  const initial = now + 1680000;
  data.runtime.execution = { sessionId: id, revision: 1, runId: "run-1", status: "running", initiatedAt: now - 120000,
    startedAt: now - 119000, originalDeadlineAt: initial, effectiveDeadlineAt: initial, deadlineAt: initial,
    timeoutMs: 1800000, hardDeadlineAt: data.session.deadlineAt, deadlineExtensions: [], deadlineDeliveries: [],
    scopeSha256: hash, receiptSha256: null, issues: [], ...options };
}
function grant(data, additionalMs, status = "applied", requestId = "synthetic-execution-user-extension") {
  const run = data.runtime.execution, requestIdSha256 = createHash("sha256").update(requestId).digest("hex");
  const previousDeadlineAt = run.deadlineAt;
  run.deadlineExtensions.push({ requestIdSha256, recordedAt: now - 60000, additionalMs, previousDeadlineAt,
    effectiveDeadlineAt: previousDeadlineAt + additionalMs, provenance: "explicit_user_extension" });
  run.deadlineAt += additionalMs;
  if (status !== "pending") run.deadlineDeliveries.push({ requestIdSha256, recordedAt: now - 60000, status,
    reason: status === "applied" ? null : "Synthetic late grant was not applied." });
  if (status === "applied") run.effectiveDeadlineAt = run.deadlineAt;
  run.revision += 2;
}
cases.push(
  { name: "program-default-30-minute-controls", timer: /Program run active.*2:00 elapsed.*28:00 left/, clickExtensions: true,
    configure: data => executionFixture(data) },
  { name: "program-original-stop-control", timer: /Program run active.*2:00 elapsed.*28:00 left/, clickStop: true,
    configure: data => executionFixture(data) },
  { name: "program-applied-30-minute-extension", timer: /Program run active.*2:00 elapsed.*58:00 left/,
    configure: data => { executionFixture(data); grant(data, 1800000); } },
  { name: "program-applied-one-hour-extension", timer: /Program run active.*2:00 elapsed.*88:00 left/,
    configure: data => { executionFixture(data); grant(data, 3600000); } },
  { name: "program-undelivered-grant", timer: /Program run active.*2:00 elapsed.*28:00 left/,
    configure: data => { executionFixture(data); grant(data, 1800000, "pending"); } },
  { name: "program-not-applied-grant", timer: /Program run active.*2:00 elapsed.*28:00 left/,
    configure: data => { executionFixture(data); grant(data, 1800000, "not_applied"); } },
  { name: "program-expired", timer: /Program run active.*31:00 elapsed.*0:00 left/, expired: true,
    configure: data => executionFixture(data, { initiatedAt: now - 1860000, startedAt: now - 1859000,
      originalDeadlineAt: now - 60000, deadlineAt: now - 60000, effectiveDeadlineAt: now - 60000 }) },
  { name: "program-stopped", configure: data => { executionFixture(data, { status: "cancelled" }); data.runtime.busy = false; } },
  { name: "program-completed", configure: data => { executionFixture(data, { status: "completed", receiptSha256: hash }); data.runtime.busy = false; } },
);
const report = { syntheticOnly: true, realAppBundle: true, allNetworkIntercepted: true, productionWrites: 0, browser: selectedBrowser, buildRelease: FRONTEND_RELEASE_CONTRACT,
  output, cases: [], errors: [] };
const browser = await chromium.launch({ ...(selectedBrowser === "msedge" ? { channel: "msedge" } : {}), headless: true });
try {
  for (const scenario of cases) {
    const data = fixture(); scenario.configure(data);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    const page = await context.newPage(), calls = [], errors = [], syntheticMutations = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.setFixedTime(new Date(now));
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin && scenario.clickStop && request.method() === "POST"
        && url.pathname === `/api/v4/workspace/projects/${id}/action`) {
        try {
          const input = request.postDataJSON();
          assert.deepEqual(Object.keys(input).sort(), ["action", "expectedRevision"]);
          assert.equal(input.action, "pause", "the original Stop button pauses the request instead of terminally stopping research");
          assert.equal(input.expectedRevision, data.session.revision);
          syntheticMutations.push({ method: "POST", path: url.pathname, input, interceptedOnly: true });
          data.session.revision++; data.session.status = "paused"; data.runtime.busy = false;
          data.runtime.execution.status = "cancelled"; data.runtime.execution.revision++;
          return route.fulfill({ json: data });
        } catch (error) { errors.push(`Invalid synthetic stop: ${error}`); return route.fulfill({ status: 409, json: { error: String(error) } }); }
      }
      if (url.origin === origin && scenario.clickExtensions && request.method() === "POST"
        && url.pathname === `/api/v4/workspace/projects/${id}/executions/run-1/extend`) {
        try {
          const input = request.postDataJSON(), run = data.runtime.execution;
          assert.deepEqual(Object.keys(input).sort(), ["additionalSeconds", "expectedDeadlineAt", "expectedExecutionRevision", "expectedRevision", "requestId"]);
          assert.equal(input.expectedRevision, data.session.revision); assert.equal(input.expectedExecutionRevision, run.revision);
          assert.equal(input.expectedDeadlineAt, run.effectiveDeadlineAt); assert.ok([1800, 3600].includes(input.additionalSeconds));
          assert.match(input.requestId, /^[a-f0-9-]{36}$/i);
          syntheticMutations.push({ method: "POST", path: url.pathname, input, interceptedOnly: true });
          grant(data, input.additionalSeconds * 1000, "applied", input.requestId);
          return route.fulfill({ json: data });
        } catch (error) { errors.push(`Invalid synthetic extension: ${error}`); return route.fulfill({ status: 409, json: { error: String(error) } }); }
      }
      if (url.origin !== origin || request.method() !== "GET") {
        errors.push(`Blocked request: ${request.method()} ${url.origin}${url.pathname}`);
        return route.abort();
      }
      if (url.pathname.startsWith("/api/")) {
        calls.push(url.pathname);
        const metadata = { sessionId: id, title: "Synthetic v4 timer DOM fixture", authors: [], updatedAt: now - 1000, archived: false };
        const summary = { id, title: id, revision: data.session.revision, stageId: data.session.stageId, stageProtocolId: "manual-research-v1",
          status: data.session.status, createdAt: data.session.createdAt, lastObservedAt: data.session.lastObservedAt,
          totalRequests: data.session.totalRequests, artifactCount: data.session.artifacts.length, terminalKind: null };
        let json;
        if (url.pathname === "/api/v4/workspace/config") json = {
          workspaceProjects: true, releaseContract: FRONTEND_RELEASE_CONTRACT,
          models: [{ id: "synthetic-ui", label: "Synthetic UI model", provider: "openai-compatible", model: "synthetic-ui-model",
            baseUrl: "http://invalid-provider.test/never-call", apiKey: "", contextWindowTokens: 1000000, maxOutputTokens: 384000 }],
          settings: { workspacePath: "" }, runtime: { python: { detected: false, checkedAt: new Date(now).toISOString() } },
          timeoutPolicy: { unit: "milliseconds", requestMs: 2100000, workflowStepMs: 1800000, liveRelayWaitMs: 2100000, safetyMarginMs: 300000, liveRelaySocketMarginMs: 60000 },
        };
        else if (url.pathname === "/api/v4/workspace/metadata") json = { revision: 0, items: [metadata] };
        else if (url.pathname === `/api/v4/workspace/metadata/${id}`) json = { revision: 0, item: metadata };
        else if (url.pathname === "/api/v4/sessions") json = { schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: [summary], issues: [] };
        else if (url.pathname === "/api/v4/workspace/projects") json = { drafts: [] };
        else if (url.pathname === `/api/v4/workspace/projects/${id}`) json = data;
        else if (url.pathname === `/api/v4/workspace/projects/${id}/execution-config`) json = {
          schemaVersion: "v4-execution-configuration-v1", sessionId: id, configured: false, source: "unconfigured", revision: 0,
          pinnedAfterExecution: Boolean(data.runtime.execution), configuration: null, effective: null, approvalRequired: false,
          isolation: "host_execution_not_sandboxed", automaticDependencyInstall: false, notice: "Synthetic passive execution configuration; nothing is run." };
        else if (url.pathname === `/api/v4/sessions/${id}`) json = data.session;
        else if (new RegExp(`^/api/v4/sessions/${id}/presentations/(reference_intake|source_resolution_digest)$`).test(url.pathname)) json = [];
        else { errors.push(`Unknown synthetic API read: ${url.pathname}`); return route.fulfill({ status: 404, json: { error: "No fixture; network remains blocked" } }); }
        return route.fulfill({ json });
      }
      const target = path.resolve(dist, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
      const relative = path.relative(dist, target);
      if (relative.startsWith("..") || path.isAbsolute(relative)) { errors.push("Blocked static path escape"); return route.abort(); }
      try {
        const contentType = target.endsWith(".html") ? "text/html" : target.endsWith(".js") ? "application/javascript"
          : target.endsWith(".css") ? "text/css" : target.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
        return route.fulfill({ contentType, body: await readFile(target) });
      } catch { return route.fulfill({ status: 404, body: "No fixture file" }); }
    });
    try {
      await page.goto(origin, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "New Project", exact: true }).waitFor();
      await page.getByText("Synthetic v4 timer DOM fixture", { exact: true }).first().waitFor();
      const composer = page.locator(".composer-actions");
      assert.equal(await page.getByRole("button", { name: "Manual API tools", exact: true }).count(), 0);
      assert.equal(await page.getByRole("heading", { name: "Separate Execution Approval", exact: true }).count(), 0);
      assert.equal(await page.locator(".panel h2").filter({ hasText: /^Program Execution$/ }).count(), 0, "Program Execution remains a navigator stage, not a new large panel");
      assert.equal(await page.getByText("Execution settings", { exact: true }).count(), 0, "no extra execution settings section is added to the original workspace layout");
      assert.equal(await page.getByRole("checkbox", { name: /execution|approve|host.*sandbox/i }).count(), 0, "per-run execution authorization controls are absent");
      assert.equal(await composer.getByRole("button", { name: /^(Continue|Resume)$/ }).count(), 0);
      assert.equal(await composer.getByRole("button", { name: /^(Send|Running\.\.\.)$/ }).count(), 1);
      let timerText = (await page.locator(".request-timer").allTextContents()).join("\n");
      if (scenario.timer) {
        assert.match(timerText, scenario.timer);
        for (const label of ["+30m", "+1h"]) {
          const button = composer.getByRole("button", { name: label, exact: true });
          assert.equal(await button.count(), 1); assert.equal(await button.isDisabled(), scenario.expired === true);
        }
        assert.equal(await composer.getByRole("button", { name: "Stop", exact: true }).count(), 1);
      } else assert.doesNotMatch(timerText, /elapsed.*left/);
      if (scenario.name === "active") {
        await page.clock.setFixedTime(new Date(now + 10000));
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("Synthetic v4 timer DOM fixture", { exact: true }).first().waitFor();
        timerText = (await page.locator(".request-timer").allTextContents()).join("\n");
        assert.match(timerText, /2:10 elapsed.*12:50 left/, "reload must retain the provider's original start/deadline");
      }
      if (scenario.clickExtensions) {
        await composer.getByRole("button", { name: "+30m", exact: true }).click();
        await page.waitForFunction(() => globalThis.document.querySelector(".request-timer")?.textContent?.includes("58:00 left"));
        await composer.getByRole("button", { name: "+1h", exact: true }).click();
        await page.waitForFunction(() => globalThis.document.querySelector(".request-timer")?.textContent?.includes("118:00 left"));
        assert.equal(syntheticMutations.length, 2);
        assert.deepEqual(syntheticMutations.map(item => item.input.additionalSeconds), [1800, 3600]);
        assert.notEqual(syntheticMutations[0].input.requestId, syntheticMutations[1].input.requestId);
        await page.reload({ waitUntil: "networkidle" });
        timerText = (await page.locator(".request-timer").allTextContents()).join("\n");
        assert.match(timerText, /2:00 elapsed.*118:00 left/, "reload must preserve the two exact recorded grants without redispatch");
        assert.equal(syntheticMutations.length, 2);
      }
      if (scenario.clickStop) {
        await composer.getByRole("button", { name: "Stop", exact: true }).click();
        await page.getByText("Request stopped.", { exact: true }).waitFor();
        timerText = (await page.locator(".request-timer").allTextContents()).join("\n");
        assert.doesNotMatch(timerText, /elapsed.*left/);
        assert.equal(syntheticMutations.length, 1);
        assert.equal(data.session.terminal, null, "Stop-request does not invent a scientific terminal result");
      }
      const chat = page.locator(".message-list"), userMessages = chat.locator(".message-card.role-user");
      assert.equal(await userMessages.count(), 1, "the original user prompt is visible exactly once, also after refresh");
      const userBody = await userMessages.innerText();
      assert.match(userBody, /Please start from arXiv:2512\.01836\./);
      assert.match(userBody, /Keep the source convention.*explicit\./s);
      const chatText = await chat.innerText();
      assert.match(chatText, /Accepted source summary: this synthetic paper defines/);
      assert.ok(chatText.includes(decisionSummary), "accepted API decision summary is ordinary conversation");
      assert.doesNotMatch(chatText, /AutoPhysicist\s*Tool|Attempt:|Input fingerprint:|Original API response|"schemaVersion"|"artifacts"/);
      assert.ok(!chatText.includes(rawOnlyMarker), "raw JSON fields stay out of the chat");
      assert.ok(!chatText.includes(rejectedScience), "rejected scientific summaries are never presented as accepted replies");
      assert.equal(await chat.locator(".tool-payload").count(), 0, "no debug payload card is presented as conversation");
      const assistantMath = chat.locator(".message-card.role-assistant .math-inline").filter({ hasText: /α\s*\+\s*β/ });
      assert.equal(await assistantMath.count(), 1);
      assert.equal(await assistantMath.getAttribute("title"), "\\alpha + \\beta", "source math retains its exact expression identity");
      const userMath = userMessages.locator(".math-inline");
      assert.equal(await userMath.count(), 1);
      assert.equal(await userMath.getAttribute("title"), "\\gamma");
      assert.equal(await userMath.innerText(), "γ");
      assert.doesNotMatch(chatText, /\\\(|\\\)/, "math delimiters are rendered, not printed as escaped JSON markers");
      assert.deepEqual(errors, []);
      const screenshot = `${scenario.name}.png`;
      await page.screenshot({ path: path.join(output, screenshot), fullPage: true, animations: "disabled" });
      report.cases.push({ name: scenario.name, passed: true, timerText, conversation: { userPromptVisible: true, acceptedSummaryVisible: true,
        acceptedDecisionVisible: true, rejectedSummaryHidden: true, rawDebugHidden: true, mathRendered: true },
        buttons: await composer.getByRole("button").allTextContents(), calls, syntheticMutations, screenshot });
    } catch (error) {
      report.cases.push({ name: scenario.name, passed: false, error: String(error), pageErrors: errors, calls, text: (await page.locator("body").innerText()).slice(0, 6500) });
      report.errors.push(`${scenario.name}: ${error}`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(report, null, 2));
if (report.errors.length) process.exitCode = 1;
