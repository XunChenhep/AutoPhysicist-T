// The files of a REVTeX manuscript in its compile directory (M13a B3; render/manuscript/revtexSource.ts; decisions D11, D16, D17): the
// layout under given names, the commands whose targets are looked for (comments left out; braced names and TeX's \input <name>, double
// quotes left out: review fix), and decision D17's refusal of absolute, $ and .. paths, which is a mechanical scan and not a security
// boundary (a macro goes around it, and is then not looked for at all). Pure functions here; their use by the manuscript PDF job is in
// manuscriptPdfQueue.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { layoutManuscriptFiles, resolveTexReferences, texReferences, unsafeTarget, type PlacedFile } from "../../src/lightweight/render/manuscript/revtexSource.js";
import { FIGURE_BYTE_LIMIT, FIGURES_BYTE_LIMIT } from "../../src/lightweight/render/manuscript/figures.js";
import type { FileRunStore } from "../../src/lightweight/store.js";
import { syntheticPng } from "./helpers/manuscriptPdf.js";

const files = "stages/23-manuscript_review/files";
const file = (saved: string, givenName: string | null) => ({ path: `${files}/${saved}`, givenName, bytes: Buffer.from(saved) });
const placed = (name: string, bytes: Buffer): PlacedFile => ({ placedAs: name, path: `${files}/${name}`, bytes, role: "manuscript_file", givenName: name, note: null });
/** Header/byte-bound fixtures only, not PDFs to view or scientific figures. */
function pdfBytes(bytes: number, identity: number): Buffer {
  const value = Buffer.alloc(bytes, 32);
  value.write(`%PDF-1.4\n% constructed byte-bound fixture ${identity}\n`);
  return value;
}
const noTaskFiles = { pathKind: async () => "missing" } as unknown as FileRunStore;
const taskFiles = (entries: ReadonlyMap<string, Buffer>) => ({
  pathKind: async (name: string) => entries.has(name) ? "file" : "missing",
  fileSize: async (name: string) => entries.get(name)!.length,
  readBytes: async (name: string) => entries.get(name)!,
}) as unknown as FileRunStore;

test("M13a render repair known figures: PNG dimensions and the same format and byte checks as task figures; invalid already-placed images are local failures, not silently left in a compile", async t => {
  const valid = placed("plot.png", syntheticPng(5, 4));
  const main = placed("paper.tex", Buffer.from("\\includegraphics{plot.png}"));
  const result = await resolveTexReferences(noTaskFiles, [main, valid], "paper.tex", [], null);
  assert.deepEqual(result.figures.map(item => [item.status, item.mediaType, item.width, item.height]), [["embedded", "image/png", 5, 4]]);
  assert.deepEqual(result.localFailures, []);
  for (const [name, bytes, reason] of [
    ["bad.png", Buffer.from("not a PNG"), "complete PNG or JPEG"],
    ["bad.pdf", Buffer.from("not a PDF"), "no %PDF- header"],
    ["bad.gif", Buffer.from("GIF89a"), "only PNG, JPEG and PDF"],
    ["huge.pdf", pdfBytes(FIGURE_BYTE_LIMIT + 1, 0), `${FIGURE_BYTE_LIMIT} bytes`],
  ] as const) await t.test(name, async () => {
    const resolved = await resolveTexReferences(noTaskFiles, [placed("paper.tex", Buffer.from(`\\includegraphics{${name}}`)), placed(name, bytes)], "paper.tex", [], null);
    assert.equal(resolved.figures[0].status, "not_embedded");
    assert.ok(resolved.figures[0].reason.includes(reason), resolved.figures[0].reason);
    assert.equal(resolved.localFailures.length, 1);
    assert.ok(resolved.localFailures[0].includes(reason), resolved.localFailures.join("\n"));
    assert.equal(resolved.figures[0].path, `${files}/${name}`);
    assert.equal(resolved.figures[0].source?.kind, "manuscript_file");
    assert.deepEqual(resolved.added, []);
  });
});

test("M13a render repair known figures: one shared 64 MiB budget counts distinct bytes once, including known and newly found task images in either order", async t => {
  const images = Array.from({ length: 5 }, (_, index) => placed(`plot${index}.pdf`, pdfBytes(FIGURE_BYTE_LIMIT, index)));
  assert.equal(images.slice(0, 4).reduce((sum, item) => sum + item.bytes.length, 0), FIGURES_BYTE_LIMIT);
  const source = (names: string[]) => placed("paper.tex", Buffer.from(names.map(name => `\\includegraphics{${name}}`).join("\n")));
  await t.test("known-only and repeated bytes", async () => {
    const repeated = await resolveTexReferences(noTaskFiles, [source(["plot0", "plot0.pdf", "plot1.pdf", "plot2.pdf", "plot3.pdf"]), ...images.slice(0, 4)], "paper.tex", [], null);
    assert.ok(repeated.figures.every(item => item.status === "embedded"));
    const over = await resolveTexReferences(noTaskFiles, [source(images.map(item => item.placedAs)), ...images], "paper.tex", [], null);
    assert.deepEqual(over.figures.map(item => item.status), ["embedded", "embedded", "embedded", "embedded", "not_embedded"]);
    assert.deepEqual(repeated.localFailures, [], "the same image named two ways counts once");
    assert.equal(over.localFailures.length, 1);
    assert.ok(over.localFailures[0].includes(`${FIGURES_BYTE_LIMIT} bytes together`));
  });
  await t.test("known before task", async () => {
    const entries = new Map(images.slice(1).map(item => [item.placedAs, item.bytes]));
    const resolved = await resolveTexReferences(taskFiles(entries), [source(images.map(item => item.placedAs)), images[0]], "paper.tex", [], null);
    assert.deepEqual(resolved.figures.map(item => item.status), ["embedded", "embedded", "embedded", "embedded", "not_embedded"]);
    assert.deepEqual(resolved.localFailures, [], "an unplaced task image can be omitted without changing manuscript bytes");
    assert.equal(resolved.added.length, 3);
    assert.ok(resolved.warnings.some(warning => warning.includes(`${FIGURES_BYTE_LIMIT} bytes together`)));
  });
  await t.test("task before known", async () => {
    const entries = new Map(images.slice(0, 4).map(item => [item.placedAs, item.bytes]));
    const resolved = await resolveTexReferences(taskFiles(entries), [source(images.map(item => item.placedAs)), images[4]], "paper.tex", [], null);
    assert.equal(resolved.figures.at(-1)!.status, "not_embedded");
    assert.equal(resolved.localFailures.length, 1, "an already-placed image cannot be omitted without changing the authored compile");
    assert.ok(resolved.localFailures[0].includes(`${FIGURES_BYTE_LIMIT} bytes together`));
  });
});

test("M13a B3 layout: each manuscript file goes under the name its block gave; a name the engine numbered (refs.bib saved as refs-2.bib) is compiled under the given name, a given name that is not a safe relative path or is taken (case aside, or by a directory) falls back to the saved name, then to a numbered one; every such placement says why", () => {
  const placed = layoutManuscriptFiles([
    file("paper.tex", "paper.tex"), file("refs-2.bib", "refs.bib"), file("sections/intro.tex", ".\\sections\\intro.tex"), file("evil.tex", "../evil.tex"),
    file("Paper-2.tex", "PAPER.TEX"), file("sections-2", "sections"), file("con-2.txt", "con.txt"),
  ], files);
  assert.deepEqual(placed.map(item => [item.placedAs, item.note]), [
    ["paper.tex", null], ["refs.bib", null], ["sections/intro.tex", null],
    ["evil.tex", "given as \"../evil.tex\"; placed as evil.tex (the given name is not a safe relative path)"],
    ["Paper-2.tex", "given as \"PAPER.TEX\"; placed as Paper-2.tex (another manuscript file takes the given name)"],
    ["sections-2", "given as \"sections\"; placed as sections-2 (another manuscript file takes the given name)"],
    ["con-2.txt", "given as \"con.txt\"; placed as con-2.txt (the given name is not a safe relative path)"],
  ]);
  assert.ok(placed.every(item => item.role === "manuscript_file"));
  // A saved name taken by a given name of an earlier file is numbered.
  assert.deepEqual(layoutManuscriptFiles([file("b.tex", "a.tex"), file("a.tex", "x/../y.tex")], files).map(item => item.placedAs), ["a.tex", "a-2.tex"]);
  // A stage body (no given name) keeps its file name.
  assert.deepEqual(layoutManuscriptFiles([{ path: "stages/22-manuscript_draft/body.md", givenName: null, bytes: Buffer.from("x") }], "stages/22-manuscript_draft/files").map(item => [item.placedAs, item.note]), [["body.md", null]]);
});

test("M13a B3 references: \\includegraphics (options, a star), \\input, \\include and each name of \\bibliography, in order; text after an unescaped % is a comment, an escaped \\% is not; \\bibliographystyle and \\includeonly are not targets", () => {
  const tex = [
    "\\documentclass{revtex4-2}", "\\input{sections/intro} % \\input{commented}", "50\\% of \\include{appendix}", "\\includegraphics*[width=0.5\\linewidth, angle=90]{working/plot}",
    "\\includegraphics [scale=1] [2] {fig two}", "\\bibliographystyle{apsrev4-2}", "\\includeonly{a}", "\\bibliography{refs, more ,}", "% \\includegraphics{x}", "\\\\% \\input{after-escaped-backslash}",
  ].join("\n");
  assert.deepEqual(texReferences(tex), [
    { command: "input", target: "sections/intro", written: "\\input{sections/intro}" }, { command: "include", target: "appendix", written: "\\include{appendix}" },
    { command: "includegraphics", target: "working/plot", written: "\\includegraphics{working/plot}" }, { command: "includegraphics", target: "fig two", written: "\\includegraphics{fig two}" },
    { command: "bibliography", target: "refs", written: "\\bibliography{refs}" }, { command: "bibliography", target: "more", written: "\\bibliography{more}" },
  ]);
});

test("M13a B3 decision D17 (B): a target written as an absolute path (/, a drive letter, \\\\server, ~) or with a .. part (between / or \\) is refused; a relative path is not; a target that starts with a macro is not a path (written with a macro, it is not looked for: the scan is not a security boundary)", () => {
  for (const target of ["/etc/x", "C:/x", "c:\\x", "\\\\server\\share", "~/notes", "..", "../x", "a/../b", "a\\..\\b", "..\\x"]) assert.equal(unsafeTarget(target), true, target);
  for (const target of ["x", "working/plot", "sections/intro.tex", "a..b", ".hidden", "\\figdir/plot", "\\csname x\\endcsname"]) assert.equal(unsafeTarget(target), false, target);
  // M13a B3-B5 review fix: double quotes are left out first (XeTeX leaves them out of a file name), and a $ is refused anywhere (kpathsea
  // puts an environment variable's value there; \input{$VAR/secret} read a file outside the compile directory, measured).
  for (const target of ["\"/abs path/x\"", " \"C:/x y/z\"", "C:\"/x\"", "\"..\"/up", "$HOME/x", "${USERPROFILE}/x", "a/$VAR"]) assert.equal(unsafeTarget(target), true, target);
  for (const target of ["\"sec/intro\"", "\"fig two\""]) assert.equal(unsafeTarget(target), false, target);
});

test("M13a B3-B5 review fix (decision D17 (B)): TeX's own \\input <name> without braces is read as well (the name up to a space, a brace, a % or a backslash, a \"…\" part whole; a control word such as \\inputencoding is not it); a name's double quotes are left out of the target in every form, and the command is kept as written for the attempt's messages", () => {
  const tex = [
    "\\input /etc/passwd", "\\input C:/Windows/win.ini\\relax", "\\input{\"/abs path/secret\"}", "\\input \"C:/x y/z\" more", "\\input\"q.tex\"", "\\input  sec/intro % \\input /commented",
    "\\inputencoding{utf8}", "\\input@path", "\\input{braced}", "\\include{\"part one\"}", "\\includegraphics{\"fig one\"}", "\\bibliography{\"refs\",other}", "\\input\n  next-line",
    "\\newcommand{\\inc}[1]{\\input #1}",
  ].join("\n");
  assert.deepEqual(texReferences(tex).map(item => [item.command, item.target, item.written]), [
    ["input", "/etc/passwd", "\\input /etc/passwd"], ["input", "C:/Windows/win.ini", "\\input C:/Windows/win.ini"], ["input", "/abs path/secret", "\\input{\"/abs path/secret\"}"],
    ["input", "C:/x y/z", "\\input \"C:/x y/z\""], ["input", "q.tex", "\\input \"q.tex\""], ["input", "sec/intro", "\\input sec/intro"], ["input", "braced", "\\input{braced}"],
    ["include", "part one", "\\include{\"part one\"}"], ["includegraphics", "fig one", "\\includegraphics{\"fig one\"}"], ["bibliography", "refs", "\\bibliography{\"refs\"}"],
    ["bibliography", "other", "\\bibliography{other}"], ["input", "next-line", "\\input next-line"], ["input", "#1", "\\input #1"],
  ]);
  // The forms the review found going around the scan are now refused (each read a file outside the compile directory with real XeLaTeX).
  for (const written of ["\\input /etc/passwd", "\\input C:/Windows/win.ini\\relax", "\\input{\"/abs path/secret\"}", "\\input \"C:/x y/z\"", "\\input{$VAR/secret.tex}"])
    assert.ok(texReferences(written).every(item => unsafeTarget(item.target)) && texReferences(written).length === 1, written);
});
