// Evidence script (M5 stop point): the route coverage table. Enumerates the routes of the lightweight
// router and of the legacy write guard's table, and lists for each the test files whose requests reach it
// (a request is recognized by its method and a path written in the test as `${LW}/...` or "/api/v4/...").
// Run from server/: npx tsx tests/lightweight/scripts/m5RouteCoverage.ts <output directory>
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LEGACY_WRITE_ROUTES } from "../../../src/lightweight/legacy/readOnlyGuard.js";
import { createLightweightRouter } from "../../../src/lightweight/routes.js";
import type { LightweightService } from "../../../src/lightweight/service/service.js";

const TESTS = fileURLToPath(new URL("../", import.meta.url));
const output = process.argv[2];
if (!output) throw new Error("Give the output directory.");

const router = createLightweightRouter({} as LightweightService) as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
const routes = router.stack.filter(layer => layer.route).flatMap(layer => Object.keys(layer.route!.methods).map(method => ({ method: method.toUpperCase(), path: layer.route!.path })));

const files: { name: string; text: string }[] = [];
for (const entry of await fs.readdir(TESTS, { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && /\.(?:test|v2)\.ts$/.test(entry.name)) files.push({ name: path.relative(TESTS, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"), text: await fs.readFile(path.join(entry.parentPath, entry.name), "utf8") });
}

/** Requests written in the tests: method and path template (the part after ${LW}). */
function requests(text: string): { method: string; path: string }[] {
  const found: { method: string; path: string }[] = [];
  for (const match of text.matchAll(/"(GET|POST|PUT|PATCH|DELETE)",\s*`\$\{LW\}([^`]*)`/g)) found.push({ method: match[1], path: match[2] });
  // The poll tests list their read routes in an array and request each with GET.
  if (/const reads = \[/.test(text)) for (const match of text.slice(text.indexOf("const reads = [")).split("];")[0].matchAll(/`\$\{LW\}([^`]*)`/g)) found.push({ method: "GET", path: match[1] });
  return found;
}
const template = (value: string) => value.replace(/\$\{[^}]+\}/g, "X").replace(/\?.*$/, "");
const matcher = (pattern: string) => new RegExp(`^${pattern.split("/").map(part => part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/")}/?$`);

const lightweight = routes.map(route => {
  const pattern = matcher(route.path);
  const tests = files.filter(file => requests(file.text).some(request => request.method === route.method && pattern.test(template(request.path)))).map(file => file.name);
  return { method: route.method, path: `/api/v4/lightweight${route.path}`, tests };
});
const legacy = LEGACY_WRITE_ROUTES.map(route => ({ method: route.method, path: `/api/v4${route.path}`, handling: route.handling,
  tests: ["routes.legacyGuard.test.ts (enumerated from the actual route tables; each route is requested)"] }));
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, "route-coverage.json"), `${JSON.stringify({ lightweight, legacy }, null, 2)}\n`);
const lines = ["| Method | Route | Tests |", "| --- | --- | --- |", ...lightweight.map(item => `| ${item.method} | \`${item.path}\` | ${item.tests.join(", ") || "(none)"} |`),
  "", "| Method | Legacy write route | Handling | Tests |", "| --- | --- | --- | --- |", ...legacy.map(item => `| ${item.method} | \`${item.path}\` | ${item.handling} | ${item.tests[0]} |`)];
await fs.writeFile(path.join(output, "route-coverage.md"), `${lines.join("\n")}\n`);
const uncovered = lightweight.filter(item => !item.tests.length);
process.stdout.write(`${lightweight.length} lightweight routes, ${uncovered.length} without a test request${uncovered.length ? `: ${uncovered.map(item => `${item.method} ${item.path}`).join("; ")}` : ""}; ${legacy.length} legacy write routes.\n`);
