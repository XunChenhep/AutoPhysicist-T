import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";

const LATEX_TEMP_PREFIX = `ap-ltx-${process.pid}-`;

function hasLocalLatexEngine(): boolean {
  return ["xelatex", "pdflatex"].some((engine) => {
    const result = spawnSync(engine, ["--version"], {
      stdio: "ignore",
      timeout: 10_000,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  });
}

async function latexTempDirectories(): Promise<Set<string>> {
  const entries = await fs.promises.readdir(os.tmpdir()).catch(() => []);
  return new Set(entries.filter((entry) => entry.startsWith(LATEX_TEMP_PREFIX)));
}

function outputPathWithExactLength(root: string, targetLength: number, fileName = "source_digest.pdf"): string {
  const candidateRoot = path.join(
    root,
    ".source-authority.pending-01234567-89ab-cdef-0123-456789abcdef",
    "source-resolution-候选",
  );
  const unpaddedPath = path.join(candidateRoot, fileName);
  const paddingLength = targetLength - unpaddedPath.length - 1;
  assert.ok(paddingLength > 0, `Temporary test root is too long for a ${targetLength}-character fixture.`);
  const outputPath = path.join(candidateRoot, "p".repeat(paddingLength), fileName);
  assert.equal(outputPath.length, targetLength);
  return outputPath;
}

test("complete LaTeX renders from the same source to a 198-character Unicode candidate path and promotes safely", async (t) => {
  if (!hasLocalLatexEngine()) {
    t.skip("A local xelatex or pdflatex binary is required for this integration regression.");
    return;
  }

  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ap-latex-path-"));
  const shortPdfPath = path.join(root, "short", "source_digest.pdf");
  // The production failure occurred with a roughly 198-character candidate PDF
  // path. The former nested .latex-document-<timestamp>-<uuid>/artifact.tex build
  // path then reached the Windows/TeX boundary at roughly 260 characters.
  const candidatePdfPath = outputPathWithExactLength(root, 198);
  const bodyCandidatePdfPath = outputPathWithExactLength(root, 198, "source_formula_ledger.pdf");
  const validDocument = String.raw`\documentclass{article}
\usepackage[T1]{fontenc}
\begin{document}
The same API-authored Source Digest compiles from a short build workspace.
\end{document}`;
  const invalidDocument = String.raw`\documentclass{article}
\begin{document}
\AutoPhysicistUndefinedControlSequence
\end{document}`;
  const validLatexBody = String.raw`\section{Source Formula Ledger}
The body-fragment renderer uses the same short, isolated build workspace.`;
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const renderer = service as unknown as {
    writeWorkflowPdfFallback(pdfPath: string, title: string, latex: string): Promise<boolean>;
  };
  const tempDirectoriesBefore = await latexTempDirectories();

  try {
    assert.equal(
      await renderer.writeWorkflowPdfFallback(shortPdfPath, "Short control", validDocument),
      true,
    );
    assert.equal(
      await renderer.writeWorkflowPdfFallback(candidatePdfPath, "Unicode candidate", validDocument),
      true,
    );
    assert.equal(
      await renderer.writeWorkflowPdfFallback(bodyCandidatePdfPath, "Unicode body candidate", validLatexBody),
      true,
    );

    const acceptedPdf = await fs.promises.readFile(candidatePdfPath);
    assert.equal(acceptedPdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(acceptedPdf.byteLength > 1_000);
    assert.equal(
      (await fs.promises.readFile(bodyCandidatePdfPath)).subarray(0, 5).toString("ascii"),
      "%PDF-",
    );
    assert.match(
      await fs.promises.readFile(bodyCandidatePdfPath.replace(/\.pdf$/i, ".latex_body.render.tex"), "utf8"),
      /same short, isolated build workspace/i,
    );
    assert.match(
      await fs.promises.readFile(candidatePdfPath.replace(/\.pdf$/i, ".render.tex"), "utf8"),
      /same API-authored Source Digest/i,
    );

    await assert.rejects(
      renderer.writeWorkflowPdfFallback(candidatePdfPath, "Broken replacement", invalidDocument),
      /did not compile/i,
    );
    assert.deepEqual(await fs.promises.readFile(candidatePdfPath), acceptedPdf);

    const artifactEntries = await fs.promises.readdir(path.dirname(candidatePdfPath));
    assert.equal(artifactEntries.some((entry) => entry.startsWith(".latex-document-")), false);
    assert.equal(artifactEntries.some((entry) => entry.startsWith(".latex-body-")), false);
    assert.ok(artifactEntries.some((entry) => /\.log$/i.test(entry)), "failed render diagnostics were not retained");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }

  assert.deepEqual(await latexTempDirectories(), tempDirectoriesBefore);
});
