// Neutral offline compile/record regressions. No model, provider or research run.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { compileWithXelatex, texDiagnosticWarnings } from "../../src/lightweight/render/compile.js";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, NO_DIFFERENCES } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { constructedManuscriptTask } from "./helpers/manuscriptPdf.js";
import { snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const overflow = String.raw`Overfull \vbox (12.25pt too high) has occurred while \output is active`;
const underflow = String.raw`Underfull \hbox (badness 10000) in paragraph at lines 23--26`;
const packageWarning = "Package neutral Warning: Layout measurement incomplete.\n(neutral)                Inspect the supplied figure.\n";
const longBoxNotice = `${overflow} ${"x".repeat(12_000)} COMPLETE-NEUTRAL-NOTICE-TAIL`;
const never = () => new AbortController().signal;

test("neutral table row spacing is local, normal-size and optional on historical byte-parity paths", () => {
  const source = "# Neutral\n\n## Outputs\n\n| Short | Value |\n| --- | ---: |\n| A | $1.23456789\\times10^{-25}$ |\n| B | $9.87654321\\times10^{-30}$ |\n\nThe complete prose follows.";
  const value = manuscriptFromMarkdown(source), before = JSON.stringify(value);
  const tex = manuscriptArticleTex(value);
  assert.match(tex, /\\begin\{table\}\[tp\]\n\\centering\n\\normalsize\n\\renewcommand\{\\arraystretch\}\{1\.15\}/);
  assert.equal(tex.split("\\renewcommand{\\arraystretch}{1.15}").length, 2);
  assert.ok(tex.includes(String.raw`1.23456789\times10^{-25}`) && tex.includes(String.raw`9.87654321\times10^{-30}`));
  assert.ok(!tex.includes("\\scalebox") && !tex.includes("\\footnotesize\\begin{tabular}"));
  assert.ok(!manuscriptArticleTex(value, [], [], { ...LIGHTWEIGHT_DIFFERENCES, spacedTableRows: false }).includes("\\arraystretch"));
  assert.ok(!manuscriptArticleTex(value, [], [], NO_DIFFERENCES).includes("\\arraystretch"));
  assert.equal(JSON.stringify(value), before);
  assert.equal(manuscriptFromMarkdown(source).sections[0].text, value.sections[0].text);
});

test("final compiler layout/package notices remain explicit, bounded and non-certifying", () => {
  const warnings = texDiagnosticWarnings(`${overflow}\n${underflow}\n${overflow}\n${packageWarning}${packageWarning}`);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /2 distinct box-layout notice\(s\)/);
  assert.ok(warnings[0].includes(overflow) && warnings[0].includes(underflow));
  assert.match(warnings[0], /PDF remains available.*rendered pages/);
  assert.match(warnings[1], /Package neutral Warning:.*Inspect the supplied figure/);
  assert.deepEqual(texDiagnosticWarnings("This is an ordinary compiler banner.\nOutput written on neutral.pdf (2 pages).\n"), []);
  assert.deepEqual(texDiagnosticWarnings("LaTeX Warning: Reference `missing' on page 1 undefined on input line 10.\nLaTeX Warning: There were undefined references.\n"), [], "dedicated reference extraction retains those warnings without duplicating them");
  const many = Array.from({ length: 45 }, (_, index) => `Package neutral Warning: Notice ${index}.`).join("\n");
  assert.equal(texDiagnosticWarnings(many).length, 41);
  assert.match(texDiagnosticWarnings(many).at(-1)!, /5 more distinct compiler warning/);
  const longBoxes = texDiagnosticWarnings([longBoxNotice, ...Array.from({ length: 10 }, (_, index) => `${underflow} neutral-${index}`)].join("\n"));
  assert.equal(longBoxes.length, 1);
  assert.ok(longBoxes[0].length < 10_000, "each of at most eight box excerpts has an explicit character bound");
  assert.match(longBoxes[0], /11 distinct box-layout notice.*summary shortened; see compile log.*and 3 more/);
  assert.ok(!longBoxes[0].includes("COMPLETE-NEUTRAL-NOTICE-TAIL"));
});

test("successful compile keeps final transcript and derives notices without promoting first-pass warnings", async t => {
  const scratchRoot = await tempDirectory(t);
  let passes = 0;
  const result = await compileWithXelatex({ tex: "% neutral, compiler is injected", signal: never(), scratchRoot,
    runPass: async (_command, _args, cwd) => {
      passes++;
      await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
      await fs.writeFile(path.join(cwd, "reading.log"), passes === 1 ? "LaTeX Warning: Early-only notice.\n" : `${overflow}\n${underflow}\n${packageWarning}${longBoxNotice}\n`);
      return { code: 0, lingering: false, output: passes === 1 ? "LaTeX Warning: Early-only notice.\n" : `${overflow}\nOutput written on reading.pdf (1 page).\n` };
    } });
  assert.equal(result.failure, null);
  assert.ok(result.pdf);
  assert.equal(passes, 2);
  assert.match(result.log, /--- final reading\.log ---/);
  assert.ok(result.log.includes("Early-only notice"), "the original first-pass output is not erased");
  assert.ok(result.log.includes(longBoxNotice), "the full neutral notice remains in the raw transcript despite summary bounds");
  assert.ok(!result.warnings?.some(warning => warning.includes("COMPLETE-NEUTRAL-NOTICE-TAIL")));
  assert.ok(result.warnings?.some(warning => warning.includes(underflow)), "a transcript-only layout notice is summarized");
  assert.ok(result.warnings?.some(warning => /Package neutral Warning/.test(warning)));
  assert.ok(!result.warnings?.some(warning => /Early-only/.test(warning)), "resolved first-pass notices are not final warnings");
  assert.equal(result.warnings?.filter(warning => /box-layout/.test(warning)).length, 1, "terminal/transcript duplication does not duplicate the diagnostic");
  assert.deepEqual(await fs.readdir(scratchRoot), []);
});

test("missing transcript preserves terminal observations and does not invent a compiler certificate", async t => {
  const scratchRoot = await tempDirectory(t);
  const result = await compileWithXelatex({ tex: "% neutral", signal: never(), scratchRoot,
    runPass: async (_command, _args, cwd) => {
      await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
      return { code: 0, lingering: false, output: `${underflow}\n` };
    } });
  assert.ok(result.pdf && !result.failure);
  assert.ok(result.warnings?.some(warning => warning.includes(underflow)));
  assert.ok(result.warnings?.some(warning => /log-only diagnostics are unknown/.test(warning)));
  assert.ok(!result.log.includes("--- final reading.log ---"));
  assert.deepEqual(await fs.readdir(scratchRoot), []);
});

test("a missing final transcript cannot inherit a stale earlier-pass log", async t => {
  const scratchRoot = await tempDirectory(t);
  let pass = 0;
  const result = await compileWithXelatex({ tex: "% neutral stale-log injection", signal: never(), scratchRoot,
    runPass: async (_command, _args, cwd) => {
      pass++;
      await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
      if (pass === 1) await fs.writeFile(path.join(cwd, "reading.log"), `${underflow} EARLIER-ONLY-TRANSCRIPT\n`);
      else assert.equal(await fs.lstat(path.join(cwd, "reading.log")).then(() => true, () => false), false, "the earlier plain log was cleared before the final pass");
      return { code: 0, lingering: false, output: pass === 1 ? "Prior terminal output remains.\n" : "Final terminal output.\n" };
    } });
  assert.ok(result.pdf && !result.failure, "optional diagnostic uncertainty is not a PDF gate");
  assert.ok(result.log.includes("Prior terminal output remains."));
  assert.ok(!result.log.includes("--- final reading.log ---") && !result.log.includes("EARLIER-ONLY-TRANSCRIPT"));
  assert.ok(result.warnings?.some(warning => /this pass wrote no transcript.*log-only diagnostics are unknown/.test(warning)));
  assert.ok(!result.warnings?.some(warning => /box-layout/.test(warning)), "no earlier-only notice is promoted into the final diagnostic summary");
});

test("a transcript path linked outside the scratch tree is not followed or read", async t => {
  const scratchRoot = await tempDirectory(t), outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "outside-secret.log"), "NEUTRAL-OUTSIDE-CONTENT-MUST-NOT-BE-READ");
  let pass = 0;
  const result = await compileWithXelatex({ tex: "% neutral link injection", signal: never(), scratchRoot,
    runPass: async (_command, _args, cwd) => {
      pass++;
      await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
      if (pass === 1) await fs.writeFile(path.join(cwd, "reading.log"), "Prior ordinary transcript.\n");
      else await fs.symlink(outside, path.join(cwd, "reading.log"), "junction");
      return { code: 0, lingering: false, output: "Actual neutral terminal output.\n" };
    } });
  assert.ok(result.pdf && !result.failure);
  assert.ok(result.warnings?.some(warning => /could not be safely read.*log-only diagnostics are unknown/.test(warning)));
  assert.ok(!result.log.includes("NEUTRAL-OUTSIDE-CONTENT-MUST-NOT-BE-READ"));
  assert.equal(await fs.readFile(path.join(outside, "outside-secret.log"), "utf8"), "NEUTRAL-OUTSIDE-CONTENT-MUST-NOT-BE-READ", "scratch cleanup did not follow or alter the outside directory");
});

test("large extended transcript reads are bounded before allocation and unexamined suffix warnings remain unknown", async t => {
  const limit = 2_000_000, scratchRoot = await tempDirectory(t);
  const originalOpen = fs.open;
  let totalLogBytesRead = 0, largestLogReadRequest = 0;
  fs.open = async (...args) => {
    const handle = await originalOpen(...args);
    if (path.basename(String(args[0])) !== "reading.log") return handle;
    return new Proxy(handle, { get(target, key) {
      if (key === "readFile") return () => { throw new Error("An entire transcript must not be allocated before clipping"); };
      if (key === "read") return async (...readArgs: unknown[]) => {
        largestLogReadRequest = Math.max(largestLogReadRequest, Number(readArgs[2]));
        const read = await Reflect.apply(target.read, target, readArgs) as { bytesRead: number };
        totalLogBytesRead += read.bytesRead;
        return read;
      };
      const member: unknown = Reflect.get(target, key);
      return typeof member === "function" ? member.bind(target) : member;
    } });
  };
  try {
    let pass = 0;
    const result = await compileWithXelatex({ tex: "% neutral extended-file injection", signal: never(), scratchRoot,
      runPass: async (_command, _args, cwd) => {
        pass++;
        await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
        const handle = await fs.open(path.join(cwd, "reading.log"), "w");
        try {
          if (pass === 1) await handle.writeFile("Ordinary first-pass transcript.\n");
          else {
            await handle.truncate(limit * 32); // An extended/hole fixture; no correspondingly sized JS string.
            await handle.write("NEUTRAL-TRANSCRIPT-PREFIX\n", 0, "utf8");
            await handle.write("\nPackage neutral Warning: UNEXAMINED-SUFFIX-WARNING.\n", limit * 31, "utf8");
          }
        } finally { await handle.close(); }
        return { code: 0, lingering: false, output: "Actual terminal output contains no suffix observation.\n" };
      } });
    assert.ok(result.pdf && !result.failure, "a bounded optional log does not block the PDF");
    assert.ok(result.log.includes("NEUTRAL-TRANSCRIPT-PREFIX"), "the actual prefix was read, not rejected by the full-read guard");
    assert.ok(totalLogBytesRead > 0 && totalLogBytesRead <= limit + 1);
    assert.ok(largestLogReadRequest <= limit + 1);
    assert.ok(result.log.length < limit + 2000);
    assert.ok(!result.log.includes("UNEXAMINED-SUFFIX-WARNING"));
    assert.ok(!result.warnings?.some(warning => warning.includes("UNEXAMINED-SUFFIX-WARNING")));
    assert.ok(result.warnings?.some(warning => /first 2000000 bytes.*later compiler diagnostics were not checked and are unknown/.test(warning)));
    assert.deepEqual(await fs.readdir(scratchRoot), []);
  } finally { fs.open = originalOpen; }
});

test("a transcript excerpt ending inside a UTF-8 character does not manufacture a replacement glyph or inspect its suffix", async t => {
  const limit = 2_000_000, scratchRoot = await tempDirectory(t);
  const header = "UTF8 neutral transcript.\n";
  const prefix = Buffer.from(`${header}${"a".repeat(limit - Buffer.byteLength(header) - 1)}`, "utf8");
  assert.equal(prefix.length, limit - 1);
  const complete = Buffer.concat([prefix, Buffer.from("🙂\nPackage neutral Warning: UNREAD-UTF8-SUFFIX.\n", "utf8")]);
  const result = await compileWithXelatex({ tex: "% neutral UTF8 injection", signal: never(), scratchRoot,
    runPass: async (_command, _args, cwd) => {
      await fs.writeFile(path.join(cwd, "reading.pdf"), "%PDF-1.5 neutral fixture\n");
      await fs.writeFile(path.join(cwd, "reading.log"), complete);
      return { code: 0, lingering: false, output: "Actual terminal output.\n" };
    } });
  assert.ok(result.pdf && !result.failure);
  assert.ok(result.log.includes(header));
  assert.ok(!result.log.includes("\uFFFD") && !result.log.includes("🙂") && !result.log.includes("UNREAD-UTF8-SUFFIX"));
  assert.ok(result.warnings?.some(warning => /later compiler diagnostics were not checked and are unknown/.test(warning)));
});

test("existing manuscript queue records real diagnostic warnings without changing generated sources", async t => {
  const body = "# Neutral engineering fixture\n\n## Results\n\n| Case | Output |\n| --- | --- |\n| A | 0.125 |\n\nNo image was supplied and none is invented.";
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", files: [{ givenName: "neutral.md", content: body }] });
  const store = new FileRunStore(root);
  const before = await snapshotTree(root);
  const queue = new PdfQueue({ compiler: input => compileWithXelatex({ ...input, scratchRoot: path.dirname(root),
    runPass: async (_command, args, cwd) => {
      const job = path.parse(args.at(-1)!).name;
      await fs.writeFile(path.join(cwd, `${job}.pdf`), "%PDF-1.5 neutral fixture\n");
      await fs.writeFile(path.join(cwd, `${job}.log`), `${overflow}\n${underflow}\n`);
      return { code: 0, lingering: false, output: "Neutral compiler completed.\n" };
    } }) });
  try {
    queue.enqueue(root, "manuscript_draft", "delivery", "manuscript");
    await queue.idle();
    const status = await readManuscriptPdfStatus(store, "manuscript_draft");
    assert.ok(status?.current);
    const attempt = status.attempts.find(item => item.attemptId === status.current!.attemptId)!;
    assert.equal(attempt.status, "available", "notices do not block the existing manuscript delivery");
    assert.ok(attempt.warnings?.some(warning => /box-layout/.test(warning)));
    assert.ok(attempt.logPath && (await store.readText(attempt.logPath)).includes("--- final manuscript.log ---"));
    assert.equal(attempt.figures?.length, 0, "no author-supplied image means no fabricated figure");
    const after = await snapshotTree(root);
    for (const [file, bytes] of Object.entries(before)) assert.equal(after[file], bytes, `original ${file} is unchanged`);
  } finally { await queue.dispose(); }
});
