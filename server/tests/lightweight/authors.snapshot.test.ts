// M6 feature list rows FP-AU05 and FP-AU08 (HTTP layer, in-process express on 127.0.0.1:0): each task keeps its
// own versioned author snapshot, and changing the default authors rewrites no existing snapshot and no delivered
// reading version (the manuscript PDF itself arrives in M13a; the reading PDFs of delivered stages stand in here). M13a B3: the manuscript
// PDF of a constructed Manuscript Draft (helpers/manuscriptPdf.ts) is typeset with the task's own snapshot and never rewritten by a change
// of the defaults or of the snapshot (decisions D11, D12).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { DEFAULT_AUTHORS, LW, MODEL, startHarness } from "./helpers/lightweightHttp.js";
import { constructManuscriptDelivery } from "./helpers/manuscriptPdf.js";

const author = (name: string) => ({ id: `author-${name.toLowerCase().replace(/\W+/g, "-")}`, name, affiliation: "Synthetic Institute", address: "", email: "", orcid: "", fund: "" });
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function harness(t: test.TestContext) {
  let defaults: unknown[] = structuredClone(DEFAULT_AUTHORS);
  const h = await startHarness(t, { readDefaultAuthors: async () => structuredClone(defaults), saveDefaultAuthors: async authors => { defaults = structuredClone(authors); } });
  return { h, defaults: () => defaults };
}

test("FP-AU05 snapshot versions increment and stay per task", async t => {
  const { h } = await harness(t);
  const a = (await h.call("POST", `${LW}/tasks`, { title: "A" })).body.task.taskId as string;
  const b = (await h.call("POST", `${LW}/tasks`, { title: "B" })).body.task.taskId as string;
  for (const [taskId, names] of [[a, ["A one", "A two"]], [b, ["B one"]]] as const)
    for (const name of names) assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: [author(name)] })).status, 200);
  const viewA = (await h.call("GET", `${LW}/tasks/${a}/authors`)).body, viewB = (await h.call("GET", `${LW}/tasks/${b}/authors`)).body;
  assert.deepEqual([viewA.snapshot.version, viewA.versions], [3, [1, 2, 3]]);
  assert.deepEqual([viewB.snapshot.version, viewB.versions], [2, [1, 2]]);
  assert.equal(viewA.snapshot.authors[0].name, "A two");
  assert.equal(viewB.snapshot.authors[0].name, "B one");
  // Earlier versions are kept as written.
  const first = JSON.parse(await fs.readFile(path.join(h.appData, "lightweight", "tasks", a, "service", "authors", "authors-0002.json"), "utf8"));
  assert.equal(first.authors[0].name, "A one");
  assert.equal(h.fetch.count, 0);
});

test("FP-AU08 changing defaults leaves existing snapshots and manuscript PDFs unchanged", async t => {
  const { h, defaults } = await harness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Delivered" })).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: MODEL.id })).status, 202);
  await h.service.idle();
  for (let tries = 0; tries < 50 && (await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries[0]?.pdf.status !== "available"; tries++) await new Promise(resolve => setTimeout(resolve, 50));
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.deliveries[0].pdf.status, "available");
  const pdfPath = path.join(root, view.deliveries[0].pdf.current.pdfPath);
  const snapshotPath = path.join(root, "service", "authors", "authors-0001.json");
  const before = { pdf: sha(await fs.readFile(pdfPath)), snapshot: sha(await fs.readFile(snapshotPath)), authors: await fs.readdir(path.dirname(snapshotPath)) };
  const saved = await h.call("PUT", `${LW}/author-defaults`, { authors: [author("New Default")] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((defaults()[0] as { name: string }).name, "New Default");
  assert.deepEqual({ pdf: sha(await fs.readFile(pdfPath)), snapshot: sha(await fs.readFile(snapshotPath)), authors: await fs.readdir(path.dirname(snapshotPath)) }, before,
    "the task's snapshot and its delivered reading PDF are unchanged");
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/authors`)).body.snapshot.authors[0].name, DEFAULT_AUTHORS[0].name);
  // A new task starts from the new defaults.
  const next = (await h.call("POST", `${LW}/tasks`, { title: "Next" })).body;
  assert.equal(next.authors.authors[0].name, "New Default");
});

/** A Manuscript Draft constructed in a task of the harness (its body registered as a Markdown manuscript), and its manuscript PDF made. */
async function draftManuscriptPdf(h: Awaited<ReturnType<typeof harness>>["h"], taskId: string) {
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  await constructManuscriptDelivery(root, { stageId: "manuscript_draft", body: "# A constructed draft\n\n## Abstract\n\nA fixture.\n" });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript/regenerate`)).status, 202);
  await h.service.idle(taskId);
  return root;
}
const manuscriptAttempts = async (h: Awaited<ReturnType<typeof harness>>["h"], taskId: string) =>
  (await h.call("GET", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript`)).body.status.attempts as { attemptId: string; texPath: string; pdfPath: string; authorSnapshot: { path: string; version: number; sha256: string } }[];

test("FP-AU05 snapshot versions increment and stay per task: the manuscript PDF of each task is typeset with that task's own latest author snapshot, recorded with its version and copied into the attempt (M13a B3, decision D11)", async t => {
  const { h } = await harness(t);
  const a = (await h.call("POST", `${LW}/tasks`, { title: "A" })).body.task.taskId as string;
  const b = (await h.call("POST", `${LW}/tasks`, { title: "B" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${a}/authors`, { authors: [author("A Author")] })).status, 200);
  for (const [taskId, name, version] of [[a, "A Author", 2], [b, DEFAULT_AUTHORS[0].name, 1]] as const) {
    const root = await draftManuscriptPdf(h, taskId);
    const [attempt] = await manuscriptAttempts(h, taskId);
    assert.equal(attempt.authorSnapshot.version, version);
    assert.ok((await fs.readFile(path.join(root, attempt.texPath), "utf8")).includes(`\\author{${name}}`), `${taskId} is typeset with its own authors`);
    assert.deepEqual(await fs.readFile(path.join(root, path.posix.dirname(path.posix.dirname(attempt.texPath)), "author-snapshot.json")), await fs.readFile(path.join(root, attempt.authorSnapshot.path)));
  }
  assert.equal(h.fetch.count, 0);
});

test("FP-AU08 changing defaults leaves existing snapshots and manuscript PDFs unchanged: after the default authors and then the task's own authors change, the earlier manuscript PDF attempt (its TeX and PDF bytes) is unchanged and nothing is compiled again by itself; only a regenerate makes a new attempt with the task's new snapshot (M13a B3, decision D12)", async t => {
  const { h } = await harness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Draft" })).body.task.taskId as string;
  const root = await draftManuscriptPdf(h, taskId);
  const [first] = await manuscriptAttempts(h, taskId);
  const bytesOf = async () => ({ tex: sha(await fs.readFile(path.join(root, first.texPath))), pdf: sha(await fs.readFile(path.join(root, first.pdfPath))) });
  const before = await bytesOf();
  assert.equal((await h.call("PUT", `${LW}/author-defaults`, { authors: [author("New Default")] })).status, 200);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: [author("Own Change")] })).status, 200);
  await h.service.idle(taskId);
  assert.deepEqual(await bytesOf(), before, "the earlier manuscript PDF and its TeX are unchanged");
  assert.equal((await manuscriptAttempts(h, taskId)).length, 1, "nothing was compiled again by itself");
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries.find((item: { stageId: string }) => item.stageId === "manuscript_draft").manuscriptPdf.authorSnapshot.note,
    "made with the task's author snapshot version 1; the task's author snapshot is now version 2 (regenerate the manuscript PDF to use it)");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript/regenerate`)).status, 202);
  await h.service.idle(taskId);
  const [, second] = await manuscriptAttempts(h, taskId);
  assert.equal(second.authorSnapshot.version, 2);
  assert.ok((await fs.readFile(path.join(root, second.texPath), "utf8")).includes("\\author{Own Change}"));
  assert.ok(!(await fs.readFile(path.join(root, second.texPath), "utf8")).includes("New Default"), "the defaults are not the task's snapshot");
  assert.deepEqual(await bytesOf(), before);
  assert.equal(h.fetch.count, 0);
});
