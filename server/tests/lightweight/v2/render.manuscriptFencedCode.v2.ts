// V2 only: a synthetic engineering fixture, not research. The real manuscript
// queue compiles with XeLaTeX; no provider or external service is called.
// LW_M72_EVIDENCE=<directory> retains PDFs, TeX, logs, every page's text and PNGs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PDFParse } from "pdf-parse";
import { manuscriptSourceBundle } from "../../../src/lightweight/render/manuscript/sourceBundle.js";
import { manuscriptPdfDirectory, PdfQueue, readManuscriptPdfStatus } from "../../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { AUTHOR_A, constructedManuscriptTask, readStoreZip, unpack } from "../helpers/manuscriptPdf.js";
import { tempDirectory } from "../helpers/taskFixture.js";

const run = promisify(execFile);
const LONG_TOKEN = "abcdefgh".repeat(24), LONG_PATH = `C:\\synthetic\\${"qrstuvwx".repeat(24)}\\result_file.json`;
const MANUSCRIPT = `# Synthetic fenced-code engineering fixture

## Abstract

This constructed manuscript tests presentation only. Its text has σ, ≈ and x⁴.

## Literal commands

Before the code, a real citation [@1] and ordinary $u$ remain active.

Table: Synthetic boundary table
| Key | Value |
| --- | --- |
| neutral | kept |
\`\`\`powershell
  $x$ [@1] \\input{M72_missing_file} \\write18{M72_inert}

node fixture.mjs --neutral-token ${LONG_TOKEN}
Get-Content ${LONG_PATH}
\\end{document}
\`\`\`

~~~~text
## References
[1] A literal example, not a second reference.
~~~~~

AFTER-CODE: this sentence survives the inert document-end example.

## Page extraction

${Array.from({ length: 12 }, (_, index) => `Neutral paragraph ${index + 1}. ${"This synthetic sentence fills a column to exercise page extraction without making any scientific claim. ".repeat(6)}`).join("\n\n")}

## References

[1] Fixture Author, Synthetic engineering reference (2026).
`;

async function pages(pdf: Buffer): Promise<string[]> {
  const parser = new PDFParse({ data: pdf });
  try { return (await parser.getText()).pages.map(page => page.text); } finally { await parser.destroy(); }
}

test("real XeLaTeX: manuscript fenced commands stay inert, wrap in their column, preserve fonts/authors and recompile from the source bundle (V2, synthetic)", async t => {
  const stageId = "manuscript_draft", { root, delivery } = await constructedManuscriptTask(t, { stageId, body: MANUSCRIPT, authors: [AUTHOR_A] });
  const store = new FileRunStore(root), queue = new PdfQueue({});
  queue.enqueue(root, stageId, "delivery", "manuscript"); await queue.idle();
  const attempt = (await readManuscriptPdfStatus(store, stageId))!.attempts.at(-1)!;
  const log = await store.readText(attempt.logPath!), tex = await store.readText(attempt.texPath!);
  const evidence = process.env.LW_M72_EVIDENCE ? path.join(process.env.LW_M72_EVIDENCE, "fenced-code-v2") : null;
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(path.join(evidence, "compile.log"), log);
    await fs.writeFile(path.join(evidence, "manuscript.tex"), tex);
    await fs.writeFile(path.join(evidence, "manuscript.md"), MANUSCRIPT);
    await fs.writeFile(path.join(evidence, "attempt.json"), `${JSON.stringify(attempt, null, 2)}\n`);
  }
  assert.equal(attempt.status, "available", `${attempt.error}\n${log.slice(-3000)}`);
  assert.deepEqual([attempt.format, attempt.authorSnapshot?.version], ["markdown", 1]);
  assert.equal(attempt.warnings, undefined); assert.equal(attempt.missingCharacters, undefined);
  const lastPass = log.slice(log.lastIndexOf("--- XeLaTeX pass"));
  assert.ok(!/Overfull \\hbox|Missing character:/.test(lastPass), lastPass.slice(-3000));
  const codeBlocks = [...tex.matchAll(/\\begingroup\\small\\ttfamily\\raggedright([\s\S]*?)\\endgroup/g)];
  assert.equal(codeBlocks.length, 2);
  const literal = codeBlocks.map(match => match[1]).join("\n").replaceAll("\\allowbreak{}", "");
  assert.ok(literal.includes("\\$x\\$") && literal.includes("[@1]") && literal.includes("\\textbackslash{}input\\{M72\\_missing\\_file\\}"));
  assert.ok(!/\\cite\{|\\APManuscript(?:InlineMath|Equation)\{|\\input\{|\\write18\{|\\end\{document\}/.test(literal));
  assert.equal((tex.match(/\\cite\{reference-1\}/g) ?? []).length, 1);
  assert.ok(!tex.includes("```powershell") && !tex.includes("~~~~text"));
  assert.equal(await store.readText(delivery.bodyPath), MANUSCRIPT, "the original authored source is untouched");
  const pdf = await store.readBytes(attempt.pdfPath!), texts = await pages(pdf), all = texts.join(" ").replace(/\s+/g, "");
  assert.ok(texts.length >= 2 && texts.every(text => text.trim()), "read every page of a multipage neutral fixture");
  for (const phrase of ["Syntheticfenced-codeengineeringfixture", "FixtureAuthor", "FixtureInstitute", "σ", "≈", "x4", "$x$", "[@1]", "AFTER-CODE", LONG_TOKEN, LONG_PATH, "Neutralparagraph12"])
    assert.ok(all.includes(phrase), `compiled PDF retains ${phrase}`);

  const bundle = await manuscriptSourceBundle(store, { taskId: path.basename(root), stageId, attempt, directory: manuscriptPdfDirectory(stageId) });
  assert.ok(!("problem" in bundle)); if ("problem" in bundle) throw new Error(String(bundle.problem));
  const directory = await tempDirectory(t), prefix = bundle.name.replace(/\.zip$/, "");
  await unpack(readStoreZip(bundle.bytes), directory);
  const readme = await fs.readFile(path.join(directory, prefix, "README.txt"), "utf8");
  const where = /in the directory (source\/[^:]*):/.exec(readme)![1];
  const commands = [...readme.matchAll(/^ {2}(xelatex) (.+)$/gm)]; assert.equal(commands.length, 2);
  let recompileLog = "";
  for (const [, command, args] of commands) {
    const output = await run(command, args.split(/\s+/), { cwd: path.join(directory, prefix, ...where.split("/")), windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    recompileLog += output.stdout + output.stderr;
  }
  assert.ok(!/Overfull \\hbox|Missing character:/.test(recompileLog));
  const main = attempt.texPath!.slice(attempt.sourceDirectory!.length + 1), again = await fs.readFile(path.join(directory, prefix, "source", main.replace(/\.tex$/, ".pdf")));
  assert.deepEqual(await pages(again), texts, "all source-bundle pages retain the same authored text");
  if (evidence) {
    for (const [name, bytes] of Object.entries({ "manuscript.pdf": pdf, "source-bundle.zip": bundle.bytes, "recompiled-from-bundle.pdf": again })) await fs.writeFile(path.join(evidence, name), bytes);
    await fs.writeFile(path.join(evidence, "pages.txt"), texts.map((text, index) => `===== page ${index + 1} of ${texts.length} =====\n${text}`).join("\n"));
    await fs.writeFile(path.join(evidence, "recompile.log"), recompileLog);
    await run("pdftoppm", ["-r", "80", "-png", path.join(evidence, "manuscript.pdf"), path.join(evidence, "page")], { windowsHide: true })
      .catch(error => fs.writeFile(path.join(evidence, "pdftoppm-error.txt"), String(error)));
  }
});
