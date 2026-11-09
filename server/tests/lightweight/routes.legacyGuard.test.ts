// M5 legacy write guard (implementation plan M5 item 6), exercised on the actual legacy routers over
// HTTP with a temporary legacy data root: every legacy write endpoint, enumerated from the route tables,
// answers 409 through the check registry, except rename/archive (legacy overlay) and "generate PDF"
// (legacy presentations root); every read answers as without the guard; the legacy data root is byte for
// byte unchanged. Nothing in server/src/v4 is changed (freeze.test.ts).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { Router } from "express";
import { createLegacyPresentationService } from "../../src/lightweight/legacy/presentations.js";
import { LEGACY_WRITE_ROUTES, legacyWriteRoute } from "../../src/lightweight/legacy/readOnlyGuard.js";
import { createOriginalWorkspaceRouter } from "../../src/v4/originalWorkspaceRoutes.js";
import { createV4Router } from "../../src/v4/routes.js";
import { flowFor, legacyApp, legacyFixture, manifest, manualProvider, overlayLines, sourcePackage } from "./helpers/legacyApp.js";
import { listen, request } from "./helpers/lightweightHttp.js";

/** Every route of an express router (nested routers included) as method and path. */
function routesOf(router: Router, prefix = ""): { method: string; path: string }[] {
  const found: { method: string; path: string }[] = [];
  for (const layer of (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> }; name: string; handle: Router & { stack?: unknown } }> }).stack) {
    if (layer.route) for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: `${prefix}${layer.route.path === "/" && prefix ? "" : layer.route.path}` });
    else if (layer.name === "router" && layer.handle.stack) found.push(...routesOf(layer.handle, prefix));
  }
  return found;
}

test("FP-T04 every legacy write endpoint of the route tables is guarded (409 through the registry) or redirected; reads answer as without the guard; the legacy root is unchanged", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  // Legacy data made before the flag is switched on: a draft, a manual-research session, a title.
  const draft = (await request(plain.base, "POST", "/api/v4/workspace/projects", {})).body;
  const draftId = draft.draft.id as string;
  const created = await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const sessionId = created.body.id as string;
  const titled = await request(plain.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title: "Legacy title", expectedRevision: 0 });
  assert.equal(titled.status, 200);

  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const v4Root = path.join(legacy.appData, "v4");
  const before = await manifest(v4Root);

  // The route tables, enumerated from the actual routers.
  const original = routesOf(createOriginalWorkspaceRouter(legacy.runtime), "/workspace/projects");
  const v4 = routesOf(createV4Router(legacy.controller, { sourceLab: true, providedSource: true, manualResearch: true, presentation: legacy.presentation,
    workspaceMetadataStore: legacy.metadata, authorDefaults: { read: async () => [], save: async () => undefined } }));
  const all = [...original, ...v4];
  const writes = all.filter(route => route.method !== "GET" && route.method !== "HEAD");
  assert.ok(writes.length >= 30, `${writes.length} legacy write routes found`);
  assert.deepEqual(writes.map(route => `${route.method} ${route.path}`).sort(), LEGACY_WRITE_ROUTES.map(route => `${route.method} ${route.path}`).sort(),
    "the guard's table is exactly the legacy write routes");

  const concrete = (pattern: string) => pattern.replace(":id", pattern.startsWith("/workspace/projects") ? draftId : sessionId)
    .replace(":stageId", "reference_intake").replace(":attemptId", "attempt-00000000-0000-4000-8000-000000000000").replace(":fileId", "file-x").replace(":runId", "run-x").replace(":action", "prepare");
  for (const route of writes) {
    const table = legacyWriteRoute(route.method, route.path.replace(/:[A-Za-z]+/g, "x"))!;
    const answer = await request(guarded.base, route.method, `/api/v4${concrete(route.path)}`, {});
    if (table.handling === "read_only_409") {
      assert.equal(answer.status, 409, `${route.method} ${route.path}`);
      assert.equal(answer.body.code, "legacy_task_read_only", `${route.method} ${route.path}`);
      assert.equal(answer.body.error, "旧任务只读，可从阶段边界建立关联运行");
      assert.equal(answer.body.rejection.checkId, "legacy-task-read-only");
    } else assert.notEqual(answer.body?.code, "legacy_task_read_only", `${route.method} ${route.path} reaches its wrapper`);
  }
  // A write the table does not name is refused as well; lightweight routes are not touched by the guard.
  for (const [method, url] of [["POST", "/api/v4/not-a-route"], ["PUT", `/api/v4/sessions/${sessionId}`], ["DELETE", `/api/v4/workspace/projects/${draftId}`], ["POST", "/api/v4/WORKSPACE/PROJECTS"]] as const) {
    const answer = await request(guarded.base, method, url, {});
    assert.equal(answer.status, 409, `${method} ${url}`);
    assert.equal(answer.body.code, "legacy_task_read_only");
  }
  assert.equal((await request(guarded.base, "GET", "/api/v4/lightweight/tasks")).status, 200);

  // Reads: every GET route answers as it does without the guard (status; stable bodies compared in full).
  for (const route of all.filter(item => item.method === "GET")) {
    const url = `/api/v4${concrete(route.path).replace(":kind", "pdf").replace(":claimId", "claim-x").replace(":artifactId", "seed").replace(":index", "0")}`;
    const [without, withGuard] = [await request(plain.base, "GET", url), await request(guarded.base, "GET", url)];
    assert.equal(withGuard.status, without.status, `GET ${route.path}`);
    if (["/sessions", "/sessions/:id", "/workspace/metadata", "/status", "/sessions/:id/manual-request", "/sessions/:id/final-delivery"].includes(route.path))
      assert.deepEqual(withGuard.body, without.body, `GET ${route.path} body`);
  }
  assert.equal((await request(guarded.base, "GET", `/api/v4/sessions/${sessionId}`)).status, 200);
  assert.deepEqual(await manifest(v4Root), before, "the legacy data root is byte for byte unchanged");
});

const author = (name: string) => ({ id: "legacy-author-1", name, affiliation: "Synthetic Institute", address: "Synthetic address", email: "legacy.author@example.invalid", orcid: "", fund: "" });

test("legacy rename, author edits, archive and restore go to app-data/lightweight/legacy/overlay.jsonl; reads merge; Save Authors updates the author defaults once; the legacy journal is unchanged", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  const sessionId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  await request(plain.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title: "Original title", authors: [author("Frozen Author")], expectedRevision: 0 });
  assert.equal(legacy.authorSaves.length, 1, "flag off: the legacy Save Authors");
  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const journal = await manifest(path.join(legacy.appData, "v4"));
  const read = async () => (await request(guarded.base, "GET", "/api/v4/workspace/metadata")).body;
  const itemOf = async () => (await read()).items.find((entry: { sessionId: string }) => entry.sessionId === sessionId);
  assert.equal((await read()).revision, 1);
  const renamed = await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title: "Renamed in the overlay", expectedRevision: 1 });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.revision, 2);
  assert.equal(legacy.authorSaves.length, 1, "a title edit does not touch the author defaults");
  const stale = await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title: "Stale", expectedRevision: 1 });
  assert.equal(stale.status, 409, "the merged revision is the compare-and-set revision");
  assert.equal((await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title: "", expectedRevision: 2 })).status, 400);
  assert.equal((await request(guarded.base, "PATCH", "/api/v4/workspace/metadata/v4-00000000-0000-4000-8000-000000000000", { title: "x", expectedRevision: 2 })).status, 404);

  // Save Authors: the overlay line carries the authors, the merged read shows them, and the legacy route
  // updates the author defaults exactly once with the saved authors (its original behaviour).
  const authors = [author("Overlay Author"), { ...author("Second Author"), id: "legacy-author-2" }];
  const saved = await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { authors, expectedRevision: 2 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.revision, 3);
  assert.deepEqual(legacy.authorSaves, [[author("Frozen Author")], authors], "Save Authors updated the defaults once, with the saved authors");
  assert.deepEqual([(await itemOf()).title, (await itemOf()).authors], ["Renamed in the overlay", authors], "the title edit and the author edit merge");
  assert.deepEqual((await request(guarded.base, "GET", `/api/v4/workspace/metadata/${sessionId}`)).body.item.authors, authors);
  // Unusable authors are refused as the legacy store refuses them (400); nothing is appended, the defaults are untouched.
  for (const bad of [[{ ...author("No email field"), email: undefined }], [author("Twin"), author("Twin")], [{ ...author("Control"), name: "a\u0000b" }], "not a list"]) {
    const answer = await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { authors: bad, expectedRevision: 3 });
    assert.equal(answer.status, 400, JSON.stringify(bad));
  }
  assert.equal(legacy.authorSaves.length, 2);

  const archived = await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [sessionId], archived: true, expectedRevision: 3 });
  assert.equal(archived.status, 200);
  assert.deepEqual([(await itemOf()).title, (await itemOf()).archived], ["Renamed in the overlay", true]);
  assert.equal((await request(guarded.base, "GET", `/api/v4/workspace/metadata/${sessionId}`)).body.item.title, "Renamed in the overlay");
  // Restore (archived: false) is written as a restore line and clears the archive state; title and authors stay.
  const restored = await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [sessionId], archived: false, expectedRevision: 4 });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual([(await itemOf()).archived, (await itemOf()).title, (await itemOf()).authors], [false, "Renamed in the overlay", authors]);
  assert.equal((await read()).revision, 5);
  assert.deepEqual((await overlayLines(legacy.appData)).map(entry => [entry.action, entry.sessionIds, entry.title ?? null, entry.authors ?? null]),
    [["edit", [sessionId], "Renamed in the overlay", null], ["edit", [sessionId], null, authors], ["archive", [sessionId], null, null], ["restore", [sessionId], null, null]]);
  assert.deepEqual(await manifest(path.join(legacy.appData, "v4")), journal, "no legacy file was written");
  // The frozen journal still holds the pre-flag title and authors.
  const frozen = (await legacy.metadata.read()).items.find(entry => entry.sessionId === sessionId)!;
  assert.deepEqual([frozen.title, frozen.authors, frozen.archived], ["Original title", [author("Frozen Author")], false]);
  // The lightweight batch archive sends legacy ids to the same overlay.
  const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [sessionId] });
  assert.deepEqual(batch.body.archived, { lightweight: [], legacy: [sessionId] });
  assert.equal((await overlayLines(legacy.appData)).length, 5);
  assert.equal((await itemOf()).archived, true);
});

test("legacy generate-PDF goes to the legacy presentations root; reads merge both roots; a file is read from the root that holds its attempt", async t => {
  const calls: string[] = [];
  const port = (name: string, attempts: string[]) => ({
    read: async () => attempts.map(attemptId => ({ attemptId })),
    readViews: async () => attempts.map(attemptId => ({ attemptId, root: name })),
    render: async () => { calls.push(`${name}.render`); attempts.push(`${name}-new`); return { attemptId: `${name}-new` }; },
    readFileLocation: async (_s: string, _st: string, attemptId: string) => { calls.push(`${name}.location ${attemptId}`); return { root: name }; },
    readFile: async (_s: string, _st: string, attemptId: string) => { calls.push(`${name}.file ${attemptId}`); return { bytes: Buffer.from(name), contentType: "text/plain" }; },
    readSourcePackage: async (_s: string, _st: string, attemptId: string) => { calls.push(`${name}.package ${attemptId}`); return { root: name }; },
    dispose: () => { calls.push(`${name}.dispose`); },
  });
  const original = port("original", ["original-1"]);
  const legacy = port("legacy", []);
  const wrapper = createLegacyPresentationService(original, legacy, { conflict: message => new Error(message) });
  assert.deepEqual(await wrapper.render("v4-x", "reference_intake", { requestId: "r", retry: true }), { attemptId: "legacy-new" });
  assert.deepEqual((await wrapper.readViews("v4-x", "reference_intake")).map(view => view.attemptId), ["original-1", "legacy-new"]);
  await wrapper.readFile("v4-x", "reference_intake", "original-1", "pdf" as never);
  await wrapper.readFile("v4-x", "reference_intake", "legacy-new", "pdf" as never);
  await wrapper.readFileLocation("v4-x", "reference_intake", "legacy-new", "tex" as never);
  await wrapper.readSourcePackage("v4-x", "manuscript_draft", "original-1");
  wrapper.dispose();
  assert.deepEqual(calls, ["legacy.render", "original.file original-1", "legacy.file legacy-new", "legacy.location legacy-new", "original.package original-1", "legacy.dispose"]);
  // Without retry:true a first attempt under the legacy root after frozen attempts is refused, as the legacy service refuses a second attempt.
  const refused = createLegacyPresentationService(port("original", ["original-1"]), port("legacy", []), { conflict: message => new Error(message) });
  await assert.rejects(refused.render("v4-x", "reference_intake", { requestId: "second" }), /retry:true/);

  // Through the real routers: the POST reaches the wrapper (not the guard) and writes nothing under app-data/v4.
  const fixture = await legacyFixture(t);
  const plain = await listen(t, legacyApp(fixture, null));
  const sessionId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  const flow = flowFor(fixture);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(fixture, flow));
  const before = await manifest(path.join(fixture.appData, "v4"));
  const answer = await request(guarded.base, "POST", `/api/v4/sessions/${sessionId}/presentations/reference_intake`, { requestId: "pdf-1" });
  assert.equal(answer.status, 404, "this session has no accepted artifact; the legacy presentation service itself answers");
  assert.notEqual(answer.body.code, "legacy_task_read_only");
  assert.deepEqual(await manifest(path.join(fixture.appData, "v4")), before);
});
