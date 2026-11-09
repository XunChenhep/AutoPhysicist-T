import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createV4LabClient, retainV4Presentations, type V4LabPresentation } from "../../src/v4ControlLabClient.js";
import { savedLegacyBoundaries } from "../../src/lightweight/legacyClient.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import { RELEASE_REQUEST_HEADER } from "../../src/releaseRequest.js";

const id = "v4-00000000-0000-4000-8000-000000000081";
const source = path.resolve(import.meta.dirname, "../../src/V4OriginalTools.tsx");
const compiled = ts.transpileModule(fs.readFileSync(source, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
interface Element { type?: unknown; props?: { children?: unknown; className?: string; disabled?: boolean; onClick?: () => void; href?: string; accepted?: boolean; adverse?: boolean; artifact?: V4Artifact; presentationContextKey?: string } }
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object") return [];
  return [value as Element, ...nodes((value as Element).props?.children)];
}
function textOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join("");
  return value && typeof value === "object" ? textOf((value as Element).props?.children) : "";
}
const artifact = (stageId = "literature_survey", fields: Partial<V4Artifact> = {}): V4Artifact => ({
  id: `${stageId}:${stageId}`, stageId, kind: stageId, author: "externally_supplied", sha256: "a".repeat(64), content: { summary: "Recorded, not validated science" }, ...fields,
});
const receipt = (stageId: string, status: V4LabPresentation["status"], attemptId = "attempt-1", files: V4LabPresentation["files"] = {}): V4LabPresentation => ({ stageId, status, attemptId, warnings: [], files, isCurrentRecipe: true });
const descriptor = (name: string) => ({ name, sha256: "a".repeat(64), byteLength: 600 });
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
async function flush() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

/** Execute the actual original-style TSX cards and actual HTTP client; only React scheduling and network are isolated. */
function mount(options: { artifact?: V4Artifact; accepted?: boolean; adverse?: boolean; session?: V4Session; legacyReadOnly?: boolean; authors?: import("../../src/types.js").AuthorProfile[];
  presentationContextKey?: string; fetch?: (url: string, init: RequestInit) => Promise<Response> } = {}) {
  const calls: Array<{ url: string; method: string; init: RequestInit; body: unknown }> = [];
  const copied: string[] = [];
  const client = createV4LabClient(async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", init, body: init.body ? JSON.parse(String(init.body)) : null });
    return options.fetch ? options.fetch(String(url), init) : response([]);
  });
  let stateIndex = 0, refIndex = 0, effectIndex = 0, uuids = 0, nextTimer = 0;
  const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
  const effects: Array<{ dependencies?: unknown[]; cleanup?: () => void }> = [];
  let pendingEffects: Array<() => void> = [];
  const timers = new Map<number, () => void>();
  const exports: { V4OriginalArtifactCard?: (props: unknown) => unknown; V4OriginalArtifacts?: (props: unknown) => unknown } = {};
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const forbidden = () => { throw new Error("No implicit program execution or model calls are available in this UI harness."); };
  new vm.Script(compiled, { filename: source }).runInContext(vm.createContext({
    exports, Promise, Error, crypto: { randomUUID: () => `explicit-render-${++uuids}` },
    navigator: { clipboard: { writeText: async (value: string) => { copied.push(value); } } },
    setTimeout: (callback: () => void, delay: number) => { assert.ok(delay >= 1000); const key = ++nextTimer; timers.set(key, callback); return key; },
    clearTimeout: (key: number) => { timers.delete(key); },
    require: (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useState: (initial: unknown) => { const index = stateIndex++; if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
          return [state[index], (next: unknown) => { state[index] = typeof next === "function" ? next(state[index]) : next; }]; },
        useRef: (initial: unknown) => { const index = refIndex++; refs[index] ??= { current: initial }; return refs[index]; },
        useEffect: (effect: () => void | (() => void), dependencies?: unknown[]) => {
          const index = effectIndex++, previous = effects[index];
          if (!previous || !dependencies || !previous.dependencies || dependencies.length !== previous.dependencies.length || dependencies.some((value, i) => !Object.is(value, previous.dependencies![i])))
            pendingEffects.push(() => { previous?.cleanup?.(); const cleanup = effect(); effects[index] = { dependencies, ...(typeof cleanup === "function" ? { cleanup } : {}) }; });
        },
      };
      if (name === "./v4ControlLabClient") return { createV4LabClient: () => client, retainV4Presentations };
      if (name === "../server/src/generated/workflowDefinition.generated") return { WORKFLOW_DEFINITION };
      if (name === "./V4ManualResearchPanel") return { default: forbidden };
      if (name === "./v4ExecutionConfiguration") return { readExecutionConfiguration: forbidden, saveExecutionConfiguration: forbidden };
      if (name === "./lightweight/LegacyLinkedRun") return { LegacyLinkedRunEntry: forbidden };
      if (name === "./lightweight/legacyClient") return { savedLegacyBoundaries };
      throw new Error(`Unexpected original artifact dependency: ${name}`);
    },
  }));
  const props = options.session ? { session: options.session, authors: options.authors, legacyReadOnly: options.legacyReadOnly }
    : { sessionId: id, artifact: options.artifact ?? artifact(), accepted: options.accepted ?? true, adverse: options.adverse, presentationContextKey: options.presentationContextKey };
  const component = options.session ? exports.V4OriginalArtifacts! : exports.V4OriginalArtifactCard!;
  let tree: unknown;
  const render = () => { stateIndex = refIndex = effectIndex = 0; pendingEffects = []; tree = component(props); pendingEffects.forEach(effect => effect()); return tree; };
  const button = (label: string) => { const found = nodes(tree).find(node => node.type === "button" && textOf(node.props?.children) === label); assert.ok(found, `Visible button: ${label}`); return found; };
  render();
  return { calls, copied, render, tree: () => tree, uuids: () => uuids, button, timers,
    setPresentationContext: (value: string) => { props.presentationContextKey = value; return render(); },
    click: (label: string) => { const node = button(label); assert.equal(Boolean(node.props?.disabled), false); node.props!.onClick!(); },
    unmount: () => effects.forEach(effect => effect.cleanup?.()),
  };
}

test("the actual historical boundary projection is retained but linked-run execution is unavailable in this original-card harness", () => {
  const session = { id, revision: 0, artifacts: [], stages: { derivation_plan: { status: "accepted", acceptedArtifactIds: [] } } } as unknown as V4Session;
  const before = JSON.stringify(session);
  const panel = mount({ session, legacyReadOnly: true, fetch: async () => { throw new Error("No legacy transport is available in this UI harness."); } });
  try {
    assert.deepEqual(savedLegacyBoundaries(session).map(boundary => boundary.stageId), ["derivation_plan"]);
    assert.match(textOf(panel.tree()), /Historical saved stage record/);
    const entries = nodes(panel.tree()).filter(node => typeof node.type === "function");
    assert.equal(entries.length, 1, "The actual saved boundary must not be hidden by an empty projection stub.");
    assert.throws(() => (entries[0].type as (props: unknown) => unknown)(entries[0].props), /No implicit program execution or model calls/);
    assert.deepEqual(panel.calls, []); assert.deepEqual(panel.copied, []);
    assert.equal(panel.uuids(), 0); assert.equal(panel.timers.size, 0);
    assert.equal(JSON.stringify(session), before);
  } finally { panel.unmount(); }
});

test("all registered accepted artifact stages get original presentation cards; no fake acceptance for repairs or other kinds", () => {
  const stages = WORKFLOW_DEFINITION.forwardWorkflow.stages;
  const artifacts = stages.map(stage => artifact(stage.id, { kind: stage.requiredArtifactKinds[0], id: `${stage.id}:${stage.requiredArtifactKinds[0]}` }));
  const pending = artifact("literature_survey", { id: "repair-attempt", kind: "repair_packet" });
  const session = { id, artifacts: [...artifacts, pending, artifact("source", { author: "user_seed" }), artifact("data", { kind: "external_evidence" })],
    stages: Object.fromEntries(stages.map((stage, i) => [stage.id, { status: "accepted", acceptedArtifactIds: [artifacts[i].id] }])) } as unknown as V4Session;
  const panel = mount({ session });
  const cards = nodes(panel.tree()).filter(node => typeof node.type === "function");
  assert.equal(cards.length, stages.length + 1);
  assert.equal(cards.filter(node => node.props?.accepted).length, stages.length);
  assert.equal(cards.find(node => node.props?.artifact?.id === "repair-attempt")?.props?.accepted, false);
  assert.deepEqual(panel.calls, []); panel.unmount();
});

test("recorded adverse Data, Derivation and insufficient Synthesis outputs remain primary without promoting stage or supporting records", () => {
  for (const stageId of ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
    "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check", "evidence_synthesis"]) {
    for (const kind of ["evidence_insufficient", "invalid_premise", "technical_unknown", undefined]) {
      const output = artifact(stageId), diagnostic = artifact(stageId, { id: `${stageId}:workflow_downgrade:1`, kind: "workflow_downgrade", author: "local_mechanical" });
      const unbound = artifact(stageId, { id: "unbound-candidate" });
      const session = { id, artifacts: [output, diagnostic, unbound], stages: { [stageId]: { status: "failed", acceptedArtifactIds: [output.id, diagnostic.id] } },
        forwardCompletion: { issues: kind ? [{ stageId, kind, decisionAttemptId: "decision-1" }] : [] } } as unknown as V4Session;
      const before = JSON.stringify(session), panel = mount({ session });
      const grid = nodes(panel.tree()).find(node => node.props?.className === "workflow-action-grid");
      const cards = nodes(grid).filter(node => typeof node.type === "function");
      const eligible = kind === "evidence_insufficient" || (stageId !== "evidence_synthesis" && kind === "invalid_premise");
      assert.deepEqual(cards.map(node => node.props?.artifact?.id), eligible ? [output.id] : [], `${stageId}/${kind}`);
      assert.ok(cards.every(node => node.props?.adverse === true && node.props?.accepted === false));
      const supporting = nodes(panel.tree()).find(node => node.props?.className === "artifact-supporting-files");
      assert.ok(nodes(supporting).filter(node => typeof node.type === "function").every(node => node.props?.accepted === false && !node.props?.adverse));
      assert.equal(JSON.stringify(session), before); assert.deepEqual(panel.calls, []); panel.unmount();
    }
  }
});

test("adverse derivation card labels nonpass while exposing explicit local PDF action only", async () => {
  const panel = mount({ artifact: artifact("derivation_plan"), accepted: false, adverse: true });
  await flush(); panel.render();
  assert.match(textOf(panel.tree()), /recorded adverse conclusion; stage did not pass/);
  assert.doesNotMatch(textOf(panel.tree()), /accepted stage artifact/);
  panel.button("Generate PDF");
  assert.equal(panel.calls.length, 1); assert.equal(panel.calls[0].method, "GET");
  assert.match(panel.calls[0].url, /presentations\/derivation_plan$/); panel.unmount();
});

test("Final Report has one primary output while completion and scientific/operational appendices remain accessible as support", () => {
  for (const author of ["externally_supplied", "local_mechanical"] as const) {
    const report = artifact("final_report", { id: "final_report:final_report", kind: "final_report", author });
    const appendices = ["workflow_completion_record", "recorded_scientific_status", "retrieval_operational_facts"].map(kind =>
      artifact("final_report", { id: `final_report:${kind}`, kind, author: "local_mechanical" }));
    const unaccepted = artifact("final_report", { id: "unaccepted-report", kind: "final_report" });
    const session = { id, artifacts: [...appendices, report, unaccepted], terminal: { kind: "technical_stop" },
      stages: { final_report: { status: "accepted", acceptedArtifactIds: [report.id, ...appendices.map(item => item.id)] } } } as unknown as V4Session;
    const before = JSON.stringify(session);
    const panel = mount({ session });
    const primaryGrid = nodes(panel.tree()).find(node => node.props?.className === "workflow-action-grid");
    const primaryCards = nodes(primaryGrid).filter(node => typeof node.type === "function");
    assert.deepEqual(primaryCards.map(node => node.props?.artifact?.id), [report.id]);
    assert.equal(primaryCards[0].props?.accepted, true, "local factual final reports remain valid primary outputs");
    const supporting = nodes(panel.tree()).find(node => node.type === "details" && node.props?.className === "artifact-supporting-files");
    assert.ok(supporting);
    assert.match(textOf(supporting), /Supporting Files4 files/);
    const supportCards = nodes(supporting).filter(node => typeof node.type === "function");
    assert.deepEqual(supportCards.map(node => node.props?.artifact?.id), [...appendices.map(item => item.id), unaccepted.id]);
    assert.ok(supportCards.every(node => node.props?.accepted === false));
    assert.ok(nodes(panel.tree()).some(node => node.type === "a" && textOf(node) === "Open final delivery"));
    assert.equal(JSON.stringify(session), before);
    assert.deepEqual(panel.calls, []);
    panel.unmount();
  }
});

test("supporting final records have distinct labels and their own JSON links without stage PDF access", async () => {
  for (const [kind, label] of [["workflow_completion_record", "Workflow Completion Record"],
    ["recorded_scientific_status", "Recorded Scientific Status"], ["retrieval_operational_facts", "Retrieval Operational Facts"]]) {
    const record = artifact("final_report", { id: `final_report:${kind}`, kind, author: "local_mechanical" });
    const panel = mount({ artifact: record, accepted: false });
    await flush(); panel.render();
    assert.equal(textOf(nodes(panel.tree()).find(node => node.type === "strong")), `Final Report: ${label}`);
    assert.deepEqual(nodes(panel.tree()).filter(node => node.type === "a").map(node => node.props?.href),
      [`/api/v4/sessions/${id}/artifacts/${encodeURIComponent(record.id)}`]);
    assert.doesNotMatch(textOf(panel.tree()), /Generate PDF|Refresh PDF Status|accepted stage artifact/);
    assert.deepEqual(panel.calls, []);
    panel.unmount();
  }
});

test("an earlier renderer or author recipe keeps its PDF and permits a new explicit presentation", async () => {
  const previous = { ...receipt("manuscript_draft", "succeeded", "old-recipe", { pdf: descriptor("report.pdf") }), isCurrentRecipe: false };
  const current = receipt("manuscript_draft", "succeeded", "new-recipe", { pdf: descriptor("report.pdf") });
  const panel = mount({ artifact: artifact("manuscript_draft"), fetch: async (_url, init) => response(init.method === "POST" ? current : [previous]) });
  await flush(); panel.render();
  assert.match(textOf(panel.tree()), /earlier presentation settings/);
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/old-recipe/pdf")));
  panel.click("Generate PDF"); await flush(); panel.render();
  assert.deepEqual(panel.calls[1].body, { requestId: "explicit-render-1", retry: false });
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF|earlier presentation settings/);
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/new-recipe/pdf")));
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/old-recipe/pdf")));
  assert.equal(panel.timers.size, 0);
  panel.unmount();
});

test("a generic report renderer upgrade sends the existing explicit authority retry flag", async () => {
  const previous = { ...receipt("final_report", "succeeded", "old-renderer", { pdf: descriptor("report.pdf") }), isCurrentRecipe: false };
  const current = receipt("final_report", "succeeded", "new-renderer", { pdf: descriptor("report.pdf") });
  const panel = mount({ artifact: artifact("final_report"), fetch: async (_url, init) => response(init.method === "POST" ? current : [previous]) });
  await flush(); panel.render(); panel.click("Generate PDF"); await flush(); panel.render();
  assert.deepEqual(panel.calls[1].body, { requestId: "explicit-render-1", retry: true });
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF/);
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/old-renderer/pdf")));
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/new-renderer/pdf")));
  panel.unmount();
});

test("initial and superseded author-status reads cannot enable rendering or adopt an old ready receipt", async () => {
  const initialRead = deferred<Response>();
  let reads = 0;
  const panel = mount({ artifact: artifact("manuscript_draft"), presentationContextKey: "before",
    fetch: async () => ++reads === 1 ? initialRead.promise : response([]) });
  panel.button("Refresh PDF Status");
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF/);
  panel.setPresentationContext("after"); await flush(); panel.render();
  panel.button("Generate PDF");
  initialRead.resolve(response([receipt("manuscript_draft", "succeeded", "old-authors", { pdf: descriptor("report.pdf") })]));
  await flush(); panel.render();
  panel.button("Generate PDF");
  assert.equal(nodes(panel.tree()).filter(node => node.props?.href?.endsWith("/old-authors/pdf")).length, 0);
  assert.ok(panel.calls.every(call => call.method === "GET"));
  assert.equal(panel.timers.size, 0); assert.equal(panel.uuids(), 0);
  panel.unmount();
});

test("saved author changes recheck the manuscript recipe without a scientific revision or automatic render", async () => {
  const nextRead = deferred<Response>();
  const published = receipt("manuscript_draft", "succeeded", "authors-before", { pdf: descriptor("report.pdf") });
  let reads = 0;
  const panel = mount({ artifact: artifact("manuscript_draft"), presentationContextKey: "saved-authors-before",
    fetch: async () => ++reads === 1 ? response([published]) : nextRead.promise });
  await flush(); panel.render();
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF|Refresh PDF Status/);
  panel.setPresentationContext("saved-authors-after");
  panel.button("Refresh PDF Status");
  assert.equal(panel.calls.length, 2);
  nextRead.resolve(response([{ ...published, isCurrentRecipe: false }]));
  await flush(); panel.render();
  panel.button("Generate PDF");
  assert.match(textOf(panel.tree()), /earlier presentation settings/);
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/authors-before/pdf")));
  assert.ok(panel.calls.every(call => call.method === "GET"));
  assert.equal(panel.uuids(), 0); assert.equal(panel.timers.size, 0);
  panel.unmount();
});

test("an in-flight render for previous authors cannot mark the newly saved recipe ready", async () => {
  const pendingPost = deferred<Response>();
  const oldResult = receipt("manuscript_draft", "succeeded", "old-authors", { pdf: descriptor("report.pdf") });
  const panel = mount({ artifact: artifact("manuscript_draft"), presentationContextKey: "before", fetch: async (_url, init) =>
    init.method === "POST" ? pendingPost.promise : response([]) });
  await flush(); panel.render(); panel.click("Generate PDF");
  panel.setPresentationContext("after"); await flush(); panel.render();
  pendingPost.resolve(response(oldResult)); await flush(); panel.render(); await flush(); panel.render();
  panel.button("Generate PDF");
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/old-authors/pdf")));
  assert.equal(panel.calls.filter(call => call.method === "POST").length, 1);
  assert.equal(panel.timers.size, 0);
  panel.unmount();
});

test("a late render for old authors requires the current recipe read to finish before another render", async () => {
  const pendingPost = deferred<Response>(), recheck = deferred<Response>();
  let reads = 0;
  const panel = mount({ artifact: artifact("manuscript_draft"), presentationContextKey: "before", fetch: async (_url, init) =>
    init.method === "POST" ? pendingPost.promise : ++reads < 3 ? response([]) : recheck.promise });
  await flush(); panel.render(); panel.click("Generate PDF");
  panel.setPresentationContext("after"); await flush(); panel.render();
  pendingPost.resolve(response(receipt("manuscript_draft", "succeeded", "old-authors", { pdf: descriptor("report.pdf") })));
  await flush(); panel.render();
  panel.button("Refresh PDF Status");
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF/);
  assert.ok(nodes(panel.tree()).some(node => node.props?.href?.endsWith("/old-authors/pdf")));
  recheck.resolve(response([{ ...receipt("manuscript_draft", "succeeded", "old-authors", { pdf: descriptor("report.pdf") }), isCurrentRecipe: false }]));
  await flush(); panel.render();
  panel.button("Generate PDF");
  assert.equal(panel.calls.filter(call => call.method === "POST").length, 1);
  panel.unmount();
});

test("only a pending current recipe is polled even when stale pending history is the last record", async () => {
  const stalePending = { ...receipt("manuscript_draft", "pending", "obsolete-pending"), isCurrentRecipe: false };
  const staleOnly = mount({ artifact: artifact("manuscript_draft"), fetch: async () => response([stalePending]) });
  await flush(); staleOnly.render();
  staleOnly.button("Generate PDF"); assert.equal(staleOnly.timers.size, 0); staleOnly.unmount();

  let reads = 0;
  const panel = mount({ artifact: artifact("manuscript_draft"), fetch: async () => response([
    receipt("manuscript_draft", reads++ ? "succeeded" : "pending", "current", { pdf: descriptor("report.pdf") }), stalePending,
  ]) });
  await flush(); panel.render();
  assert.equal(panel.button("Generating PDF...").props?.disabled, true);
  assert.equal(panel.timers.size, 1);
  const [key, poll] = [...panel.timers.entries()][0]; panel.timers.delete(key); poll();
  await flush(); panel.render();
  assert.equal(panel.timers.size, 0);
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF|Generating PDF/);
  assert.ok(panel.calls.every(call => call.method === "GET"));
  panel.unmount();
});

test("returning to an earlier saved recipe selects its matching PDF and retains other successful versions", async () => {
  const matching = receipt("manuscript_draft", "succeeded", "matching-earlier", { pdf: descriptor("report.pdf") });
  const other = { ...receipt("manuscript_draft", "succeeded", "other-later", { pdf: descriptor("report.pdf") }), isCurrentRecipe: false };
  const panel = mount({ artifact: artifact("manuscript_draft"), fetch: async () => response([matching, other]) });
  await flush(); panel.render();
  const links = nodes(panel.tree()).filter(node => node.type === "a");
  assert.ok(links.find(node => node.props?.href?.endsWith("/matching-earlier/pdf") && textOf(node) === "Open"));
  assert.ok(links.find(node => node.props?.href?.endsWith("/other-later/pdf") && textOf(node) === "Open earlier PDF"));
  assert.doesNotMatch(textOf(panel.tree()), /Generate PDF|earlier presentation settings/);
  panel.unmount();
});

test("receipt freshness can change without regressing immutable completed status or files", () => {
  const complete = receipt("manuscript_draft", "succeeded", "completed", { pdf: descriptor("report.pdf") });
  const stale = retainV4Presentations([complete], [{ ...complete, status: "pending", files: {}, isCurrentRecipe: false }]);
  assert.deepEqual(stale, [{ ...complete, isCurrentRecipe: false }]);
  assert.deepEqual(retainV4Presentations(stale, [complete]), [complete]);
  assert.equal(complete.isCurrentRecipe, true);
});

test("the original artifact panel scopes saved author inputs to the manuscript card", () => {
  const manuscripts = [artifact("manuscript_draft"), artifact("final_report")];
  const authors = [{ id: "author-1", name: "A. Example", affiliation: "Institute", address: "", email: "", orcid: "", fund: "" }];
  const session = { id, artifacts: manuscripts,
    stages: Object.fromEntries(manuscripts.map(item => [item.stageId, { status: "accepted", acceptedArtifactIds: [item.id] }])) } as unknown as V4Session;
  const panel = mount({ session, authors });
  const cards = nodes(panel.tree()).filter(node => typeof node.type === "function");
  assert.equal(cards.find(node => node.props?.artifact?.stageId === "manuscript_draft")?.props?.presentationContextKey, JSON.stringify(authors));
  assert.equal(cards.find(node => node.props?.artifact?.stageId === "final_report")?.props?.presentationContextKey, "");
  assert.deepEqual(panel.calls, []);
  panel.unmount();
});

test("mount and rerender only inspect accepted presentations; unaccepted records never fetch or render", async () => {
  for (const accepted of [false, true]) {
    const panel = mount({ accepted }); await flush(); panel.render(); panel.render();
    assert.equal(panel.calls.length, accepted ? 1 : 0); assert.ok(panel.calls.every(call => call.method === "GET"));
    assert.equal(panel.uuids(), 0); assert.equal(panel.timers.size, 0);
    assert.equal(nodes(panel.tree()).filter(node => node.type === "a").length, 1, "only the actual canonical JSON file is exposed before a successful presentation");
    panel.unmount();
  }
});

test("Generate PDF sends one exact accepted-stage request with release identity even on double-click and never advances science", async () => {
  const wait = deferred<Response>();
  const panel = mount({ fetch: async (_url, init) => init.method === "POST" ? wait.promise : response([]) });
  await flush(); panel.render();
  panel.click("Generate PDF"); panel.click("Generate PDF");
  assert.equal(panel.calls.filter(call => call.method === "POST").length, 1); assert.equal(panel.uuids(), 1);
  const call = panel.calls[1];
  assert.equal(call.url, `/api/v4/sessions/${id}/presentations/literature_survey`);
  assert.deepEqual(call.body, { requestId: "explicit-render-1", retry: false });
  assert.equal(new Headers(call.init.headers).get(RELEASE_REQUEST_HEADER), FRONTEND_RELEASE_CONTRACT.fingerprint);
  wait.resolve(response(receipt("literature_survey", "succeeded", "attempt-done", { tex: descriptor("report.tex"), text: descriptor("report.txt"), pdf: descriptor("report.pdf") })));
  await flush(); panel.render();
  const links = nodes(panel.tree()).filter(node => node.type === "a").map(node => node.props?.href);
  assert.equal(links.length, 4); assert.ok(links.some(link => link?.endsWith("/attempt-done/pdf")));
  assert.match(textOf(panel.tree()), /4 available files/); assert.doesNotMatch(textOf(panel.tree()), /Generate PDF/);
  assert.equal(panel.calls.length, 2); panel.unmount();
});

test("failed render never exposes failed PDF bytes and explicit retry uses a new id with retry true", async () => {
  const failure = receipt("literature_survey", "failed", "attempt-failed", { pdf: descriptor("report.pdf"), tex: descriptor("report.tex") });
  const panel = mount({ fetch: async (_url, init) => init.method === "POST" ? response(receipt("literature_survey", "succeeded", "attempt-retry", { pdf: descriptor("report.pdf") })) : response([failure]) });
  await flush(); panel.render();
  assert.equal(nodes(panel.tree()).filter(node => node.type === "a").length, 1);
  panel.click("Retry PDF"); await flush(); panel.render();
  assert.deepEqual(panel.calls[1].body, { requestId: "explicit-render-1", retry: true });
  assert.equal(nodes(panel.tree()).filter(node => node.type === "a").length, 2);
  panel.unmount();
});

test("uncertain render transport never retries automatically and a repeated explicit action preserves exact request identity", async () => {
  let failures = 0;
  const panel = mount({ fetch: async (_url, init) => {
    if (init.method !== "POST") return response([]);
    if (!failures++) throw new TypeError("reply lost after dispatch");
    return response(receipt("literature_survey", "succeeded", "attempt-recovered", { pdf: descriptor("report.pdf") }));
  } });
  await flush(); panel.render(); panel.click("Generate PDF"); await flush(); panel.render();
  assert.equal(panel.calls.length, 2); assert.match(textOf(panel.tree()), /No automatic retry/); assert.equal(panel.timers.size, 0);
  panel.click("Generate PDF"); await flush(); panel.render();
  assert.deepEqual(panel.calls[2].body, panel.calls[1].body); assert.equal(panel.uuids(), 1);
  panel.unmount();
});

test("pending presentation polling stays GET-only, single-flight, and stops after success or unmount", async () => {
  let reads = 0;
  const panel = mount({ fetch: async () => response([receipt("literature_survey", reads++ ? "succeeded" : "pending", "attempt-pending", reads > 1 ? { pdf: descriptor("report.pdf") } : {})]) });
  await flush(); panel.render();
  assert.equal(panel.button("Generating PDF...").props?.disabled, true); assert.equal(panel.timers.size, 1);
  const timer = [...panel.timers.entries()][0]; panel.timers.delete(timer[0]); timer[1]();
  await flush(); panel.render();
  assert.equal(panel.calls.length, 2); assert.ok(panel.calls.every(call => call.method === "GET")); assert.equal(panel.timers.size, 0);
  panel.unmount();
});

test("failed passive reads and wrong-stage responses block render until explicit status refresh", async () => {
  for (const wrong of [false, true]) {
    const panel = mount({ fetch: async () => wrong ? response([receipt("manuscript", "succeeded", "foreign", { pdf: descriptor("report.pdf") })]) : response({ error: "offline" }, 503) });
    await flush(); panel.render();
    assert.equal(nodes(panel.tree()).filter(node => node.type === "a").length, 1);
    panel.button("Refresh PDF Status"); assert.doesNotMatch(textOf(panel.tree()), /Generate PDF/);
    assert.ok(panel.calls.every(call => call.method === "GET")); panel.unmount();
  }
});

test("Copy Path copies verified local JSON/TEX/TXT/PDF paths, while Open retains each same immutable file", async () => {
  const files = { json: descriptor("accepted.json"), tex: descriptor("report.tex"), text: descriptor("report.txt"), pdf: descriptor("report.pdf") };
  const published = { ...receipt("literature_survey", "succeeded", "attempt-copy", files), rendererVersion: "bound-renderer" };
  const panel = mount({ fetch: async (url) => {
    if (!url.endsWith("/location")) return response([published]);
    const kind = url.split("/").at(-2) as keyof typeof files;
    return response({ sessionId: id, stageId: "literature_survey", artifactId: artifact().id, authoritySha256: artifact().sha256,
      rendererVersion: "bound-renderer", attemptId: "attempt-copy", kind, sha256: files[kind].sha256, byteLength: files[kind].byteLength,
      absolutePath: `E:\\示例\\frozen-presentations\\attempt-copy\\${files[kind].name}` });
  } });
  await flush(); panel.render();
  const before = JSON.stringify(published);
  assert.doesNotMatch(textOf(panel.tree()), /Copy Link/);
  const buttons = nodes(panel.tree()).filter(node => node.type === "button" && textOf(node.props?.children) === "Copy Path");
  assert.equal(buttons.length, 4);
  for (const button of buttons) { assert.equal(button.props?.disabled, false); button.props!.onClick!(); }
  await flush(); panel.render();
  assert.deepEqual(panel.copied, Object.values(files).map(file => `E:\\示例\\frozen-presentations\\attempt-copy\\${file.name}`));
  assert.ok(panel.copied.every(value => !value.includes("http:")));
  const links = nodes(panel.tree()).filter(node => node.type === "a").map(node => node.props?.href);
  assert.deepEqual(links, Object.keys(files).map(kind => `/api/v4/sessions/${id}/presentations/literature_survey/attempt-copy/${kind}`));
  assert.equal(panel.calls.length, 5);
  assert.ok(panel.calls.every(call => call.method === "GET" && call.body === null));
  assert.equal(panel.uuids(), 0);
  assert.equal(JSON.stringify(published), before);
  panel.unmount();
});

test("JSON without a materialized presentation keeps Open and disables Copy Path without inventing paths or generating files", async () => {
  const panel = mount(); await flush(); panel.render();
  assert.equal(panel.button("Copy Path").props?.disabled, true);
  assert.equal(nodes(panel.tree()).find(node => node.type === "a")?.props?.href, `/api/v4/sessions/${id}/artifacts/${encodeURIComponent(artifact().id)}`);
  assert.deepEqual(panel.copied, []); assert.equal(panel.calls.length, 1); assert.equal(panel.uuids(), 0);
  panel.unmount();
});

test("Copy Path rejects mismatched authority/attempt/renderer/file metadata and URL or relative-path substitutes", async () => {
  const file = descriptor("accepted.json");
  const published = { ...receipt("literature_survey", "succeeded", "attempt-copy", { json: file }), rendererVersion: "bound-renderer" };
  const location = { sessionId: id, stageId: "literature_survey", artifactId: artifact().id, authoritySha256: artifact().sha256,
    rendererVersion: "bound-renderer", attemptId: "attempt-copy", kind: "json", sha256: file.sha256, byteLength: file.byteLength,
    absolutePath: "E:\\frozen\\accepted.json" };
  for (const wrong of [{ sessionId: "other-session" }, { stageId: "manuscript" }, { artifactId: "foreign-artifact" },
    { authoritySha256: "b".repeat(64) }, { rendererVersion: "other-renderer" }, { attemptId: "other-attempt" }, { kind: "tex" },
    { sha256: "c".repeat(64) }, { byteLength: 0 }, { absolutePath: "http://127.0.0.1:5173/file" },
    { absolutePath: "file:///E:/frozen/accepted.json" }, { absolutePath: "../accepted.json" }, { absolutePath: "E:\\bad\npath" }]) {
    const panel = mount({ fetch: async url => response(url.endsWith("/location") ? { ...location, ...wrong } : [published]) });
    await flush(); panel.render(); panel.click("Copy Path"); await flush(); panel.render();
    assert.deepEqual(panel.copied, []); assert.match(textOf(panel.tree()), /nothing was copied/);
    assert.ok(panel.calls.every(call => call.method === "GET")); panel.unmount();
  }
});

test("a late Copy Path reply cannot update the clipboard after its artifact card unmounts", async () => {
  const pending = deferred<Response>(), file = descriptor("accepted.json");
  const panel = mount({ fetch: async url => url.endsWith("/location") ? pending.promise
    : response([receipt("literature_survey", "succeeded", "attempt-copy", { json: file })]) });
  await flush(); panel.render(); panel.click("Copy Path"); panel.unmount();
  pending.resolve(response({ sessionId: id, stageId: "literature_survey", artifactId: artifact().id, authoritySha256: artifact().sha256,
    rendererVersion: "bound-renderer", attemptId: "attempt-copy", kind: "json", sha256: file.sha256, byteLength: file.byteLength,
    absolutePath: "E:\\frozen\\accepted.json" }));
  await flush(); assert.deepEqual(panel.copied, []);
});
