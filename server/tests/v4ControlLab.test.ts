import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createV4LabClient, retainV4Presentations, retainV4Snapshot, v4SessionHref, v4SessionIdFromSearch } from "../../src/v4ControlLabClient.js";
import { V4_POLICY } from "../src/v4/contract.js";
import type { V4Session } from "../src/v4/types.js";
import * as capacityPolicy from "../../shared/model-capacity.mjs";

const id = "v4-00000000-0000-4000-8000-000000000001";
const otherId = "v4-00000000-0000-4000-8000-000000000002";
const root = path.resolve(import.meta.dirname, "../..");
const componentSource = fs.readFileSync(path.join(root, "src/V4ControlLab.tsx"), "utf8");
const compiled = ts.transpileModule(componentSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function snapshot(revision: number, sessionId = id, terminal = false): V4Session {
  // Only projection-owned fields are populated; scientific/controller validation
  // is exercised by the separate real-store recovery tests, not this UI fixture.
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: sessionId,
    revision, status: terminal ? "terminal" : "ready", stageId: "reference_intake", activeCommandKey: null,
    stages: {}, artifacts: [], attempts: [],
    terminal: terminal ? { kind: "technical_stop" } : null } as V4Session;
}

test("v4 lab: URL identity is isolated and invalid or old-session ids never reach fetch", async () => {
  assert.equal(v4SessionIdFromSearch("?v4ControlTest=1"), null);
  assert.equal(v4SessionIdFromSearch(`?v4ControlTest=1&session=${id}`), id);
  for (const invalid of ["legacy-id", "../../sessions", "430226d3-f6a0-4cb1-a41c-58cb42426603"]) {
    assert.throws(() => v4SessionIdFromSearch(`?session=${encodeURIComponent(invalid)}`), /ID/);
  }
  const url = new URL(v4SessionHref("http://localhost:5173/?v4ControlTest=1&unrelated=preserved", id));
  assert.equal(url.searchParams.get("session"), id);
  assert.equal(url.searchParams.get("unrelated"), "preserved");
  let sends = 0;
  const client = createV4LabClient(async () => { sends++; throw new Error("unexpected network"); });
  assert.throws(() => client.read("old-session"), /ID/);
  assert.equal(sends, 0);
});

test("v4 lab: late reads and command responses cannot overwrite another session, newer revision, or terminal", () => {
  const newer = snapshot(9);
  assert.equal(retainV4Snapshot(newer, snapshot(8), id), newer);
  assert.equal(retainV4Snapshot(newer, snapshot(9), id), newer);
  assert.equal(retainV4Snapshot(newer, snapshot(20, otherId), id), newer);
  const terminal = snapshot(10, id, true);
  assert.equal(retainV4Snapshot(terminal, snapshot(11), id), terminal);
  assert.equal(retainV4Snapshot(null, { ...newer, mode: "real" } as unknown as V4Session, id), null);
  const latest = snapshot(11);
  assert.equal(retainV4Snapshot(newer, latest, id), latest);
});

test("v4 lab: explicit controls send exactly one declared POST and never retry an uncertain error", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = createV4LabClient(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) return new Response(JSON.stringify(snapshot(0)), { status: 201 });
    return new Response(JSON.stringify({ error: "uncertain transport boundary" }), { status: 503 });
  });
  await client.create("network_failure");
  assert.equal(calls[0].url, "/api/v4/sessions");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { mode: "simulation", scenario: "network_failure" });
  await assert.rejects(client.command(id, "continue", "explicit-command-1"), /uncertain/);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { requestId: "explicit-command-1", action: "continue" });
  assert(calls.every(call => call.init.method === "POST"));
  assert.equal(client.reportHref(id), `/api/v4/sessions/${id}/report`);
});

async function mountActualComponent(search: string, preloaded?: V4Session, readOnly?: boolean) {
  const calls: Array<{ url: string; method: string }> = [];
  const effects: Array<() => void | (() => void)> = [];
  const updates: unknown[] = [];
  let stateIndex = 0;
  const status = { mode: "simulation", scenarios: ["success"], stages: [], limits: V4_POLICY.limits,
    sourceLab: { enabled: true, presentationEnabled: true, scenarios: ["success", "unknown", "ledger_format_once"] } };
  const forbidden = () => { throw new Error("A passive mount must not schedule commands or access a legacy store."); };
  const client = createV4LabClient(async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET" });
    return new Response(JSON.stringify(String(url).endsWith("/status")
      ? status : preloaded ?? snapshot(0)));
  });
  const exports: { default?: (props?: { readOnly?: boolean }) => unknown } = {};
  const element = (type: unknown, props: unknown) => ({ type, props });
  const context = vm.createContext({
    exports, URLSearchParams, AbortController,
    window: { location: { search }, history: { replaceState: forbidden } },
    localStorage: new Proxy({}, { get: forbidden }), sessionStorage: new Proxy({}, { get: forbidden }),
    fetch: forbidden, setTimeout: forbidden, clearTimeout: forbidden, crypto: { randomUUID: forbidden },
    require: (name: string) => {
      if (name === "react") return {
        useState: (initial: unknown) => {
          const index = stateIndex++;
          return [preloaded && index === 2 ? preloaded : preloaded && index === 3 ? status : typeof initial === "function" ? initial() : initial,
            (next: unknown) => { updates.push(next); }];
        },
        useRef: (initial: unknown) => ({ current: initial }),
        useCallback: (callback: unknown) => callback,
        useEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
      };
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element };
      if (name === "./v4ControlLabClient") return { createV4LabClient: () => client, retainV4Presentations, retainV4Snapshot, v4SessionHref, v4SessionIdFromSearch };
      if (name === "./V4ManualResearchPanel") return { default: () => null };
      if (name === "../shared/model-capacity.mjs") return capacityPolicy;
      throw new Error(`Unexpected component runtime dependency: ${name}`);
    },
  });
  new vm.Script(compiled, { filename: "actual-V4ControlLab.js" }).runInContext(context);
  assert.equal(typeof exports.default, "function");
  const rendered = readOnly === undefined ? exports.default!() : exports.default!({ readOnly });
  const cleanups = effects.map(effect => effect());
  // Flush the actual async fetch/read callbacks; no browser/server is started.
  await new Promise(resolve => setImmediate(resolve));
  for (const cleanup of cleanups) cleanup?.();
  return { calls, rendered, updates };
}

test("v4 lab: actual first-mount effects read status only and do not create or write a session", async () => {
  const result = await mountActualComponent("?v4ControlTest=1");
  assert.deepEqual(result.calls, [{ url: "/api/v4/status", method: "GET" }]);
  assert.match(JSON.stringify(result.rendered), /Historical v4 Records/);
  assert.match(JSON.stringify(result.rendered), /Inspect saved v4 sessions, request packages, artifacts and presentation files/);
  assert.doesNotMatch(JSON.stringify(result.rendered), /New Simulation Session|Create \(do not advance\)/);
});

test("v4 lab: actual refresh effects read the URL session and never auto-recover, dispatch, or use old cache", async () => {
  const result = await mountActualComponent(`?v4ControlTest=1&session=${id}`);
  assert.deepEqual(result.calls, [{ url: "/api/v4/status", method: "GET" }, { url: `/api/v4/sessions/${id}`, method: "GET" }]);
  assert(result.updates.length >= 1);
});

test("manual source: waiting-page refresh reads only; saved request export does not prepare or submit", async () => {
  const stageId = "source_resolution_digest";
  const stages = { [stageId]: { status: "active", requests: 1, calls: {} } };
  const session = { ...snapshot(4), status: "paused", stageId, stageProtocolId: "user-provided-source-v1",
    stages, limits: V4_POLICY.limits, deadlineAt: Date.now() + 100000, totalRequests: 1,
    manualProvider: { modelId: "operator-model", contextTokens: 64000, maxOutputTokens: 8000, safetyTokens: 1000 },
    activeAttemptId: "manual-attempt", attempts: [{ id: "manual-attempt", status: "waiting_manual", deadlineAt: Date.now() + 90000,
      preparedInput: { prompt: "COMPLETE EXACT SOURCE REQUEST" } }] } as unknown as V4Session;
  const result = await mountActualComponent(`?v4ControlTest=1&session=${id}`, session, false);
  assert.deepEqual(result.calls, [{ url: "/api/v4/status", method: "GET" }, { url: `/api/v4/sessions/${id}`, method: "GET" }]);
  const rendered = JSON.stringify(result.rendered);
  assert.match(rendered, /COMPLETE EXACT SOURCE REQUEST/);
  assert.match(rendered, /Manual request reservations \(not actual HTTP calls\)/);
  assert.match(rendered, /Unreported tokens and costs remain unknown/);
  assert.match(rendered, /manual-request/);
  const buttons = new Map<string, boolean>();
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: string; props?: { children?: unknown; disabled?: boolean } };
    if (node.type === "button" && typeof node.props?.children === "string") buttons.set(node.props.children, Boolean(node.props.disabled));
    if (node.props) visit(node.props.children);
  }
  visit(result.rendered);
  for (const label of ["Step", "Auto", "Pause"]) assert.equal(buttons.get(label), true, label);
  assert.equal(buttons.get("Recover"), false, "explicit deadline inspection remains available without creating another request");
  assert.equal(buttons.get("Stop"), false);
  assert.equal(buttons.get("Submit This Response (do not advance)"), true, "an empty editor cannot submit a fabricated answer");
});

test("historical diagnostic page defaults to saved reads and hides every creation, submission and execution control", async () => {
  const stageId = "source_resolution_digest";
  const session = { ...snapshot(4), status: "paused", stageId, stageProtocolId: "manual-research-v1",
    stages: { [stageId]: { status: "active", requests: 1, calls: {} } }, limits: V4_POLICY.limits,
    deadlineAt: Date.now() + 100000, totalRequests: 1,
    artifacts: [{ id: "seed", kind: "source_seed" }, { id: "final_report", kind: "final_report" }],
    activeAttemptId: "manual-attempt", attempts: [{ id: "manual-attempt", status: "waiting_manual",
      deadlineAt: Date.now() + 90000, preparedInput: { prompt: "SAVED REQUEST CONTENT" } }],
  } as unknown as V4Session;
  const result = await mountActualComponent(`?v4ControlTest=1&session=${id}`, session);
  const nodes: Array<{ type: unknown; props?: { children?: unknown; href?: string } }> = [];
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    const node = value as typeof nodes[number];
    if (node.type) nodes.push(node);
    visit(node.props?.children);
  }
  visit(result.rendered);
  assert.deepEqual(result.calls, [{ url: "/api/v4/status", method: "GET" }, { url: `/api/v4/sessions/${id}`, method: "GET" }]);
  assert.deepEqual(nodes.filter(node => node.type === "button").map(node => node.props?.children),
    ["Refresh (read-only)", "Read Presentation Records", "Read Presentation Records"]);
  assert.equal(nodes.filter(node => ["input", "textarea", "select"].includes(String(node.type))).length, 0);
  const links = nodes.filter(node => node.type === "a").map(node => node.props?.href);
  assert(links.includes(`/api/v4/sessions/${id}/artifacts/seed`));
  assert(links.includes(`/api/v4/sessions/${id}/manual-request`));
  assert(links.includes(`/api/v4/sessions/${id}/scientific-report`));
  assert.match(JSON.stringify(result.rendered), /SAVED REQUEST CONTENT/);
  assert.doesNotMatch(JSON.stringify(result.rendered), /Create \(do not advance\)|Submit This Response|Generate Presentation|New Project/);
});

test("manual source client: explicit source/submission transport has no hidden retry and downloads are read-only URLs", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = createV4LabClient(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ error: "uncertain storage boundary" }), { status: 503 });
  });
  const source = { fileName: "input.tex", mediaType: "application/x-tex" as const, contentBase64: "YWJj" };
  const capability = { modelId: "operator-model", contextTokens: 64000, maxOutputTokens: 8000, safetyTokens: 1000 };
  assert.equal(client.manualRequestHref(id), `/api/v4/sessions/${id}/manual-request`);
  assert.equal(calls.length, 0);
  await assert.rejects(client.createProvidedSource(source, capability), /uncertain/);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { mode: "simulation", source, manualProvider: { modelId: capability.modelId, contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000 } });
  const submission = { requestId: "submit", attemptId: "attempt", inputFingerprint: "a".repeat(64), promptSha256: "b".repeat(64), response: "{}" };
  await assert.rejects(client.submitManual(id, submission), /uncertain/);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `/api/v4/sessions/${id}/manual-response`);
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), submission);
});

test("Source lab: actual checkpoint view disables forward commands and never automatically renders PDFs", async () => {
  const stages = Object.fromEntries(["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey", "idea_generation"]
    .map(stageId => [stageId, { status: stageId === "idea_generation" ? "not_started" : "accepted", requests: 0, calls: {} }]));
  const session = { ...snapshot(12), status: "paused", stageId: "idea_generation", stageProtocolId: "source-literature-offline-v1",
    stages, limits: V4_POLICY.limits, deadlineAt: Date.now() + 1000, totalRequests: 3 } as V4Session;
  const result = await mountActualComponent(`?v4ControlTest=1&session=${id}`, session, false);
  assert.deepEqual(result.calls, [{ url: "/api/v4/status", method: "GET" }, { url: `/api/v4/sessions/${id}`, method: "GET" }]);
  const buttons = new Map<string, boolean>();
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: string; props?: { children?: unknown; disabled?: boolean } };
    if (node.type === "button" && typeof node.props?.children === "string") buttons.set(node.props.children, Boolean(node.props.disabled));
    if (node.props) visit(node.props.children);
  }
  visit(result.rendered);
  for (const label of ["Step", "Auto", "Pause", "Recover"]) assert.equal(buttons.get(label), true, label);
  assert.equal(buttons.get("Stop"), false);
  assert.equal(buttons.get("Generate Presentation (preserve existing copies)"), false);
  assert.match(JSON.stringify(result.rendered), /Idea Generation has not started/);
});

test("v4 lab: selected lazy entry never imports or mounts the legacy App", () => {
  const mainSource = fs.readFileSync(path.join(root, "src/main.tsx"), "utf8");
  const parsed = ts.createSourceFile("main.tsx", mainSource, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  const staticImports = parsed.statements.filter(ts.isImportDeclaration).map(statement => statement.moduleSpecifier.getText(parsed));
  assert(!staticImports.some(value => value.includes("./App")));
  const conditions: ts.ConditionalExpression[] = [];
  function visit(node: ts.Node) { if (ts.isConditionalExpression(node)) conditions.push(node); ts.forEachChild(node, visit); }
  visit(parsed);
  const entry = conditions.find(node => node.condition.getText(parsed).includes("v4ControlTest"));
  assert(entry);
  assert.match(entry.whenTrue.getText(parsed), /import\("\.\/V4ControlLab"\)/);
  assert.doesNotMatch(entry.whenTrue.getText(parsed), /App/);
  assert.match(entry.whenFalse.getText(parsed), /import\("\.\/App"\)/);
  const workspace = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  assert.match(workspace, /configureWorkspaceTransport\(originalWorkspaceFetch\)/);
  assert.doesNotMatch(componentSource, /ensureSession|localStorage|sessionStorage|bootstrap/);
});
