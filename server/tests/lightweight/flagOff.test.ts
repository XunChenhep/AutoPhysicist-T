// M5: with AP_LIGHTWEIGHT_FLOW unset the backend is the one of M4 (implementation plan 1.3; FP-E05), and
// with it set the lightweight wiring sits where the plan puts it. server/src/index.ts starts a server
// when imported, so the proof is static, on the real file:
// 1. Text: every M5 change in index.ts is inside a "lightweight-flow" marker block or is one of three
//    declared substitutions; removing the blocks and undoing the substitutions gives the M4 file byte for
//    byte (pinned sha256), and each block and substitution is inert when the flag is off (lightweight is
//    null, the substituted names equal the M4 objects, the config spread adds nothing).
// 2. Order: in index.ts the legacy read-only guard comes right after the write-release guard and before
//    the JSON parsers; the lightweight routes come right after the JSON parsers and before the legacy
//    routers; the service starts in initialize and is disposed in the shutdown. In mount.ts the body
//    error answers come before the lightweight router.
// 3. No side effect on import: index.ts imports mount.js even with the flag off, so every module of
//    server/src/lightweight (mount.js imports them transitively) only imports and declares at its top
//    level; a top-level initializer calls nothing but a known pure builder. The runtime import graph of
//    the marker blocks adds no module outside server/src/lightweight to what the M4 backend loads, except
//    listed generated data checked by the same rule, and the marker-block imports come after every M4
//    import, so the M4 modules are evaluated in their M4 order.
// 4. Behaviour: all four mount helpers add nothing with no flow; M14's history/export helpers also need a reader.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import ts from "typescript";
import { createLightweightAuthorDefaults } from "../../src/lightweight/authorDefaults.js";
import { mountLegacyGuard, mountLightweight } from "../../src/lightweight/mount.js";
import { mountLightweightLegacyHistory } from "../../src/lightweightLegacyReads.js";
import { mountLightweightLegacyExports, type LegacyExportProjectors } from "../../src/lightweightLegacyExports.js";
import type { LegacyTaskReader } from "../../src/lightweight/legacy/taskReader.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
/** sha256 of server/src/index.ts at 87a4558 (M4), line endings normalized to LF. */
const M4_INDEX_LF_SHA256 = "747d03abcd7c11bd3ca9c3a9ab78ee32dd6f83b94a4d0571f9e02f1381990474";
/** The only changed M4 lines outside the marker blocks: [text now, text in M4]. */
const SUBSTITUTIONS: readonly (readonly [string, string])[] = [
  ["presentation: v4RouterPresentation,", "presentation: v4Presentation,"],
  ["workspaceMetadataStore: v4RouterMetadata,", "workspaceMetadataStore: v4WorkspaceMetadata,"],
  ["releaseContract: BACKEND_RELEASE_CONTRACT, ...lightweightConfig });", "releaseContract: BACKEND_RELEASE_CONTRACT });"],
];
const BEGIN = "// lightweight-flow:begin", END = "// lightweight-flow:end";
/** Exact callback-only construction; the inertness test proves it touches no storage. */
const AUTHOR_DEFAULTS_DECLARATION = "const lightweightAuthorDefaults = createLightweightAuthorDefaults(storage);";
/** Exact declared mount, including inert callbacks: no broad allowance for another call or compiler. */
const LEGACY_EXPORT_MOUNT = `mountLightweightLegacyExports(app, lightweight, lightweightLegacyReader, {
  presentation: ({ rootPath, readSession }) => new V4PresentationService({ rootPath,
    readSession: async id => await readSession(id) as Parameters<typeof projectFinalDelivery>[0] | null,
    compiler: async () => { throw new Error("Historical exports never compile or update saved files."); } }),
  finalDelivery: session => projectFinalDelivery(session as unknown as Parameters<typeof projectFinalDelivery>[0]),
});`;
/** Only the declared bound-index startup call is allowed; its flag/reader guard stays exact. */
const LEGACY_INDEX_PREPARE = `if (lightweight && lightweightLegacyReader) await prepareLightweightLegacyIndex(lightweight, lightweightLegacyReader,
        { expectedSha256: process.env.AP_LW_LEGACY_INDEX_SHA256 });`;

async function indexSource(): Promise<string> {
  return (await fs.readFile(path.join(REPOSITORY, "server/src/index.ts"), "utf8")).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function blocks(source: string): { text: string; start: number; end: number }[] {
  const lines = source.split("\n");
  const found: { text: string; start: number; end: number }[] = [];
  let open: number | null = null;
  for (const [index, line] of lines.entries()) {
    if (line.trim() === BEGIN) { assert.equal(open, null, `nested marker at line ${index + 1}`); open = index; }
    if (line.trim() === END) { assert.notEqual(open, null, `unmatched end marker at line ${index + 1}`); found.push({ text: lines.slice(open! + 1, index).join("\n"), start: open!, end: index }); open = null; }
  }
  assert.equal(open, null, "every marker block is closed");
  return found;
}

/** index.ts without the marker blocks and with the substitutions undone (the first test: the M4 file). */
function m4IndexText(source: string): string {
  const found = blocks(source);
  const lines = source.split("\n");
  const removed = new Set(found.flatMap(block => Array.from({ length: block.end - block.start + 1 }, (_, offset) => block.start + offset)));
  let stripped = lines.filter((_line, index) => !removed.has(index)).join("\n");
  for (const [now, before] of SUBSTITUTIONS) {
    assert.equal(stripped.split(now).length - 1, 1, `substitution appears exactly once: ${now}`);
    stripped = stripped.replace(now, before);
  }
  return stripped;
}

test("FP-E05 index.ts without the lightweight marker blocks and substitutions is the M4 file byte for byte", async () => {
  const source = await indexSource();
  assert.ok(blocks(source).length >= 6, `${blocks(source).length} marker blocks`);
  assert.equal(createHash("sha256").update(m4IndexText(source), "utf8").digest("hex"), M4_INDEX_LF_SHA256);
});

test("FP-E05 every marker block and substitution is inert when the flag is off", async () => {
  const source = await indexSource();
  const texts = blocks(source).map(block => block.text.trim());
  const definitions = texts.join("\n");
  assert.match(definitions, /^const LIGHTWEIGHT_FLOW = process\.env\.AP_LIGHTWEIGHT_FLOW === "1";$/m, "the flag");
  assert.match(definitions, /^const lightweight = LIGHTWEIGHT_FLOW \? createLightweightFlow\(\{[\s\S]*?\n\}\) : null;$/m, "lightweight is null when the flag is off");
  assert.match(definitions, /^const v4RouterPresentation = lightweight \? [^\n]+ : v4Presentation;$/m);
  assert.match(definitions, /^const v4RouterMetadata = lightweight \? [^\n]+ : v4WorkspaceMetadata;$/m);
  assert.match(definitions, /^const lightweightConfig = lightweight \? \{ lightweightFlow: true \} : \{\};$/m);
  assert.match(definitions, /^const lightweightLegacyReader = lightweight \? new LegacyTaskReader\(legacyRootsFromEnvironment\(path\.join\(APP_ROOT, "app-data", "v4"\), process\.env\.AP_LW_LEGACY_ROOTS\)\) : null;$/m,
    "the historical reader is constructed only with an enabled flow; external roots are explicit registry inputs");
  assert.equal(definitions.split(AUTHOR_DEFAULTS_DECLARATION).length - 1, 1, "only the exact callback-only author-default declaration is permitted");
  const untouchedStorage = new Proxy({}, { get() { throw new Error("Constructing author-default callbacks must not access storage, models or tasks."); } }) as Parameters<typeof createLightweightAuthorDefaults>[0];
  assert.deepEqual(Object.keys(createLightweightAuthorDefaults(untouchedStorage)).sort(), ["read", "save"]);
  // Every other statement of the blocks acts only through `lightweight` (null when off) or is an import.
  const file = ts.createSourceFile("blocks.ts", texts.join("\n"), ts.ScriptTarget.Latest, true);
  const allowed = /^(?:import |const (?:LIGHTWEIGHT_FLOW|lightweight|v4RouterPresentation|v4RouterMetadata|lightweightConfig|lightweightLegacyReader) = |mountLegacyGuard\(app, lightweight\);$|mountLightweight\(app, lightweight\);$|mountLightweightLegacyHistory\(app, lightweight, lightweightLegacyReader, \{ project: id => v4OriginalWorkspace\.read\(id\), session: id => v4Controller\.read\(id\), list: \(\) => v4Controller\.list\(\) \}\);$|lightweight\?\.dispose\(\);$|if \(lightweight\) await lightweight\.service\.start\(\);$|\/\/)/;
  for (const statement of file.statements) {
    const text = statement.getText(file).trim();
    if (text === LEGACY_EXPORT_MOUNT || text === LEGACY_INDEX_PREPARE || text === AUTHOR_DEFAULTS_DECLARATION) continue;
    assert.match(text, allowed, text.slice(0, 120));
  }
  // Both mount functions return before touching the app when there is no flow.
  const mount = await fs.readFile(path.join(REPOSITORY, "server/src/lightweight/mount.ts"), "utf8");
  assert.match(mount, /export function mountLegacyGuard\([^)]*\): void \{\n {2}if \(!flow\) return;/);
  assert.match(mount, /export function mountLightweight\([^)]*\): void \{\n {2}if \(!flow\) return;/);
  const history = await fs.readFile(path.join(REPOSITORY, "server/src/lightweightLegacyReads.ts"), "utf8");
  assert.match(history, /export function mountLightweightLegacyHistory\([^\n]+\): void \{\n {2}if \(!flow \|\| !reader\) return;/);
  const exports = await fs.readFile(path.join(REPOSITORY, "server/src/lightweightLegacyExports.ts"), "utf8");
  assert.match(exports, /export function mountLightweightLegacyExports\([^\n]+\): void \{\n {2}if \(!flow \|\| !reader\) return;/);
});

/** The line (0-based) of the one statement of index.ts that starts with this text. */
function lineOf(lines: readonly string[], start: string): number {
  const found = lines.flatMap((line, index) => (line.trimStart().startsWith(start) ? [index] : []));
  assert.equal(found.length, 1, `exactly one line starts with ${start}: ${found.map(index => index + 1).join(", ")}`);
  return found[0];
}

test("FP-E05 index.ts mounts the guard after the write-release guard and before the JSON parsers, and the lightweight routes after the parsers and before the legacy routers", async () => {
  const lines = (await indexSource()).split("\n");
  const order = [
    lineOf(lines, "app.use(\"/api\", enforceV4RuntimeApiSurface);"),
    lineOf(lines, "app.use(\"/api\", createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint));"),
    lineOf(lines, "mountLegacyGuard(app, lightweight);"),
    lineOf(lines, "app.use(\"/api/v4\", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));"),
    lineOf(lines, "app.use(express.json({ limit: \"3mb\" }));"),
    lineOf(lines, "mountLightweight(app, lightweight);"),
    lineOf(lines, "mountLightweightLegacyHistory(app, lightweight, lightweightLegacyReader, { project: id => v4OriginalWorkspace.read(id), session: id => v4Controller.read(id), list: () => v4Controller.list() });"),
    lineOf(lines, "mountLightweightLegacyExports(app, lightweight, lightweightLegacyReader, {"),
    lineOf(lines, "app.use(\"/api/v4/workspace/projects\", createOriginalWorkspaceRouter("),
    lineOf(lines, "app.use(\"/api/v4\", createV4Router("),
  ];
  for (let index = 1; index < order.length; index++) assert.ok(order[index] > order[index - 1], `statement ${index + 1} of the mount order is at line ${order[index] + 1}, after line ${order[index - 1] + 1}`);
  // Nothing but marker lines between the write-release guard, the guard and the first JSON parser; the
  // same between the 3 MB parser, the lightweight routes and the first legacy router.
  const onlyMarkers = (from: number, to: number) => lines.slice(from + 1, to).every(line => [BEGIN, END].includes(line.trim()));
  assert.ok(onlyMarkers(order[1], order[2]) && onlyMarkers(order[2], order[3]), "the guard sits directly between the write-release guard and the JSON parser");
  const exportEnd = order[7] + LEGACY_EXPORT_MOUNT.split("\n").length - 1;
  assert.equal(lines.slice(order[7], exportEnd + 1).join("\n"), LEGACY_EXPORT_MOUNT, "the exports mount is exactly the declared read-only callbacks");
  assert.ok(onlyMarkers(order[4], order[5]) && onlyMarkers(order[5], order[6]) && onlyMarkers(order[6], order[7]) && onlyMarkers(exportEnd, order[8]), "the lightweight routes, historical read fallback and pinned exports sit directly between the JSON parsers and the legacy routers");
  // The service starts inside initialize (before the server listens) and is disposed inside the shutdown.
  const initialize = lineOf(lines, "initialize: async () => {");
  const start = lineOf(lines, "if (lightweight) await lightweight.service.start();");
  const prepare = lineOf(lines, LEGACY_INDEX_PREPARE.split("\n")[0]), prepareEnd = prepare + LEGACY_INDEX_PREPARE.split("\n").length - 1;
  assert.equal(lines.slice(prepare, prepareEnd + 1).join("\n").trimStart(), LEGACY_INDEX_PREPARE, "only the exact flag-and-reader guarded index SHA binding is declared");
  assert.ok(prepare > initialize && prepareEnd < start && lines.slice(initialize + 1, prepare).every(line => !/^ {4}\},?$/.test(line)), "the enabled-flow historical index is prepared inside initialize before service.start()");
  assert.ok(onlyMarkers(prepareEnd, start), "no extra startup side effect is inserted between guarded index verification and the unchanged service.start()");
  assert.ok(start > initialize && lines.slice(initialize + 1, start).every(line => !/^ {4}\},?$/.test(line)), "service.start() runs inside initialize");
  const shutdown = lineOf(lines, "function beginGracefulShutdown(");
  const dispose = lineOf(lines, "lightweight?.dispose();");
  assert.ok(dispose > shutdown && lines.slice(shutdown + 1, dispose).every(line => !/^\}/.test(line)), "dispose runs inside beginGracefulShutdown");
  // mount.ts: the body error answers are registered before the lightweight router.
  const mount = await fs.readFile(path.join(REPOSITORY, "server/src/lightweight/mount.ts"), "utf8");
  const body = /export function mountLightweight\([^)]*\): void \{\n([\s\S]*?)\n\}/.exec(mount)?.[1] ?? "";
  assert.deepEqual(body.split("\n").map(line => line.trim()), ["if (!flow) return;", "app.use(\"/api/v4/lightweight\", lightweightBodyErrors);", "app.use(\"/api/v4/lightweight\", flow.router);"]);
  const guard = /export function mountLegacyGuard\([^)]*\): void \{\n([\s\S]*?)\n\}/.exec(mount)?.[1] ?? "";
  assert.deepEqual(guard.split("\n").map(line => line.trim()), ["if (!flow) return;", "app.use(\"/api/v4\", flow.guard);"]);
});

/** Calls a top-level initializer may make: builders that allocate and compute nothing else. */
const PURE_METHODS = new Set(["map", "filter", "flat", "flatMap", "join", "slice", "concat", "toLowerCase", "toUpperCase", "trim"]);
const PURE_CONSTRUCTORS = new Set(["Set", "Map", "URL", "RegExp"]);

/** Problems of one top-level statement: anything that could run code on import beyond pure builders. */
function sideEffects(statement: ts.Statement, file: ts.SourceFile, localFunctions: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const where = (node: ts.Node) => `${path.basename(file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
  // Walks an expression evaluated at load time; function bodies run only when an allowed call receives them.
  const check = (node: ts.Node, executed: boolean): void => {
    if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !executed) return;
    if (ts.isAwaitExpression(node)) problems.push(`${where(node)} awaits at load`);
    if (ts.isCallExpression(node)) {
      const target = node.expression, callee = target.getText(file);
      const pure = callee === "Object.freeze" || (ts.isPropertyAccessExpression(target) && PURE_METHODS.has(target.name.text)) || (ts.isIdentifier(target) && localFunctions.has(target.text));
      if (!pure) problems.push(`${where(node)} calls ${callee.slice(0, 60)} at load`);
      check(node.expression, false);
      // Callbacks of an allowed builder run at load, so their bodies are checked too.
      for (const argument of node.arguments) check(argument, pure);
      return;
    }
    if (ts.isNewExpression(node)) {
      const callee = node.expression.getText(file);
      if (!PURE_CONSTRUCTORS.has(callee)) problems.push(`${where(node)} constructs ${callee} at load`);
      for (const argument of node.arguments ?? []) check(argument, false);
      return;
    }
    if (ts.isTaggedTemplateExpression(node) || ts.isDeleteExpression(node) || (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment))
      problems.push(`${where(node)} runs ${ts.SyntaxKind[node.kind]} at load`);
    ts.forEachChild(node, child => check(child, executed));
  };
  if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
    || ts.isFunctionDeclaration(statement) || ts.isEnumDeclaration(statement)) return problems;
  if (ts.isVariableStatement(statement)) {
    for (const declaration of statement.declarationList.declarations) if (declaration.initializer) check(declaration.initializer, false);
    return problems;
  }
  if (ts.isClassDeclaration(statement)) {
    for (const member of statement.members) {
      if (ts.isClassStaticBlockDeclaration(member)) problems.push(`${where(member)} has a static block`);
      if (ts.isPropertyDeclaration(member) && member.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword) && member.initializer) check(member.initializer, false);
    }
    return problems;
  }
  return [`${where(statement)} top-level ${ts.SyntaxKind[statement.kind]}: ${statement.getText(file).slice(0, 80)}`];
}

test("FP-E05 no module of server/src/lightweight (all imported by index.ts through mount.js, flag or not) runs code on import", async () => {
  const root = path.join(REPOSITORY, "server/src/lightweight");
  const files = (await fs.readdir(root, { recursive: true })).map(name => String(name)).filter(name => name.endsWith(".ts")).map(name => path.join(root, name));
  assert.ok(files.length >= 40, `${files.length} modules`);
  const problems: string[] = [];
  for (const name of files) {
    const file = ts.createSourceFile(name, await fs.readFile(name, "utf8"), ts.ScriptTarget.Latest, true);
    const localFunctions = new Set(file.statements.filter(ts.isFunctionDeclaration).map(statement => statement.name?.text).filter((value): value is string => Boolean(value)));
    for (const statement of file.statements) problems.push(...sideEffects(statement, file, localFunctions));
  }
  assert.deepEqual(problems, []);
  // The rule catches what it is for (self-test on constructed modules).
  const probe = (text: string) => {
    const file = ts.createSourceFile("probe.ts", text, ts.ScriptTarget.Latest, true);
    const local = new Set(file.statements.filter(ts.isFunctionDeclaration).map(statement => statement.name!.text));
    return file.statements.flatMap(statement => sideEffects(statement, file, local));
  };
  for (const effect of ["mkdirSync(\"x\");", "process.on(\"exit\", () => undefined);", "const timer = setInterval(() => undefined, 10);", "export const a = [1].map(() => writeFileSync(\"x\", \"y\"));",
    "const data = await readFile(\"x\");", "if (flag) start();", "class A { static { run(); } }", "const server = new Server();"])
    assert.notDeepEqual(probe(effect), [], `caught: ${effect}`);
  assert.deepEqual(probe("function local(x: string) { return x; }\nconst A = Object.freeze([\"a\"].map(item => local(item)));\nconst B = new Set([1]);\nconst C = new URL(\"../x\", import.meta.url);\nconst D = (value: string) => fs.readFile(value);"), []);
});

/**
 * The modules a module loads when it runs: its import and export-from declarations and literal dynamic
 * imports after TypeScript's own import elision (type-only and type-used imports are dropped, as in the
 * emitted dist/). Relative specifiers are resolved to repository files; packages and node: modules stay bare.
 */
function runtimeImports(file: string, source: string): string[] {
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const emitted = ts.createSourceFile("emitted.js", js, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specifiers.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) specifiers.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(emitted);
  return specifiers.map(specifier => {
    if (!specifier.startsWith(".")) return specifier;
    const absolute = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
    const candidates = [absolute.replace(/\.js$/, ".ts"), absolute.replace(/\.mjs$/, ".mts"), absolute];
    return candidates.find(candidate => existsSync(path.join(REPOSITORY, candidate))) ?? absolute;
  });
}

/** Every module loaded at run time from the given roots (repository paths; the first root may be given as text). */
async function runtimeGraph(roots: readonly string[], rootText?: string): Promise<Set<string>> {
  const seen = new Set<string>();
  const queue = roots.map((root, index) => ({ file: root, text: index === 0 ? rootText : undefined }));
  while (queue.length) {
    const { file, text } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.(?:m?ts|m?js)$/.test(file) || !existsSync(path.join(REPOSITORY, file))) continue;
    const source = text ?? await fs.readFile(path.join(REPOSITORY, file), "utf8");
    for (const target of runtimeImports(file, source)) queue.push({ file: target, text: undefined });
  }
  return seen;
}

/** Exact extra declaration-only modules outside server/src/lightweight; checked like the lightweight modules. */
const MODULES_NEW_WITH_THE_FLAG_OFF = ["server/src/generated/lightweightFlow.generated.ts", "server/src/lightweightLegacyExports.ts", "server/src/lightweightLegacyReads.ts"];

test("FP-E05 with the flag off index.ts evaluates the M4 modules as M4 did: the marker-block imports come after every other import, and every module they load outside server/src/lightweight is loaded by the M4 backend too or is a listed module without effects", async () => {
  const source = await indexSource();
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const lineOfNode = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line;
  const inBlock = (line: number) => blocks(source).some(block => line > block.start && line < block.end);
  const imports = file.statements.filter(ts.isImportDeclaration);
  const blockImports = imports.filter(statement => inBlock(lineOfNode(statement)));
  assert.ok(blockImports.some(statement => (statement.moduleSpecifier as ts.StringLiteral).text === "./lightweight/mount.js"), "mount.js is imported in a marker block");
  // ES modules are evaluated in import order: a module the M4 imports already loaded is not evaluated again,
  // so imports placed after all of them leave the evaluation of the M4 modules as it was.
  const lastM4Import = Math.max(...imports.filter(statement => !inBlock(lineOfNode(statement))).map(lineOfNode));
  for (const statement of blockImports) assert.ok(lineOfNode(statement) > lastM4Import, `the marker-block import at line ${lineOfNode(statement) + 1} comes after the last M4 import (line ${lastM4Import + 1})`);
  const m4 = await runtimeGraph(["server/src/index.ts"], m4IndexText(source));
  assert.ok(m4.has("server/src/services/releaseContract.ts") && m4.has("express") && m4.size > 100, `the M4 graph is read (${m4.size} modules)`);
  const roots = blockImports.map(statement => path.posix.normalize(path.posix.join("server/src", (statement.moduleSpecifier as ts.StringLiteral).text.replace(/\.js$/, ".ts"))));
  const flagOff = await runtimeGraph(roots);
  assert.ok(flagOff.has("server/src/lightweight/service/service.ts") && flagOff.has("server/src/lightweight/render/queue.ts"), "the graph follows mount.js into the service and the PDF queue");
  const added = [...flagOff].filter(module => !module.startsWith("server/src/lightweight/") && !m4.has(module)).sort();
  assert.deepEqual(added, MODULES_NEW_WITH_THE_FLAG_OFF, "packages, node: modules and repository modules outside server/src/lightweight that only the marker blocks load");
  for (const module of added) {
    const parsed = ts.createSourceFile(module, await fs.readFile(path.join(REPOSITORY, module), "utf8"), ts.ScriptTarget.Latest, true);
    const local = new Set(parsed.statements.filter(ts.isFunctionDeclaration).map(statement => statement.name?.text).filter((value): value is string => Boolean(value)));
    assert.deepEqual(parsed.statements.flatMap(statement => sideEffects(statement, parsed, local)), [], `${module} runs no code on import`);
  }
  // The lightweight modules the graph reaches are all among those the previous test scans.
  const scanned = new Set((await fs.readdir(path.join(REPOSITORY, "server/src/lightweight"), { recursive: true })).map(name => `server/src/lightweight/${String(name).split(path.sep).join("/")}`));
  for (const module of flagOff) if (module.startsWith("server/src/lightweight/")) assert.ok(scanned.has(module), `${module} is scanned`);
});

test("FP-E05 with no flow (the flag off), all mount helpers add nothing to the app; historical reads and exports also require a reader", () => {
  const app = express();
  const layers = () => ((app as unknown as { _router?: { stack: unknown[] } })._router?.stack.length ?? 0);
  app.use("/api", (_request, _response, next) => next());
  const before = layers();
  mountLegacyGuard(app, null);
  mountLightweight(app, null);
  const neverRead = { project: async () => { throw new Error("No normal project read with the flag off."); }, session: async () => { throw new Error("No normal session read with the flag off."); }, list: async () => { throw new Error("No normal session list with the flag off."); } };
  const unusedReader = new Proxy({}, { get() { throw new Error("No historical reader access with the flag off."); } }) as LegacyTaskReader;
  mountLightweightLegacyHistory(app, null, unusedReader, neverRead);
  mountLightweightLegacyHistory(app, null, null, neverRead);
  const unusedProjectors = new Proxy({}, { get() { throw new Error("No presentation or final-delivery projector access without flow and reader."); } }) as LegacyExportProjectors;
  mountLightweightLegacyExports(app, null, unusedReader, unusedProjectors);
  mountLightweightLegacyExports(app, null, null, unusedProjectors);
  const unusedFlow = { get service(): never { throw new Error("No service access without a reader."); } };
  mountLightweightLegacyHistory(app, unusedFlow, null, neverRead);
  mountLightweightLegacyExports(app, unusedFlow, null, unusedProjectors);
  assert.equal(layers(), before);
  // With a flow the guard is one layer and the lightweight mount two (body errors, router).
  mountLegacyGuard(app, { guard: (_request, _response, next) => next() });
  assert.equal(layers(), before + 1);
  mountLightweight(app, { router: express.Router() });
  assert.equal(layers(), before + 3);
});
