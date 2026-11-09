// M6 part A: src/v4OriginalApi.ts dispatches lw-<uuid> tasks to /api/v4/lightweight (plan M6 item 4). The
// cases are generated from the source: every branch of originalWorkspaceFetch (its conditions on the path,
// the suffix and the method, read with the TypeScript parser), every member of V4WorkspaceAction, and the
// two deadline functions. Each case runs against the real lightweight service (the M5 HTTP harness) with
// the legacy endpoints answered by stubs, and must reach the lightweight route with the M5 meaning.
// With the flag off nothing is dispatched: the legacy behaviour is unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { configureWorkspaceTransport } from "../../../../src/api.js";
import { isLightweightSession, isLightweightSummary } from "../../../../src/lightweight/projection.js";
import { loadStartupConnection } from "../../../../src/startupConnection.js";
import {
  extendV4WorkspaceExecution, extendV4WorkspaceRequest, fetchV4OriginalSession, originalWorkspaceFetch, originalWorkspaceLightweightEnabled, originalWorkspaceListNotice,
  v4WorkspaceAction,
} from "../../../../src/v4OriginalApi.js";
import { LEGACY_DRAFT_READ_ONLY_HINT, LEGACY_READ_ONLY_HINT, legacyReadOnlyRefusalText } from "../../../../src/lightweight/display.js";
import { LEGACY_READ_ONLY_MESSAGE } from "../../../src/lightweight/legacy/readOnlyGuard.js";
import type { V4WorkspaceAction } from "../../../../src/v4WorkspaceProjects.js";
import { createV4LabClient } from "../../../../src/v4ControlLabClient.js";
import { deferred } from "../helpers/scriptedProvider.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (relative: string) => readFileSync(path.join(REPOSITORY, relative), "utf8");

// ---------------------------------------------------------------- branch enumeration from the source

interface Conjunct { paths?: string[]; suffixes?: string[]; methods?: string[] }
function merge(left: Conjunct, right: Conjunct): Conjunct | null {
  const out: Conjunct = { ...left };
  for (const key of ["paths", "suffixes", "methods"] as const) {
    if (!right[key]) continue;
    out[key] = out[key] ? out[key]!.filter(value => right[key]!.includes(value)) : right[key];
    if (!out[key]!.length) return null;
  }
  return out;
}
function regexPattern(source: string): string {
  return source.replace(/^\^|\$$/g, "").replace(/\(\[\^\/\]\+\)/g, ":param").replace(/\\\//g, "/");
}
/** The condition in disjunctive form over the path, suffix and method it tests; anything else is left open. */
function dnf(node: ts.Expression, scope: ts.Node, source: ts.SourceFile): Conjunct[] {
  if (ts.isParenthesizedExpression(node)) return dnf(node.expression, scope, source);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return [...dnf(node.left, scope, source), ...dnf(node.right, scope, source)];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    const out: Conjunct[] = [];
    for (const left of dnf(node.left, scope, source)) for (const right of dnf(node.right, scope, source)) { const merged = merge(left, right); if (merged) out.push(merged); }
    return out;
  }
  const key = (text: string) => text === "url.pathname" ? "paths" : text === "suffix" ? "suffixes" : text === "method" ? "methods" : null;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && ts.isStringLiteral(node.right)) {
    const which = key(node.left.getText(source));
    return which ? [{ [which]: [node.right.text] }] : [{}];
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && node.operand.getText(source) === "suffix") return [{ suffixes: [""] }];
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "includes" && node.arguments.length === 1) {
    const which = key(node.arguments[0].getText(source));
    let list: ts.Expression | undefined = node.expression.expression;
    if (ts.isIdentifier(list)) list = declarationOf(list.text, scope)?.initializer;
    if (which && list && ts.isArrayLiteralExpression(list) && list.elements.every(ts.isStringLiteral)) return [{ [which]: list.elements.map(item => (item as ts.StringLiteral).text) }];
  }
  if (ts.isIdentifier(node)) {
    const initializer = declarationOf(node.text, scope)?.initializer;
    if (initializer && ts.isCallExpression(initializer) && ts.isPropertyAccessExpression(initializer.expression) && initializer.expression.name.text === "exec"
      && ts.isRegularExpressionLiteral(initializer.expression.expression) && initializer.arguments[0]?.getText(source) === "suffix")
      return [{ suffixes: [regexPattern(initializer.expression.expression.text.replace(/^\/|\/[a-z]*$/g, ""))] }];
  }
  return [{}];
}
function declarationOf(name: string, scope: ts.Node): ts.VariableDeclaration | undefined {
  let found: ts.VariableDeclaration | undefined;
  const visit = (node: ts.Node) => { if (!found && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) found = node; if (!found) ts.forEachChild(node, visit); };
  visit(scope);
  return found;
}
const returns = (node: ts.Node): boolean => ts.isReturnStatement(node) || (!ts.isFunctionLike(node) && (ts.forEachChild(node, returns) ?? false));
interface ReturningIf { text: string; conjuncts: Conjunct[] }
/** Every if under a node whose block returns (a dispatching branch, or a guard around some), with its condition in disjunctive form. */
function returningIfs(scope: ts.Node, source: ts.SourceFile, within: (node: ts.IfStatement) => boolean = () => true): ReturningIf[] {
  const found: ReturningIf[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node) && node !== scope) return;
    if (ts.isIfStatement(node) && within(node) && returns(node.thenStatement)) found.push({ text: node.expression.getText(source), conjuncts: dnf(node.expression, scope, source) });
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(scope, visit);
  return found;
}
/** Dispatching branches (an if whose block returns) under a node: "METHOD suffix-or-path" per constrained conjunct. */
function branches(scope: ts.Node, source: ts.SourceFile, within: (node: ts.IfStatement) => boolean = () => true): { dispatch: Set<string>; passthrough: Set<string> } {
  const dispatch = new Set<string>(), passthrough = new Set<string>();
  for (const { conjuncts } of returningIfs(scope, source, within)) {
    for (const conjunct of conjuncts) {
      const places = conjunct.paths ?? conjunct.suffixes;
      if (conjunct.methods && places) for (const method of conjunct.methods) for (const place of places) dispatch.add(`${method} ${place}`);
      else if (conjunct.paths && !conjunct.methods) for (const place of conjunct.paths) passthrough.add(place);
    }
  }
  return { dispatch, passthrough };
}
/**
 * The returning ifs the reader cannot read completely: an alternative of the condition names no path or suffix,
 * or no method (a path without a method is a passthrough where pathOnly allows it). Such an if is left out of
 * the branches above, so a branch written in a form the reader does not know (suffix.startsWith, a regex
 * .test(suffix), a helper call) would drop out of the enumeration silently; the tests list every one of them.
 */
function unreadIfs(ifs: ReturningIf[], pathOnly = false): string[] {
  return ifs.filter(item => !item.conjuncts.length || item.conjuncts.some(conjunct => !(conjunct.paths ?? conjunct.suffixes) || (!conjunct.methods && !(pathOnly && conjunct.paths))))
    .map(item => item.text);
}
function functionIn(file: string, name: string): { node: ts.FunctionDeclaration; source: ts.SourceFile } {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const node = source.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(node?.body, `${file}: function ${name}`);
  return { node, source };
}

const fetchFunction = functionIn("src/v4OriginalApi.ts", "originalWorkspaceFetch");
const sessionBlock = (() => {
  let block: ts.IfStatement | undefined;
  const visit = (node: ts.Node) => { if (!block && ts.isIfStatement(node) && node.expression.getText(fetchFunction.source) === "match") block = node; ts.forEachChild(node, visit); };
  visit(fetchFunction.node.body!);
  assert.ok(block, "the /api/sessions/:id block");
  return block;
})();
const insideSession = (node: ts.IfStatement) => node.pos >= sessionBlock.thenStatement.pos && node.end <= sessionBlock.thenStatement.end;
const SESSION_BRANCHES = branches(fetchFunction.node, fetchFunction.source, insideSession).dispatch;
const COLLECTION = branches(fetchFunction.node, fetchFunction.source, node => !insideSession(node) && node !== sessionBlock);
const lightweightFetchFunction = functionIn("src/v4OriginalApi.ts", "lightweightFetch");
const LIGHTWEIGHT_BRANCHES = branches(lightweightFetchFunction.node, lightweightFetchFunction.source).dispatch;
const SESSION_IFS = returningIfs(fetchFunction.node, fetchFunction.source, insideSession);
/**
 * The returning ifs of the session block that are guards, not branches, each with why. Any other if the reader
 * cannot read fails the enumeration test: it would be missing from both sides of the comparison below.
 */
const SESSION_GUARDS: Readonly<Record<string, string>> = {
  "lightweightTask(id)": "sends every request of an lw task to lightweightFetch before any legacy branch (its branches are compared with the legacy ones)",
  workspaceProjectsEnabled: "encloses the draft-project branches, which are read one by one",
  "projects.peek(id)?.draft": "narrows a branch that is read (PATCH, and PUT /authors, of a draft)",
};
/** The same for the collection branches: guards inside a branch that is read. */
const COLLECTION_GUARDS: Readonly<Record<string, string>> = {
  "!sessions.length": "inside DELETE /api/sessions (nothing to archive)",
  lightweightEnabled: "inside DELETE /api/sessions (the lightweight batch archive)",
};
const ACTIONS: string[] = (() => {
  const source = ts.createSourceFile("v4WorkspaceProjects.ts", read("src/v4WorkspaceProjects.ts"), ts.ScriptTarget.Latest, true);
  const alias = source.statements.find((item): item is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(item) && item.name.text === "V4WorkspaceAction");
  assert.ok(alias && ts.isUnionTypeNode(alias.type));
  return alias.type.types.map(member => ((member as ts.LiteralTypeNode).literal as ts.StringLiteral).text);
})();

// ---------------------------------------------------------------- transport: lightweight to the harness, legacy to stubs

const LEGACY_ID = "v4-00000000-0000-4000-8000-0000000000aa";
const BROKEN_ID = "v4-00000000-0000-4000-8000-0000000000bb";
const legacySummary = { id: LEGACY_ID, title: "Legacy project", revision: 3, status: "ready", stageId: "data_need_check", stageProtocolId: "manual-research-v1",
  createdAt: Date.parse("2026-09-20T08:00:00.000Z"), lastObservedAt: Date.parse("2026-09-24T08:00:00.000Z"), totalRequests: 9, artifactCount: 8, terminalKind: null };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

interface Wire { method: string; url: string; body: unknown }
function install(t: TestContext, h: Harness, options: { lightweightFlow: boolean; legacyList?: "ok" | "fails"; lightweightList?: "ok" | "fails";
  beforeLightweightRead?: (url: string) => Promise<void>;
  /** Extra legacy routes of one test: a stub answer, "harness" (sent to the harness: its real legacy read-only guard answers), or null. */
  legacy?: (method: string, url: string) => Response | "harness" | null }) {
  const real = globalThis.fetch;
  const wire: Wire[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    wire.push({ method, url, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (url.startsWith(`${LW}/`)) {
      if (url === `${LW}/tasks` && method === "GET" && options.lightweightList === "fails") return json({ error: "Injected lightweight list failure." }, 500);
      if (method === "GET") await options.beforeLightweightRead?.(url);
      return real(`${h.base}${url}`, init);
    }
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {}, releaseContract: FRONTEND_RELEASE_CONTRACT,
      workspaceProjects: true, ...(options.lightweightFlow ? { lightweightFlow: true } : {}) });
    if (url === "/api/v4/sessions") return options.legacyList === "fails" ? json({ error: "Injected legacy list failure." }, 500)
      : json({ sessions: [legacySummary], issues: [{ sessionId: BROKEN_ID, message: "Session snapshot hash mismatch." }] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    const extra = options.legacy?.(method, url) ?? null;
    if (extra === "harness") return real(`${h.base}${url}`, init);
    if (extra) return extra;
    throw new Error(`Unexpected transport in the dispatch test: ${method} ${url}`);
  });
  return wire;
}
async function bootstrap(): Promise<{ sessions: Array<{ id: string; updatedAt: string }>; workspaceListNotice?: unknown; lightweightFlow?: boolean }> {
  return (await originalWorkspaceFetch("/api/bootstrap")).json();
}
const lwWire = (wire: Wire[]) => wire.filter(item => item.url.startsWith(`${LW}/`)).map(item => `${item.method} ${item.url.replace(/lw-[0-9a-f-]{36}/g, ":id").replace(/file-[0-9a-f-]{36}/g, ":fileId").replace(/call-[0-9a-f-]{36}/g, ":callId")}`);
const legacyWrites = (wire: Wire[]) => wire.filter(item => !item.url.startsWith(`${LW}/`) && item.method !== "GET");
const newTask = async (h: Harness, body: Record<string, unknown> = {}) => (await h.call("POST", `${LW}/tasks`, body)).body.task.taskId as string;
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
const recycleFixture = (root: string) => rename(root, `${root}.recycled`);
const author = { id: "author-d", name: "Dispatch Author", affiliation: "Lab", address: "", email: "", orcid: "", fund: "" };

function startupAt(t: TestContext, taskId: string) {
  const location = new URL(`http://127.0.0.1/?session=${taskId}`);
  for (const [key, value] of Object.entries({ location, window: { location } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  configureWorkspaceTransport(originalWorkspaceFetch);
  t.after(() => configureWorkspaceTransport((url, init) => globalThis.fetch(url, init)));
  return loadStartupConnection({ signal: new AbortController().signal, retryDelaysMs: [] });
}

/** One case per session branch: the request the page sends, the lightweight route it must reach, and the M5 meaning. */
const SESSION_CASES: Record<string, { request: (h: Harness, taskId: string) => Promise<{ suffix: string; init: RequestInit }>; route: string;
  check: (h: Harness, taskId: string, answer: unknown) => Promise<void> }> = {
  "GET ": { request: async () => ({ suffix: "", init: {} }), route: "GET /tasks/:id",
    check: async (_h, taskId, answer) => { assert.ok(isLightweightSession(answer)); assert.equal(answer.id, taskId); } },
  "PATCH ": { request: async () => ({ suffix: "", init: { method: "PATCH", body: JSON.stringify({ title: "Renamed by dispatch" }) } }), route: "PATCH /tasks/:id",
    check: async (h, taskId, answer) => { assert.equal((answer as { title: string }).title, "Renamed by dispatch"); assert.equal((await viewOf(h, taskId)).task.title, "Renamed by dispatch"); } },
  "PUT /authors": { request: async () => ({ suffix: "/authors", init: { method: "PUT", body: JSON.stringify({ authors: [author] }) } }), route: "PUT /tasks/:id/authors",
    check: async (h, taskId) => { const view = await viewOf(h, taskId); assert.deepEqual([view.authors.version, view.authors.authors], [2, [author]]); } },
  "DELETE ": { request: async () => ({ suffix: "", init: { method: "DELETE" } }), route: "DELETE /tasks/:id?disposition=recycle",
    check: async (h, taskId, answer) => {
      assert.deepEqual(answer, { ok: true });
      assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).status, 404);
      assert.equal(JSON.parse(readFileSync(path.join(`${h.service.tasks.root(taskId)}.recycled`, "task.json"), "utf8")).taskId, taskId);
    } },
  "POST /messages": { request: async () => ({ suffix: "/messages", init: { method: "POST", body: JSON.stringify({ content: "continue", modelId: "route-model" }) } }), route: "POST /tasks/:id/messages",
    check: async (h, taskId) => { await h.service.idle(taskId); assert.deepEqual((await viewOf(h, taskId)).engine.position.delivered, ["reference_intake"]); } },
  "POST /workflow/turn": { request: async () => ({ suffix: "/workflow/turn", init: { method: "POST", body: JSON.stringify({ content: "pause" }) } }), route: "POST /tasks/:id/messages",
    check: async (h, taskId) => { assert.deepEqual((await viewOf(h, taskId)).engine.machine, { kind: "waiting_user", reason: "user_paused" }); } },
  "POST /auto-research/resume": {
    request: async (h, taskId) => { await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" }); return { suffix: "/auto-research/resume", init: { method: "POST", body: JSON.stringify({ chairAiModelId: "route-model" }) } }; },
    route: "POST /tasks/:id/auto-research/resume",
    check: async (h, taskId) => {
      await h.service.idle(taskId);
      const view = await viewOf(h, taskId);
      assert.deepEqual([view.runConfig.auto, view.runConfig.modelId, view.engine.position.delivered, view.engine.machine.reason], [true, "route-model", ["reference_intake"], "stop_boundary"]);
    } },
  "PATCH /auto-research": { request: async () => ({ suffix: "/auto-research", init: { method: "PATCH", body: JSON.stringify({ autoResearchEnabled: false }) } }), route: "PATCH /tasks/:id/auto-research",
    check: async (h, taskId, answer) => { assert.equal((answer as { autoResearchEnabled: boolean }).autoResearchEnabled, false); assert.equal((await viewOf(h, taskId)).runConfig.auto, false); } },
  "PATCH /external-data-acquisition": { request: async () => ({ suffix: "/external-data-acquisition", init: { method: "PATCH", body: JSON.stringify({ externalDataAcquisitionEnabled: true }) } }),
    route: "PATCH /tasks/:id/external-data-acquisition", check: async (_h, _taskId, answer) => { assert.match(String((answer as { lwProjection: { notice?: string } }).lwProjection.notice), /nothing was changed/); } },
  "POST /documents": {
    request: async () => { const form = new FormData(); form.set("file", new File(["dispatch bytes"], "dispatch.txt", { type: "text/plain" })); return { suffix: "/documents", init: { method: "POST", body: form } }; },
    route: "POST /tasks/:id/files",
    check: async (h, taskId) => { const view = await viewOf(h, taskId); const file = view.files.find((item: { originalName: string }) => item.originalName === "dispatch.txt"); assert.deepEqual([file.origin, file.status], ["user_provided", "in_use"]); } },
  "DELETE /documents/:param": {
    request: async (h, taskId) => {
      const added = await h.call("POST", `${LW}/tasks/${taskId}/files`, { fileName: "gone.txt", mediaType: "text/plain", contentBase64: Buffer.from("gone").toString("base64") });
      return { suffix: `/documents/${encodeURIComponent(added.body.file.fileId)}`, init: { method: "DELETE" } };
    },
    route: "DELETE /tasks/:id/files/:fileId",
    check: async (h, taskId) => { const view = await viewOf(h, taskId); assert.equal(view.files.find((item: { originalName: string }) => item.originalName === "gone.txt").status, "unused"); } },
};

test("the reader reports a returning if it cannot read: a branch written as suffix.startsWith, a regex .test or a helper call is not silently dropped", () => {
  const source = ts.createSourceFile("synthetic.ts", [
    "function fetchLike(suffix: string, method: string, ready: boolean) {",
    "  const document = /^\\/documents\\/([^/]+)$/.exec(suffix);",
    "  if (suffix === \"/read\" && method === \"POST\") return 1;",
    "  if (document && method === \"DELETE\") return 2;",
    "  if (suffix.startsWith(\"/x\") && method === \"POST\") return 3;",
    "  if (/^\\/y$/.test(suffix) && method === \"PUT\") return 4;",
    "  if (isExport(suffix)) return 5;",
    "  if (ready) { if (suffix === \"/inner\" && method === \"GET\") return 6; }",
    "  if (suffix === \"/z\") return 7;",
    "}",
  ].join("\n"), ts.ScriptTarget.Latest, true);
  const scope = source.statements[0] as ts.FunctionDeclaration;
  const ifs = returningIfs(scope, source);
  assert.deepEqual([...branches(scope, source).dispatch].sort(), ["DELETE /documents/:param", "GET /inner", "POST /read"]);
  assert.deepEqual(unreadIfs(ifs), ["suffix.startsWith(\"/x\") && method === \"POST\"", "/^\\/y$/.test(suffix) && method === \"PUT\"", "isExport(suffix)", "ready", "suffix === \"/z\""]);
  assert.deepEqual(unreadIfs(ifs, true), ["suffix.startsWith(\"/x\") && method === \"POST\"", "/^\\/y$/.test(suffix) && method === \"PUT\"", "isExport(suffix)", "ready", "suffix === \"/z\""],
    "a suffix without a method is never a passthrough");
});

test("every returning if of originalWorkspaceFetch and lightweightFetch is read as a branch or is a named guard", () => {
  assert.deepEqual(unreadIfs(SESSION_IFS).sort(), Object.keys(SESSION_GUARDS).sort(), "session block: an if the reader cannot read is neither a branch nor a known guard");
  assert.deepEqual(unreadIfs(returningIfs(fetchFunction.node, fetchFunction.source, node => !insideSession(node) && node !== sessionBlock), true).sort(), Object.keys(COLLECTION_GUARDS).sort(),
    "collection branches: an if the reader cannot read is neither a branch, a passthrough nor a known guard");
  assert.deepEqual(unreadIfs(returningIfs(lightweightFetchFunction.node, lightweightFetchFunction.source)), [], "lightweightFetch has only branches");
  // The session block has 18 returning ifs: the 3 guards once each and 15 read branches (the legacy side repeats the
  // draft-project branches, so the branch ifs outnumber the 11 distinct branches).
  assert.equal(SESSION_IFS.length, 18, SESSION_IFS.map(item => item.text).join(" | "));
  assert.equal(SESSION_IFS.filter(item => item.text in SESSION_GUARDS).length, Object.keys(SESSION_GUARDS).length);
});

test("the branches are read from the source: every session branch of originalWorkspaceFetch has exactly one lightweight dispatch, and every case below covers one", () => {
  assert.equal(SESSION_BRANCHES.size, 11, [...SESSION_BRANCHES].join(", "));
  assert.deepEqual([...LIGHTWEIGHT_BRANCHES].sort(), [...SESSION_BRANCHES].sort(), "lightweightFetch handles exactly the legacy session branches");
  assert.deepEqual(Object.keys(SESSION_CASES).sort(), [...SESSION_BRANCHES].sort(), "one generated case per branch");
  assert.deepEqual([...COLLECTION.dispatch].sort(), ["DELETE /api/sessions", "GET /api/bootstrap", "GET /api/sessions", "POST /api/sessions"]);
  assert.deepEqual([...COLLECTION.passthrough].sort(), ["/api/models", "/api/models/fetch", "/api/models/scan-local", "/api/runtime", "/api/settings/workspace"]);
  assert.deepEqual(ACTIONS.sort(), ["auto", "external-data", "model", "pause", "resume", "stop", "turn"]);
});

test("flag on: every session branch of originalWorkspaceFetch reaches its lightweight route with the M5 meaning, and no legacy write is sent", async t => {
  const h = await startHarness(t, { recycleDirectory: recycleFixture });
  const wire = install(t, h, { lightweightFlow: true });
  await bootstrap();
  assert.equal(originalWorkspaceLightweightEnabled(), true);
  for (const branch of [...SESSION_BRANCHES].sort()) {
    const spec = SESSION_CASES[branch];
    const taskId = await newTask(h);
    const { suffix, init } = await spec.request(h, taskId);
    wire.length = 0;
    const answer = await (await originalWorkspaceFetch(`/api/sessions/${taskId}${suffix}`, init)).json();
    const routes = lwWire(wire).map(item => item.replace(LW, ""));
    assert.equal(routes[0], spec.route, `${branch}: ${routes.join(", ")}`);
    assert.ok(routes.slice(1).every(item => item.startsWith("GET ")), `${branch}: only reads follow the write (${routes.join(", ")})`);
    assert.deepEqual(legacyWrites(wire), [], `${branch}: no legacy request`);
    await spec.check(h, taskId, answer);
  }
});

test("flag on: collection branches create, list (merged, sorted, legacy issues isolated) and recycle through the lightweight routes", async t => {
  const h = await startHarness(t, { recycleDirectory: recycleFixture });
  const wire = install(t, h, { lightweightFlow: true });
  const first = await newTask(h);
  const boot = await bootstrap();
  assert.equal(boot.lightweightFlow, true);
  assert.deepEqual(boot.sessions.map(item => item.id), [first, LEGACY_ID], "sorted by updatedAt: the new task, then the legacy project");
  assert.ok(isLightweightSummary(boot.sessions[0]));
  assert.deepEqual((boot.workspaceListNotice as { details: unknown[] }).details, [{ flow: "legacy", id: BROKEN_ID, message: "Session snapshot hash mismatch." }]);
  assert.match(originalWorkspaceListNotice()!.message, /^1 project could not be listed \(workspace integrity check\)\. All other projects are shown\.$/);
  wire.length = 0;
  const created = await (await originalWorkspaceFetch("/api/sessions", { method: "POST", body: JSON.stringify({ title: "Created by dispatch", chairAiModelId: "route-model" }) })).json();
  assert.equal(lwWire(wire)[0], `POST ${LW}/tasks`);
  assert.ok(isLightweightSession(created));
  assert.deepEqual([created.title, created.lwProjection.runConfig.modelId, created.lwProjection.stateLabel], ["Created by dispatch", null, "Waiting for you · not started"],
    "the ChairAI selection is applied with Continue or Auto, not at creation");
  assert.equal(h.fetch.count, 0);
  wire.length = 0;
  const listed = await (await originalWorkspaceFetch("/api/sessions")).json() as Array<{ id: string }>;
  assert.ok(lwWire(wire).includes(`GET ${LW}/tasks`));
  assert.deepEqual(new Set(listed.map(item => item.id)), new Set([first, created.id, LEGACY_ID]));
  wire.length = 0;
  const deleted = await (await originalWorkspaceFetch("/api/sessions", { method: "DELETE" })).json();
  const recycleCall = wire.find(item => item.method === "DELETE" && item.url === `${LW}/tasks?disposition=recycle`)!;
  assert.deepEqual(new Set((recycleCall.body as { taskIds: string[] }).taskIds), new Set([first, created.id, LEGACY_ID]));
  assert.deepEqual(new Set(deleted.recycled), new Set([first, created.id]));
  assert.deepEqual([deleted.deleted, deleted.archivedLegacy, deleted.kept.map((item: { id: string }) => item.id)], [2, [], [LEGACY_ID]]);
  assert.match(deleted.kept[0].reason, /no task/);
  assert.deepEqual(legacyWrites(wire), [], "no legacy archive request was sent by the page");
});

test("flag on: one flow's list failure is an inline notice while the other flow is listed; both failing is an error", async t => {
  const h = await startHarness(t);
  const taskId = await newTask(h);
  install(t, h, { lightweightFlow: true, legacyList: "fails" });
  const boot = await bootstrap();
  assert.deepEqual(boot.sessions.map(item => item.id), [taskId]);
  assert.match(originalWorkspaceListNotice()!.message, /^The v4 project list could not be read: .*Injected legacy list failure.*\. All other projects are shown\.$/);
  t.mock.restoreAll();
  install(t, h, { lightweightFlow: true, lightweightList: "fails" });
  const other = await bootstrap();
  assert.deepEqual(other.sessions.map(item => item.id), [LEGACY_ID]);
  assert.equal(originalWorkspaceListNotice()!.details.filter(item => item.flow === "lightweight").length, 1);
  t.mock.restoreAll();
  install(t, h, { lightweightFlow: true, legacyList: "fails", lightweightList: "fails" });
  await assert.rejects(bootstrap(), /Neither project list could be read/);
});

test("explicit lightweight startup loads the verified project before listing legacy history", async t => {
  const h = await startHarness(t);
  const taskId = await newTask(h);
  const wire = install(t, h, { lightweightFlow: true, legacyList: "fails" });
  const loaded = await startupAt(t, taskId);
  assert.equal(loaded.bootstrap.projectListDeferred, true);
  assert.deepEqual(loaded.bootstrap.sessions.map(item => item.id), [taskId]);
  assert.equal(loaded.session?.id, taskId);
  assert.ok(isLightweightSession(loaded.session));
  assert.deepEqual(wire.map(item => item.url), ["/api/v4/workspace/config", `${LW}/tasks`, `${LW}/tasks/${taskId}`, `${LW}/tasks/${taskId}/events?eventsFrom=0&activityFrom=0`]);
  assert.ok(wire.every(item => item.method === "GET"));
  const fullList = await (await originalWorkspaceFetch("/api/sessions")).json();
  assert.deepEqual(fullList.map((item: { id: string }) => item.id), [taskId]);
  assert.match(originalWorkspaceListNotice()!.message, /Injected legacy list failure/);
});

test("explicit lightweight startup never opens an archived idle project or falls back to another task", async t => {
  const h = await startHarness(t);
  const archivedId = await newTask(h);
  await newTask(h);
  assert.equal((await h.call("PATCH", `${LW}/tasks/${archivedId}`, { archived: true })).status, 200);
  const wire = install(t, h, { lightweightFlow: true });
  await assert.rejects(startupAt(t, archivedId), /unavailable or archived.*No different project was selected/);
  assert.deepEqual(wire.map(item => `${item.method} ${item.url}`), ["GET /api/v4/workspace/config", `GET ${LW}/tasks`]);
});

test("explicit lightweight startup checks visibility again in the selected task view", async t => {
  const h = await startHarness(t);
  const taskId = await newTask(h);
  const wire = install(t, h, { lightweightFlow: true, beforeLightweightRead: async url => {
    if (url === `${LW}/tasks/${taskId}`) assert.equal((await h.call("PATCH", url, { archived: true })).status, 200);
  } });
  await assert.rejects(startupAt(t, taskId), /unavailable or archived.*No different project was selected/);
  assert.deepEqual(wire.slice(0, 3).map(item => item.url), ["/api/v4/workspace/config", `${LW}/tasks`, `${LW}/tasks/${taskId}`]);
  assert.ok(wire.every(item => item.method === "GET"));
});

test("explicit lightweight startup does not substitute another task for a missing exact ID", async t => {
  const h = await startHarness(t);
  const other = await newTask(h);
  const missing = "lw-00000000-0000-4000-8000-0000000000ff";
  assert.notEqual(other, missing);
  const wire = install(t, h, { lightweightFlow: true });
  await assert.rejects(startupAt(t, missing), /unavailable or archived.*No different project was selected/);
  assert.deepEqual(wire.map(item => `${item.method} ${item.url}`), ["GET /api/v4/workspace/config", `GET ${LW}/tasks`]);
});

test("explicit lightweight startup reports a failed visibility list without selecting another project", async t => {
  const h = await startHarness(t);
  const taskId = await newTask(h);
  const wire = install(t, h, { lightweightFlow: true, lightweightList: "fails" });
  await assert.rejects(startupAt(t, taskId), /lightweight task list could not be read.*No different project was selected/);
  assert.deepEqual(wire.map(item => `${item.method} ${item.url}`), ["GET /api/v4/workspace/config", `GET ${LW}/tasks`]);
});

test("a verified create receipt keeps the new summary visible when the lightweight list read fails", async t => {
  const h = await startHarness(t);
  const wire = install(t, h, { lightweightFlow: true, lightweightList: "fails" });
  await bootstrap();
  const created = await (await originalWorkspaceFetch("/api/sessions", { method: "POST", body: JSON.stringify({ title: "New confirmed project" }) })).json();
  assert.ok(isLightweightSession(created));
  const fullList = await (await originalWorkspaceFetch("/api/sessions")).json();
  const summary = fullList.find((item: { id: string }) => item.id === created.id);
  assert.ok(isLightweightSummary(summary));
  assert.equal(summary.title, "New confirmed project");
  assert.equal("lwProjection" in summary, false);
  assert.equal(wire.filter(item => item.method === "POST" && item.url === `${LW}/tasks`).length, 1);
});

test("flag on: every V4WorkspaceAction and both deadline functions dispatch a lightweight task to its routes", async t => {
  const release = deferred<void>();
  t.after(() => release.resolve()); // registered before the harness: a failed assertion never leaves the call waiting at teardown
  const h = await startHarness(t);
  const wire = install(t, h, { lightweightFlow: true });
  await bootstrap();
  const cases: Record<string, { fields: { content?: string; modelId?: string; enabled?: boolean }; route: string }> = {
    turn: { fields: { content: "/search arxiv holographic QCD" }, route: "POST /tasks/:id/tools" },
    pause: { fields: {}, route: "POST /tasks/:id/pause" },
    stop: { fields: {}, route: "POST /tasks/:id/stop" },
    resume: { fields: {}, route: "POST /tasks/:id/resume" },
    auto: { fields: { enabled: false, modelId: "route-model" }, route: "POST /tasks/:id/auto" },
    "external-data": { fields: { enabled: true }, route: "PATCH /tasks/:id/external-data-acquisition" },
    model: { fields: { modelId: "route-model" }, route: "PUT /tasks/:id/run-config" },
  };
  assert.deepEqual(Object.keys(cases).sort(), [...ACTIONS].sort(), "one case per V4WorkspaceAction member");
  for (const action of ACTIONS) {
    const taskId = await newTask(h);
    wire.length = 0;
    const answer = await v4WorkspaceAction(taskId, action as V4WorkspaceAction, cases[action].fields);
    assert.ok(isLightweightSession(answer), action);
    assert.equal(lwWire(wire)[0].replace(LW, ""), cases[action].route, action);
    assert.deepEqual(legacyWrites(wire), [], action);
    const view = await viewOf(h, taskId);
    if (action === "turn") assert.deepEqual(view.userTools.map((item: { tool: string; params: unknown }) => [item.tool, item.params]),
      [["search", { provider: "arxiv", query: "holographic QCD" }]], "a user search is recorded as a user tool request");
    if (action === "model") assert.equal(view.runConfig.modelId, "route-model");
    if (action === "pause") assert.equal(view.engine.machine.reason, "user_paused");
  }
  assert.equal(h.fetch.count, 0, "none of these sent a model call");
  // A plain turn is a chat turn.
  const turnTask = await newTask(h);
  wire.length = 0;
  await v4WorkspaceAction(turnTask, "turn", { content: "continue", modelId: "route-model" });
  assert.equal(lwWire(wire)[0].replace(LW, ""), "POST /tasks/:id/messages");
  await h.service.idle(turnTask);
  // The composer sends "continue" as the action "resume" with its text (App.tsx:3791): it must reach the
  // lightweight advance with the ChairAI model (FP-M01), not the resume, and record no user resume.
  const composerTask = await newTask(h);
  wire.length = 0;
  await v4WorkspaceAction(composerTask, "resume", { content: "continue", modelId: "route-model" });
  assert.equal(lwWire(wire)[0].replace(LW, ""), "POST /tasks/:id/messages");
  assert.deepEqual(wire[0].body, { content: "continue", modelId: "route-model" });
  await h.service.idle(composerTask);
  const composed = await viewOf(h, composerTask);
  assert.deepEqual([composed.engine.position.delivered, composed.runConfig.modelId], [["reference_intake"], "route-model"]);
  assert.ok(!(await h.call("GET", `${LW}/tasks/${composerTask}/events`)).body.events.some((event: { control?: string }) => event.control === "resume"));
  const resumeTask = await newTask(h);
  await h.call("POST", `${LW}/tasks/${resumeTask}/pause`);
  wire.length = 0;
  await v4WorkspaceAction(resumeTask, "resume", { content: "resume" });
  assert.equal(lwWire(wire)[0].replace(LW, ""), "POST /tasks/:id/messages");
  assert.ok((await h.call("GET", `${LW}/tasks/${resumeTask}/events`)).body.events.some((event: { control?: string }) => event.control === "resume"), "resume resumes");
  await h.service.idle(resumeTask);
  // Deadline functions: +30m on the call in flight; a program run's extension goes to executions/:execId/extend (M11a; refused here: none runs).
  h.fetch.script = () => ({ content: "Late delivery.\n", wait: release.promise });
  const flying = await newTask(h);
  await h.call("POST", `${LW}/tasks/${flying}/advance`, { modelId: "route-model" });
  for (let waited = 0; !(await viewOf(h, flying)).openCall?.timer?.running; waited += 10) {
    assert.ok(waited < 5000, "the call is in flight");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const callId = (await viewOf(h, flying)).openCall.callId as string;
  wire.length = 0;
  const extended = await extendV4WorkspaceRequest(flying, callId, 1800);
  assert.deepEqual(lwWire(wire)[0], `POST ${LW}/tasks/:id/extend`);
  assert.deepEqual(wire[0].body, { callId, additionalSeconds: 1800 });
  assert.ok(isLightweightSession(extended));
  assert.equal(extended.lwProjection.openCall!.timer!.extensions.length, 1);
  wire.length = 0;
  await assert.rejects(extendV4WorkspaceExecution(flying, "run-1", 1800), /parameters cannot be used/);
  assert.deepEqual(lwWire(wire), [`POST ${LW}/tasks/:id/executions/run-1/extend`], "the extension of a program run goes to its route, and it is refused: no program runs");
  release.resolve();
  await h.service.idle(flying);
});

test("flag off: nothing is dispatched; a legacy integrity issue fails the list as before and an lw id is refused like any invalid id", async t => {
  const h = await startHarness(t);
  const taskId = await newTask(h);
  const wire = install(t, h, { lightweightFlow: false });
  await assert.rejects(bootstrap(), /^Error: Workspace integrity check: v4-00000000-0000-4000-8000-0000000000bb: Session snapshot hash mismatch\.$/);
  assert.equal(originalWorkspaceLightweightEnabled(), false);
  await assert.rejects(originalWorkspaceFetch(`/api/sessions/${taskId}`), /A valid v4 session ID is required/);
  await assert.rejects(v4WorkspaceAction(taskId, "pause"));
  assert.deepEqual(lwWire(wire), [], "no lightweight route was called");
  assert.equal(originalWorkspaceListNotice(), null);
});

test("flag on: a legacy write refused by the read-only guard (409) shows this build's English hint only, not the JSON answer and not the guard's Chinese text (M6 review, batch 4 and second pass)", async t => {
  const h = await startHarness(t);
  const DRAFT_ID = "v4-00000000-0000-4000-8000-0000000000dd";
  const runtime = { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true, selectedModelId: null, error: null, automatic: null };
  const wire = install(t, h, { lightweightFlow: true, legacy: (method, url) => {
    if (method === "GET" && url === `/api/v4/workspace/projects/${DRAFT_ID}`) return json({ session: null, runtime, draft: { id: DRAFT_ID, revision: 1, createdAt: 0, updatedAt: 0,
      title: "Legacy draft", authors: [], archived: false, sourceFiles: [], messages: [] } });
    // A legacy session's envelope: enough for the page to hold its revision (its full display is not needed here).
    if (method === "GET" && url === `/api/v4/workspace/projects/${LEGACY_ID}`) return json({ draft: null, runtime, session: { id: LEGACY_ID, revision: 3 } });
    if (method === "GET" && url === `/api/v4/workspace/metadata/${LEGACY_ID}`) return json({ revision: 0, item: { sessionId: LEGACY_ID } });
    return method !== "GET" && url.startsWith("/api/v4/workspace/projects/") ? "harness" : null;
  } });
  await bootstrap();
  const refused = async (run: () => Promise<unknown>) => {
    const failure = await run().then(() => null, (error: unknown) => error as { status?: number; message: string });
    assert.ok(failure, "the write is refused");
    return failure;
  };
  // A typed command on a legacy task (the composer: v4WorkspaceAction, POST /workspace/projects/:id/action).
  await fetchV4OriginalSession(LEGACY_ID).catch(() => undefined); // holds the envelope; the synthetic session is not displayable
  const command = await refused(() => v4WorkspaceAction(LEGACY_ID, "resume", { content: "continue" }));
  assert.equal(command.status, 409);
  assert.equal(command.message, LEGACY_READ_ONLY_HINT);
  assert.doesNotMatch(command.message, /[{}"]|legacy_task_read_only|checkId/, "no JSON in the banner text");
  // Interface adaptation section 3: interface text is English; the guard's text (the plan's Chinese sentence, which
  // also offers a linked run this build does not have) stays in the answer only.
  assert.doesNotMatch(command.message, /\p{Script=Han}/u, "no Chinese text in the banner");
  assert.ok(!command.message.includes(LEGACY_READ_ONLY_MESSAGE));
  assert.match(command.message, /use Linked Run/, "the M14 linked-run entry is named without promising an in-place restart");
  assert.match(command.message, /historical task stays unchanged/);
  // A legacy draft rename (PATCH /workspace/projects/:id, a draft route of the guard): the draft hint.
  const draft = await refused(() => originalWorkspaceFetch(`/api/sessions/${DRAFT_ID}`, { method: "PATCH", body: JSON.stringify({ title: "Renamed draft" }) }));
  assert.equal(draft.status, 409);
  assert.equal(draft.message, LEGACY_DRAFT_READ_ONLY_HINT);
  assert.doesNotMatch(draft.message, /\p{Script=Han}|linked run/u, "English, and no linked run is offered for a draft");
  // Both went to the real guard, which answered with its JSON (the text above is taken from it).
  const writes = legacyWrites(wire).map(item => `${item.method} ${item.url}`);
  assert.deepEqual(writes, [`POST /api/v4/workspace/projects/${LEGACY_ID}/action`, `PATCH /api/v4/workspace/projects/${DRAFT_ID}`]);
  const answer = await h.call("POST", `/api/v4/workspace/projects/${LEGACY_ID}/action`, { action: "turn", content: "continue", expectedRevision: 3 });
  assert.equal(answer.status, 409);
  // The answer itself is unchanged: the plan's text (M5 item 6(a)), the code and the rejection record.
  assert.deepEqual([answer.body.error, answer.body.code, answer.body.rejection?.checkId], [LEGACY_READ_ONLY_MESSAGE, "legacy_task_read_only", "legacy-task-read-only"]);
  assert.equal(legacyReadOnlyRefusalText(409, JSON.stringify(answer.body), false), LEGACY_READ_ONLY_HINT);
  // The legacy lab client (the diagnostics entry, V4OriginalTools and the manual research panel) shows the same hint.
  const lab = createV4LabClient(async () => new Response(JSON.stringify(answer.body), { status: 409, headers: { "Content-Type": "application/json" } }));
  await assert.rejects(lab.command(LEGACY_ID, "pause", "request-1"), (error: Error) => error.message === LEGACY_READ_ONLY_HINT);
  const other = createV4LabClient(async () => new Response(JSON.stringify({ error: "Revision conflict.", code: "revision_conflict" }), { status: 409 }));
  await assert.rejects(other.command(LEGACY_ID, "pause", "request-2"), (error: Error) => error.message === "Revision conflict.", "any other refusal is shown as before");
  // Any other answer is shown as before (the whole text).
  assert.equal(legacyReadOnlyRefusalText(409, JSON.stringify({ error: "Revision conflict.", code: "revision_conflict" }), false), null);
  assert.equal(legacyReadOnlyRefusalText(500, JSON.stringify(answer.body), false), null);
  assert.equal(legacyReadOnlyRefusalText(409, "not JSON", false), null);
});
