// User tool requests through the tools route with the real source tools (M7; M5 route): the request is
// read as leniently as a model's, one that cannot be executed is rejected with every problem named and
// nothing runs, the files it produces are registered as requested by the user, a tool this build does not
// carry out is recorded as not executed; and when the tool ran but its record could not be written, the
// answer says the tool ran and names its files instead of "the operation did not complete" (the M5 known
// limitation, closed in M7). Stop and Cancel end a user tool request in flight, and so does its total time
// limit: it is returned as interrupted and sends nothing more (M7 review; charter 9.3). HTTP on 127.0.0.1 port 0 only (the route harness): the deny-network shim is not
// loaded here because the harness itself speaks HTTP over loopback; every source response is injected bytes
// (FixtureTransport), and the harness's model fetch must stay unused.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FileRunStore } from "../../src/lightweight/store.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { waitFor } from "./helpers/scriptedProvider.js";
import { atomFeed, toolsFixture } from "./helpers/sourceFixtures.js";
import { readJson, readJsonLines } from "./helpers/taskFixture.js";

test("a user search runs through the source tools: lenient parameters, a registered file requested by the user, the output kept out of the record; an unexecutable request is rejected and runs nothing; python is recorded as not executed", async t => {
  const f = await toolsFixture(t, () => ({ body: atomFeed([{ id: "2401.00001", title: "Synthetic", summary: "abstract" }]) }));
  const h = await startHarness(t, { tools: f.tools });
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "search", params: { provider: "arxiv", q: "holographic QCD", maxResults: 900 } });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const operation = answer.body.operation;
  assert.deepEqual([operation.origin, operation.status, operation.executed], ["user", "completed", { tool: "search", provider: "arxiv", query: "holographic QCD", maxResults: 50 }]);
  assert.deepEqual(operation.params, { provider: "arxiv", q: "holographic QCD", maxResults: 900 }, "the params as sent are kept");
  assert.ok(operation.notes.some((note: string) => /q was read as query/.test(note)) && operation.notes.some((note: string) => /900 is outside 1\.\.50; 50 was used/.test(note)));
  assert.equal(operation.output, undefined);
  assert.match(operation.outputPath, /^service\/user-tools\/user-tool-[0-9a-f-]+\.output\.txt$/);
  const [file] = await readFileRegistry(new FileRunStore(root));
  assert.deepEqual([file.origin, file.requestedBy, file.operation?.opId], ["retrieved", "user", operation.operationId]);
  assert.equal(f.transport.count, 1);
  // Unexecutable: rejected with every problem named, nothing runs, nothing recorded.
  const rejected = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "read_file", params: { path: "service/authors/authors-0001.json" } });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.rejection.checkId, "operation-input-invalid");
  assert.match(rejected.body.rejection.location, /tool request: key path/);
  assert.match(rejected.body.rejection.acceptable, /outside service\//);
  const missing = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "acquire", params: { url: "https://example.org/x.pdf", colour: 1 } });
  assert.equal(missing.status, 409);
  assert.match(missing.body.rejection.acceptable, /an arXiv identifier or an arxiv\.org abs, pdf or src URL/);
  const python = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "python", params: { entrypoint: "working/main.py" } });
  assert.deepEqual([python.status, python.body.operation.status], [201, "not_executed"]);
  // This fixture's executor is the source tools alone (program execution is joined to them in mount.ts, M11a).
  assert.match(python.body.operation.summary, /this service does not carry out python \(its tools are search, acquire, extract_source, list_files, read_file, write_file\)/);
  assert.equal(f.transport.count, 1, "nothing else was sent");
  assert.deepEqual((await readJsonLines<{ status: string }>(root, "service/user-tools.jsonl")).map(line => line.status), ["completed", "not_executed"]);
  assert.equal(h.fetch.count, 0, "no model call");
});

// Both writes of the record are injected (M7 review): the text output service/user-tools/<id>.output.txt, written first, and the line of
// service/user-tools.jsonl.
for (const [target, mode] of [["record", "fail"], ["record", "crash"], ["output", "fail"], ["output", "crash"]] as const) {
  test(`a user tool that ran but whose record could not be written (${mode} at the ${target === "record" ? "record line" : "text output"}): the answer says the tool ran and names its files; it never says the operation did not complete`, async t => {
    const inject = armedInjector(relative => (target === "record" ? relative === "service/user-tools.jsonl" : /^service\/user-tools\/user-tool-[0-9a-f-]+\.output\.txt$/.test(relative)));
    const f = await toolsFixture(t, () => ({ body: atomFeed([]) }));
    const h = await startHarness(t, { tools: f.tools, store: { beforeWrite: inject.hook } });
    const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
    inject.arm(0, mode);
    const answer = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "search", params: { query: "synthetic" } });
    assert.ok(inject.state.fired, "the injected write was reached");
    inject.disarm();
    assert.equal(answer.status, 500);
    assert.deepEqual([answer.body.cause, answer.body.toolExecuted], ["storage_io", true]);
    assert.match(answer.body.error, /^The search request was executed \(completed: arXiv returned 0 records/);
    assert.match(answer.body.error, /The files it produced are kept: sources\/search-arxiv-[0-9a-f]{8}\/results\.md/);
    assert.match(answer.body.error, /Its record could not be saved in service\/user-tools\.jsonl: .*sending the same request again runs the tool again\.$/);
    assert.doesNotMatch(answer.body.error, /did not complete/);
    if (target === "output") assert.match(answer.body.error, /Its record could not be saved in service\/user-tools\.jsonl: Task file write failed for service\/user-tools\/user-tool-[0-9a-f-]+\.output\.txt/);
    assert.equal(answer.body.operation.status, "completed");
    assert.equal(f.transport.count, 1);
    const root = path.join(h.appData, "lightweight", "tasks", taskId);
    assert.equal((await readFileRegistry(new FileRunStore(root))).length, 1, "the files the tool produced are registered");
    assert.deepEqual(await readJsonLines(root, "service/user-tools.jsonl"), [], "and it is not listed among the tool operations");
  });
}

for (const control of ["cancel", "stop"] as const) {
  test(`${control === "cancel" ? "Cancel" : "Stop"} ends a user tool request in flight: the waiting download is aborted, the request is answered at once as interrupted and recorded, and nothing more is sent (M7 review)`, async t => {
    const f = await toolsFixture(t, () => ({ hang: true }));
    const h = await startHarness(t, { tools: f.tools });
    const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
    const pending = h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "acquire", params: { url: "2401.00001" } });
    await waitFor(() => f.transport.count === 1);
    const stoppedAt = Date.now();
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/${control}`, {})).status, 200);
    const answer = await pending;
    assert.ok(Date.now() - stoppedAt < 3000, `answered ${Date.now() - stoppedAt} ms after ${control}`);
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.equal(answer.body.operation.status, "interrupted");
    assert.match(answer.body.operation.summary, /^The request was interrupted: the user stopped the run while it was running/);
    assert.equal(f.transport.count, 1, "no attempt after the stop");
    const root = path.join(h.appData, "lightweight", "tasks", taskId);
    assert.deepEqual((await readJsonLines<{ status: string }>(root, "service/user-tools.jsonl")).map(line => line.status), ["interrupted"]);
    assert.equal(h.fetch.count, 0, "no model call");
  });
}

test("a user tool request has a bounded total time: one still waiting at the limit is aborted and answered as interrupted, saying so (M7 review)", async t => {
  const f = await toolsFixture(t, () => ({ hang: true }));
  const h = await startHarness(t, { tools: f.tools, userToolLimitMs: 1000 });
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const startedAt = Date.now();
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "acquire", params: { url: "2401.00001" } });
  assert.ok(Date.now() - startedAt < 5000, `answered after ${Date.now() - startedAt} ms`);
  assert.equal(answer.status, 201);
  assert.equal(answer.body.operation.status, "interrupted");
  assert.match(answer.body.operation.summary, /^The request was interrupted: it did not end within 1 s, the time limit of a user tool request/);
  assert.equal(f.transport.count, 1);
  // The run itself was not stopped: a user tool's time limit is not a stop of the run.
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  assert.equal((await readJson<{ request: string }>(root, "control.json").catch(() => ({ request: "none" }))).request, "none");
});

test("M7 review: a rejected author save names the position, the field and the rule broken, never an author's details; no file outside service/ holds the e-mail address, and list_files and read_file of run/ never show it", async t => {
  const f = await toolsFixture(t, () => ({ body: atomFeed([]) }));
  const h = await startHarness(t, { tools: f.tools });
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  const email = "synthetic.rejected.author@example.invalid";
  const author = { id: "a1", name: "Synthetic Author", affiliation: "Synthetic Lab", address: "Synthetic address 1", email, orcid: "0000-0000-0000-0000", fund: "Synthetic fund" };
  const cases: [unknown, string, RegExp][] = [
    [[{ ...author, phone: "000" }], "authors[0]", /^an unknown key: phone$/],
    [[{ ...author, affiliation: "Synthetic\fLab" }], "authors[0].affiliation", /^text with the control character U\+000C at character 10$/],
    [[author, { ...author }], "authors[1].id", /^the same id as authors\[0\]$/],
    [[{ ...author, email: `${email}${"x".repeat(2000)}` }], "authors[0].email", /^text of 2041 characters, longer than 2000$/],
    [[{ ...author, name: 7 }], "authors[0].name", /^a number, not text$/],
    [[{ ...author, [email]: "x" }], "authors[0]", /^an unknown key: \(a key that is not a field name\)$/],
    [Array.from({ length: 51 }, (_unused, index) => ({ ...author, id: `a${index}` })), "authors", /^a list of 51 profiles$/],
    [{ ...author }, "authors", /^an object, not a list$/],
  ];
  for (const [authors, location, value] of cases) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors });
    assert.equal(answer.status, 409, location);
    assert.deepEqual([answer.body.rejection.checkId, answer.body.rejection.location], ["operation-input-invalid", location]);
    assert.match(answer.body.rejection.value, value);
    assert.ok(!JSON.stringify(answer.body).includes(email) && !JSON.stringify(answer.body).includes("Synthetic address"), `${location}: the answer holds no author detail`);
  }
  const events = await readJsonLines<{ kind: string; detail?: string }>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "rejection").length, cases.length, "every rejection is recorded");
  // No task file outside service/ holds an author detail; the tools see run/ as the model would.
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const relative = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (relative.startsWith("service/")) continue;
    const text = await fs.readFile(path.join(root, relative), "utf8");
    assert.ok(!text.includes(email) && !text.includes("Synthetic address"), `${relative} holds no author detail`);
  }
  const listing = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "list_files", params: { path: "run" } });
  assert.match(listing.body.operation.summary, /entr(?:y|ies) in run/);
  const read = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "read_file", params: { path: "run/events.jsonl" } });
  assert.equal(read.body.operation.status, "completed");
  const output = await fs.readFile(path.join(root, read.body.operation.outputPath), "utf8");
  assert.match(output, /authors\[0\]: an unknown key: phone\. Acceptable:/, "the rule broken is what the record keeps");
  assert.ok(!output.includes(email) && !output.includes("Synthetic Author"), "read_file of run/events.jsonl shows no author detail");
  assert.equal(h.fetch.count, 0, "no model call");
});
