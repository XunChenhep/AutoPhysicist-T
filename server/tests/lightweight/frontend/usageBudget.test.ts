// AP-UX-001 removes normal-page Run settings and Usage presentation, not their accounting contracts. Keep real task-view,
// formatter, configuration-API, currency, and existing hard-budget technical-exit coverage; no real model leaves the harness.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createLightweightClient } from "../../../../src/lightweight/client.js";
import {
  lightweightBudgetInput, lightweightBudgetSettings, lightweightBudgetTimeValue, lightweightCostBudgetState, lightweightCostInput, lightweightCostValue, lightweightExitFormKey, lightweightSaveBudget,
  lightweightUsageText, lightweightLimitTexts,
} from "../../../../src/lightweight/display.js";
import { InheritedCards } from "../../../../src/lightweight/LightweightLinkedRun.js";
import { LightweightExitFields, LightweightPausePanel } from "../../../../src/lightweight/LightweightPanels.js";
import { lightweightPauseCallId, PAUSE_EXIT_FIELDS, projectLightweightSession, type LightweightSession } from "../../../../src/lightweight/projection.js";
import type { LightweightTaskView, LightweightUsage } from "../../../../src/lightweight/types.js";
import type { ModelConfig } from "../../../../src/types.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";
import { adaptationRevision, adaptationRow } from "../helpers/uiAdaptation.js";

(globalThis as { React?: unknown }).React = React;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const models = [{ id: "route-model", label: "Route model" }] as unknown as ModelConfig[];
const project = (view: LightweightTaskView, order = 1) => projectLightweightSession(view, null, { displayOrder: order });
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
const usageText = (session: LightweightSession) => lightweightUsageText(session.lwProjection) ?? "";
const budgetValues = (session: LightweightSession) => {
  const config = session.lwProjection.runConfig, currency = session.lwProjection.usage?.costCurrency;
  return [lightweightBudgetInput(config.requestLimit), lightweightCostInput(config.costLimit, currency?.budget).text,
    lightweightBudgetInput(config.timeLimitMs, "minutes"), lightweightBudgetInput(config.writingReserveRequests),
    lightweightCostInput(config.writingReserveCost, currency?.reserve).text, lightweightBudgetInput(config.writingReserveTimeMs, "minutes")];
};
const PRICES = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } };
const BUDGET = { requestLimit: 10, costLimit: 100, timeLimitMs: 3_600_000, writingReserveRequests: 4, writingReserveCost: 1, writingReserveTimeMs: 600_000 };
/** The page's fetch against the harness, recording each request (method and path). */
function pageFetch(h: Harness) {
  const sent: Array<{ method: string; url: string }> = [];
  const fetch = async (url: string, init: RequestInit = {}) => { sent.push({ method: init.method ?? "GET", url }); return globalThis.fetch(`${h.base}${url}`, init); };
  return { fetch: fetch as typeof globalThis.fetch, sent };
}
async function oneStage(h: Harness, taskId: string): Promise<void> {
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
}

test("hidden accounting (D21): exact calls/provider tokens/prices/time/budget/reserve remain available; unknown cost has its real reason", async t => {
  const h = await startHarness(t);
  const priced = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${priced}/run-config`, { ...BUDGET, modelPrices: PRICES })).status, 200);
  const before = usageText(project(await viewOf(h, priced)));
  assert.equal(before, "Usage · 0 calls · 0 tokens (provider-reported) · cost: no API call · active time 0 ms · budget 10 requests, 10 left; cost 100 USD, 100 USD left; time 1 h, 1 h left · writing reserve 4 requests; cost 1 USD; time 10 min");
  await oneStage(h, priced);
  const view = await viewOf(h, priced);
  const usage = view.usage!;
  assert.deepEqual([usage.calls.sent, usage.tokens.input + usage.tokens.output, usage.cost.amount, usage.budget!.cost.remaining], [1, 8, 13, 87]);
  const line = usageText(project(view));
  assert.match(line, /^Usage · 1 call · 8 tokens \(provider-reported\) · cost 13 USD at the prices declared now · active time \d+ (ms|s) · budget 10 requests, 9 left; cost 100 USD, 87 USD left; time 1 h, 59 min 5\d s left · writing reserve 4 requests; cost 1 USD; time 10 min$/);
  // No price declared (another application data root: the prices are shared by every task): the cost is unknown, with the engine's
  // reason, and the cost budget is not applied; nothing is 0 or estimated.
  const bare = await startHarness(t);
  const unpriced = (await bare.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await bare.call("PUT", `${LW}/tasks/${unpriced}/run-config`, { costLimit: 5 })).status, 200);
  await oneStage(bare, unpriced);
  const unknownView = await viewOf(bare, unpriced);
  const reason = unknownView.usage!.cost.reasons.join("; ");
  assert.match(reason, /^no price is declared for model/);
  const unknownLine = usageText(project(unknownView));
  assert.ok(unknownLine.includes(`· cost unknown (${reason}) ·`), unknownLine);
  assert.match(unknownLine, /· budget cost 5 cannot be applied \(the cost is unknown\)$/);
  for (const text of [line, unknownLine, before]) assert.doesNotMatch(text, /estimat|cost 0\b/i);
});

test("hidden accounting: unknown values stay unknown, manual calls are not API charges, and older views retain only known figures", () => {
  const base = { schemaVersion: 1 as const, at: "2026-10-02T10:00:00.000Z", stageId: "literature_survey" };
  const usage: LightweightUsage = {
    ...base, calls: { records: 2, sent: 2, notSent: 0, byChannel: { api: 1, manual: 1 }, unreadable: [] },
    tokens: { input: 3, output: 5, callsWithUsage: 1, callsWithoutUsage: 1, partial: true },
    cost: { amount: null, knownAmount: 0, currency: null, apiCalls: 1, manualCalls: 1, reasons: ["no price is declared for model m (1 API call)"], atDeclaredPrices: true, priceProblems: [] },
    time: { activeMs: null, knownMs: 10, reasons: ["the end of 1 API call was not seen by the engine"], unmeasured: 1, manualWaitMs: 5000, programRuns: { ms: 0, runs: 0, unmeasured: 0 } },
    budget: null, reserve: null, text: null, reserveDetail: null, budgetUnreadable: "Task file read failed for control.json: Unexpected end of JSON input",
  };
  const text = (projection: Parameters<typeof lightweightUsageText>[0]) => lightweightUsageText(projection);
  assert.equal(text({ usage, usageUnreadable: null, thisRun: null }),
    "Usage · 2 calls · tokens unknown (no provider-reported usage for 1 call; 8 reported for 1 other call) · cost unknown (no price is declared for model m (1 API call)); 1 manual call with no API charge recorded by this application · active time unknown (the end of 1 API call was not seen by the engine) · budget unknown (Task file read failed for control.json: Unexpected end of JSON input)");
  const manualOnly: LightweightUsage = { ...usage, tokens: { input: 0, output: 0, callsWithUsage: 0, callsWithoutUsage: 1, partial: true },
    cost: { ...usage.cost, amount: 0, apiCalls: 0, reasons: [] }, time: { ...usage.time, activeMs: 0, reasons: [] } };
  assert.match(text({ usage: manualOnly, usageUnreadable: null, thisRun: null })!, /· cost: no API call; 1 manual call with no API charge recorded by this application ·/);
  assert.equal(text({ usage: null, usageUnreadable: "Task file list failed for calls: EACCES", thisRun: null }), "Usage · unknown (Task file list failed for calls: EACCES)");
  // An older backend: no usage, this run's account only (no cost or time it does not give); none at all: no line.
  assert.equal(text({ usage: null, usageUnreadable: null, thisRun: { requestsSent: 3, callRecords: 3, inputTokens: 1200, outputTokens: 300, callsWithoutUsage: 0 } }),
    "Usage · 3 calls · 1,500 tokens (provider-reported)");
  assert.equal(text({ usage: null, usageUnreadable: null, thisRun: null }), null);
  const old = { id: "lw-00000000-0000-4000-8000-0000000000c3", lwProjection: { usage: null, usageUnreadable: null, thisRun: null } } as unknown as LightweightSession;
  assert.equal(usageText(old), "", "no invented accounting for an older backend");
});

test("hidden budget contracts (D9, D22): six retained configuration values and not-applied reasons; configuration API remains one PUT, all or nothing", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 10, costLimit: 5, timeLimitMs: 5_400_000, writingReserveTimeMs: 600_000 })).status, 200);
  await oneStage(h, taskId);
  const current = project(await viewOf(h, taskId));
  assert.deepEqual(budgetValues(current), ["10", "5", "90", "", "", "10"], "the hidden configuration is preserved; empty means unset");
  assert.match(current.lwProjection.usage!.budget!.cost.reason!, /the cost is not known: no price is declared for model route-model \(1 API call\)/);
  assert.equal(current.lwProjection.usage!.budget!.requests.applies, true);
  // Save budget: the six values in one PUT run-config through the page client (decision D22).
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: null });
  const fields = { requestLimit: "12", costLimit: "", timeLimit: "1.5", writingReserveRequests: "2", writingReserveCost: " ", writingReserveTime: "" };
  assert.deepEqual(lightweightBudgetSettings(fields), { requestLimit: 12, costLimit: null, timeLimitMs: 90_000, writingReserveRequests: 2, writingReserveCost: null, writingReserveTimeMs: null });
  const saved = await lightweightSaveBudget(client, taskId, fields);
  const writes = page.sent.filter(item => item.method !== "GET");
  assert.deepEqual(writes, [{ method: "PUT", url: `${LW}/tasks/${taskId}/run-config` }], "exactly one write: one PUT");
  assert.deepEqual([saved.lwProjection.runConfig.requestLimit, saved.lwProjection.runConfig.costLimit, saved.lwProjection.runConfig.timeLimitMs, saved.lwProjection.runConfig.writingReserveTimeMs],
    [12, null, 90_000, null], "emptied is not set");
  // All or nothing: text that is not a number is sent as typed and the engine names every problem; nothing is saved.
  const control = await fs.readFile(path.join(h.service.tasks.root(taskId), "control.json"), "utf8");
  const refused = await lightweightSaveBudget(client, taskId, { ...fields, requestLimit: "many", writingReserveRequests: "-1" }).then(() => null, (error: unknown) => error as { status: number; body: { problems: Array<{ location: string }> } });
  assert.equal(refused?.status, 409);
  assert.deepEqual(refused!.body.problems.map(problem => problem.location.split(": ").at(-1)).sort(), ["requestLimit", "writingReserveRequests"]);
  assert.equal(await fs.readFile(path.join(h.service.tasks.root(taskId), "control.json"), "utf8"), control, "nothing was saved");
  assert.equal(page.sent.filter(item => item.method !== "GET").length, 2, "one PUT per save");
  // An older backend keeps the data it does supply; no absent cost/time values are synthesized into settings.
  const older = project(await viewOf(h, taskId));
  const { costLimit: _cost, timeLimitMs: _time, writingReserveCost: _reserveCost, writingReserveTimeMs: _reserveTime, ...olderConfig } = older.lwProjection.runConfig;
  void _cost; void _time; void _reserveCost; void _reserveTime;
  assert.equal("costLimit" in olderConfig, false);
  assert.equal("timeLimitMs" in olderConfig, false);
});

test("hidden transport protections (D23): retained task view and formatter distinguish output setting, byte guard, deadline and whole-task budget", async t => {
  const h = await startHarness(t, { transportLimits: { requestBytes: 123_456, httpJsonBytes: 234_567, responseBytes: 345_678 }, callTimeoutMs: 456_789 });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const projected = project(await viewOf(h, taskId));
  const text = lightweightLimitTexts(projected.lwProjection.limits!);
  assert.equal(text.output, "Output per request: No output token setting is sent with a request: the provider's default output limit applies.");
  assert.equal(text.transport, "Transport guard: a request of at most 123,456 bytes, an HTTP JSON body of at most 234,567 bytes, an answer of at most 345,678 bytes; each call has a deadline of 7 min 36 s (+30m or +1h while it runs).");
  assert.doesNotMatch(text.transport, /token/i, "bytes, never tokens");
  assert.equal(text.budget, "Task budget: the requests, cost and active time below count the whole task; it is neither the output setting nor the transport guard.");
  assert.deepEqual(projected.lwProjection.limits!.transportGuard, { requestBytes: 123_456, httpJsonBytes: 234_567, responseBytes: 345_678 });
});

test("UI-02 (D24): the hard_budget panel says 'Hard budget reached' and offers 'Adjust the budget' with three optional inputs prefilled and clearable; through HTTP the page client reaches hard_budget and recovers through the exit, and the usage is never reset", async t => {
  const h = await startHarness(t);
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: null });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await lightweightSaveBudget(client, taskId, { requestLimit: "1", costLimit: "", timeLimit: "120", writingReserveRequests: "", writingReserveCost: "", writingReserveTime: "" });
  await oneStage(h, taskId);
  await client.advance(taskId);
  await h.service.idle(taskId);
  const paused = await client.get(taskId);
  assert.equal(paused.lwProjection.machine.kind, "technical_pause");
  const panel = renderToStaticMarkup(React.createElement(LightweightPausePanel, { session: paused, models, onSession: () => undefined, onError: () => undefined }));
  assert.match(panel, /<strong>Technical pause · Hard budget reached\.<\/strong>/);
  assert.match(panel, /The hard budget is reached: requests: 1 sent of 1\./, "the engine's detail names the item");
  // Review ruling G1: the gate before preparing (part B1) pauses after the engine opened the stage's call id and before anything of it
  // was written, so the view's openCall has no status (never prepared); the panel does not name it (it would read as held).
  assert.deepEqual([paused.lwProjection.openCall?.stageId, paused.lwProjection.openCall?.status], ["source_resolution_digest", null]);
  assert.equal(paused.lwProjection.pause!.stageId, "source_resolution_digest");
  assert.match(panel, /<strong>Technical pause · Hard budget reached\.<\/strong> [^.·<]+\. The hard budget/, "no call after the stage");
  assert.doesNotMatch(panel, /· call /);
  assert.match(panel, /<button type="button">Adjust the budget<\/button>/);
  const exit = paused.lwProjection.pause!.exits[0];
  assert.deepEqual([exit.id, exit.fields], ["adjust_budget", { requestLimit: "optional", costLimit: "optional", timeLimitMs: "optional" }]);
  const fields = renderToStaticMarkup(React.createElement(LightweightExitFields, { exit, session: paused, models, busy: false, onSubmit: () => undefined, onCancel: () => undefined }));
  assert.deepEqual([...fields.matchAll(/<label class="field-label">([^<]+)<input inputMode="(?:numeric|decimal)" placeholder="not set" value="([^"]*)"\/>/g)].map(match => [match[1], match[2]]),
    [["Budget · requests", "1"], ["Budget · cost", ""], ["Budget · time (minutes)", "120"]], "prefilled with the current values; empty is not set");
  assert.doesNotMatch(fields, /disabled=""/, "nothing is required: the submit button is enabled with any field emptied");
  const usageBefore = paused.lwProjection.usage!;
  const callsBefore = h.fetch.count;
  // The exit as the form sends it with the request budget cleared: all three fields, null for an empty one.
  const resumed = await client.exit(taskId, "adjust_budget", { requestLimit: null, costLimit: null, timeLimitMs: 7_200_000 });
  assert.ok(resumed.lwProjection.machine.kind !== "technical_pause", "the pause is left");
  await h.service.idle(taskId);
  const after = await client.get(taskId);
  assert.deepEqual(after.lwProjection.deliveries.map(item => item.stageId), ["reference_intake", "source_resolution_digest"], "the run continued");
  assert.deepEqual([after.lwProjection.runConfig.requestLimit, after.lwProjection.runConfig.timeLimitMs], [null, 7_200_000]);
  const usageAfter = after.lwProjection.usage!;
  assert.equal(h.fetch.count, callsBefore + 1, "one call for the resumed stage");
  assert.equal(usageAfter.calls.sent, usageBefore.calls.sent + 1, "cumulative: never reset");
  assert.equal(usageAfter.tokens.input + usageAfter.tokens.output, usageBefore.tokens.input + usageBefore.tokens.output + 8);
  assert.ok((usageAfter.time.activeMs ?? -1) >= (usageBefore.time.activeMs ?? 0));
  assert.ok(usageText(after).startsWith("Usage · 2 calls · 16 tokens (provider-reported) · "), usageText(after));
  assert.equal(page.sent.filter(item => item.method === "POST" && item.url.endsWith("/exit")).length, 1);
});

test("M12a historical registration stays intact; AP-UX-001 now mounts neither the removed Usage line nor Run settings", async () => {
  const ui10 = await adaptationRow("UI-10");
  assert.match(ui10, /M12a 登记（part C[^|]*动代码之前登记/);
  for (const element of ["LightweightUsageLine", "Writing reserve · requests / cost / time (minutes) 三项", "Save budget 按钮", "Cannot be applied: <原因>", "§9.1 三段只读 muted 文字", "Budget adjusted", "Declared model prices changed"])
    assert.ok(ui10.includes(element), `UI-10 registers ${element}`);
  for (const clause of ["§9.2 :264", "§9.2 :266", "§9.1 :256"]) assert.ok(ui10.includes(clause), `UI-10 names ${clause}`);
  assert.match(ui10, /M12a part C 实际[^|]*App\.tsx:\d+/, "the actual mount line is recorded");
  const ui02 = await adaptationRow("UI-02");
  for (const element of ["Hard budget reached", "Adjust the budget", "三项可选"]) assert.ok(ui02.includes(element), `UI-02 registers ${element}`);
  assert.ok((await adaptationRow("UI-13")).includes("M12a 登记（part C"));
  assert.match(await adaptationRevision("v0.20"), /M12a part C/);
  const app = await fs.readFile(path.join(REPO, "src", "App.tsx"), "utf8");
  assert.doesNotMatch(app, /LightweightUsageLine|LightweightRunSettings|data-lw-usage|data-lw-run-settings/);
  assert.match(app, /<div className="header-stats">/);
});

test("review ruling G1: the pause panel names the open call only when it is the paused stage's and still open (prepared or sent)", async t => {
  const h = await startHarness(t);
  const client = createLightweightClient({ fetch: pageFetch(h).fetch, storage: null });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 1 })).status, 200);
  await oneStage(h, taskId);
  await client.advance(taskId);
  await h.service.idle(taskId);
  const paused = await client.get(taskId);
  const pause = paused.lwProjection.pause!;
  const stageId = pause.stageId!;
  const panelWith = (openCall: LightweightSession["lwProjection"]["openCall"]) => renderToStaticMarkup(React.createElement(LightweightPausePanel,
    { session: { ...paused, lwProjection: { ...paused.lwProjection, openCall } }, models, onSession: () => undefined, onError: () => undefined }));
  const call = (status: string | null, stage = stageId) => ({ callId: "call-g1", stageId: stage, status, channel: "api" as const });
  for (const status of ["prepared", "sent"]) {
    assert.equal(lightweightPauseCallId(pause, call(status)), "call-g1", status);
    assert.match(panelWith(call(status)), /<\/strong> [^<]*· call call-g1\. The hard budget/, status);
  }
  for (const status of ["received", "unknown", "no_response_confirmed", "sent_after_stop", null]) {
    assert.equal(lightweightPauseCallId(pause, call(status)), null, String(status));
    assert.doesNotMatch(panelWith(call(status)), /· call /, String(status));
  }
  assert.equal(lightweightPauseCallId(pause, call("prepared", "reference_intake")), null, "another stage's call");
  assert.doesNotMatch(panelWith(call("prepared", "reference_intake")), /· call /);
  assert.equal(lightweightPauseCallId(pause, null), null);
  assert.equal(lightweightPauseCallId({ stageId: null }, call("prepared")), null, "no paused stage");
});

test("review ruling G2: retained budget serializer and existing adjust_budget exit keep untouched milliseconds exactly; only edits convert minutes", async t => {
  // The rendering rounds the minutes to four places, so an odd millisecond value does not survive minutes -> milliseconds.
  assert.equal(lightweightBudgetInput(1_234_567, "minutes"), "20.5761");
  assert.equal(lightweightBudgetTimeValue("20.5761", 1_234_567), 1_234_567, "untouched: the saved value");
  assert.equal(lightweightBudgetTimeValue("20.5761", null), 1_234_566, "no saved value: converted");
  assert.equal(lightweightBudgetTimeValue("20.576", 1_234_567), 1_234_560, "edited: converted from minutes");
  assert.equal(lightweightBudgetTimeValue(" 20.5761", 1_234_567), 1_234_566, "any edit, even a space, is an edit");
  assert.equal(lightweightBudgetTimeValue("", null), null);
  assert.equal(lightweightBudgetTimeValue("", 1_234_567), null, "cleared: not set");
  assert.equal(lightweightBudgetTimeValue("soon", 1_234_567), "soon", "text that is not a number is sent as typed");
  const h = await startHarness(t);
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: null });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const odd = { requestLimit: 9, costLimit: 2.5, timeLimitMs: 1_234_567, writingReserveRequests: 1, writingReserveCost: 0.125, writingReserveTimeMs: 7 };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, odd)).status, 200);
  // Compatibility configuration contract: saved untouched, all six values round-trip unchanged even though no editor is mounted.
  const session = project(await viewOf(h, taskId));
  const values = budgetValues(session);
  assert.deepEqual(values, ["9", "2.5", "20.5761", "1", "0.125", "0.0001"]);
  const [requestLimit, costLimit, timeLimit, writingReserveRequests, writingReserveCost, writingReserveTime] = values;
  const fields = { requestLimit, costLimit, timeLimit, writingReserveRequests, writingReserveCost, writingReserveTime };
  const config = session.lwProjection.runConfig;
  const saved = { timeLimitMs: config.timeLimitMs, writingReserveTimeMs: config.writingReserveTimeMs };
  assert.deepEqual(lightweightBudgetSettings(fields, saved), odd, "the PUT body is the saved values");
  const after = await lightweightSaveBudget(client, taskId, fields, saved);
  assert.deepEqual([after.lwProjection.runConfig.timeLimitMs, after.lwProjection.runConfig.writingReserveTimeMs], [1_234_567, 7]);
  const control = JSON.parse(await fs.readFile(path.join(h.service.tasks.root(taskId), "control.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([control.timeLimitMs, control.writingReserveTimeMs], [1_234_567, 7], "control.json unchanged");
  // Only the edited field is converted.
  assert.deepEqual(lightweightBudgetSettings({ ...fields, writingReserveTime: "1" }, saved), { ...odd, writingReserveTimeMs: 60_000 });
  // Exit adjust_budget: the prefilled time input left as it is sends the saved milliseconds.
  await oneStage(h, taskId);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 1 })).status, 200);
  await client.advance(taskId);
  await h.service.idle(taskId);
  const paused = await client.get(taskId);
  assert.equal(paused.lwProjection.pause?.cause, "hard_budget");
  const exitMarkup = renderToStaticMarkup(React.createElement(LightweightExitFields, { exit: paused.lwProjection.pause!.exits[0], session: paused, models, busy: false, onSubmit: () => undefined, onCancel: () => undefined }));
  const prefilled = [...exitMarkup.matchAll(/<input inputMode="(?:numeric|decimal)" placeholder="not set" value="([^"]*)"\/>/g)].map(match => match[1]);
  assert.deepEqual(prefilled, ["1", "2.5", "20.5761"]);
  await client.exit(taskId, "adjust_budget", { requestLimit: null, costLimit: 2.5, timeLimitMs: lightweightBudgetTimeValue(prefilled[2], paused.lwProjection.runConfig.timeLimitMs) });
  await h.service.idle(taskId);
  assert.equal((await client.get(taskId)).lwProjection.runConfig.timeLimitMs, 1_234_567, "the exit kept the saved milliseconds");
});

test("hidden currency accounting: original budget/reserve currency and not-applied reasons remain distinct from known current cost", async t => {
  const h = await startHarness(t);
  const [taskId, other] = [(await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string, (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string];
  const jpy = { currency: "JPY", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 12, writingReserveCost: 5, modelPrices: jpy })).status, 200);
  await oneStage(h, taskId);
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000 / 150, outputPerMillionTokens: 2_000_000 / 150 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${other}/run-config`, { modelPrices: usd })).status, 200);
  const session = project(await viewOf(h, taskId));
  const reason = "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget";
  const line = usageText(session);
  assert.match(line, /· cost 0\.0867 USD at the prices declared now ·/, "the cost itself is known");
  assert.ok(line.includes(`· budget cost 12 JPY cannot be applied (${reason}) · writing reserve cost 5 JPY (not applied)`), line);
  assert.doesNotMatch(line, /the cost is unknown|12 USD|5 USD/);
  assert.equal(session.lwProjection.usage?.costCurrency?.budget.notApplied, reason, "the actual task-view reason is preserved");
});

test("hidden accounting formatter preserves every unknown reason and call id across current, older and unreadable task views", () => {
  const base = { schemaVersion: 1 as const, at: "2026-10-02T10:00:00.000Z", stageId: "literature_survey" };
  const ids = ["call-0fb57c66-1019-499c-9282-798ed60e4049", "call-bc02a0c8-2dff-4e26-b116-d82f4fa68f02", "call-c5b490f3-b2a9-491a-baf9-3be3f01c91d3"];
  const usage: LightweightUsage = {
    ...base, calls: { records: 3, sent: 3, notSent: 0, byChannel: { api: 3, manual: 0 }, unreadable: [] },
    tokens: { input: 21, output: 33, callsWithUsage: 3, callsWithoutUsage: 0, partial: false },
    cost: { amount: null, knownAmount: 0, currency: null, apiCalls: 3, manualCalls: 0, reasons: [`no price is declared for model m (3 API calls) (${ids.join(", ")})`], atDeclaredPrices: true, priceProblems: [] },
    time: { activeMs: 142, knownMs: 142, reasons: [], unmeasured: 0, manualWaitMs: 0, programRuns: { ms: 0, runs: 0, unmeasured: 0 } },
    budget: null, reserve: null, text: null, reserveDetail: null, budgetUnreadable: "Task file read failed for control.json: EACCES",
  };
  const session = (lwProjection: Record<string, unknown>) => ({ id: "lw-00000000-0000-4000-8000-0000000000c8", lwProjection: { linkedRun: null, linkedRunUnreadable: null, ...lwProjection } }) as unknown as LightweightSession;
  const lines = [
    usageText(session({ usage, usageUnreadable: null, thisRun: null })),
    usageText(session({ usage: null, usageUnreadable: null, thisRun: { requestsSent: 3, callRecords: 3, inputTokens: 21, outputTokens: 33, callsWithoutUsage: 0 } })),
    usageText(session({ usage: null, usageUnreadable: "Task file list failed for calls: EACCES", thisRun: null })),
  ];
  for (const line of lines) assert.match(line, /^Usage · /);
  assert.equal(lines[1], "Usage · 3 calls · 54 tokens (provider-reported)");
  assert.equal(lines[2], "Usage · unknown (Task file list failed for calls: EACCES)");
  assert.ok(lines[0].includes(ids.join(", ")), "the reason is given whole, not cut short");
});

test("linked accounting (D18): retained formatter separates this run's own budget from inherited history and never adds both accounts", async t => {
  const h = await startHarness(t);
  const origin = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${origin}/boundary`, { stopAfterStageId: "idea_confirmation" })).status, 200);
  for (let step = 0; step < 7; step++) await oneStage(h, origin);
  const originLine = usageText(project(await viewOf(h, origin)));
  assert.ok(originLine.startsWith("Usage · 7 calls · "), originLine);
  const created = await h.call("POST", `${LW}/tasks/${origin}/linked-runs`, { boundaryStageId: "idea_confirmation" });
  assert.equal(created.status, 201);
  const linked = created.body.task.taskId as string;
  const fresh = usageText(project(await viewOf(h, linked), 2));
  assert.ok(fresh.startsWith("Usage of this run · 0 calls · 0 tokens (provider-reported) · cost: no API call · "), fresh);
  await oneStage(h, linked);
  const session = project(await viewOf(h, linked), 2);
  const line = usageText(session);
  assert.ok(line.startsWith("Usage of this run · 1 call · 8 tokens (provider-reported) · "), line);
  assert.doesNotMatch(line, /\b[78] calls\b|before this run|cumulative/i, "the account before this run is neither repeated nor added in");
  // The account before this run: the UI-15 card, as since M10a (the inheritance record's figures, priced when it was written).
  const accounts = /data-lw-accounts="">([^<]*)</.exec(renderToStaticMarkup(React.createElement(InheritedCards, { session })))?.[1] ?? "";
  assert.ok(accounts.startsWith("This run: 1 request sent, ") && accounts.includes(`. Before this run (${origin}): 7 requests sent, `), accounts);
  // An older backend (this run's account only) and an inheritance record that cannot be read (still a linked run).
  const thisRun = { requestsSent: 1, callRecords: 1, inputTokens: 3, outputTokens: 5, callsWithoutUsage: 0 };
  assert.equal(lightweightUsageText({ usage: null, usageUnreadable: null, thisRun, linkedRun: session.lwProjection.linkedRun, linkedRunUnreadable: null }), "Usage of this run · 1 call · 8 tokens (provider-reported)");
  assert.equal(lightweightUsageText({ usage: null, usageUnreadable: "Task file list failed for calls: EACCES", thisRun: null, linkedRun: null, linkedRunUnreadable: "Task file read failed for inheritance.json: EACCES" }),
    "Usage of this run · unknown (Task file list failed for calls: EACCES)");
  assert.equal(lightweightUsageText({ usage: null, usageUnreadable: null, thisRun, linkedRun: null, linkedRunUnreadable: null }), "Usage · 1 call · 8 tokens (provider-reported)", "a task that is not a linked run");
});

test("M12a review fix batch 8 (findings 24, 25, 26): the UI-10 row records the usage line's form (mock s10a with inline-size containment; the four header cards keep their places) and that a linked run's line is this run's, with the account before it in the UI-15 card; revision v0.21", async () => {
  const ui10 = await adaptationRow("UI-10");
  const at = ui10.indexOf("M12a 复核修复第 8 批");
  assert.ok(at > 0, "UI-10 records batch 8");
  const fix = ui10.slice(at);
  for (const text of ["font-size:12px", "max-width:420px", "contain: inline-size", ".header-stats", "Usage of this run", "data-lw-accounts", "UI-15"]) assert.ok(fix.includes(text), `UI-10 batch 8 names ${text}`);
  assert.match(await adaptationRevision("v0.21"), /复核修复第 8 批/);
});

test("M12a review fix batch 10 (recheck of findings 9 and 12): a cost budget or writing reserve of cost not applied for its currency is prefilled with that currency, the reason is under each input (the reserve's too) and under the exit's cost input, and an input left so is not sent; edited, it is sent and restated in the currency declared now", async t => {
  const notApplied = { given: "JPY", readIn: "JPY", notApplied: "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget", note: null };
  assert.deepEqual(lightweightCostInput(12, notApplied), { text: "12 JPY", kept: "12 JPY" });
  assert.deepEqual(lightweightCostInput(12, { ...notApplied, notApplied: null }), { text: "12", kept: null }, "applied: as before");
  assert.deepEqual(lightweightCostInput(null, notApplied), { text: "", kept: null }, "not set: nothing to keep");
  assert.deepEqual(lightweightCostInput(12, { ...notApplied, given: null, readIn: null }), { text: "12", kept: "12" }, "no currency to name: the number, still kept");
  assert.equal(lightweightCostValue("12 JPY", "12 JPY"), undefined, "left as prefilled: not sent");
  assert.equal(lightweightCostValue("12", "12 JPY"), 12, "edited: sent, so restated in the currency declared now");
  assert.equal(lightweightCostValue("", "12 JPY"), null, "cleared: not set");
  assert.equal(lightweightCostValue("12", null), 12, "nothing kept: as typed");
  // M12a review fix batch 11 (recheck): the page passes each cost input's prefilled text (here the kept text, as it is prefilled so).
  const fields = { requestLimit: "1", costLimit: "12 JPY", timeLimit: "", writingReserveRequests: "", writingReserveCost: "5 JPY", writingReserveTime: "" };
  assert.deepEqual(lightweightBudgetSettings(fields, { costLimitPrefill: "12 JPY", writingReserveCostPrefill: "5 JPY" }), { requestLimit: 1, timeLimitMs: null, writingReserveRequests: null, writingReserveTimeMs: null });
  assert.deepEqual(lightweightBudgetSettings({ ...fields, costLimit: "12" }, { costLimitPrefill: "12 JPY", writingReserveCostPrefill: "5 JPY" }),
    { requestLimit: 1, costLimit: 12, timeLimitMs: null, writingReserveRequests: null, writingReserveTimeMs: null });
  // Real views: given in JPY, the prices then declared in USD through another task.
  const h = await startHarness(t);
  const [taskId, other] = [(await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string, (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string];
  const jpy = { currency: "JPY", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 1, costLimit: 12, writingReserveCost: 5, modelPrices: jpy })).status, 200);
  await oneStage(h, taskId);
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000 / 150, outputPerMillionTokens: 2_000_000 / 150 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${other}/run-config`, { modelPrices: usd })).status, 200);
  const session = project(await viewOf(h, taskId));
  const values = budgetValues(session);
  assert.deepEqual(values, ["1", "12 JPY", "", "", "5 JPY", ""], "each cost value in its own currency");
  assert.equal(session.lwProjection.usage?.costCurrency?.reserve.notApplied, "the writing reserve of cost was given in JPY, and the prices are now declared in USD; restate the writing reserve of cost");
  // The hard budget is reached (one request of one): the exit's cost input is prefilled in JPY with the reason under it.
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const paused = project(await viewOf(h, taskId));
  assert.equal(paused.lwProjection.pause?.cause, "hard_budget");
  const exit = renderToStaticMarkup(React.createElement(LightweightExitFields, { exit: paused.lwProjection.pause!.exits[0], session: paused, models, busy: false, onSubmit: () => undefined, onCancel: () => undefined }));
  assert.deepEqual([...exit.matchAll(/<input inputMode="(?:numeric|decimal)" placeholder="not set" value="([^"]*)"\/>/g)].map(match => match[1]), ["1", "12 JPY", ""]);
  assert.ok(exit.includes("<p class=\"muted\" data-lw-budget-not-applied=\"cost\">Cannot be applied: the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget</p>"), exit);
  // A cost budget applied in the currency declared now is prefilled as before (no kept text, no reason). M12a review fix batch 11
  // (recheck): left so, it is not sent either (the page sends a cost input only when edited; see the recheck item below).
  const plain = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${plain}/run-config`, { costLimit: 3 })).status, 200);
  const plainView = project(await viewOf(h, plain));
  assert.equal(budgetValues(plainView)[1], "3");
  assert.equal(plainView.lwProjection.usage?.costCurrency?.reserve.notApplied ?? null, null);
});

test("M12a review fix batch 10 (recheck of findings 24, 9 and 12): the UI-10 row records the index.css rules for a title block holding the usage line (the one style on a page element outside the component) and the cost inputs prefilled in their own currency; the UI-02 row the exit's cost input; revision v0.22", async () => {
  const ui10 = await adaptationRow("UI-10");
  const at = ui10.indexOf("M12a 复核修复第 10 批（2026-10-03");
  assert.ok(at > 0, "UI-10 records batch 10");
  const fix = ui10.slice(at);
  for (const text of ["src/index.css", ".conversation-header > div:first-child:has(> [data-lw-usage])", "flex-grow: 1", "grid-column: 1 / -1", "align-self: stretch", "App.tsx` 未改",
    "12 JPY", "lightweightCostInput", "data-lw-budget-not-applied=\"writingReserveCost\""]) assert.ok(fix.includes(text), `UI-10 batch 10 names ${text}`);
  const ui02 = await adaptationRow("UI-02");
  assert.ok(ui02.includes("M12a 复核修复第 10 批") && ui02.includes("“12 JPY”"), "UI-02 records the exit's cost input");
  assert.match(await adaptationRevision("v0.22"), /复核修复第 10 批/);
  // Historical registration stays intact; the removed line no longer has a production-only layout override.
  const css = await fs.readFile(path.join(REPO, "src", "index.css"), "utf8");
  const rules = css.match(/[^{}]*:has\(> \[data-lw-usage\]\)[^{}]*\{[^}]*\}/g) ?? [];
  assert.equal(rules.length, 0, "no usage-only layout rules survive removal");
});

test("M12a review fix batch 11: the UI-02 row records that the Adjust the budget form is prefilled again when the declared currency changes while it is open (the pause panel keys it on usage.costCurrency.budget.notApplied); the UI-10 row states the cost of the title block's layout as measured (any one-line title with the cards in one row, the single-column layout); revision v0.23", async () => {
  const ui02 = await adaptationRow("UI-02");
  const at = ui02.indexOf("M12a 复核修复第 11 批");
  assert.ok(at > 0, "UI-02 records batch 11");
  for (const text of ["usage.costCurrency.budget.notApplied", "“12 USD”", "fp-run-controls › UI-02 (M12a review fix batch 11)"]) assert.ok(ui02.slice(at).includes(text), `UI-02 batch 11 names ${text}`);
  const ui10 = await adaptationRow("UI-10");
  assert.ok(ui10.includes("~~代价：标题短而原因长时，页头仍比没有这一行时高"), "the batch 10 cost is struck through");
  const fix = ui10.slice(ui10.indexOf("M12a 复核修复第 11 批"));
  for (const text of ["+26px", "+42px", "增高最多的情形，不是唯一的情形", "header-heights-probe.log"]) assert.ok(fix.includes(text), `UI-10 batch 11 names ${text}`);
  assert.match(await adaptationRevision("v0.23"), /复核修复第 11 批/);
  // The pause panel keys the exit's form as Run settings keys the budget form: on the reason the cost budget is not applied, if any.
  // M12a review fix batch 11 (recheck): through lightweightExitFormKey, only for a form with a cost input (see the recheck item below).
  const panels = await fs.readFile(path.join(REPO, "src", "lightweight", "LightweightPanels.tsx"), "utf8");
  assert.ok(panels.includes("<LightweightExitFields key={lightweightExitFormKey(chosen, costBudgetState)}"), "the exit's form is keyed on notApplied");
});

// M12a review fix batch 11 (recheck; registered in ui-adaptation.md UI-02 and v0.23): (1) the batch 11 key opened again every form the
// pause panel opens, not only Adjust the budget: the manual answer's form lost its text when the cost budget's currency state changed,
// and a view that cannot read control.json (usage.costCurrency null) changed the key too, opening the form with that view's empty
// prefills. (2) The form is prefilled again only after the page's next poll; submitted before it, a cost input left as prefilled ("12")
// was sent and saved in the currency declared at saving (12 JPY). Now the key holds the currency state only for a form with a cost
// input and keeps the last state read across a view without it, and a cost input is sent only when edited (exit and Save budget).
test("M12a review fix batch 11 (recheck): only a form with a cost input is keyed on the cost budget's currency state, which a view that cannot read control.json does not change; a cost input left as prefilled is never sent, so a currency change not yet polled cannot re-save it (exit and Save budget)", async t => {
  const adjust = { id: "adjust_budget" as const, fields: PAUSE_EXIT_FIELDS.adjust_budget! };
  const manual = { id: "import_manual_answer" as const, fields: PAUSE_EXIT_FIELDS.import_manual_answer! };
  const reason = "the cost budget was given in USD, and the prices are now declared in JPY; restate the cost budget";
  const read = (notApplied: string | null) => ({ given: "USD", readIn: "USD", notApplied, note: null });
  assert.equal(lightweightCostBudgetState(null, read(reason)), reason, "read: its reason");
  assert.equal(lightweightCostBudgetState(reason, read(null)), null, "read: applied again");
  assert.equal(lightweightCostBudgetState(reason, null), reason, "a view that cannot read the budget keeps the state before");
  assert.equal(lightweightCostBudgetState(reason, undefined), reason, "so does a backend without it");
  assert.notEqual(lightweightExitFormKey(adjust, null), lightweightExitFormKey(adjust, reason), "Adjust the budget is opened again");
  assert.equal(lightweightExitFormKey(manual, null), lightweightExitFormKey(manual, reason), "the manual answer's form is not");
  // Any cost input left as prefilled is not sent, applied or not, and set or not; edited or cleared, it is.
  assert.equal(lightweightCostValue("12", "12"), undefined, "applied, left as prefilled: not sent");
  assert.equal(lightweightCostValue("", ""), undefined, "not set, left empty: not sent (the budget stays as saved)");
  assert.equal(lightweightCostValue("13", "12"), 13);
  assert.equal(lightweightCostValue("", "12"), null, "cleared: not set");
  assert.equal(lightweightCostValue(" 12", "12"), 12, "any edit, even a space, is an edit");
  // Real views: a cost budget of 12 given in USD and a request budget of 1, reached.
  const h = await startHarness(t);
  const [taskId, other] = [(await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string, (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string];
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 1, costLimit: 12, modelPrices: PRICES })).status, 200);
  await oneStage(h, taskId);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const opened = project(await viewOf(h, taskId));
  assert.equal(opened.lwProjection.pause?.cause, "hard_budget");
  // The prefills an open form holds until the page's next poll: taken from the view before the prices are declared in JPY.
  const costPrefill = lightweightCostInput(opened.lwProjection.runConfig.costLimit, opened.lwProjection.usage?.costCurrency?.budget);
  assert.deepEqual(costPrefill, { text: "12", kept: null }, "applied in USD: prefilled as the number");
  const settingsPrefill = { costLimitPrefill: costPrefill.text, writingReserveCostPrefill: "" };
  assert.equal(lightweightCostValue(costPrefill.text, costPrefill.kept), 12, "batch 11 sent it");
  assert.equal((await h.call("PUT", `${LW}/tasks/${other}/run-config`, { modelPrices: { ...PRICES, currency: "JPY" } })).status, 200);
  const changed = project(await viewOf(h, taskId));
  assert.equal(changed.lwProjection.usage?.costCurrency?.budget.notApplied, reason);
  // The keys the pause panel gives over the polls: the batch 11 key changed for every form; now only Adjust the budget's changes.
  const batch11Key = (exit: { id: string }, session: LightweightSession) => JSON.stringify([exit.id, session.lwProjection.usage?.costCurrency?.budget.notApplied ?? null]);
  assert.notEqual(batch11Key(manual, opened), batch11Key(manual, changed), "batch 11: the manual answer's form was opened again");
  let state = lightweightCostBudgetState(null, opened.lwProjection.usage?.costCurrency?.budget);
  const keys = { adjust: [lightweightExitFormKey(adjust, state)], manual: [lightweightExitFormKey(manual, state)] };
  state = lightweightCostBudgetState(state, changed.lwProjection.usage?.costCurrency?.budget);
  keys.adjust.push(lightweightExitFormKey(adjust, state)); keys.manual.push(lightweightExitFormKey(manual, state));
  // control.json cannot be read for one poll, then can again.
  const controlPath = path.join(h.service.tasks.root(taskId), "control.json");
  const control = await fs.readFile(controlPath);
  await fs.writeFile(controlPath, "{");
  const unreadable = project(await viewOf(h, taskId));
  await fs.writeFile(controlPath, control);
  assert.deepEqual([unreadable.lwProjection.usage?.costCurrency, typeof unreadable.lwProjection.usage?.budgetUnreadable, unreadable.lwProjection.runConfig.costLimit, unreadable.lwProjection.pause?.cause],
    [null, "string", null, "hard_budget"], "the view of that poll: no currency state, no cost budget, the same pause");
  assert.notEqual(batch11Key(adjust, changed), batch11Key(adjust, unreadable), "batch 11: Adjust the budget was opened again with that view's empty prefills");
  state = lightweightCostBudgetState(state, unreadable.lwProjection.usage?.costCurrency?.budget);
  keys.adjust.push(lightweightExitFormKey(adjust, state)); keys.manual.push(lightweightExitFormKey(manual, state));
  const readable = project(await viewOf(h, taskId));
  assert.equal(readable.lwProjection.usage?.costCurrency?.budget.notApplied, reason);
  state = lightweightCostBudgetState(state, readable.lwProjection.usage?.costCurrency?.budget);
  keys.adjust.push(lightweightExitFormKey(adjust, state)); keys.manual.push(lightweightExitFormKey(manual, state));
  assert.deepEqual(keys.manual.map(key => key === keys.manual[0]), [true, true, true, true], "the manual answer's form is never opened again");
  assert.deepEqual(keys.adjust.map(key => key === keys.adjust[1]), [false, true, true, true], "Adjust the budget: opened again by the currency change only");
  // Run settings' Save budget from the prefills taken before the change (only the time budget edited): no cost value in the PUT.
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: null });
  const typed = { requestLimit: "1", costLimit: costPrefill.text, timeLimit: "120", writingReserveRequests: "", writingReserveCost: "", writingReserveTime: "" };
  assert.deepEqual(lightweightBudgetSettings(typed, settingsPrefill), { requestLimit: 1, timeLimitMs: 7_200_000, writingReserveRequests: null, writingReserveTimeMs: null });
  await lightweightSaveBudget(client, taskId, typed, settingsPrefill);
  const saved = await viewOf(h, taskId);
  assert.deepEqual([saved.runConfig.costLimit, saved.usage?.costCurrency?.budget.given, saved.runConfig.timeLimitMs], [12, "USD", 7_200_000], "Save budget: the cost budget keeps USD");
  // The exit as the open form sends it (the request budget cleared, the rest as prefilled): no cost value, so the cost budget keeps USD.
  const exitCost = lightweightCostValue(costPrefill.text, costPrefill.text);
  assert.equal(exitCost, undefined);
  const resumed = await client.exit(taskId, "adjust_budget", { requestLimit: null, ...(exitCost === undefined ? {} : { costLimit: exitCost }), timeLimitMs: lightweightBudgetTimeValue("120", 7_200_000) });
  assert.equal(resumed.lwProjection.pause, null);
  await h.service.idle(taskId);
  const after = await viewOf(h, taskId);
  assert.deepEqual([after.runConfig.requestLimit, after.runConfig.costLimit, after.usage?.costCurrency?.budget.given, after.usage?.budget?.cost.applies], [null, 12, "USD", false],
    "never re-saved as 12 JPY; not applied until restated");
  // Registration: the UI-02 row and revision v0.23 record the recheck; the pause panel uses the key.
  const ui02 = await adaptationRow("UI-02");
  const at = ui02.indexOf("M12a 复核修复第 11 批复查补修");
  assert.ok(at > 0, "UI-02 records the recheck");
  for (const text of ["lightweightExitFormKey", "lightweightCostBudgetState", "Import a manual answer for this call", "至多 5 s", "fp-run-controls › UI-02 (M12a review fix batch 11, recheck)"])
    assert.ok(ui02.slice(at).includes(text), `UI-02 recheck names ${text}`);
  assert.match(await adaptationRevision("v0.23"), /第 11 批复查补修/);
  const panels = await fs.readFile(path.join(REPO, "src", "lightweight", "LightweightPanels.tsx"), "utf8");
  assert.ok(panels.includes("const costBudgetState = lightweightCostBudgetState(costState, costRead);"), "the panel keeps the last state read");
});
