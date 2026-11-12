// M6 review (batch 2): the browser harness (tools/tests/lightweight/browser/harness.ts) rebuilds the app of
// server/src/index.ts by hand, and its flag-off comparison with the M1 receipt is only worth as much as that
// copy. index.ts itself is pinned by flagOff.test.ts; this test pins the copy to it, statically (neither file
// is run): the middleware and routers from the origin gate to the configuration route, in order, statement by
// statement, with the only differences named and explained, and the routes the harness says it answers "as
// server/src/index.ts answers them" exist in index.ts with the same method and path.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const INDEX = path.join(REPOSITORY, "server/src/index.ts");
const HARNESS = path.join(REPOSITORY, "tools/tests/lightweight/browser/harness.ts");

/**
 * index.ts statements (start, whitespace collapsed) and the harness statement standing for each; null: left out
 * of the harness, for the reason given. A change on either side fails until this table is updated with it.
 */
const ORDER: ReadonlyArray<{ index: string; harness: string | null; why?: string }> = [
  { index: "app.use(cors({", harness: null, why: "origin gate: it allows only the fixed local frontend port, the harness listens on an ephemeral 127.0.0.1 port" },
  { index: "app.use((request, response, next) => { if (!isAllowedLocalBrowserOrigin(request.headers.origin)) {", harness: null, why: "origin gate (the 403 answer), as above" },
  { index: "app.use(\"/api\", enforceV4RuntimeApiSurface);", harness: "app.use(\"/api\", runtimeBoundary.enforceV4RuntimeApiSurface);" },
  { index: "app.use(\"/api\", createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint));",
    harness: "app.use(\"/api\", (request: Any, response: Any, next: Any) => (writeMismatch ? otherGuard : realGuard)(request, response, next));",
    why: "the same guard (createReleaseWriteGuard of the real fingerprint), switchable to another release for FP-E02" },
  { index: "mountLegacyGuard(app, lightweight);", harness: "mount.mountLegacyGuard(app, flow);" },
  { index: "app.use(\"/api/v4\", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));", harness: "app.use(\"/api/v4\", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));" },
  { index: "app.use(express.json({ limit: \"3mb\" }));", harness: "app.use(express.json({ limit: \"3mb\" }));" },
  { index: "mountLightweight(app, lightweight);", harness: "mount.mountLightweight(app, flow);" },
  { index: "mountLightweightLegacyHistory(app, lightweight, lightweightLegacyReader, { project: id => v4OriginalWorkspace.read(id), session: id => v4Controller.read(id), list: () => v4Controller.list() });",
    harness: "legacyReads.mountLightweightLegacyHistory(app, flow, lightweightLegacyReader, { project: (id: string) => runtime.read(id), session: (id: string) => controller.read(id), list: () => controller.list() });" },
  { index: "mountLightweightLegacyExports(app, lightweight, lightweightLegacyReader, {",
    harness: "legacyExports.mountLightweightLegacyExports(app, flow, lightweightLegacyReader, {",
    why: "the same pinned read-only export mount; projectors use the harness's original presentation/view modules, with compilation refused" },
  { index: "app.use(\"/api/v4/workspace/projects\", createOriginalWorkspaceRouter(v4OriginalWorkspace, { execution: v4Execution }));",
    harness: "app.use(\"/api/v4/workspace/projects\", originalRoutes.createOriginalWorkspaceRouter(runtime));", why: "no legacy execution service: no program runs in the harness" },
  { index: "app.use(\"/api/v4\", createV4Router(v4Controller, {", harness: "app.use(\"/api/v4\", v4Routes.createV4Router(controller, {" },
];
const CONFIG_ROUTE = "app.get(\"/api/v4/workspace/config\"";

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** index.ts: the top-level statements from the cors use up to (not including) the configuration route. */
function indexSegment(text: string): string[] {
  const source = parse(INDEX, text);
  const statements = source.statements.map(statement => collapse(statement.getText(source)));
  const start = statements.findIndex(statement => statement.startsWith("app.use(cors("));
  const end = statements.findIndex(statement => statement.startsWith(CONFIG_ROUTE));
  assert.ok(start >= 0 && end > start, "index.ts: the cors use comes before the configuration route");
  return statements.slice(start, end);
}

/** harness.ts: the statements of buildApp after `const app = express();`, split at the configuration route. */
function harnessApp(text: string): { before: string[]; after: string[] } {
  const source = parse(HARNESS, text);
  let body: ts.Block | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "buildApp" && node.body) body = node.body;
    else ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(body, "harness.ts has a buildApp function");
  const statements = body.statements.map(statement => collapse(statement.getText(source)));
  assert.equal(statements[0], "const app = express();");
  const config = statements.findIndex(statement => statement.startsWith(CONFIG_ROUTE));
  assert.ok(config > 0, "buildApp answers the configuration route");
  return { before: statements.slice(1, config), after: statements.slice(config) };
}

/** Differences between the two apps against ORDER (empty: the harness repeats index.ts in order). */
function orderProblems(indexText: string, harnessText: string): string[] {
  const problems: string[] = [];
  const index = indexSegment(indexText), harness = harnessApp(harnessText).before;
  if (index.length !== ORDER.length) problems.push(`index.ts has ${index.length} statements from the cors use to the configuration route, the table ${ORDER.length}`);
  ORDER.forEach((entry, position) => { if (!index[position]?.startsWith(entry.index)) problems.push(`index.ts statement ${position + 1}: expected "${entry.index}", found "${index[position]?.slice(0, 120)}"`); });
  const expected = ORDER.filter(entry => entry.harness !== null);
  if (harness.length !== expected.length) problems.push(`buildApp has ${harness.length} statements before the configuration route, the table ${expected.length}`);
  expected.forEach((entry, position) => { if (!harness[position]?.startsWith(entry.harness!)) problems.push(`buildApp statement ${position + 1}: expected "${entry.harness}", found "${harness[position]?.slice(0, 120)}"`); });
  return problems;
}

test("the browser harness app repeats server/src/index.ts's middleware and routers in order, with only the named differences", async () => {
  const [indexText, harnessText] = await Promise.all([fs.readFile(INDEX, "utf8"), fs.readFile(HARNESS, "utf8")]);
  assert.deepEqual(orderProblems(indexText, harnessText), []);
  for (const entry of ORDER.filter(item => item.harness === null)) assert.ok(entry.why, `a statement left out of the harness says why: ${entry.index}`);
});

test("the routes the harness answers after the configuration route exist in index.ts with the same method and path", async () => {
  const [indexText, harnessText] = await Promise.all([fs.readFile(INDEX, "utf8"), fs.readFile(HARNESS, "utf8")]);
  const index = parse(INDEX, indexText).statements.map(statement => collapse(statement.getText()));
  const routes = harnessApp(harnessText).after.map(statement => /^app\.(get|post|put|patch|delete)\("([^"]+)"/.exec(statement)).filter(match => match !== null).map(match => `${match![1]} ${match![2]}`);
  assert.deepEqual(routes, ["get /api/v4/workspace/config", "get /api/runtime", "get /api/models", "post /api/models", "post /api/models/fetch", "post /api/models/scan-local", "post /api/settings/workspace"]);
  for (const route of routes) {
    const [method, pathname] = route.split(" ");
    assert.ok(index.some(statement => statement.startsWith(`app.${method}("${pathname}"`)), `index.ts answers ${route}`);
  }
});

test("self-check: moving, dropping or adding a statement on either side is reported", async () => {
  const [indexText, harnessText] = await Promise.all([fs.readFile(INDEX, "utf8"), fs.readFile(HARNESS, "utf8")]);
  const json = "    app.use(\"/api/v4\", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));\n";
  const legacyGuard = "    mount.mountLegacyGuard(app, flow);\n";
  assert.ok(harnessText.includes(json) && harnessText.includes(legacyGuard), "the lines the self-check moves are in harness.ts");
  // The JSON parser moved before the legacy read-only guard (the guard would then see parsed bodies).
  const swapped = harnessText.replace(legacyGuard, "\u0000").replace(json, legacyGuard).replace("\u0000", json);
  assert.notEqual(swapped, harnessText);
  assert.ok(orderProblems(indexText, swapped).some(problem => problem.startsWith("buildApp statement")), "a reordering in the harness");
  assert.ok(orderProblems(indexText, harnessText.replace(legacyGuard, "")).length > 0, "a statement dropped from the harness");
  assert.ok(orderProblems(indexText, harnessText.replace(json, `${json}    app.use((_request: Any, _response: Any, next: Any) => next());\n`)).length > 0, "a statement added to the harness");
  assert.ok(orderProblems(indexText.replace("app.use(express.json({ limit: \"3mb\" }));", "app.use(express.json({ limit: \"3mb\" }));\napp.use(express.urlencoded());"), harnessText).length > 0, "a statement added to index.ts");
  const history = "    legacyReads.mountLightweightLegacyHistory(app, flow, lightweightLegacyReader, { project: (id: string) => runtime.read(id), session: (id: string) => controller.read(id), list: () => controller.list() });\n";
  assert.ok(harnessText.includes(history), "the real historical mount is present, not a null placeholder");
  assert.ok(orderProblems(indexText, harnessText.replace(history, "")).length > 0, "dropping the historical mount is reported");
  assert.ok(orderProblems(indexText, harnessText.replace(history, history.replace("lightweightLegacyReader,", "null,"))).length > 0, "a null reader placeholder is reported");
  assert.ok(orderProblems(indexText, harnessText.replace(history, history.replace(", list: () => controller.list()", ""))).length > 0, "omitting the normal-session list callback is reported");
  const exports = `    legacyExports.mountLightweightLegacyExports(app, flow, lightweightLegacyReader, {
      presentation: ({ rootPath, readSession }: Any) => new presentationModule.V4PresentationService({ rootPath, readSession,
        compiler: async () => { throw new Error("Historical browser export never compiles"); } }),
      finalDelivery: (session: Any) => workspaceViews.projectFinalDelivery(session),
    });\n`;
  assert.ok(harnessText.includes(exports), "the exact historical export callbacks are present and compilation is refused");
  assert.ok(orderProblems(indexText, harnessText.replace(exports, "")).length > 0, "dropping the exports mount is reported");
  assert.ok(orderProblems(indexText, harnessText.replace(exports, exports.replace("lightweightLegacyReader,", "null,"))).length > 0, "a null export-reader placeholder is reported");
  const exportsFirst = harnessText.replace(history, "").replace(exports, `${exports}${history}`);
  assert.notEqual(exportsFirst, harnessText);
  assert.ok(orderProblems(indexText, exportsFirst).some(problem => problem.startsWith("buildApp statement")), "moving exports before the historical read fallback is reported");
});

test("M14 browser historical reader uses its temporary primary root and explicit external copies only, guarded by the flow", async () => {
  const harnessText = await fs.readFile(HARNESS, "utf8");
  assert.match(harnessText, /const v4Root = path\.join\(appData, "v4"\);/);
  assert.match(harnessText, /legacyRoots\?: Array<\{ key: string; path: string; snapshotSha256\?: string \}>;/);
  assert.match(harnessText, /async function createLegacyReader\(\): Promise<Any> \{\s+if \(!flow\) return null;[\s\S]*?return new legacyReaderModule\.LegacyTaskReader\(legacyReads\.legacyRootsFromEnvironment\(v4Root,\s+options\.legacyRoots === undefined \? undefined : JSON\.stringify\(historicalRoots\)\)\);\s+\}/);
  assert.match(harnessText, /const source = path\.resolve\(external\.path\), target = path\.join\(root, "historical-read-only-copies", String\(index\)\);\s+await plainTree\(source\);\s+await fs\.cp\(source, target, \{ recursive: true, dereference: false, errorOnExist: true, force: false \}\);\s+historicalRoots\.push\(\{ \.\.\.external, path: target \}\);/);
  assert.doesNotMatch(harnessText, /process\.env\.AP_LW_LEGACY_ROOTS/, "production registry inputs never leak into the browser copy");
  assert.match(harnessText, /let lightweightLegacyReader: Any = null;/);
  assert.match(harnessText, /if \(options\.flag\) \{\s+flow = createFlow\(\); lightweightLegacyReader = await createLegacyReader\(\);\s+await legacyReads\.prepareLightweightLegacyIndex\(flow, lightweightLegacyReader\);\s+await flow\.service\.start\(\); currentApp = buildApp\(\);\s+\}/);
  assert.match(harnessText, /async restartBackend\(\) \{[\s\S]*?if \(!flow\) throw new Error\([^\n]+\);[\s\S]*?flow = createFlow\(\);\s+lightweightLegacyReader = await createLegacyReader\(\);\s+await legacyReads\.prepareLightweightLegacyIndex\(flow, lightweightLegacyReader\);\s+await flow\.service\.start\(\);/);
  assert.match(harnessText, /async setFlag\(flag: boolean\) \{\s+if \(flow\) \{[^\n]+flow = null; lightweightLegacyReader = null; \}\s+if \(flag\) \{\s+flow = createFlow\(\); lightweightLegacyReader = await createLegacyReader\(\);\s+await legacyReads\.prepareLightweightLegacyIndex\(flow, lightweightLegacyReader\);\s+await flow\.service\.start\(\);\s+\}/);
});
