import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createV4LabClient, type V4LabStatus } from "../../src/v4ControlLabClient.js";
import { V4_POLICY } from "../src/v4/contract.js";
import type { V4Session } from "../src/v4/types.js";
import * as capacityPolicy from "../../shared/model-capacity.mjs";

const id = "v4-00000000-0000-4000-8000-000000000077";
const sourcePath = path.resolve(import.meta.dirname, "../../src/V4ManualResearchPanel.tsx");
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
interface ElementNode { type?: unknown; props?: { children?: unknown; disabled?: boolean; onClick?: () => void; onChange?: (event: unknown) => void; type?: string; value?: unknown; checked?: boolean } }
function nodes(value: unknown): ElementNode[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object") return [];
  const element = value as ElementNode;
  return [element, ...nodes(element.props?.children)];
}
function textOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join("");
  return value && typeof value === "object" ? textOf((value as ElementNode).props?.children) : "";
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
async function flush() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }

/** Actual TSX + actual client, only React hooks/JSX and HTTP are isolated. No browser or backend is started. */
function mount(options: { disabled?: boolean; session?: V4Session | null; initialFile?: File; section?: "all" | "evidence" | "execution"; fetch?: (url: string, init: RequestInit) => Promise<Response> } = {}) {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const errors: string[] = []; const busy: boolean[] = []; const updates: Array<{ session: V4Session; created?: boolean }> = [];
  let uuids = 0;
  const client = createV4LabClient(async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    return options.fetch ? options.fetch(url, init) : response(url.endsWith("/prepare") ? { scopeSha256: "a".repeat(64), isolation: "host_execution_not_sandboxed" } : { status: "test-only-result" });
  });
  const state: unknown[] = []; const refs: Array<{ current: unknown }> = [];
  const effects: Array<{ dependencies: unknown[] | undefined; cleanup?: () => void }> = [];
  let stateIndex = 0; let refIndex = 0; let effectIndex = 0;
  let pendingEffects: Array<() => void> = [];
  const session = options.session === undefined ? { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id,
    revision: 3, stageProtocolId: "manual-research-v1", stageId: "program_execution", status: "ready", terminal: null,
    attempts: [], artifacts: [], activeAttemptId: null } as unknown as V4Session : options.session;
  const status = { mode: "simulation", stages: [], scenarios: [], limits: V4_POLICY.limits, manualResearch: { enabled: true,
    protocolId: "manual-research-v1", stageIds: [], limits: V4_POLICY.limits, sourceLimits: { maxFiles: 64, maxFileBytes: 16 * 1024 * 1024,
      maxRawBytes: 24 * 1024 * 1024, maxTextBytes: 2 * 1024 * 1024, maxSeedBytes: 32 * 1024 * 1024 }, responseByteLimit: 512 * 1024,
    execution: { enabled: true, approvalRequired: false, isolation: "host_execution_not_sandboxed" } } } as V4LabStatus;
  const props = { status, session, initialFile: options.initialFile, section: options.section, disabled: options.disabled ?? false, onSession: (next: V4Session, created?: boolean) => { updates.push({ session: next, created }); },
    onError: (error: string) => { errors.push(error); }, onBusy: (value: boolean) => { busy.push(value); } };
  const exports: { default?: (value: typeof props) => unknown } = {};
  const forbidden = () => { throw new Error("No implicit network, timer, storage or execution is allowed in this UI harness."); };
  const element = (type: unknown, elementProps: unknown) => ({ type, props: elementProps });
  const context = vm.createContext({ exports, Uint8Array, btoa, Error, JSON, Promise,
    fetch: forbidden, setTimeout: forbidden, clearTimeout: forbidden,
    crypto: { randomUUID: () => `explicit-ui-request-${++uuids}` },
    localStorage: new Proxy({}, { get: forbidden }), sessionStorage: new Proxy({}, { get: forbidden }),
    require: (name: string) => {
      if (name === "react") return {
        useState: (initial: unknown) => { const index = stateIndex++; if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
          return [state[index], (next: unknown) => { state[index] = typeof next === "function" ? next(state[index]) : next; }]; },
        useRef: (initial: unknown) => { const index = refIndex++; refs[index] ??= { current: initial }; return refs[index]; },
        useEffect: (effect: () => void | (() => void), dependencies?: unknown[]) => {
          const index = effectIndex++; const previous = effects[index];
          if (!previous || !dependencies || !previous.dependencies || dependencies.length !== previous.dependencies.length || dependencies.some((item, i) => !Object.is(item, previous.dependencies![i])))
            pendingEffects.push(() => { previous?.cleanup?.(); const cleanup = effect(); effects[index] = { dependencies, ...(typeof cleanup === "function" ? { cleanup } : {}) }; });
        },
      };
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element };
      if (name === "./v4ControlLabClient") return { createV4LabClient: () => client };
      if (name === "../shared/model-capacity.mjs") return capacityPolicy;
      throw new Error(`Unexpected actual UI dependency ${name}`);
    },
  });
  new vm.Script(compiled, { filename: sourcePath }).runInContext(context);
  let tree: unknown;
  const render = () => { stateIndex = 0; refIndex = 0; effectIndex = 0; pendingEffects = []; tree = exports.default!(props); pendingEffects.forEach(effect => effect()); return tree; };
  const button = (label: string) => {
    const found = nodes(tree).find(node => node.type === "button" && textOf(node.props?.children) === label);
    assert.ok(found, `Actual button exists: ${label}`); return found;
  };
  const field = (label: string) => {
    const found = nodes(tree).find(node => node.type === "label" && textOf(node.props?.children).startsWith(label));
    assert.ok(found, `Actual label exists: ${label}`);
    const input = nodes(found.props?.children).find(node => node.type === "input" || node.type === "select");
    assert.ok(input, `Actual input exists: ${label}`); return input;
  };
  const click = (label: string, evenDisabled = false) => { const node = button(label); if (!evenDisabled) assert.equal(Boolean(node.props?.disabled), false, `${label} is enabled`); node.props!.onClick!(); };
  const change = (label: string, value: unknown, checkbox = false) => { field(label).props!.onChange!({ target: checkbox ? { checked: value } : { value } }); render(); };
  render();
  return { props, calls, errors, busy, updates, render, button, field, click, change, tree: () => tree, uuids: () => uuids,
    unmount: () => { effects.forEach(effect => effect.cleanup?.()); } };
}

test("actual manual-research panel first mount and rerender never create, prepare, recover or execute", async () => {
  for (const session of [undefined, null]) {
    const panel = mount({ session }); panel.render(); await flush();
    assert.deepEqual(panel.calls, []); assert.deepEqual(panel.busy, []); assert.equal(panel.uuids(), 0);
    assert.match(textOf(panel.tree()), session === null ? /does not call paid models/ : /not a secure sandbox/);
    panel.unmount();
  }
});

test("the existing-project evidence panel never exposes a second create-project form", () => {
  const panel = mount();
  const visible = textOf(panel.tree());
  assert.doesNotMatch(visible, /New Project · Manual API|Create Project \(do not advance\)/);
  assert.match(visible, /Literature \/ Data Evidence/);
  assert.deepEqual(panel.calls, []);
  panel.unmount();
});

test("contextual original source and execution forms preserve their functions without exposing manual API controls", () => {
  const evidence = mount({ section: "evidence" });
  assert.match(textOf(evidence.tree()), /Literature \/ Data Evidence/);
  assert.doesNotMatch(textOf(evidence.tree()), /Manual API|Separate Execution Approval|New Project/);
  assert.deepEqual(evidence.calls, []); evidence.unmount();
  const execution = mount({ section: "execution" });
  assert.match(textOf(execution.tree()), /Execution Diagnostics/);
  assert.doesNotMatch(textOf(execution.tree()), /Manual API|Literature \/ Data Evidence|New Project|Separate Execution Approval|Approve and Run/);
  assert.deepEqual(execution.calls, []); execution.unmount();
});

test("New Project preselects the actual supplied File but needs an explicit model declaration and submit", async () => {
  const exact = "Original TeX $\\alpha$\r\n";
  const initialFile = new File([exact], "original.tex", { type: "application/x-tex" });
  const panel = mount({ session: null, initialFile });
  assert.match(textOf(panel.tree()), /Selected source files: original\.tex/);
  assert.deepEqual(panel.calls, []); assert.equal(panel.uuids(), 0);
  panel.click("Create Project (do not advance)"); await flush(); panel.render();
  assert.deepEqual(panel.calls, []); assert.match(panel.errors.join(" "), /Declare the model ID/);
  assert.match(textOf(panel.tree()), /1,000,000 total context \/ 384,000 maximum output/);
  assert.match(textOf(panel.tree()), /input allowance: 584,000/);
  assert.equal(nodes(panel.tree()).filter(node => node.type === "label" && /Context tokens|Output tokens|Safety reserve/.test(textOf(node))).length, 0, "capacity cannot be edited per project");
  panel.change("Model ID", "operator-declared-model");
  panel.click("Create Project (do not advance)"); await flush();
  assert.equal(panel.calls.length, 1); assert.equal(panel.calls[0].url, "/api/v4/manual-research/sessions");
  assert.deepEqual(panel.calls[0].body, { mode: "simulation",
    sourcePackage: { files: [{ fileName: "original.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(exact).toString("base64") }] },
    manualProvider: { modelId: "operator-declared-model", contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000 } });
  assert.equal(panel.calls.some(call => /commands|execution|manual-response/.test(call.url)), false);
  panel.unmount();
});

test("Upload Source on an existing project preselects evidence without importing or creating anything", async () => {
  const exact = "Complete operator-supplied text.";
  const initialFile = new File([exact], "evidence.txt", { type: "text/plain" });
  const panel = mount({ initialFile, fetch: async url => response(url.endsWith("/context") ? { inputFingerprint: "a".repeat(64), activeAttemptId: null } : {}) });
  assert.match(textOf(panel.tree()), /Selected evidence file: evidence\.txt/);
  assert.doesNotMatch(textOf(panel.tree()), /Create Project \(do not advance\)/);
  assert.deepEqual(panel.calls, []);
  assert.equal(panel.button("Register Evidence").props?.disabled, true);
  panel.change("Title", "Declared title"); panel.change("Actual access level", "full_text");
  panel.change("Actual retrieval time", "2026-09-08T10:00:00Z");
  assert.deepEqual(panel.calls, []);
  panel.click("Register Evidence"); await flush();
  assert.equal(panel.calls.length, 2); assert.equal(panel.calls[0].method, "GET");
  const imported = panel.calls[1]; assert.equal(imported.url, `/api/v4/sessions/${id}/evidence`);
  assert.deepEqual(imported.body?.evidence, { category: "literature_document", title: "Declared title", accessLevel: "full_text",
    observedAt: "2026-09-08T10:00:00Z", fileName: "evidence.txt", mediaType: "text/plain", contentBase64: Buffer.from(exact).toString("base64") });
  assert.equal(panel.calls.some(call => /commands|execution|manual-response/.test(call.url)), false);
  panel.unmount();
});

test("manual forms and browser transport safety messages are all English", () => {
  assert.doesNotMatch(fs.readFileSync(sourcePath, "utf8"), /\p{Script=Han}/u);
  assert.doesNotMatch(fs.readFileSync(path.resolve(import.meta.dirname, "../../src/v4ControlLabClient.ts"), "utf8"), /\p{Script=Han}/u);
  assert.doesNotMatch(fs.readFileSync(path.resolve(import.meta.dirname, "../../src/V4ControlLab.tsx"), "utf8"), /\p{Script=Han}/u);
});
test("disabled/busy panel keeps read and exact-run cancel available through the independent interrupt lock", async () => {
  const prepare = deferred<Response>(); const cancel = deferred<Response>();
  const panel = mount({ fetch: async url => url.endsWith("/prepare") ? prepare.promise : url.endsWith("/cancel") ? cancel.promise
    : response({ attempts: [{ runId: "run-1" }] }) });
  panel.change("Exact runId for cancellation / receipt admission", "run-1");
  panel.click("Inspect Scope (do not run)"); await flush();
  panel.props.disabled = true; panel.render();
  assert.equal(panel.button("Read Execution Records").props?.disabled, false);
  assert.equal(panel.button("Cancel Execution").props?.disabled, false);
  assert.equal(panel.button("Inspect Scope (do not run)").props?.disabled, true);
  panel.click("Inspect Scope (do not run)", true); // Handler defense, even if a stale callback is invoked.
  panel.click("Read Execution Records"); await flush();
  panel.click("Cancel Execution"); panel.click("Cancel Execution"); await flush();
  assert.equal(panel.calls.filter(call => call.url.endsWith("/prepare")).length, 1);
  assert.equal(panel.calls.filter(call => call.url.endsWith("/run")).length, 0);
  assert.equal(panel.calls.filter(call => call.url.endsWith("/execution")).length, 1);
  assert.equal(panel.calls.filter(call => call.url.endsWith("/cancel")).length, 1, "duplicate pending cancels share an interrupt lock");
  assert.equal(panel.calls.find(call => call.url.endsWith("/cancel"))!.body!.runId, "run-1");
  assert.deepEqual(panel.busy, [true], "read/cancel do not release the ordinary pending-inspection lock");
  cancel.resolve(response({ status: "cancel_requested" })); prepare.resolve(response({ scopeSha256: "a".repeat(64) })); await flush();
  assert.deepEqual(panel.busy, [true, false]); panel.unmount();
});
test("a suspended read owns no interrupt lock and cannot block an exact-run cancellation", async () => {
  const read = deferred<Response>(); const cancel = deferred<Response>();
  const panel = mount({ disabled: true, fetch: async url => url.endsWith("/execution") ? read.promise : url.endsWith("/cancel") ? cancel.promise : response({}) });
  panel.change("Exact runId for cancellation / receipt admission", "run-9");
  panel.click("Read Execution Records"); await flush();
  panel.click("Cancel Execution"); panel.click("Cancel Execution"); await flush();
  assert.equal(panel.calls.filter(call => call.url.endsWith("/execution")).length, 1);
  assert.equal(panel.calls.filter(call => call.url.endsWith("/cancel")).length, 1, "one cancel is sent while the read is still pending");
  assert.deepEqual(panel.calls.find(call => call.url.endsWith("/cancel"))!.body, { requestId: "explicit-ui-request-1", runId: "run-9" });
  assert.deepEqual(panel.busy, [], "neither passive read nor cancellation changes the ordinary execution busy lock");
  cancel.resolve(response({ status: "cancel_requested" })); await flush();
  read.resolve(response({ attempts: [{ runId: "run-9", status: "running" }] })); await flush();
  assert.deepEqual(panel.updates, [], "read/cancel display responses do not fabricate an accepted scientific session update");
  panel.unmount();
});
test("execution diagnostics inspection never exposes approval, launch or new-attempt controls", async () => {
  const panel = mount();
  for (let inspection = 0; inspection < 3; inspection++) {
    assert.doesNotMatch(textOf(panel.tree()), /Approve and Run|I have inspected this program|Explicitly start a new execution attempt|Separate Execution Approval/);
    assert.equal(nodes(panel.tree()).filter(node => node.type === "input" && node.props?.type === "checkbox").length, 0);
    panel.click("Inspect Scope (do not run)"); await flush(); panel.render();
  }
  assert.deepEqual(panel.calls, Array.from({ length: 3 }, () => ({ url: `/api/v4/sessions/${id}/execution/prepare`, method: "POST", body: {} })));
  assert.equal(panel.uuids(), 0, "inspection allocates no execution request identity");
  assert.match(textOf(panel.tree()), /Start or Continue runs the accepted program/);
  panel.unmount();
});
test("repeated diagnostic admission retains the exact existing run and never creates a new execution attempt", async () => {
  const panel = mount();
  panel.change("Exact runId for cancellation / receipt admission", "run-7");
  panel.click("Admit Saved Receipt (do not run)"); await flush(); panel.render();
  panel.click("Admit Saved Receipt (do not run)"); await flush(); panel.render();
  assert.deepEqual(panel.calls, Array.from({ length: 2 }, () => ({ url: `/api/v4/sessions/${id}/execution/admit`, method: "POST", body: { runId: "run-7" } })));
  panel.change("Exact runId for cancellation / receipt admission", "run-8");
  panel.click("Admit Saved Receipt (do not run)"); await flush();
  assert.deepEqual(panel.calls[2].body, { runId: "run-8" });
  assert.equal(panel.uuids(), 0); assert.equal(panel.calls.some(call => /\/(run|prepare|commands)$/.test(call.url)), false);
  panel.unmount();
});
test("uncertain diagnostic admission never retries itself or falls back to execution and explicit retry retains the original run", async () => {
  const panel = mount({ fetch: async () => response({ error: "uncertain commit boundary" }, 503) });
  panel.change("Exact runId for cancellation / receipt admission", "run-3");
  panel.click("Admit Saved Receipt (do not run)"); await flush(); panel.render(); await flush();
  assert.equal(panel.calls.length, 1);
  assert.match(panel.errors.join(" "), /uncertain commit boundary.*No automatic retry/);
  panel.click("Admit Saved Receipt (do not run)"); await flush();
  assert.equal(panel.calls.length, 2); assert.deepEqual(panel.calls[0], panel.calls[1]);
  assert.deepEqual(panel.calls[0].body, { runId: "run-3" }); assert.equal(panel.calls[0].url, `/api/v4/sessions/${id}/execution/admit`);
  assert.equal(panel.uuids(), 0); panel.unmount();
});
test("blank cancel run ID cannot issue a broad or guessed cancellation, even while disabled", async () => {
  const panel = mount({ disabled: true }); panel.click("Cancel Execution"); await flush();
  assert.deepEqual(panel.calls, []); assert.match(panel.errors.join(" "), /exact runId/); panel.unmount();
});
test("explicit admission uses the existing exact run ID without preparing, authorizing or rerunning code", async () => {
  const panel = mount();
  assert.equal(panel.button("Admit Saved Receipt (do not run)").props?.disabled, true);
  panel.change("Exact runId for cancellation / receipt admission", "run-7");
  panel.click("Admit Saved Receipt (do not run)"); await flush();
  assert.deepEqual(panel.calls, [{ url: `/api/v4/sessions/${id}/execution/admit`, method: "POST", body: { runId: "run-7" } }]);
  assert.equal(panel.uuids(), 0, "admission identifies the original run rather than allocating a new run key");
  panel.unmount();
});
test("manual research client sends exact creation/evidence/execution routes and bodies once, with no hidden retry", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = createV4LabClient(async (url, init = {}) => { calls.push({ url: String(url), init }); return response({ error: "uncertain response" }, 503); });
  const sourcePackage = { files: [{ fileName: "main.tex", mediaType: "application/x-tex", contentBase64: "YWJj" }] };
  const manualProvider = { modelId: "explicit-model", contextTokens: 64000, maxOutputTokens: 8000, safetyTokens: 1000 };
  await assert.rejects(client.createResearch(sourcePackage, manualProvider), /uncertain response/);
  assert.equal(calls[0].url, "/api/v4/manual-research/sessions"); assert.deepEqual(JSON.parse(String(calls[0].init.body)), { mode: "simulation", sourcePackage, manualProvider: capacityPolicy.fixedManualProvider(manualProvider.modelId) });
  const imported = { requestId: "import-1", inputFingerprint: "a".repeat(64), evidence: { title: "literal operator evidence" }, replaceWaitingAttemptId: "waiting-1" };
  await assert.rejects(client.evidence(id, imported), /uncertain response/);
  assert.equal(calls[1].url, `/api/v4/sessions/${id}/evidence`); assert.deepEqual(JSON.parse(String(calls[1].init.body)), imported);
  await assert.rejects(client.executionRead(id), /uncertain response/);
  assert.equal(calls[2].url, `/api/v4/sessions/${id}/execution`); assert.equal(calls[2].init.method, undefined);
  for (const action of ["prepare", "run", "recover", "cancel", "admit"] as const) {
    const body = action === "prepare" ? {} : action === "admit" ? { runId: "run-1" } : action === "cancel" ? { requestId: "cancel-1", runId: "run-1" } : { requestId: "explicit-1" };
    await assert.rejects(client.executionAction(id, action, body), /uncertain response/);
    const sent = calls.at(-1)!; assert.equal(sent.url, `/api/v4/sessions/${id}/execution/${action}`); assert.equal(sent.init.method, "POST"); assert.deepEqual(JSON.parse(String(sent.init.body)), body);
  }
  assert.equal(calls.length, 8);
  assert.equal(client.artifactHref(id, "external:a/b"), `/api/v4/sessions/${id}/artifacts/external%3Aa%2Fb`);
  assert.equal(client.scientificReportHref(id), `/api/v4/sessions/${id}/scientific-report`);
});
