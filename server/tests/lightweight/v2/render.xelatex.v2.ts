// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts", TeX Live first
// on PATH). Reading versions compiled with the real XeLaTeX through the service's PDF queue: constructed
// deliveries (formulas, Greek, a table, an incomplete delivery) render to readable PDFs in the original
// page layout, a compile that reaches its time limit is reported as failed with its TeX kept, and a
// retry with the real compiler makes no model call; a XeLaTeX pass that never ends is stopped at the time
// limit with its whole process tree. With LW_M5_EVIDENCE=<directory> the PDFs, their TeX and the extracted
// text are copied there for the stop-point review. Results are "constructed".
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex, MANUSCRIPT_COMPILE_TIMEOUT_MS, type TexCompiler } from "../../../src/lightweight/render/compile.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";
import { tempDirectory } from "../helpers/taskFixture.js";

const DIGEST = `# Source Digest

## Question and method

The source studies a coupling $g^2 = 4\\pi\\alpha$ and the expansion
$$\\Pi(q^2) = \\sum_{n} c_n \\left(\\frac{q^2}{\\Lambda^2}\\right)^n \\tag{2.1}$$
with coefficients $c_n$ and a scale $\\Lambda$. Greek text: αβγ; a subscript $\\beta_{0}^{2}$.

## Formulas read

| Label | Formula | Location |
| --- | --- | --- |
| (2.1) | $\\Pi(q^2)$ expansion | Sec. 2 |
| (3.4) | $\\sigma = \\sigma_0 (1 + \\delta)$ | Sec. 3 |

## Limits

- Appendix B was not read.
- The numerical table of Sec. 4 was not obtained.
`;

async function evidence(name: string, files: Record<string, Buffer | string>): Promise<void> {
  const directory = process.env.LW_M5_EVIDENCE;
  if (!directory) return;
  await fs.mkdir(path.join(directory, name), { recursive: true });
  for (const [file, bytes] of Object.entries(files)) await fs.writeFile(path.join(directory, name, file), bytes);
}

async function pdfText(bytes: Buffer): Promise<{ text: string; pages: number }> {
  const parser = new PDFParse({ data: bytes });
  try { const result = await parser.getText(); return { text: result.text, pages: result.total }; } finally { await parser.destroy(); }
}

test("real XeLaTeX: constructed deliveries render readable reading versions in the original layout (V2, constructed)", async t => {
  const h = await startHarness(t, { texCompiler: compileWithXelatex });
  const answers = [DIGEST, "# Reference Intake\n\nA short body with an inline formula $x_{1} + y^{2}$ and **bold** text.\n=== AP:ISSUES-AND-REVISIONS ===\nNo issues yet.\n"];
  h.fetch.script = (_text, number) => ({ content: number === 1 ? answers[1] : answers[0] });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  await h.service.idle();
  for (const [stageId, expected] of [["reference_intake", ["Stage 01: Reference Intake", "No issues yet", "Delivery record"]], ["source_resolution_digest", ["Stage 02", "Formulas read", "Appendix B was not read", "Limits"]]] as const) {
    const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}`)).body.status;
    assert.equal(status.status, "available", JSON.stringify(status.attempts.at(-1)));
    const attempt = status.attempts.at(-1);
    const pdf = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}/${attempt.attemptId}/pdf`)).raw;
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    const { text, pages } = await pdfText(pdf);
    assert.ok(pages >= 1);
    for (const phrase of expected) assert.ok(text.replace(/\s+/g, " ").includes(phrase), `${stageId} PDF shows ${phrase}`);
    const tex = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}/${attempt.attemptId}/tex`)).raw;
    await evidence(stageId, { "reading.pdf": pdf, "reading.tex": tex, "text.txt": text, "status.json": JSON.stringify(status, null, 2) });
  }
  assert.equal(h.fetch.count, 2);
});

test("real XeLaTeX: a compile that reaches its time limit is reported failed with the TeX kept; a retry succeeds without a model call (V2)", async t => {
  let limit = 1;
  const limited: TexCompiler = input => compileWithXelatex({ ...input, timeoutMs: limit });
  const h = await startHarness(t, { texCompiler: limited });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle();
  const failed = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(failed.status, "failed");
  // A 1 ms limit is usually reached before the first pass starts, sometimes during it; never another failure.
  assert.match(failed.attempts[0].error, /^The compile reached its time limit of 1 ms (?:before|during) XeLaTeX pass 1\b/);
  const kept = await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${failed.attempts[0].attemptId}/tex`);
  assert.equal(kept.status, 200, "the failed attempt's TeX is kept");
  assert.match(kept.raw.toString("utf8"), /\\begin\{document\}[\s\S]*Reference Intake/);
  limit = 180_000;
  await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`);
  await h.service.idle();
  const retried = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(retried.status, "available");
  assert.equal(h.fetch.count, 1);
});

/**
 * The compile's processes: children of the given process whose name is a TeX program, and every process
 * below them (read from the system's process table; tsx's own helper process is not one of them).
 */
async function compileProcesses(root: number): Promise<{ pid: number; name: string }[]> {
  let table: { pid: number; ppid: number; name: string }[];
  if (process.platform === "win32") {
    const { stdout } = await promisify(execFile)("powershell", ["-NoProfile", "-Command",
      "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name)\" }"], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    table = stdout.split(/\r?\n/).filter(Boolean).map(line => { const [pid, ppid, ...name] = line.trim().split(" "); return { pid: Number(pid), ppid: Number(ppid), name: name.join(" ") }; });
  } else {
    const { stdout } = await promisify(execFile)("ps", ["-A", "-o", "pid=,ppid=,comm="]);
    table = stdout.split("\n").filter(Boolean).map(line => { const [pid, ppid, ...name] = line.trim().split(/\s+/); return { pid: Number(pid), ppid: Number(ppid), name: name.join(" ") }; });
  }
  const found = table.filter(entry => entry.ppid === root && /tex/i.test(entry.name));
  const queue = found.map(entry => entry.pid);
  while (queue.length) {
    const parent = queue.shift()!;
    for (const entry of table) if (entry.ppid === parent && entry.pid !== parent && !found.some(item => item.pid === entry.pid)) { found.push(entry); queue.push(entry.pid); }
  }
  return found;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("real XeLaTeX: a pass that never ends is stopped at the time limit with its whole process tree; the failure says so and the scratch directory is removed (V2)", async t => {
  // Registered first so it runs before the scratch directory is removed: a process left by a failing variant is ended.
  const seen = new Map<number, string>();
  t.after(() => { for (const pid of seen.keys()) if (alive(pid)) try { process.kill(pid); } catch { /* already gone */ } });
  const scratchRoot = await tempDirectory(t);
  // A document whose first pass loops forever (plain TeX \loop with a condition that stays true).
  const tex = String.raw`\documentclass{article}
\begin{document}
\loop\iftrue\repeat
\end{document}
`;
  let running = true;
  const watcher = (async () => {
    while (running) {
      for (const entry of await compileProcesses(process.pid)) seen.set(entry.pid, entry.name);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  })();
  const limit = 8_000;
  const started = Date.now();
  const result = await compileWithXelatex({ tex, signal: new AbortController().signal, timeoutMs: limit, scratchRoot });
  const elapsed = Date.now() - started;
  running = false;
  await watcher;
  assert.equal(result.pdf, null);
  assert.deepEqual([result.timedOut, result.aborted], [true, false]);
  assert.equal(result.failure, `The compile reached its time limit of ${limit} ms during XeLaTeX pass 1; its processes were ended.`, result.log.slice(-1000));
  assert.ok(elapsed >= limit && elapsed < limit + 5_000, `ended ${elapsed} ms after it started, within the bounded wait after the limit`);
  const names = [...seen.values()];
  assert.ok(names.some(name => /tex/i.test(name)), `the compile's TeX processes were seen while it ran: ${names.join(", ")}`);
  // Ending a process tree is asynchronous on Windows: a process told to end may report itself running for a moment.
  for (let waited = 0; [...seen.keys()].some(alive) && waited < 3_000; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual([...seen].filter(([pid]) => alive(pid)), [], `no process of the compile is left running (seen: ${JSON.stringify([...seen])})`);
  assert.deepEqual(await fs.readdir(scratchRoot), [], "the scratch directory was removed");
});

test("real XeLaTeX with the optional BibTeX pass: a citation resolves from the given bibliography (V2)", async () => {
  const tex = String.raw`\documentclass{article}
\begin{document}
See \cite{key1}.
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
  const bib = "@article{key1, author = {A. Author}, title = {Synthetic Reference Title}, journal = {Journal of Tests}, year = {2020}}\n";
  const result = await compileWithXelatex({ tex, bibliography: { fileName: "refs.bib", bytes: Buffer.from(bib) }, signal: new AbortController().signal });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-2000)}`);
  assert.match(result.log, /BibTeX/);
  const { text } = await pdfText(result.pdf!);
  assert.match(text.replace(/\s+/g, " "), /See \[1\]/);
  assert.match(text.replace(/\s+/g, " "), /Synthetic reference title/i, "the plain style sets the title in sentence case");
});

test("real XeLaTeX (M13a B1, decision D13): a revtex4-2 main file in a subdirectory with an \\input file and an apsrev4-2 database whose entry lacks a field compiles as written; BibTeX ends with exit code 2 and its .bbl is used (a warning); an undefined citation is a warning (V2, constructed)", async t => {
  const scratchRoot = await tempDirectory(t);
  const main = String.raw`\documentclass[aps,prd,reprint,superscriptaddress,amsmath,amssymb,nofootinbib]{revtex4-2}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}
\begin{document}
\title{Constructed compile fixture}
\begin{abstract}A constructed engineering fixture, not research.\end{abstract}
\maketitle
\input{sections/intro}
\bibliography{refs}
\end{document}
`;
  const intro = String.raw`\section{Introduction}
The first source \cite{complete}, the second one \cite{nojournal}, and one that is in no database \cite{absentkey}.
`;
  // nojournal: an article without a journal, which apsrev4-2 reports as errors (BibTeX exit 2) while writing its .bbl entry.
  const bib = String.raw`@article{complete, author = {A. Author}, title = {A complete synthetic entry}, journal = {Journal of Tests}, volume = {1}, pages = {1}, year = {2020}}
@article{nojournal, author = {B. Writer}, title = {An entry without a journal}, year = {2021}}
`;
  const started = Date.now();
  const result = await compileWithXelatex({ tex: "", main: "paper/main.tex", files: [{ path: "paper/main.tex", bytes: Buffer.from(main) }, { path: "paper/sections/intro.tex", bytes: Buffer.from(intro) },
    { path: "paper/refs.bib", bytes: Buffer.from(bib) }], bibtex: "auto", signal: new AbortController().signal, timeoutMs: MANUSCRIPT_COMPILE_TIMEOUT_MS, scratchRoot });
  const seconds = (Date.now() - started) / 1000;
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-3000)}`);
  assert.match(result.log, /--- BibTeX \(bibtex\) exit 2 ---/, "BibTeX ended with exit code 2");
  assert.match(result.log, /--- XeLaTeX pass 3 /, "and the compile went on");
  assert.equal(result.warnings?.length, 2, JSON.stringify(result.warnings));
  assert.match(result.warnings![0], /^BibTeX ended with exit code 2 \(\d+ error messages?\); the compile went on with the main\.bbl it wrote\./);
  assert.equal(result.warnings![1], "The final XeLaTeX pass reports 1 undefined citation: absentkey (page 1).");
  const { text, pages } = await pdfText(result.pdf!);
  const flat = text.replace(/\s+/g, " ");
  assert.match(flat, /The first source \[1\], the second one \[2\], and one that is in no database \[\? ?\]/, flat.slice(0, 600));
  assert.match(flat, /A complete synthetic entry/);
  assert.match(flat, /An entry without a journal/, "the entry BibTeX complained about is in the bibliography");
  assert.deepEqual(await fs.readdir(scratchRoot), [], "the scratch directory was removed");
  await evidence("m13a-b1-revtex-bibtex", { "main.tex": main, "intro.tex": intro, "refs.bib": bib, "compile.log": result.log, "text.txt": `pages: ${pages}; seconds: ${seconds}\n${text}` });
});
