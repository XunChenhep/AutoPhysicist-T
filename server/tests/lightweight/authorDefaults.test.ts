// Synthetic/offline: production settings persistence and task creation, no provider or research run.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { BUILTIN_AUTHOR_EXAMPLE, createLightweightAuthorDefaults, isBuiltinAuthorExample } from "../../src/lightweight/authorDefaults.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { markdownManuscriptPresentation } from "../../src/lightweight/render/manuscript/article.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { AppSettings } from "../../src/types.js";
import { constructedManuscriptTask } from "./helpers/manuscriptPdf.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const markdown = "# Synthetic author-default fixture\n\n## Abstract\n\nOffline engineering text.\n";
const partial = { ...BUILTIN_AUTHOR_EXAMPLE, id: "synthetic-user", name: "Configured User", affiliation: "", email: "", fund: "" };

test("production settings callbacks distinguish unconfigured from explicit clears across storage restart and create only new task snapshots", async t => {
  const root = await tempDirectory(t), isolatedServer = path.join(root, "server"), settingsPath = path.join(root, "app-data", "settings.json");
  await fs.mkdir(isolatedServer); await fs.mkdir(path.dirname(settingsPath));
  await fs.writeFile(settingsPath, JSON.stringify({ workspacePath: path.join(root, "research") }));
  const originalCwd = process.cwd();
  let Storage: typeof import("../../src/services/storage.js").StorageService;
  try {
    process.chdir(isolatedServer);
    ({ StorageService: Storage } = await import(`../../src/services/storage.js?author-defaults=${Date.now()}`));
  } finally { process.chdir(originalCwd); }
  const storage = new Storage(), callbacks = createLightweightAuthorDefaults(storage);
  const normalized = await storage.loadSettings();
  assert.equal(Object.hasOwn(normalized, "lightweightAuthorDefaultsSaved"), false, "historical settings gain no false marker");
  assert.equal(await callbacks.read(), null, "the old normalizer's unsaved blank row is unconfigured");
  const tasks = new LightweightTasks(path.join(root, "tasks"), { readDefaultAuthors: callbacks.read });
  const created = await tasks.create({}); assert.ok("taskId" in created);
  const first = await tasks.readAuthors(created.taskId); assert.deepEqual(first?.authors, [BUILTIN_AUTHOR_EXAMPLE]);
  assert.equal(first?.source, "defaults_at_creation");
  const firstBytes = await tasks.store(created.taskId).readBytes("service/authors/authors-0001.json");
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(settingsPath, "utf8")), "lightweightAuthorDefaultsSaved"), false,
    "reading defaults and creating a task do not write settings");

  await callbacks.save([]);
  const persisted = JSON.parse(await fs.readFile(settingsPath, "utf8"));
  assert.equal(persisted.lightweightAuthorDefaultsSaved, true); assert.deepEqual(persisted.defaultAuthors, []);
  const restarted = createLightweightAuthorDefaults(new Storage());
  assert.deepEqual(await restarted.read(), []);
  const reopenedTasks = new LightweightTasks(tasks.tasksRoot, { readDefaultAuthors: restarted.read });
  const cleared = await reopenedTasks.create({}); assert.ok("taskId" in cleared);
  assert.deepEqual((await reopenedTasks.readAuthors(cleared.taskId))?.authors, []);
  assert.deepEqual(await tasks.store(created.taskId).readBytes("service/authors/authors-0001.json"), firstBytes);

  await restarted.save([partial]);
  const user = await reopenedTasks.create({}); assert.ok("taskId" in user);
  assert.deepEqual((await reopenedTasks.readAuthors(user.taskId))?.authors, [partial], "empty user fields are never filled from the example");
  const blank = { ...partial, name: "", address: "" };
  await restarted.save([blank]);
  const deliberatelyBlank = await reopenedTasks.create({}); assert.ok("taskId" in deliberatelyBlank);
  assert.deepEqual((await reopenedTasks.readAuthors(deliberatelyBlank.taskId))?.authors, [blank], "explicit blank profiles remain user data");

  await fs.writeFile(settingsPath, JSON.stringify({ workspacePath: normalized.workspacePath, defaultAuthors: [partial] }));
  assert.deepEqual(await createLightweightAuthorDefaults(new Storage()).read(), [partial], "pre-marker nonempty user settings retain priority");
});

test("one explicit preference save writes authors and marker together and clones the caller's list", async () => {
  let settings: AppSettings = { workspacePath: "synthetic-workspace" }, writes = 0;
  const callbacks = createLightweightAuthorDefaults({ loadSettings: async () => settings,
    saveSettings: async value => { writes++; settings = value; return value; } });
  const authors = [structuredClone(partial)];
  await callbacks.save(authors); authors[0].name = "Caller mutation";
  assert.equal(writes, 1); assert.equal(settings.lightweightAuthorDefaultsSaved, true);
  assert.deepEqual(settings.defaultAuthors, [partial]); assert.equal(settings.workspacePath, "synthetic-workspace");
  const read = await callbacks.read(); assert.ok(read); read[0].email = "Caller read mutation";
  assert.deepEqual(settings.defaultAuthors, [partial]);
});

test("unconfigured task defaults use a fresh example while explicitly empty or unusable supplied defaults do not acquire a new identity", async t => {
  const base = await tempDirectory(t);
  const unconfigured = new LightweightTasks(path.join(base, "unconfigured"));
  const first = await unconfigured.defaultAuthors(); first[0].name = "Mutation";
  assert.deepEqual(await unconfigured.defaultAuthors(), [BUILTIN_AUTHOR_EXAMPLE]);
  for (const supplied of [[], [{ id: "invalid" }]]) {
    const tasks = new LightweightTasks(path.join(base, "configured"), { readDefaultAuthors: async () => supplied });
    assert.deepEqual(await tasks.defaultAuthors(), []);
  }
  const failed = new LightweightTasks(path.join(base, "failed"), { readDefaultAuthors: async () => { throw new Error("Synthetic read failure"); } });
  assert.deepEqual(await failed.defaultAuthors(), [], "a failed settings read is not evidence that the user never configured authors");
});

test("built-in example reaches both manuscript request projections literally while explicit task clears stay empty", async t => {
  const tasks = new LightweightTasks(await tempDirectory(t));
  const created = await tasks.create({}); assert.ok("taskId" in created);
  const store = tasks.store(created.taskId), before = await store.readBytes("service/authors/authors-0001.json");
  for (const stageId of ["manuscript_draft", "manuscript_review"] as const) {
    const state = { ...initialRunState("2026-11-03T00:00:00.000Z"), position: { stageId, inherited: [], delivered: [] } };
    const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
      roundsUsed: 0, roundCap: 5, toolRounds: [], answerSoFar: [], continuation: null,
      materialOverrides: { [stageId]: { level2: [], level3: [] } } };
    const request = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000346", "synthetic-author-defaults", context);
    for (const value of [BUILTIN_AUTHOR_EXAMPLE.name, BUILTIN_AUTHOR_EXAMPLE.affiliation, BUILTIN_AUTHOR_EXAMPLE.email, BUILTIN_AUTHOR_EXAMPLE.fund])
      assert.ok(request.text.includes(value));
    assert.match(request.text, /Preserve owner-selected example values literally/);
    assert.match(request.text, /no funding or institutional endorsement may be invented/);
    const authorEntries = request.inventory.entries.filter(entry => /^service\/authors\/authors-\d+\.json$/.test(entry.path));
    assert.equal(authorEntries.length, 1); assert.equal(authorEntries[0].delivery, "partial");
    await tasks.saveAuthors(created.taskId, []);
    const cleared = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000347", "synthetic-author-clear", context);
    assert.ok(cleared.text.includes('"authors": []')); assert.ok(!cleared.text.includes(BUILTIN_AUTHOR_EXAMPLE.email));
    await tasks.saveAuthors(created.taskId, [{ ...BUILTIN_AUTHOR_EXAMPLE }]);
  }
  assert.deepEqual(await store.readBytes("service/authors/authors-0001.json"), before);
});

test("Markdown displays the exact built-in example without extending the historical optional-placeholder exemption", () => {
  const result = markdownManuscriptPresentation(markdown, [BUILTIN_AUTHOR_EXAMPLE]);
  assert.match(result.tex, /\\author\{Autophysicist\}/); assert.match(result.tex, /\\affiliation\{XXX\}/);
  assert.match(result.tex, /Email: XXX@XXXX/); assert.ok(result.tex.includes(BUILTIN_AUTHOR_EXAMPLE.fund));
  assert.doesNotMatch(result.tex, /ORCID:|grant|funded by|supported by/i); assert.deepEqual(result.warnings, []);
  assert.equal(isBuiltinAuthorExample(BUILTIN_AUTHOR_EXAMPLE), true);
  for (const changed of [{ ...BUILTIN_AUTHOR_EXAMPLE, id: "historical-other-profile" }, { ...BUILTIN_AUTHOR_EXAMPLE, name: "User edit" }]) {
    assert.equal(isBuiltinAuthorExample(changed), false);
    const historical = markdownManuscriptPresentation(markdown, [changed]);
    assert.doesNotMatch(historical.tex, /\\affiliation\{XXX\}/); assert.match(historical.warnings[0], /author 1: affiliation/);
  }
});

test("old task explicit empty authors are inherited by linked runs without default substitution or origin writes", async t => {
  const h = await startHarness(t, { readDefaultAuthors: async () => null });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const root = h.service.tasks.root(taskId), store = new FileRunStore(root);
  // A historical explicit empty author snapshot plus one synthetic delivered boundary.
  await store.writeJson("service/authors/authors-0001.json", { schemaVersion: 1, version: 1,
    savedAt: "2026-10-01T00:00:00.000Z", source: "user", authors: [] });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const before = await snapshotTree(root);
  const linked = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: "reference_intake" });
  assert.equal(linked.status, 201, JSON.stringify(linked.body));
  assert.deepEqual(linked.body.authors.authors, []);
  assert.equal(linked.body.authors.source, "origin_task_at_link");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  assert.equal(h.fetch.count, 1, "only the injected synthetic boundary answer was requested; linking starts no call");
});

test("raw TeX is prepared as authored and receives no injected example byline", async t => {
  const source = "\\documentclass[aps,prd,reprint]{revtex4-2}\n\\begin{document}\n\\title{Synthetic source}\n\\author{As Written}\n\\maketitle\nText.\n\\end{document}\n";
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft",
    authors: [{ ...BUILTIN_AUTHOR_EXAMPLE }], files: [{ givenName: "paper.tex", content: source }] });
  const store = new FileRunStore(root), before = await store.readBytes("service/authors/authors-0001.json");
  const prepared = await prepareManuscript(store, "manuscript_draft", delivery);
  assert.equal(prepared?.format, "revtex"); assert.equal(prepared?.authorSnapshot, null);
  const sourceFile = prepared?.compile?.files?.find(file => file.path === "paper.tex");
  assert.ok(sourceFile); assert.equal(Buffer.from(sourceFile.bytes).toString("utf8"), source);
  assert.deepEqual(await store.readBytes("service/authors/authors-0001.json"), before);
});
