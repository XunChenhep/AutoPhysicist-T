import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { legacyExportHref } from "../../../../src/lightweight/legacyExports.js";
import { clearLegacyStorage, legacyIndexStorageFor, legacyStorageFor, rememberLegacyStorageReply } from "../../../../src/lightweight/legacyClient.js";
import { createV4LabClient } from "../../../../src/v4ControlLabClient.js";
import { projectV4Summary } from "../../../../src/v4OriginalProjection.js";
import { originalWorkspaceFetch } from "../../../../src/v4OriginalApi.js";
import type { V4SessionSummary } from "../../../src/v4/types.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";

const ID = "v4-00000000-0000-4000-8000-000000000014", wireSha256 = "a".repeat(64);
function remember(fallbackUsed: boolean, revision = 51) { rememberLegacyStorageReply({ session: { id: ID, revision }, legacyStorage: {
  rootKey: "registered-copy", sessionId: ID, revision, wireSha256, storageReadOnly: true, fallbackUsed, limits: [], originalErrors: [] } }, ID); }
const normal = `/api/v4/sessions/${ID}`, prefix = `/api/v4/lightweight/legacy/registered-copy/tasks/${ID}/revisions/51/exports`;

test("only an explicitly verified external fallback gets pinned GET/anchor URLs; normal success and unknown revisions remain byte-identical", () => {
  clearLegacyStorage(); assert.equal(legacyExportHref(`${normal}/manual-request`, ID, 51), `${normal}/manual-request`);
  remember(false); assert.equal(legacyExportHref(`${normal}/manual-request`, ID, 51), `${normal}/manual-request`);
  remember(true);
  for (const suffix of ["/manual-request", "/report", "/scientific-report", "/final-delivery", "/final-delivery.txt", "/artifacts/a%3Ab", "/source-files/0", "/presentations/evidence_synthesis", "/presentations/evidence_synthesis/attempt-test/pdf", "/presentations/evidence_synthesis/attempt-test/pdf/location", "/presentations/manuscript_draft/attempt-test/source-package"])
    assert.equal(legacyExportHref(`${normal}${suffix}`, ID, 51), `${prefix}${suffix}?wireSha256=${wireSha256}`);
  assert.equal(legacyExportHref(`${normal}/manual-request`, ID, 50), `${normal}/manual-request`);
  for (const suffix of ["/commands", "/manual-response", "/evidence", "/presentations/stage?path=foreign", "/source-files/-1"])
    assert.equal(legacyExportHref(`${normal}${suffix}`, ID, 51), `${normal}${suffix}`);
  clearLegacyStorage();
});
test("the actual client uses pinned external GETs/downloads, leaves its render POST on the old guarded route, and restores original normal URLs", async () => {
  clearLegacyStorage(); remember(true); const calls: Array<{ url: string; method: string }> = [];
  const api = createV4LabClient((async (url, init) => { calls.push({ url: String(url), method: init?.method ?? "GET" }); return new Response("[]", { headers: { "Content-Type": "application/json" } }); }) as typeof fetch);
  await api.presentations(ID, "evidence_synthesis", 51); await api.presentationFileLocation(ID, "evidence_synthesis", "attempt-test", "pdf", 51);
  assert.ok(calls.every(call => call.url.startsWith(prefix) && call.method === "GET"));
  assert.equal(api.artifactHref(ID, "a:b", 51), `${prefix}/artifacts/a%3Ab?wireSha256=${wireSha256}`);
  assert.equal(api.sourceFileHref(ID, 0, 51), `${prefix}/source-files/0?wireSha256=${wireSha256}`);
  assert.equal(api.presentationFileHref(ID, "evidence_synthesis", "attempt-test", "pdf", 51), `${prefix}/presentations/evidence_synthesis/attempt-test/pdf?wireSha256=${wireSha256}`);
  await api.render(ID, "evidence_synthesis", "synthetic-request", false); assert.deepEqual(calls.at(-1), { url: `${normal}/presentations/evidence_synthesis`, method: "POST" });
  remember(false); assert.equal(api.presentationFileHref(ID, "evidence_synthesis", "attempt-test", "pdf", 51), `${normal}/presentations/evidence_synthesis/attempt-test/pdf`);
  clearLegacyStorage();
});
test("historical cards keep existing layout/download binding but cannot expose or call Generate/Retry, and original document URLs are pinned to the displayed revision", async () => {
  const card = await readFile(new URL("../../../../src/V4OriginalTools.tsx", import.meta.url), "utf8");
  assert.match(card, /if \(historical \|\| !canPresent/); assert.match(card, /: !historical && latest\?\.status !== "succeeded"/);
  assert.match(card, /sourceRevision=\{session\.revision\}/); assert.match(card, /missing files are not reconstructed/);
  assert.match(card, /api\.presentationFileLocation\(sessionId, artifact\.stageId, receipt\.attemptId, kind, sourceRevision\)/);
  const projection = await readFile(new URL("../../../../src/v4OriginalProjection.ts", import.meta.url), "utf8");
  assert.match(projection, /legacyExportHref\(`\$\{basePath\(session\.id\)\}\/source-files\/\$\{sourceIndex\}`, session\.id, session\.revision\)/);
  assert.match(projection, /legacyExportHref\(artifactPath\(session\.id, artifact\.id\), session\.id, session\.revision\)/);
});
const directory = { rootKey: "registered-copy", sessionId: ID, revision: 51, wireSha256 };
const summary = { id: ID, title: "Synthetic historical list label", revision: 51, status: "terminal", stageId: "final_report", createdAt: 1, lastObservedAt: 2,
  totalRequests: 9, artifactCount: 68, terminalKind: "evidence_insufficient" } as V4SessionSummary;
test("mechanical historical list directory is strictly bound to its row but is not adopted as a download source or protocol", () => {
  clearLegacyStorage(); const row = { ...summary, legacyIndexStorage: directory }, before = JSON.stringify(row);
  assert.deepEqual(legacyIndexStorageFor(row), directory); assert.equal(legacyStorageFor(ID), null); assert.equal(JSON.stringify(row), before);
  assert.equal(legacyIndexStorageFor(summary), null);
  assert.throws(() => projectV4Summary(summary));
  assert.equal(projectV4Summary(summary, undefined, "", true).id, ID); assert.equal(JSON.stringify(row), before);
  for (const change of [{ sessionId: "v4-other" }, { revision: 50 }, { rootKey: "../foreign" }, { wireSha256: "bad" }, { extraScientificAcceptance: true }])
    assert.throws(() => legacyIndexStorageFor({ ...row, legacyIndexStorage: { ...directory, ...change } }), /source directory/);
  assert.equal(legacyStorageFor(ID), null);
});
for (const scenario of [
  { name: "flag-on valid directory", flag: true, located: true, normal: false, listed: true },
  { name: "flag-on no directory", flag: true, located: false, normal: false, listed: false },
  { name: "flag-off directory", flag: false, located: true, normal: false, listed: false },
  { name: "normal protocol without directory", flag: false, located: false, normal: true, listed: true },
]) test(`actual sidebar adapter preserves ${scenario.name} and never writes a source protocol or adopts an export source`, async t => {
  const row = { ...summary, ...(scenario.normal ? { stageProtocolId: "manual-research-v1" } : {}), ...(scenario.located ? { legacyIndexStorage: directory } : {}) }, before = JSON.stringify(row), calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input); calls.push(url); assert.equal(init.method ?? "GET", "GET"); assert.equal(init.body, undefined);
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/synthetic-workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: scenario.flag });
    if (url === "/api/v4/sessions") return json({ sessions: [row], issues: [] });
    if (url === "/api/v4/lightweight/tasks") return json([]);
    if (url === "/api/v4/workspace/metadata") return json({ revision: 0, items: [] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    throw new Error(`Unexpected listing request: ${url}`);
  });
  const body = await (await originalWorkspaceFetch("/api/bootstrap")).json(); assert.equal(body.sessions.some((item: { id: string }) => item.id === ID), scenario.listed);
  assert.equal(legacyStorageFor(ID), null); assert.equal(JSON.stringify(row), before); assert.ok(calls.every(url => !url.includes("/legacy/")));
  if (scenario.listed) assert.equal(body.sessions[0].stageProtocolId, undefined, "no old scientific protocol is manufactured into the summary projection");
});

for (const [index, scenario] of [
  { name: "inactive stored archive stays hidden", status: "terminal", activeAttemptId: null, listed: false },
  { name: "stored running archive remains visible", status: "running", activeAttemptId: null, listed: true },
  { name: "stored active attempt remains visible", status: "paused", activeAttemptId: "attempt-synthetic", listed: true },
  { name: "foreign root refuses without guessing", changedSource: { rootKey: "foreign-root" }, error: /different or invalid revision/ },
  { name: "foreign session refuses without guessing", changedSession: { id: "v4-other" }, error: /different or invalid revision/ },
  { name: "different revision refuses", changedSource: { revision: 50 }, error: /different or invalid revision/ },
  { name: "changed wire pin refuses", changedSource: { wireSha256: "b".repeat(64) }, error: /differs from its stored revision/ },
  { name: "real facts I/O failure is retained", readError: true, error: /synthetic EIO retained/ },
].entries()) test(`archived sidebar directory: ${scenario.name}, without an old protocol or held source`, async t => {
  const row = { ...summary, legacyIndexStorage: directory }, stored = { id: ID, revision: 51, status: scenario.status ?? "terminal",
    activeAttemptId: scenario.activeAttemptId ?? null, ...scenario.changedSession }, before = JSON.stringify({ row, stored }), calls: string[] = [];
  const factsPath = `/api/v4/lightweight/legacy/registered-copy/tasks/${ID}/revisions/51`;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input); calls.push(url); assert.equal(init.method ?? "GET", "GET"); assert.equal(init.body, undefined);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/synthetic-workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [row], issues: [] });
    if (url === "/api/v4/lightweight/tasks") return json([]);
    if (url === "/api/v4/workspace/metadata") return json({ revision: 1000 + index, items: [{ sessionId: ID, archived: true }] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    if (url === factsPath) return scenario.readError ? json({ error: "synthetic EIO retained" }, 500) : json({ storageReadOnly: true,
      source: { ...directory, ...scenario.changedSource }, session: stored, limits: [], originalErrors: [] });
    throw new Error(`Unexpected archived listing request: ${url}`);
  });
  const body = await (await originalWorkspaceFetch("/api/bootstrap")).json();
  assert.equal(body.sessions.some((item: { id: string }) => item.id === ID), scenario.listed ?? false);
  if (scenario.error) assert.match(body.workspaceListNotice.message, scenario.error);
  else assert.equal(body.workspaceListNotice, undefined);
  assert.equal(calls.filter(url => url === factsPath).length, 1);
  assert.ok(calls.every(url => !url.endsWith(`/sessions/${ID}`) && !url.endsWith("/legacy/roots")));
  assert.equal(legacyStorageFor(ID), null); assert.equal(JSON.stringify({ row, stored }), before);
});
test("flag-off archived normal rows retain the original raw-session protocol gate", async t => {
  const row = { ...summary, stageProtocolId: "manual-research-v1", legacyIndexStorage: directory }, calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input); calls.push(url); assert.equal(init.method ?? "GET", "GET");
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/synthetic-workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: false });
    if (url === "/api/v4/sessions") return json({ sessions: [row], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ revision: 1008, items: [{ sessionId: ID, archived: true }] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    if (url === `/api/v4/sessions/${ID}`) return json({ id: ID, revision: 51, status: "running" });
    throw new Error(`Unexpected normal archived request: ${url}`);
  });
  await assert.rejects(originalWorkspaceFetch("/api/bootstrap"), /another project or protocol/);
  assert.ok(calls.includes(`/api/v4/sessions/${ID}`)); assert.ok(calls.every(url => !url.includes("/legacy/"))); assert.equal(legacyStorageFor(ID), null);
});
