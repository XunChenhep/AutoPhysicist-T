// SYNTHETIC DELIVERY-ACCESS FIXTURES ONLY - NOT RESEARCH. No compiler,
// scientific model, Native, remote API, DeepSeek or export request is invoked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import PDFDocument from "pdfkit";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { checkToolEntries, type ToolName } from "../../src/lightweight/toolRequests.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, currentManuscriptPresentationAccess } from "../../src/lightweight/request.js";
import { readReadingRecords } from "../../src/lightweight/provenance.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { constructedManuscriptTask, constructManuscriptDelivery, syntheticPng } from "./helpers/manuscriptPdf.js";
import { fakePdfExtractor, toolsFixture } from "./helpers/sourceFixtures.js";
import { shortNameOf } from "./helpers/shortNames.js";
import { ScriptedProvider, SYNTHETIC, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { newTask, snapshotTree } from "./helpers/taskFixture.js";
import { toolBlock } from "./helpers/scriptedTools.js";

const BODY = `# Synthetic delivery access manuscript\n\n${SYNTHETIC}\n\nNo scientific contribution, evidence or publication claim is made.\n`;
const SOURCE = "stages/22-manuscript_draft/body.md";
const DIRECTORY = "presentations/22-manuscript_draft/manuscript";
const STATUS = `${DIRECTORY}/status.json`;
const PDF = `${DIRECTORY}/attempt-synthetic/manuscript.pdf`;
const WARNING = "SYNTHETIC_PRESENTATION_WARNING: unsupported formula retained as literal source; fidelity not established.";
const now = "2026-10-16T01:00:00.000Z";
const sha256 = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

const CURRENT_LOG = `${DIRECTORY}/attempt-synthetic/compile.log`;
const ACTUAL_LOG = "SYNTHETIC COMPILER OUTPUT - NOT RESEARCH\n! Fatal error: synthetic diagnostic.\nOverfull \\hbox (12.3pt too wide) at lines 8--9\nLaTeX Warning: Reference `fixture' undefined on input line 10.\n";
async function contentFixture(t: Parameters<typeof fixture>[0]) {
  const f = await fixture(t);
  await f.store.writeText(PDF, "%PDF-1.4\nSYNTHETIC PRESENTATION BYTES ONLY\n%%EOF\n");
  await f.store.writeText(CURRENT_LOG, ACTUAL_LOG);
  const status = metadata(f.sourceSha, { attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: PDF,
    renderer: "synthetic-renderer", logPath: CURRENT_LOG, warnings: [], inputs: [{ path: SOURCE, sha256: f.sourceSha }] }] });
  await f.store.writeJson(STATUS, status);
  const tools = (await toolsFixture(t, () => { throw new Error("No network is authorized"); }, { pdfExtractor: fakePdfExtractor(["Synthetic first page text.", ""]) })).tools;
  let n = 0;
  const run = (tool: ToolName, target: string, params: Record<string, unknown> = {}) => tools.execute({
    opId: `call-00000000-0000-4000-8000-00000000a344-op-${String(++n).padStart(2, "0")}`,
    callId: "call-00000000-0000-4000-8000-00000000a344", stageId: "manuscript_review", position: n,
    taskRoot: f.root, tool, params: { path: target, ...params }, signal: new AbortController().signal });
  return { ...f, status, run };
}

test("M344 the production PDF extractor reads a selected neutral two-page PDF and read_file supplies its actual page-marked text, never pixel proof", async t => {
  const { root, store } = await contentFixture(t);
  const doc = new PDFDocument(), chunks: Buffer[] = [];
  const made = new Promise<Buffer>((resolve, reject) => { doc.on("data", chunk => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  doc.text("Synthetic selected PDF first page."); doc.addPage(); doc.text("Synthetic selected PDF second page."); doc.end();
  await store.writeText(PDF, await made);
  const original = await store.readBytes(PDF);
  const tools = (await toolsFixture(t, () => { throw new Error("No network is authorized"); })).tools;
  const op = { callId: "call-00000000-0000-4000-8000-00000000b344", stageId: "manuscript_review" as const,
    taskRoot: root, position: 1, signal: new AbortController().signal };
  const extracted = await tools.execute({ ...op, opId: `${op.callId}-op-01`, tool: "extract_source", params: { path: PDF } });
  assert.equal(extracted.outcome, "completed", extracted.summary);
  assert.match(extracted.summary, /not rendered page pixels/);
  const text = extracted.files!.find(file => file.endsWith("pdf-text.txt"))!;
  const read = await tools.execute({ ...op, opId: `${op.callId}-op-02`, tool: "read_file", params: { path: text } });
  assert.equal(read.outcome, "completed", read.summary);
  assert.match(read.output!, /PDF page 1 of 2.*Synthetic selected PDF first page.*PDF page 2 of 2.*Synthetic selected PDF second page/s);
  assert.ok(read.output!.includes("1| ----- PDF page 1 of 2 -----"));
  assert.deepEqual(await store.readBytes(PDF), original);
});

test("M344 current saved compiler diagnostics reach the actual request summary and bounded read_file without changing source/PDF/log bytes", async t => {
  const { root, store, run } = await contentFixture(t), before = await snapshotTree(root);
  const section = presentation(await summarize(root));
  assert.match(section, /Actual saved compiler-log excerpt/);
  assert.ok(section.includes("! Fatal error: synthetic diagnostic.") && section.includes("Overfull \\hbox") && section.includes("Reference `fixture' undefined"));
  assert.match(section, /supplied 4 of 4 lines/);
  assert.match(section, /page pixels.*Actual visual inspection/s);
  assert.doesNotMatch(section, /Its contents are not read by this summary/);
  assert.deepEqual(await snapshotTree(root), before, "summary reads preserve every original file");
  const read = await run("read_file", CURRENT_LOG, { startLine: 2, endLine: 3 });
  assert.equal(read.outcome, "completed", read.summary);
  assert.match(read.output!, /2\| ! Fatal error/);
  assert.match(read.output!, /3\| Overfull/);
  assert.doesNotMatch(read.output!, /Reference `fixture'/);
  assert.match(read.summary, /not page-pixel inspection/);
  const records = await readReadingRecords(store);
  assert.deepEqual(records.map(row => [row.path, row.startLine, row.endLine, row.sha256]), [[CURRENT_LOG, 2, 3, sha256(ACTUAL_LOG)]]);
  for (const name of [SOURCE, PDF, CURRENT_LOG, STATUS]) assert.equal((await snapshotTree(root))[name], before[name], `${name} remains byte-identical`);
});

test("M344 current PDF extraction supplies page-marked text with partial/visual boundaries, preserves originals and refuses stale derived text", async t => {
  const { root, store, run, status } = await contentFixture(t), before = await snapshotTree(root);
  const extracted = await run("extract_source", PDF, { startLine: 1, endLine: 20, fileName: "forged.tex" });
  assert.equal(extracted.outcome, "completed", extracted.summary);
  assert.match(extracted.output!, /PDF page 1 of 2/);
  assert.match(extracted.output!, /Synthetic first page text/);
  assert.match(extracted.output!, /PDF page 2 gave no text/);
  assert.match(extracted.summary, /partial.*not rendered page pixels/s);
  const derived = extracted.files!.find(file => file.endsWith("pdf-text.txt"))!;
  assert.match(derived, /^sources\/extract-current-manuscript-/);
  assert.equal((await run("read_file", derived)).outcome, "completed");
  assert.equal((await run("extract_source", derived)).outcome, "failed", "protected presentation text is not re-extracted into an unbound generic derivative");
  for (const name of [SOURCE, PDF, CURRENT_LOG, STATUS]) assert.equal((await snapshotTree(root))[name], before[name], `${name} remains byte-identical`);
  await store.writeJson(STATUS, { ...status, status: "pending" });
  assert.equal((await run("read_file", derived)).outcome, "failed", "old extraction cannot impersonate the current PDF");
  assert.equal((await run("read_file", derived.toUpperCase())).outcome, "failed", "case aliases do not bypass extraction freshness");
});

test("M344 only read_file and extract_source admit candidate presentation files; directories, source copies, snapshots and writes remain excluded", () => {
  for (const [tool, target, accepted] of [["read_file", CURRENT_LOG, true], ["extract_source", PDF, true], ["read_file", PDF, true],
    ["extract_source", CURRENT_LOG, false], ["list_files", DIRECTORY, false], ["list_files", `${DIRECTORY}/attempt-synthetic`, false],
    ["read_file", STATUS, false], ["read_file", `${DIRECTORY}/attempt-synthetic/source/manuscript.tex`, false],
    ["read_file", `${DIRECTORY}/attempt-synthetic/author-snapshot.json`, false], ["read_file", `./${CURRENT_LOG}`, false],
    ["read_file", CURRENT_LOG.replace("presentations/", "presentations//"), false], ["write_file", CURRENT_LOG, false],
    ["python", CURRENT_LOG, false], ["read_file", `history/r/${CURRENT_LOG}`, false], ["read_file", `inherited/${PDF}`, false]] as const) {
    const checked = checkToolEntries([{ tool, path: target, content: "must not write" }], [tool])[0];
    assert.equal(checked.executable, accepted, `${tool} ${target}`);
  }
});

for (const defect of ["stale_hash", "missing_hash", "unregistered_edit", "forged_task", "wrong_stage", "duplicate_attempt", "foreign_pdf", "foreign_log", "older_attempt", "pending", "missing_status"] as const) {
  test(`M344 missing/stale/forged presentation identities supply no protected bytes: ${defect}`, async t => {
    const { root, store, status, run } = await contentFixture(t);
    const changed = structuredClone(status);
    if (defect === "stale_hash") changed.attempts[0].inputs[0].sha256 = "f".repeat(64);
    if (defect === "missing_hash") changed.attempts[0].inputs = [];
    if (defect === "duplicate_attempt") changed.attempts.push(structuredClone(changed.attempts[0]));
    if (defect === "wrong_stage") changed.stageId = "journal_fit_review";
    if (defect === "foreign_pdf") changed.current.pdfPath = "service/private.pdf";
    if (defect === "foreign_log") changed.attempts[0].logPath = "service/private.log";
    if (defect === "older_attempt") changed.attempts.push({ ...changed.attempts[0], attemptId: "attempt-new", status: "pending" });
    if (defect === "pending") changed.status = "pending";
    if (defect === "unregistered_edit") await store.writeText(SOURCE, `${BODY}UNREGISTERED CHANGE\n`);
    if (defect === "forged_task") await store.writeJson("task.json", { flowId: "forged", taskId: path.basename(root) });
    await store.writeJson(STATUS, changed);
    if (defect === "missing_status") await fs.unlink(path.join(root, STATUS));
    const before = await snapshotTree(root), read = await run("read_file", CURRENT_LOG);
    assert.equal(read.outcome, "failed", read.summary);
    assert.equal(read.output, undefined);
    assert.deepEqual(await readReadingRecords(store), [], "a rejected identity is never recorded as supplied");
    assert.deepEqual(await snapshotTree(root), before, "rejection never rewrites protected records");
  });
}

test("M344 a latest failed attempt exposes its bound real log, never an older successful PDF/log", async t => {
  const { root, store, status, sourceSha, run } = await contentFixture(t), failedLog = `${DIRECTORY}/attempt-failed/compile.log`;
  await store.writeText(failedLog, "! Fatal error: latest synthetic compilation failed.\nNo pages of output.\n");
  await store.writeJson(STATUS, { ...status, status: "failed", attempts: [...status.attempts,
    { attemptId: "attempt-failed", status: "failed", pdfPath: null, logPath: failedLog, inputs: [{ path: SOURCE, sha256: sourceSha }] }] });
  const access = await currentManuscriptPresentationAccess(store, "manuscript_review");
  assert.deepEqual(access, { kind: "available", attemptId: "attempt-failed", status: "failed", pdfPath: null, logPath: failedLog });
  assert.equal((await run("read_file", failedLog)).outcome, "completed");
  assert.equal((await run("read_file", CURRENT_LOG)).outcome, "failed");
  assert.equal((await run("extract_source", PDF)).outcome, "failed");
  const section = presentation(await summarize(root));
  assert.match(section, /latest presentation diagnostic attempt: attempt-failed; recorded status failed/);
  assert.match(section, /latest synthetic compilation failed/);
  assert.match(section, /latest matching attempt has no available PDF/);
  assert.doesNotMatch(section, /Actual saved compiler-log excerpt \([^\n]*attempt-synthetic/);
  await store.writeJson(STATUS, { ...status, status: "failed", current: null, attempts: [...status.attempts,
    { attemptId: "attempt-failed", status: "failed", pdfPath: null, logPath: failedLog, inputs: [{ path: SOURCE, sha256: sourceSha }] }] });
  assert.equal((await run("read_file", failedLog)).outcome, "completed", "a failed compile needs no older current PDF pointer to expose its bound log");
});

test("M344 alias, junction, other-task and service paths cannot open a current protected log or PDF", async t => {
  const { root, store, run } = await contentFixture(t);
  await store.writeText("working/retained.txt", "SYNTHETIC HEALTHY TASK FILE\n");
  await fs.symlink(path.join(root, DIRECTORY), path.join(root, "working/presentation-link"), "junction");
  for (const target of [CURRENT_LOG.toUpperCase(), `./${CURRENT_LOG}`, `working/../${CURRENT_LOG}`, `${DIRECTORY}./attempt-synthetic/compile.log`,
    "working/presentation-link/attempt-synthetic/compile.log", "service/authors/authors-0001.json", `../other-task/${CURRENT_LOG}`]) {
    const read = await run("read_file", target);
    assert.equal(read.outcome, "failed", `${target}: ${read.summary}`);
    assert.equal(read.output, undefined);
  }
  const short = shortNameOf(root, "presentations");
  if (short) assert.equal((await run("read_file", CURRENT_LOG.replace("presentations", short))).outcome, "failed");
  else t.diagnostic("No 8.3 presentations alias on fixture volume; no alias support is assumed.");
  const healthy = await run("read_file", "working/retained.txt");
  assert.equal(healthy.outcome, "completed");
  assert.match(healthy.output!, /HEALTHY TASK FILE/);
  await fs.rename(path.join(root, `${DIRECTORY}/attempt-synthetic`), path.join(root, "working/redirected-attempt"));
  await fs.symlink(path.join(root, "working/redirected-attempt"), path.join(root, `${DIRECTORY}/attempt-synthetic`), "junction");
  assert.equal((await run("read_file", CURRENT_LOG)).outcome, "failed", "even the canonical attempt path may not traverse a junction");
});

test("M344 absent PDF/log and bounded diagnostic omission remain honest, with healthy file access intact", async t => {
  const { root, store, run } = await contentFixture(t);
  const many = Array.from({ length: 120 }, (_, i) => `LaTeX Warning: SYNTHETIC LINE ${i + 1}`).join("\n") + "\n";
  await store.writeText(CURRENT_LOG, many);
  const section = presentation(await summarize(root));
  assert.match(section, /supplied 80 of 120 lines/);
  assert.match(section, /Omitted lines are not supplied or inspected/);
  await fs.unlink(path.join(root, PDF)); await fs.unlink(path.join(root, CURRENT_LOG));
  assert.equal((await run("extract_source", PDF)).outcome, "failed");
  assert.equal((await run("read_file", CURRENT_LOG)).outcome, "failed");
  assert.match(presentation(await summarize(root)), /no log contents were supplied and compiler diagnostics remain unknown/);
  assert.equal((await run("read_file", SOURCE, { startLine: 1, endLine: 1 })).outcome, "completed");
});

for (const dependency of ["working/plot.png", "working/refs.bib", "working/section.tex"]) for (const mutation of ["changed", "missing"] as const) {
  test(`M344 F2 actual producer inputs with unchanged main source reject a ${mutation} compiled dependency: ${dependency}`, async t => {
    const paper = "\\documentclass{revtex4-2}\n\\begin{document}\nSynthetic dependency fixture.\\input{working/section}\n\\includegraphics{working/plot.png}\n\\bibliography{working/refs}\n\\end{document}\n";
    const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", files: [{ givenName: "paper.tex", content: paper }], taskFiles: [
      { path: "working/plot.png", content: syntheticPng() }, { path: "working/refs.bib", content: "@misc{fixture,title={Synthetic reference}}\n" },
      { path: "working/section.tex", content: "Synthetic included section.\n" }] });
    const store = new FileRunStore(root), prepared = await prepareManuscript(store, "manuscript_draft", delivery);
    assert.ok(prepared?.compile, prepared?.error ?? "producer did not prepare the fixture");
    assert.deepEqual(prepared.inputs.filter(input => input.role === "task_file").map(input => input.path).sort(), ["working/plot.png", "working/refs.bib", "working/section.tex"]);
    await store.writeText(PDF, "%PDF-1.4\nSYNTHETIC DEPENDENCY PRESENTATION\n%%EOF\n");
    await store.writeText(CURRENT_LOG, ACTUAL_LOG);
    await store.writeJson(STATUS, metadata("unused", { attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: PDF,
      logPath: CURRENT_LOG, inputs: prepared.inputs }] }));
    assert.equal((await currentManuscriptPresentationAccess(store, "manuscript_review")).kind, "available");
    const main = delivery.manuscriptFiles![0], mainBytes = await store.readBytes(main);
    if (mutation === "changed") await store.writeText(dependency, "CHANGED SYNTHETIC DEPENDENCY\n");
    else await fs.unlink(path.join(root, dependency));
    assert.deepEqual(await store.readBytes(main), mainBytes, "only the dependency changed");
    assert.equal((await currentManuscriptPresentationAccess(store, "manuscript_review")).kind, "unavailable");
    const tools = (await toolsFixture(t, () => { throw new Error("No network is authorized"); })).tools;
    const read = await tools.execute({ taskRoot: root, callId: "call-00000000-0000-4000-8000-00000000c344", opId: "call-00000000-0000-4000-8000-00000000c344-op-01",
      stageId: "manuscript_review", position: 1, tool: "read_file", params: { path: CURRENT_LOG }, signal: new AbortController().signal });
    assert.equal(read.outcome, "failed");
    assert.equal(read.output, undefined);
    assert.match(presentation(await summarize(root)), /Current presentation content access is unavailable/);
  });
}

test("M344 F2 Markdown figure inputs are checked while the producer's separate author snapshot keeps its established version semantics", async t => {
  const body = `${BODY}\n![Synthetic figure](working/plot.png)\n`;
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body, taskFiles: [{ path: "working/plot.png", content: syntheticPng() }] });
  const store = new FileRunStore(root), prepared = await prepareManuscript(store, "manuscript_draft", delivery);
  assert.ok(prepared?.compile && prepared.authorSnapshot);
  assert.equal(prepared.inputs.find(input => input.path === "working/plot.png")?.role, "task_file");
  await store.writeText(PDF, "%PDF-1.4\nSYNTHETIC AUTHOR SNAPSHOT FIXTURE\n%%EOF\n");
  await store.writeText(CURRENT_LOG, ACTUAL_LOG);
  const status = metadata("unused", { attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: PDF, logPath: CURRENT_LOG,
    inputs: prepared.inputs, authorSnapshot: { path: prepared.authorSnapshot.path, version: prepared.authorSnapshot.version, sha256: prepared.authorSnapshot.sha256 } }] });
  await store.writeJson(STATUS, status);
  await store.writeJson("service/authors/authors-0002.json", { schemaVersion: 1, version: 2, authors: [{ name: "Later synthetic byline" }] });
  assert.equal((await currentManuscriptPresentationAccess(store, "manuscript_review")).kind, "available", "a later author snapshot alone never reinterprets an already recorded attempt");
  const original = await store.readBytes("working/plot.png");
  await store.writeText("working/plot.png", syntheticPng(5, 4));
  assert.equal((await currentManuscriptPresentationAccess(store, "manuscript_review")).kind, "unavailable");
  await store.writeText("working/plot.png", original);
  for (const badPath of ["service/authors/authors-0001.json", "./working/plot.png", "../other-task/plot.png"]) {
    const forged = structuredClone(status);
    forged.attempts[0].inputs.push({ path: badPath, role: "task_file", placedAs: "forged.png", sha256: sha256(original), bytes: original.length });
    await store.writeJson(STATUS, forged);
    assert.equal((await currentManuscriptPresentationAccess(store, "manuscript_review")).kind, "unavailable", badPath);
  }
});

for (const latest of ["available-B", "failed-B", "edited-source"] as const) {
  test(`M344 F1 real next-request composition marks saved A extraction/log/derivative reads historical after ${latest}`, async t => {
    const { root } = await newTask(t, { roundCap: 4 }), store = new FileRunStore(root);
    const tools = (await toolsFixture(t, () => { throw new Error("No network is authorized"); }, { pdfExtractor: fakePdfExtractor(["SYNTHETIC ATTEMPT A PAGE TEXT"]) })).tools;
    let reviewCalls = 0, derivative = "", switched = false;
    const provider = new ScriptedProvider(async request => {
      if (request.stageId === "manuscript_draft") return { text: BODY, finishReason: "stop" };
      if (request.stageId !== "manuscript_review") return syntheticAnswer(request);
      reviewCalls++;
      if (reviewCalls === 1) return { text: toolBlock([{ tool: "extract_source", path: PDF }, { tool: "read_file", path: CURRENT_LOG }]), finishReason: "stop" };
      if (reviewCalls === 2) {
        derivative = (await readFileRegistry(store)).find(file => file.extraction?.from === PDF)!.path;
        assert.match(request.requestText, /Current presentation binding rechecked for this request/);
        return { text: toolBlock([{ tool: "read_file", path: derivative }]), finishReason: "stop" };
      }
      assert.ok(switched, "the next request was composed after attempt B was recorded");
      assert.match(request.requestText, /Historical\/unverified presentation reading against this request's current presentation/);
      assert.match(request.requestText, /Saved original operation summary \(unchanged\)/);
      assert.match(request.requestText, /not current availability/);
      assert.match(request.requestText, /Saved text\/log\/hex is not page pixels or visual acceptance/);
      assert.match(request.requestText, /retained PDF-text derivative: Historical\/unverified presentation reading/);
      assert.ok(request.requestText.includes("SYNTHETIC ATTEMPT A PAGE TEXT"), "the exact saved historical text remains available without being claimed current");
      return syntheticAnswer(request);
    });
    const engine = await LightweightEngine.open(root, { provider, offeredTools: ["read_file", "extract_source"], recordsSummary: generateRecordsSummary,
      tools: { tools: tools.tools, execute: async op => {
        const result = await tools.execute(op);
        if (op.stageId === "manuscript_review" && op.tool === "read_file" && String(op.params.path).startsWith("sources/extract-current-manuscript-")) {
          if (latest === "edited-source") {
            await store.writeText(SOURCE, `${BODY}\nSYNTHETIC EXTERNAL SOURCE EDIT AFTER ATTEMPT A\n`);
            switched = true;
            return result;
          }
          const status = await store.readJson<SyntheticPresentationStatus>(STATUS), attemptId = "attempt-B", logPath = `${DIRECTORY}/${attemptId}/compile.log`, pdfPath = `${DIRECTORY}/${attemptId}/manuscript.pdf`;
          await store.writeText(logPath, latest === "failed-B" ? "! Fatal synthetic attempt B compile error.\n" : "Synthetic attempt B compilation log.\n");
          if (latest === "available-B") await store.writeText(pdfPath, "%PDF-1.4\nSYNTHETIC ATTEMPT B\n%%EOF\n");
          const attempt = { ...status.attempts[0], attemptId, status: latest === "failed-B" ? "failed" : "available", logPath, pdfPath: latest === "failed-B" ? null : pdfPath };
          await store.writeJson(STATUS, { ...status, status: attempt.status, current: latest === "failed-B" ? status.current : { attemptId, pdfPath }, attempts: [...status.attempts, attempt] });
          switched = true;
        }
        return result;
      } } });
    await engine.setStopBoundary("manuscript_draft"); await engine.setAuto(true); await engine.runAuto(30); await engine.setStopBoundary(null);
    const sourceSha = sha256(await store.readBytes(SOURCE));
    await store.writeText(PDF, "%PDF-1.4\nSYNTHETIC ATTEMPT A\n%%EOF\n"); await store.writeText(CURRENT_LOG, ACTUAL_LOG);
    await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: PDF, logPath: CURRENT_LOG, inputs: [{ path: SOURCE, sha256: sourceSha }] }] }));
    const originals = await snapshotTree(root);
    const result = await engine.advance();
    assert.equal(result.view.position?.delivered.at(-1), "manuscript_review");
    assert.equal(reviewCalls, 3);
    const request = provider.requests.at(-1)!, inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
    assert.ok(inventory.entries.find(entry => entry.path === derivative)?.note?.includes("Historical/unverified presentation reading"), "derivative input inventory carries the current request's historical label");
    const roundCalls = provider.requests.filter(request => request.stageId === "manuscript_review").slice(0, 2);
    for (const request of roundCalls) {
      const round = await store.readJson<{ entries: { position: number }[] }>(`${callPaths(request.callId).dir}/tool-round.json`);
      for (const entry of round.entries) {
        const outputPath = `${callPaths(request.callId).dir}/ops/${String(entry.position).padStart(2, "0")}.output.txt`;
        assert.match(inventory.entries.find(entry => entry.path === outputPath)?.note ?? "", /historical\/unverified presentation reading/i, outputPath);
        const op = await store.readJson<{ result: { outputSha256: string } }>(`${callPaths(request.callId).dir}/ops/${String(entry.position).padStart(2, "0")}.json`);
        assert.equal(sha256(await store.readBytes(outputPath)), op.result.outputSha256, "request annotations never rewrite original saved bodies");
      }
    }
    const after = await snapshotTree(root);
    for (const file of [PDF, CURRENT_LOG, ...(latest === "edited-source" ? [] : [SOURCE])]) assert.equal(after[file], originals[file], `${file} remains unchanged`);
  });
}

async function fixture(t: Parameters<typeof constructedManuscriptTask>[0]) {
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", body: BODY });
  return { root, store: new FileRunStore(root), delivery, sourceSha: delivery.fileSha256![SOURCE] };
}
interface SyntheticPresentationStatus {
  schemaVersion: number; stageId: string; status: string;
  current: { attemptId: string; pdfPath: string };
  attempts: { attemptId: string; status: string; renderer?: string; warnings?: string[];
    pdfPath?: string | null; logPath?: string | null;
    inputs: { path: string; sha256?: string | null; bytes?: number; role?: string; placedAs?: string | null }[] }[];
}
function metadata(sourceSha: string, extra: Record<string, unknown> = {}): SyntheticPresentationStatus {
  return { schemaVersion: 1, stageId: "manuscript_draft", status: "available", current: { attemptId: "attempt-synthetic", pdfPath: PDF },
    attempts: [{ attemptId: "attempt-synthetic", status: "available", renderer: "lightweight-manuscript-v5", warnings: [WARNING], inputs: [{ path: SOURCE, sha256: sourceSha }] }], ...extra };
}
const summarize = (root: string) => generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000a138", stageId: "manuscript_review", now });
function presentation(summary: string): string {
  const heading = "## Recorded presentation and reproduction access";
  const at = summary.indexOf(heading);
  assert.ok(at >= 0, "actual records summary includes the presentation-access section");
  const end = summary.indexOf("\n## ", at + heading.length);
  return summary.slice(at, end < 0 ? undefined : end);
}
function assertBoundaries(text: string): void {
  assert.match(text, /not scientific acceptance, visual inspection/);
  assert.match(text, /not.*evidence that an export was produced or reproduced/);
  assert.match(text, /GET \/api\/v4\/lightweight\/tasks\/<task-id>\/reproduction\.zip/);
  assert.match(text, /tools\/lightweight\/export-reproduction\.mts/);
  assert.match(text, /capability alone does not establish that a bundle was generated or scientifically reproduced/);
}

test("missing presentation status is explicitly unknown, not a delivery gate or proof no PDF exists", async t => {
  const { root, store } = await fixture(t), before = await snapshotTree(root);
  const section = presentation(await summarize(root));
  assertBoundaries(section);
  assert.match(section, /No manuscript presentation status was recorded.*does not establish that no PDF exists elsewhere/);
  assert.equal(await store.exists(STATUS), false, "summary does not create a status or render a PDF");
  assert.deepEqual(await snapshotTree(root), before, "pure summary reads preserve all constructed task bytes");
});

test("recorded PDF presence, warnings and matching registered source are visible without claiming contents were inspected", async t => {
  const { root, store, sourceSha } = await fixture(t);
  // Deliberately not PDF bytes: this helper reports presence only and never
  // claims to have validated a PDF header, all pages or mathematical content.
  await store.writeText(PDF, "SYNTHETIC NON-PDF FILE - DO NOT TREAT AS VISUAL QA\n");
  await store.writeJson(STATUS, metadata(sourceSha));
  const before = await snapshotTree(root), section = presentation(await summarize(root));
  assertBoundaries(section);
  assert.match(section, /Recorded status: available/);
  assert.ok(section.includes(`Current recorded PDF: ${PDF}; file observed present.`));
  assert.match(section, /Recorded renderer: lightweight-manuscript-v5/);
  assert.match(section, /Compilation or file presence alone does not establish readable formulas or publication-format quality/);
  assert.match(section, /presentation input matches the current registered source identity: yes/);
  assert.match(section, /Actual unregistered disk edits are not certified by this metadata comparison/);
  assert.ok(section.includes(WARNING));
  assert.deepEqual(await snapshotTree(root), before);
});

test("a directory at the recorded PDF path does not become an observed PDF file or scientific acceptance", async t => {
  const { root, store, sourceSha } = await fixture(t);
  await fs.mkdir(path.join(root, PDF), { recursive: true });
  await store.writeJson(STATUS, metadata(sourceSha));
  const before = await snapshotTree(root), section = presentation(await summarize(root));
  assertBoundaries(section);
  assert.match(section, /Recorded status: available/);
  assert.ok(section.includes(`Current recorded PDF: ${PDF}; file observed not established.`));
  assert.ok(!section.includes(`Current recorded PDF: ${PDF}; file observed present.`));
  assert.ok(!section.includes(`Current recorded PDF: ${PDF}; file observed missing.`));
  assert.match(section, /Compilation or file presence alone does not establish readable formulas or publication-format quality/);
  assert.ok(section.includes(WARNING));
  assert.deepEqual(await snapshotTree(root), before, "summary must not replace the directory, render or repair an artifact");
});

test("missing recorded PDF and mismatched source remain actual negative facts, not publication failure or a pause", async t => {
  const { root, store } = await fixture(t);
  await store.writeJson(STATUS, metadata("f".repeat(64)));
  const section = presentation(await summarize(root));
  assert.ok(section.includes(`Current recorded PDF: ${PDF}; file observed missing.`));
  assert.match(section, /source identity: no \(the PDF may show another version\)/);
  assert.ok(section.includes(WARNING));
  assertBoundaries(section);
});

test("absent input hashes and uninspected external disk edits do not become certified source bindings", async t => {
  const { root, store, sourceSha } = await fixture(t);
  await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", status: "available", renderer: "historical-renderer", warnings: [], inputs: [] }] }));
  let section = presentation(await summarize(root));
  assert.match(section, /source identity: not established/);
  assert.match(section, /No warnings were recorded.*not proof of visual fidelity/);
  await store.writeJson(STATUS, metadata(sourceSha));
  await store.writeText(SOURCE, `${BODY}\nUNREGISTERED SYNTHETIC DISK CHANGE\n`);
  const before = await snapshotTree(root);
  section = presentation(await summarize(root));
  assert.match(section, /source identity: yes/);
  assert.match(section, /Actual unregistered disk edits are not certified/);
  assert.deepEqual(await snapshotTree(root), before, "summary must not register or silently overwrite external edits");
});

test("a registered user-edited version, not the original delivery checksum, determines the metadata source comparison", async t => {
  const { root, store, delivery, sourceSha } = await fixture(t);
  const edited = `${BODY}\nREGISTERED SYNTHETIC USER EDIT\n`, editedSha = sha256(edited);
  await store.writeText(SOURCE, edited);
  await store.appendLine("run/edits.jsonl", JSON.stringify({ schemaVersion: 1, editId: "edit-synthetic-m138", kind: "edit", path: SOURCE,
    scope: `manuscript_draft@${delivery.deliveredAt}`, stageId: "manuscript_draft", version: 2, versionPath: "stages/22-manuscript_draft/versions/body.v2.md",
    sha256: editedSha, bytes: Buffer.byteLength(edited), editor: "test-driver", at: now, previousSha256: sourceSha }));
  await store.writeJson(STATUS, metadata(sourceSha));
  assert.match(presentation(await summarize(root)), /source identity: no \(the PDF may show another version\)/);
  await store.writeJson(STATUS, metadata(editedSha));
  assert.match(presentation(await summarize(root)), /source identity: yes/);
});

test("a registered missing source checksum stays unknown and cannot fall back to the older delivered hash", async t => {
  const { root, store, delivery, sourceSha } = await fixture(t);
  await store.appendLine("run/edits.jsonl", JSON.stringify({ schemaVersion: 1, editId: "edit-synthetic-missing-m138", kind: "external_edit", path: SOURCE,
    scope: `manuscript_draft@${delivery.deliveredAt}`, stageId: "manuscript_draft", version: 2, versionPath: null,
    sha256: null, bytes: null, editor: "external", at: now, previousSha256: sourceSha }));
  await store.writeJson(STATUS, metadata(sourceSha));
  const section = presentation(await summarize(root));
  assert.match(section, /source identity: not established/);
  assert.doesNotMatch(section, /source identity: yes/);
});

test("an unreadable edit ledger cannot certify the original delivery as the current registered source version", async t => {
  const { root, store, sourceSha } = await fixture(t);
  await fs.mkdir(path.join(root, "run/edits.jsonl"));
  await store.writeJson(STATUS, metadata(sourceSha));
  const section = presentation(await summarize(root));
  assert.match(section, /source identity: not established/);
  assert.doesNotMatch(section, /source identity: yes/);
});

for (const current of [null, { attemptId: "missing-current-attempt", pdfPath: PDF }]) {
  test(`missing selected attempt remains unknown, not an arbitrary legacy attempt: ${JSON.stringify(current)}`, async t => {
    const { root, store, sourceSha } = await fixture(t);
    await store.writeJson(STATUS, metadata(sourceSha, { current, attempts: [{ renderer: "UNBOUND_RENDERER_MUST_NOT_BE_SELECTED", warnings: ["UNBOUND_WARNING_MUST_NOT_BE_SELECTED"], inputs: [{ path: SOURCE, sha256: sourceSha }] }] }));
    const section = presentation(await summarize(root));
    assert.match(section, /Recorded renderer: unknown/);
    assert.match(section, /source identity: not established/);
    assert.doesNotMatch(section, /UNBOUND_RENDERER|UNBOUND_WARNING/);
    assert.match(section, /(?:selected attempt|attempt metadata|presentation warnings).*not (?:recorded|available|established)|(?:selected attempt|attempt metadata|presentation warnings).*unknown/i);
    assert.doesNotMatch(section, /No warnings were recorded for the selected attempt/);
  });
}

test("a newer failed attempt cannot be substituted for the still-current older PDF's renderer, warnings or source inputs", async t => {
  const { root, store, sourceSha } = await fixture(t);
  await store.writeJson(STATUS, metadata(sourceSha, { status: "failed", attempts: [
    { attemptId: "attempt-synthetic", status: "available", renderer: "historical-current-renderer", warnings: [WARNING], inputs: [{ path: SOURCE, sha256: sourceSha }] },
    { attemptId: "attempt-failed", status: "failed", renderer: "failed-attempt-renderer", warnings: ["ONLY_NEW_FAILED_ATTEMPT_WARNING"], inputs: [{ path: SOURCE, sha256: "e".repeat(64) }] },
  ] }));
  const section = presentation(await summarize(root));
  assert.match(section, /Recorded status: failed/);
  assert.match(section, /Recorded renderer: historical-current-renderer/);
  assert.match(section, /source identity: yes/);
  assert.ok(section.includes(WARNING));
  assert.doesNotMatch(section, /ONLY_NEW_FAILED_ATTEMPT_WARNING|Recorded renderer: failed-attempt-renderer/);
});

test("an empty historical warning list is not a warning-free compile; the current actual log is named but not claimed read", async t => {
  const { root, store, sourceSha } = await fixture(t);
  const logPath = `${DIRECTORY}/attempt-synthetic/compile.log`;
  await store.writeText(logPath, "Overfull \\hbox (12.3pt too wide)\nSYNTHETIC_LOG_NOT_READ_BY_SUMMARY\n");
  await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", renderer: "historical-renderer", warnings: [], logPath }] }));
  const before = await snapshotTree(root), section = presentation(await summarize(root));
  assert.ok(section.includes(`Selected attempt compiler log: ${logPath}; file observed present.`));
  assert.match(section, /empty or absent warning list does not establish a warning-free compiler log/);
  assert.match(section, /contents are not read by this summary/);
  assert.doesNotMatch(section, /SYNTHETIC_LOG_NOT_READ_BY_SUMMARY/);
  assert.deepEqual(await snapshotTree(root), before, "no log repair, metadata rewriting or new rendering");
});

for (const logPath of [undefined, `${DIRECTORY}/attempt-other/compile.log`, "../outside/compile.log"]) {
  test(`missing or differently bound compiler logs remain unknown: ${String(logPath)}`, async t => {
    const { root, store, sourceSha } = await fixture(t);
    await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", warnings: [], ...(logPath ? { logPath } : {}) }] }));
    const before = await snapshotTree(root), section = presentation(await summarize(root));
    assert.match(section, /compiler log path bound to the selected attempt was not recorded or could not be established/);
    assert.match(section, /compiler diagnostics remain unknown/);
    assert.doesNotMatch(section, /Selected attempt compiler log:/);
    assert.deepEqual(await snapshotTree(root), before);
  });
}

test("a recorded but missing selected compiler log is not replaced or inferred from a successful PDF", async t => {
  const { root, store, sourceSha } = await fixture(t);
  const logPath = `${DIRECTORY}/attempt-synthetic/compile.log`;
  await store.writeText(PDF, "SYNTHETIC_NOT_A_PDF\n");
  await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", warnings: [], logPath }] }));
  const section = presentation(await summarize(root));
  assert.ok(section.includes(`Selected attempt compiler log: ${logPath}; file observed missing.`));
  assert.match(section, /warning completeness and a warning-free compile are not established/);
});

for (const attemptId of ["../attempt-synthetic", "attempt-synthetic/../../other", "attempt-" + "x".repeat(130)]) {
  test(`malformed selected identity cannot supply a bound compiler-log claim: ${attemptId.slice(0, 35)}`, async t => {
    const { root, store, sourceSha } = await fixture(t);
    const logPath = `${DIRECTORY}/${attemptId}/compile.log`;
    await store.writeJson(STATUS, metadata(sourceSha, { current: { attemptId, pdfPath: PDF }, attempts: [{ attemptId, logPath, renderer: "UNSAFE_METADATA_RENDERER", warnings: ["UNSAFE_METADATA_WARNING"] }] }));
    const before = await snapshotTree(root), section = presentation(await summarize(root));
    assert.match(section, /Recorded renderer: unknown/);
    assert.doesNotMatch(section, /UNSAFE_METADATA|Selected attempt compiler log:/);
    assert.match(section, /compiler diagnostics remain unknown/);
    assert.deepEqual(await snapshotTree(root), before);
  });
}

test("a current PDF belonging to another attempt cannot bind the selected compiler log", async t => {
  const { root, store, sourceSha } = await fixture(t);
  await store.writeJson(STATUS, metadata(sourceSha, { current: { attemptId: "attempt-synthetic", pdfPath: `${DIRECTORY}/attempt-other/manuscript.pdf` },
    attempts: [{ attemptId: "attempt-synthetic", logPath: `${DIRECTORY}/attempt-synthetic/compile.log`, warnings: [] }] }));
  const section = presentation(await summarize(root));
  assert.doesNotMatch(section, /Selected attempt compiler log:/);
  assert.match(section, /compiler diagnostics remain unknown/);
});

for (const status of ["{not JSON", JSON.stringify({ attempts: "unusable metadata", current: { attemptId: "attempt-synthetic", pdfPath: PDF } })]) {
  test(`unreadable presentation metadata is isolated while the other research summary remains usable: ${status.slice(0, 22)}`, async t => {
    const { root, store } = await fixture(t);
    await store.writeText(STATUS, status);
    const summary = await summarize(root), section = presentation(summary);
    assertBoundaries(section);
    assert.match(section, /Presentation metadata could not be read.*presentation availability is unknown and the research summary remains available/);
    assert.match(summary, /## Program runs/);
    assert.match(summary, /## Task files by origin class/);
  });
}

test("real provider requests receive the locally recorded delivery-access facts as complete level-two context; unavailable status never adds a gate", async t => {
  const { root } = await newTask(t), store = new FileRunStore(root);
  const provider = new ScriptedProvider(request => request.stageId === "manuscript_draft"
    ? { text: BODY, finishReason: "stop" } : syntheticAnswer(request));
  const engine = await LightweightEngine.open(root, { provider, recordsSummary: generateRecordsSummary });
  await engine.setStopBoundary("manuscript_draft");
  await engine.setAuto(true);
  const beforeReviews = await engine.runAuto(30);
  assert.deepEqual(beforeReviews.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, 22);
  await engine.setStopBoundary(null);
  await engine.advance();
  const missingStatusRequest = provider.requests.at(-1)!;
  assert.equal(missingStatusRequest.stageId, "manuscript_review");
  assert.match(missingStatusRequest.requestText, /No manuscript presentation status was recorded/);
  assertBoundaries(presentation(missingStatusRequest.requestText));
  const sourceSha = sha256(await store.readBytes(SOURCE));
  await store.writeJson(STATUS, metadata(sourceSha, { attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: PDF,
    renderer: "synthetic-renderer", logPath: CURRENT_LOG, warnings: [WARNING], inputs: [{ path: SOURCE, sha256: sourceSha }] }] }));
  await store.writeText(PDF, "SYNTHETIC_NON_PDF_BYTES\n");
  await store.writeText(CURRENT_LOG, ACTUAL_LOG);
  await engine.advance();
  const request = provider.requests.at(-1)!;
  assert.equal(request.stageId, "journal_fit_review");
  assert.ok(request.requestText.includes(WARNING));
  assert.ok(request.requestText.includes("! Fatal error: synthetic diagnostic.") && request.requestText.includes("Overfull \\hbox"), "the actual sent request receives saved compiler-log lines, not only counts or paths");
  assert.ok(request.requestText.includes(`Current recorded PDF: ${PDF}; file observed present.`));
  assert.match(request.requestText, /source identity: yes/);
  assertBoundaries(presentation(request.requestText));
  const summaryPath = `${callPaths(request.callId).dir}/records-summary.md`;
  const summaryBytes = await store.readBytes(summaryPath);
  assert.ok(request.requestText.includes(summaryBytes.toString("utf8").trim()), "the actual sent summary is complete, not only addressable by path");
  const inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
  assert.deepEqual(inventory.entries.filter(entry => entry.role === "records_summary").map(entry => [entry.path, entry.delivery, entry.level, entry.sha256]),
    [[summaryPath, "provided", 2, sha256(summaryBytes)]]);
  assert.equal(provider.count, 24, "normal stage progression uses exactly one synthetic answer per stage");
  assert.equal((await store.readState()).position.delivered.at(-1), "journal_fit_review");
  assert.ok(!(await store.readState()).machine.kind.includes("pause"));
  assert.equal(await store.exists("reproduction.zip"), false, "a described GET capability does not actually export a bundle");
});

for (const stageId of ["manuscript_review", "final_report"] as const) {
  test(`${stageId} no-reader wrap-up retains the bound manuscript and compact PDF facts within the existing cap`, async t => {
    const { root, store, status } = await contentFixture(t);
    const review = "SYNTHETIC JOURNAL-FIT REVIEW BODY\n";
    const reviewPath = "stages/24-journal_fit_review/body.md";
    if (stageId === "final_report") {
      await constructManuscriptDelivery(root, { stageId: "manuscript_review" });
      await constructManuscriptDelivery(root, { stageId: "journal_fit_review", body: review });
    }
    const state = await store.readState();
    assert.equal(state.position.stageId, stageId);
    const callId = "call-00000000-0000-4000-8000-00000000a138";
    const summaryPath = `${callPaths(callId).dir}/records-summary.md`;
    const summary = await generateRecordsSummary({ root, callId, stageId, now }) + "SYNTHETIC EXTRA RECORD\n".repeat(1200);
    await store.writeText(summaryPath, summary);
    const compose = async (inputTokens?: number) => {
      const before = await snapshotTree(root);
      const result = await composeRequest(store, state, callId, "synthetic", {
        plan: { purpose: "stage" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
        roundsUsed: 5, roundCap: 5, answerSoFar: [], continuation: null, toolRounds: [], records: { summaryPath },
        declaredLimit: inputTokens === undefined ? undefined : { modelId: "synthetic", inputTokens },
      }, { tolerateMissingInputs: true });
      assert.deepEqual(await snapshotTree(root), before);
      return result;
    };
    const original = await compose();
    assert.ok(original.text.includes(summary.trim()));
    assert.doesNotMatch(original.text, /## Compact presentation record/);
    const cap = estimateTokens(original.text) - 2_000;
    const fitting = await compose(cap);
    const summaryEntry = fitting.inventory.entries.find(entry => entry.role === "records_summary");
    assert.equal(fitting.limitWalk?.stillOver, false);
    assert.equal(fitting.limitWalk?.estimatedTokens, estimateTokens(fitting.text));
    assert.ok(estimateTokens(fitting.text) <= cap);
    assert.equal(summaryEntry?.delivery, "path_only");
    assert.equal(summaryEntry.sha256, sha256(summary));
    assert.ok(!fitting.text.includes("SYNTHETIC EXTRA RECORD"));
    assert.equal(fitting.inventory.entries.find(entry => entry.role === "manuscript_file" && entry.path === SOURCE)?.delivery, "provided");
    assert.ok(fitting.text.includes(BODY));
    if (stageId === "final_report") {
      assert.equal(fitting.inventory.entries.find(entry => entry.path === reviewPath)?.delivery, "provided");
      assert.ok(fitting.text.includes(review));
    }
    assert.ok(fitting.text.includes(`Current recorded PDF: ${PDF}; file observed present.`));
    assert.ok(fitting.text.includes(`${SOURCE}: presentation input matches the current registered source identity: yes.`));
    assert.match(fitting.text, /metadata only, with no PDF bytes, compiler diagnostics or visual assessment/);
    assert.ok(!fitting.text.includes("SYNTHETIC PRESENTATION BYTES ONLY"));

    const tight = await compose(1);
    assert.equal(tight.limitWalk?.stillOver, true, "the compact facts and preferred material are still releasable");
    assert.doesNotMatch(tight.text, /## Compact presentation record/);
    assert.equal(tight.inventory.entries.find(entry => entry.role === "manuscript_file" && entry.path === SOURCE)?.delivery, "path_only");

    await fs.unlink(path.join(root, PDF));
    assert.ok((await compose(cap)).text.includes(`Current recorded PDF: ${PDF}; file observed missing.`));
    await store.writeJson(STATUS, { ...status, attempts: [{ ...status.attempts[0], inputs: [{ path: SOURCE, sha256: "f".repeat(64) }] }] });
    assert.doesNotMatch((await compose(cap)).text, /## Compact presentation record/, "a stale status cannot supply current PDF facts");

    await store.writeJson(STATUS, { ...status, status: "failed", attempts: [...status.attempts,
      { ...status.attempts[0], attemptId: "attempt-failed", status: "failed", pdfPath: null }] });
    const failed = await compose(cap);
    assert.match(failed.text, /Recorded status: failed\. The latest matched attempt recorded no available PDF\. Older attempts are not assessed here\./);
    assert.doesNotMatch(failed.text, /Current recorded PDF: none/, "a failed latest attempt does not deny the older recorded PDF");
  });
}
