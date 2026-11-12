// Neutral fixtures: no scientific task, model, provider, service or real TeX.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { TexCompiler } from "../../src/lightweight/render/compile.js";
import { constructedManuscriptTask, RecordingCompiler } from "./helpers/manuscriptPdf.js";
import { snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

type RenderCopy = (options: { task: string; stage: string; out: string }, compiler?: TexCompiler) =>
  Promise<{ directory: string; pdf: string; sha256: string; warnings: string[] }>;
const { renderManuscriptCopy } = await import(pathToFileURL(path.resolve(import.meta.dirname, "../../../tools/lightweight/render-manuscript-copy.mts")).href) as
  { renderManuscriptCopy: RenderCopy };

async function fixture(t: Parameters<typeof constructedManuscriptTask>[0]) {
  const { root, delivery } = await constructedManuscriptTask(t, {
    stageId: "manuscript_review", files: [{ givenName: "manuscript.md", content: "# Neutral manuscript\n\n## Test\n\n\\[x=y\\tag{A}\\]\n" }],
  });
  const parent = await tempDirectory(t);
  return { root, delivery, out: path.join(parent, "copy") };
}

test("copy uses production tagged-math renderer and snapshotted authors; the complete original task stays byte-identical", async t => {
  const { root, out } = await fixture(t), before = await snapshotTree(root), compiler = new RecordingCompiler();
  const result = await renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, compiler.compile);
  assert.deepEqual(await snapshotTree(root), before);
  assert.equal(compiler.inputs.length, 1);
  assert.match(compiler.inputs[0].tex, /APManuscriptMeasurementTag/);
  assert.match(compiler.inputs[0].tex, /Fixture Author/);
  const manifest = JSON.parse(await fs.readFile(path.join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.originalTaskModified, false);
  assert.equal(manifest.scientificAcceptance, "not_assessed_by_renderer");
  assert.equal(manifest.visualAcceptance, "not_assessed_by_compiler");
  assert.equal(manifest.authorSnapshot.version, 1);
  assert.equal(manifest.pdf.sha256, result.sha256);
  assert.match(await fs.readFile(path.join(out, "source/manuscript.tex"), "utf8"), /x=y\\tag\{A\}/);
  assert.deepEqual(await fs.readFile(path.join(out, "author-snapshot.json")), await fs.readFile(path.join(root, manifest.authorSnapshot.path)));
});

test("existing output is never replaced and a repeated command never compiles again", async t => {
  const { root, out } = await fixture(t), compiler = new RecordingCompiler();
  await renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, compiler.compile);
  const before = await snapshotTree(out);
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, compiler.compile), /EEXIST/);
  assert.equal(compiler.inputs.length, 1);
  assert.deepEqual(await snapshotTree(out), before);
});

test("output inside the task, including a parent junction into it, is refused before compilation", async t => {
  const { root, out } = await fixture(t), compiler = new RecordingCompiler(), before = await snapshotTree(root);
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out: path.join(root, "copy") }, compiler.compile), /outside/);
  const linked = path.join(path.dirname(out), "linked");
  await fs.symlink(root, linked, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out: path.join(linked, "copy") }, compiler.compile), /outside/);
  } finally { await fs.unlink(linked); }
  assert.equal(compiler.inputs.length, 0);
  assert.deepEqual(await snapshotTree(root), before);
});

test("an output parent junction outside the task is also refused before compilation", async t => {
  const { root, out } = await fixture(t), compiler = new RecordingCompiler(), before = await snapshotTree(root);
  const target = await tempDirectory(t), linked = path.join(path.dirname(out), "outside-link");
  await fs.symlink(target, linked, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out: path.join(linked, "copy") }, compiler.compile), /plain|redirect/);
    assert.equal(compiler.inputs.length, 0);
    assert.deepEqual(await snapshotTree(target), {});
    assert.deepEqual(await snapshotTree(root), before);
  } finally { await fs.unlink(linked); }
});

for (const replacement of ["junction", "plain"] as const)
  test(`output replaced during compilation by a ${replacement} is refused before any artifact publication`, async t => {
    const { root, out } = await fixture(t), compiler = new RecordingCompiler(), before = await snapshotTree(root);
    const held = `${out}-held`;
    try {
      await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, async input => {
        await fs.rename(out, held);
        if (replacement === "junction") await fs.symlink(root, out, process.platform === "win32" ? "junction" : "dir");
        else await fs.mkdir(out);
        return compiler.compile(input);
      }), /Output directory.*(?:changed|redirects)/);
      assert.equal(compiler.inputs.length, 1);
      assert.deepEqual(await snapshotTree(root), before, "neither artifacts nor scientific files may be written through the replacement");
      assert.deepEqual(await snapshotTree(held), {}, "the original empty output is retained, not reused through another pathname");
      if (replacement === "plain") assert.deepEqual(await snapshotTree(out), {});
    } finally { if (replacement === "junction") await fs.unlink(out); }
  });

for (const replacement of ["junction", "plain"] as const)
  test(`output parent replaced during compilation by a ${replacement} is refused, including unchanged realpath with a new identity`, async t => {
    const { root, out } = await fixture(t), compiler = new RecordingCompiler();
    // A vulnerable writer could otherwise publish to this existing neutral
    // directory of the task through the replacement parent junction.
    await fs.mkdir(path.join(root, path.basename(out)));
    const before = await snapshotTree(root), parent = path.dirname(out), held = `${parent}-held`;
    let renamed = false;
    try {
      await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, async input => {
        await fs.rename(parent, held); renamed = true;
        if (replacement === "junction") await fs.symlink(root, parent, process.platform === "win32" ? "junction" : "dir");
        else { await fs.mkdir(parent); await fs.mkdir(out); }
        return compiler.compile(input);
      }), /Output directory.*(?:changed|redirects)/);
      assert.equal(compiler.inputs.length, 1);
      assert.deepEqual(await snapshotTree(root), before, "no output follows the replaced parent into the original task");
      assert.deepEqual(await snapshotTree(path.join(held, path.basename(out))), {});
      if (replacement === "plain") assert.deepEqual(await snapshotTree(out), {});
    } finally {
      if (renamed) {
        if (replacement === "junction") await fs.unlink(parent);
        else { await fs.rmdir(out); await fs.rmdir(parent); }
        await fs.rename(held, parent);
      }
    }
  });

test("an unregistered manuscript change is not silently re-typeset as the accepted original", async t => {
  const { root, delivery, out } = await fixture(t), compiler = new RecordingCompiler();
  await fs.appendFile(path.join(root, delivery.manuscriptFiles![0]), "changed\n");
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, compiler.compile), /registered version/);
  assert.equal(compiler.inputs.length, 0);
  await assert.rejects(fs.stat(out), { code: "ENOENT" });
});

test("source changed during compilation prevents PDF publication instead of lying about its identity", async t => {
  const { root, delivery, out } = await fixture(t), compiler = new RecordingCompiler();
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, async input => {
    await fs.appendFile(path.join(root, delivery.manuscriptFiles![0]), "changed during compile\n");
    return compiler.compile(input);
  }), /input changed/);
  await assert.rejects(fs.stat(path.join(out, "manuscript.pdf")), { code: "ENOENT" });
});

test("a compiler failure retains separate diagnostics, no PDF and all original bytes", async t => {
  const { root, out } = await fixture(t), compiler = new RecordingCompiler(), before = await snapshotTree(root);
  compiler.failWhen = () => true;
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "manuscript_review", out }, compiler.compile), /Compilation failed/);
  assert.deepEqual(await snapshotTree(root), before);
  assert.match(await fs.readFile(path.join(out, "compile.log"), "utf8"), /Injected/);
  assert.equal(JSON.parse(await fs.readFile(path.join(out, "manifest.json"), "utf8")).pdf, null);
  await assert.rejects(fs.stat(path.join(out, "manuscript.pdf")), { code: "ENOENT" });
});

test("non-manuscript stage is refused without creating an output", async t => {
  const { root, out } = await fixture(t), compiler = new RecordingCompiler();
  await assert.rejects(renderManuscriptCopy({ task: root, stage: "final_report", out }, compiler.compile), /manuscript stage/);
  assert.equal(compiler.inputs.length, 0);
});
