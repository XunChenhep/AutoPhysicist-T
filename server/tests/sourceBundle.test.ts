import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  buildSourceBundleFromArchive,
  buildSourceBundleFromSingleText,
  buildSourceBundlePromptChunks,
  projectSourceBundleChunkInventoryForLocatorPrompt,
  resolveSourcePromptPolicyVersion,
  SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS,
  sourceBundleLocatorManifest,
  sourceBundleManifest,
} from "../src/utils/sourceBundle.js";

function writeTarString(header: Buffer, offset: number, length: number, value: string): void {
  header.write(value.slice(0, length), offset, length, "utf8");
}

function writeTarOctal(header: Buffer, offset: number, length: number, value: number): void {
  const encoded = value.toString(8).padStart(length - 1, "0") + "\0";
  header.write(encoded, offset, length, "ascii");
}

function createTar(entries: Array<{ path: string; content: string | Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const header = Buffer.alloc(512, 0);
    writeTarString(header, 0, 100, entry.path);
    writeTarOctal(header, 100, 8, 0o644);
    writeTarOctal(header, 108, 8, 0);
    writeTarOctal(header, 116, 8, 0);
    writeTarOctal(header, 124, 12, content.length);
    writeTarOctal(header, 136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = "0".charCodeAt(0);
    writeTarString(header, 257, 6, "ustar\0");
    writeTarString(header, 263, 2, "00");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    const checksumText = checksum.toString(8).padStart(6, "0") + "\0 ";
    header.write(checksumText, 148, 8, "ascii");
    chunks.push(header, content, Buffer.alloc(Math.ceil(content.length / 512) * 512 - content.length, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

test("extracts every text source file and resolves nested TeX dependencies", () => {
  const archive = createTar([
    {
      path: "main.tex",
      content: [
        "\\documentclass{article}",
        "\\usepackage{local}",
        "\\begin{document}",
        "\\input{sections/model}",
        "\\includegraphics{figures/result}",
        "\\bibliography{refs}",
        "\\end{document}",
      ].join("\n"),
    },
    {
      path: "sections/model.tex",
      content: "Model text.\n\\include{../appendices/derivation}\n",
    },
    {
      path: "appendices/derivation.tex",
      content: "\\begin{equation}E=mc^2\\end{equation}\n",
    },
    { path: "refs.bib", content: "@article{example,title={Example}}\n" },
    { path: "local.sty", content: "\\ProvidesPackage{local}\n" },
    { path: "unused-note.tex", content: "Potentially relevant unreferenced source note.\n" },
    { path: "figures/result.pdf", content: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
  ]);

  const bundle = buildSourceBundleFromArchive(archive);
  assert.ok(bundle);
  assert.equal(bundle.mainFile, "main.tex");
  assert.equal(bundle.coverageStatus, "complete");
  assert.deepEqual(
    new Set(bundle.files.map((file) => file.path)),
    new Set([
      "main.tex",
      "sections/model.tex",
      "appendices/derivation.tex",
      "refs.bib",
      "local.sty",
      "unused-note.tex",
    ]),
  );
  assert.ok(bundle.dependencyOrder.includes("appendices/derivation.tex"));
  assert.ok(bundle.dependencyOrder.includes("refs.bib"));
  assert.ok(bundle.dependencyOrder.includes("local.sty"));
  assert.deepEqual(bundle.unreferencedTextFiles, ["unused-note.tex"]);
  assert.equal(bundle.archiveEntries.find((entry) => entry.path === "figures/result.pdf")?.type, "binary");
});

test("marks missing and dynamic source includes without treating commented includes as dependencies", () => {
  const source = [
    "\\documentclass{article}",
    "% \\input{commented-out}",
    "\\input{missing-section}",
    "\\input{\\dynamicSection}",
    "\\begin{document}x\\end{document}",
  ].join("\n");
  const bundle = buildSourceBundleFromSingleText(source, "main.tex");
  assert.equal(bundle.coverageStatus, "incomplete");
  assert.equal(bundle.unresolvedDependencies.length, 2);
  assert.equal(bundle.unresolvedDependencies.some((item) => item.requestedPath === "commented-out"), false);
  assert.equal(bundle.unresolvedDependencies.some((item) => item.status === "dynamic"), true);
});

test("prompt chunking preserves every character of every text file", () => {
  const main = `\\documentclass{article}\n\\begin{document}\n${"A".repeat(14_000)}\n\\input{part}\n\\end{document}\n`;
  const part = `${"B".repeat(12_000)}\n`;
  const archive = createTar([
    { path: "main.tex", content: main },
    { path: "part.tex", content: part },
    { path: "unreferenced.tex", content: "unreferenced but preserved\n" },
  ]);
  const bundle = buildSourceBundleFromArchive(archive);
  assert.ok(bundle);
  const chunks = buildSourceBundlePromptChunks(bundle, "fixture", 5_000);
  assert.ok(chunks.length > 1);

  const reconstructed = new Map<string, string>();
  for (const chunk of chunks) {
    for (const filePart of chunk.parts) {
      reconstructed.set(filePart.path, `${reconstructed.get(filePart.path) ?? ""}${filePart.content}`);
    }
  }
  for (const file of bundle.files) {
    assert.equal(reconstructed.get(file.path), file.content, `content mismatch for ${file.path}`);
  }
});

test("prompt chunks never mix resolved TeX with non-TeX source text", () => {
  const archive = createTar([
    {
      path: "main.tex",
      content: "\\documentclass{article}\n\\begin{document}\n\\begin{equation}E=mc^2\\end{equation}\n\\end{document}\n",
    },
    {
      path: "supplement.txt",
      content: "A source-visible plain-text relation is F = ma.\n",
    },
  ]);
  const bundle = buildSourceBundleFromArchive(archive);
  assert.ok(bundle);
  const chunks = buildSourceBundlePromptChunks(bundle, "mixed-source", 8_000);

  assert.ok(chunks.some((chunk) => chunk.parts.some((part) => /\.(?:tex|ltx)$/i.test(part.path))));
  assert.ok(chunks.some((chunk) => chunk.parts.some((part) => !/\.(?:tex|ltx)$/i.test(part.path))));
  for (const chunk of chunks) {
    const representationClasses = new Set(
      chunk.parts.map((part) => /\.(?:tex|ltx)$/i.test(part.path) ? "resolved_tex" : "non_tex"),
    );
    assert.ok(
      representationClasses.size <= 1,
      "one chunk must not make non-TeX equations part of the resolved-TeX display contract",
    );
  }
});

test("prompt chunking never splits a resolved TeX display environment", () => {
  const longEquationBody = Array.from(
    { length: 90 },
    (_, index) => `x_{${index}} &= y_{${index}} + z_{${index}} \\\\\n`,
  ).join("");
  const source = [
    "P".repeat(3_800),
    "\\begin{align}",
    longEquationBody,
    "\\end{align}",
    "Q".repeat(3_800),
  ].join("\n");
  const bundle = buildSourceBundleFromSingleText(source, "paper.ltx");
  const parts = buildSourceBundlePromptChunks(bundle, "display-fixture", 5_000)
    .flatMap((chunk) => chunk.parts);

  const displayParts = parts.filter((part) =>
    part.content.includes("\\begin{align}") || part.content.includes("\\end{align}")
  );
  assert.equal(displayParts.length, 1);
  assert.match(displayParts[0]!.content, /\\begin\{align\}[\s\S]*\\end\{align\}/);
  assert.equal(parts.map((part) => part.content).join(""), source);
});

test("prompt chunking does not treat matrix row spacing as a bracket display", () => {
  const source = String.raw`\begin{equation}
\begin{vmatrix}
a & b \\[2mm]
c & d
\end{vmatrix}
\end{equation}
`;
  const bundle = buildSourceBundleFromSingleText(source, "matrix-spacing.tex");
  const parts = buildSourceBundlePromptChunks(bundle, "matrix-spacing", 5_000)
    .flatMap((chunk) => chunk.parts);

  assert.equal(parts.map((part) => part.content).join(""), source);
});

test("prompt chunking fails closed on oversized or unclosed TeX displays", () => {
  const oversized = buildSourceBundleFromSingleText(
    `\\begin{equation}\n${"x".repeat(5_000)}\n\\end{equation}\n`,
    "oversized.tex",
  );
  assert.throws(
    () => buildSourceBundlePromptChunks(oversized, "oversized", 5_000),
    /display environment.*exceeds the source chunk content limit/i,
  );

  const unclosed = buildSourceBundleFromSingleText(
    "\\begin{equation}\nE=mc^2\n",
    "unclosed.tex",
  );
  assert.throws(
    () => buildSourceBundlePromptChunks(unclosed, "unclosed", 5_000),
    /display environment.*is not closed/i,
  );
});

test("lineCount uses the same logical-line convention as prompt chunk ranges", () => {
  const cases = [
    { label: "empty", content: "", expected: 0 },
    { label: "one line without terminator", content: "alpha", expected: 1 },
    { label: "one LF-terminated line", content: "alpha\n", expected: 1 },
    { label: "two LF-terminated lines", content: "alpha\nbeta\n", expected: 2 },
    { label: "two CRLF-terminated lines", content: "alpha\r\nbeta\r\n", expected: 2 },
    { label: "two lines without final terminator", content: "alpha\r\nbeta", expected: 2 },
  ];

  for (const fixture of cases) {
    const bundle = buildSourceBundleFromSingleText(fixture.content, `${fixture.label}.tex`);
    assert.equal(bundle.files[0]?.lineCount, fixture.expected, fixture.label);
    const parts = buildSourceBundlePromptChunks(bundle, fixture.label)
      .flatMap((chunk) => chunk.parts);
    if (fixture.expected === 0) {
      assert.equal(parts.length, 0, `${fixture.label} should not create a synthetic empty line`);
    } else {
      assert.equal(
        Math.max(...parts.map((part) => part.endLine)),
        fixture.expected,
        `${fixture.label} manifest and chunk ranges must agree`,
      );
    }
  }
});

test("archive manifest lineCount does not count a trailing newline as an extra empty line", () => {
  const archive = createTar([
    {
      path: "main.tex",
      content: "\\documentclass{article}\r\n\\begin{document}\r\nDone.\r\n\\end{document}\r\n",
    },
  ]);
  const bundle = buildSourceBundleFromArchive(archive);
  assert.ok(bundle);
  assert.equal(bundle.files[0]?.lineCount, 4);
  const parts = buildSourceBundlePromptChunks(bundle, "archive-fixture")
    .flatMap((chunk) => chunk.parts);
  assert.equal(Math.max(...parts.map((part) => part.endLine)), 4);
});

// Shared fixture for the source prompt layering policy tests: resolved TeX, bibliography/style
// support files, data/code text files, one text graphic asset, and one binary asset.
function createPolicyFixtureArchive(): Buffer {
  return createTar([
    {
      path: "main.tex",
      content: [
        "\\documentclass{article}",
        "\\begin{document}",
        "\\input{sections/part}",
        "\\includegraphics{figures/plot}",
        "\\bibliography{refs}",
        "\\end{document}",
      ].join("\n"),
    },
    { path: "sections/part.tex", content: "Section text with parameter $a$.\n" },
    { path: "refs.bib", content: "@article{entry1,title={Entry One}}\n" },
    { path: "refs.bbl", content: "\\begin{thebibliography}{1}\\bibitem{entry1} Entry One.\\end{thebibliography}\n" },
    { path: "custom-style.bst", content: "ENTRY { title } {} {}\n" },
    { path: "data/table.csv", content: "x,y\n1,2\n" },
    { path: "scripts/fit.py", content: "print('fit')\n" },
    { path: "figures/sketch.svg", content: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>\n" },
    { path: "figures/plot.pdf", content: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
  ]);
}

const sha256Hex = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

test("policy v2 keeps bibliography/style support files inventory-only and out of prompt chunks", () => {
  const bundle = buildSourceBundleFromArchive(createPolicyFixtureArchive(), { promptPolicyVersion: "v2" });
  assert.ok(bundle);
  assert.equal(bundle.promptPolicyVersion, "v2");
  const roleByPath = new Map(bundle.files.map((file) => [file.path, file.promptRole]));
  assert.equal(roleByPath.get("refs.bib"), "support_text");
  assert.equal(roleByPath.get("refs.bbl"), "support_text");
  assert.equal(roleByPath.get("custom-style.bst"), "support_text");
  assert.equal(roleByPath.get("main.tex"), "source_text");
  assert.equal(roleByPath.get("sections/part.tex"), "source_text");
  assert.equal(roleByPath.get("data/table.csv"), "source_text");
  assert.equal(roleByPath.get("scripts/fit.py"), "source_text");
  assert.equal(roleByPath.get("figures/sketch.svg"), "asset_text");
  // Support files are still decoded and inventoried; they are simply not prompt content.
  const entryByPath = new Map(bundle.archiveEntries.map((entry) => [entry.path, entry]));
  assert.equal(entryByPath.get("refs.bib")?.includedAsText, true);
  assert.equal(entryByPath.get("refs.bib")?.includedInPrompt, false);
  assert.equal(entryByPath.get("data/table.csv")?.includedInPrompt, true);

  const chunks = buildSourceBundlePromptChunks(bundle, "fixture-document");
  const chunkPaths = new Set(chunks.flatMap((chunk) => chunk.parts.map((part) => part.path)));
  assert.equal(chunkPaths.has("refs.bib"), false);
  assert.equal(chunkPaths.has("refs.bbl"), false);
  assert.equal(chunkPaths.has("custom-style.bst"), false);
  assert.equal(chunkPaths.has("data/table.csv"), true);
  assert.equal(chunkPaths.has("scripts/fit.py"), true);
  assert.equal(chunkPaths.has("main.tex"), true);
  for (const chunk of chunks) {
    assert.match(chunk.text, /^SUPPORT TEXT FILES \(inventory-only\): refs\.bib, refs\.bbl, custom-style\.bst$/m);
    const inventoryLine = chunk.text.split("\n").find((line) => line.startsWith("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS:"));
    assert.ok(inventoryLine);
    assert.doesNotMatch(inventoryLine, /refs\.bib|refs\.bbl|custom-style\.bst/);
    assert.match(inventoryLine, /figures\/plot\.pdf/);
    assert.match(inventoryLine, /figures\/sketch\.svg/);
    assert.doesNotMatch(chunk.text, /@article\{entry1|ENTRY \{ title \}|thebibliography/);
  }
  const manifest = sourceBundleManifest(bundle);
  assert.equal(manifest.promptPolicyVersion, "v2");
  assert.equal(manifest.supportTextFileCount, 3);
  assert.equal(manifest.promptTextFileCount, 4);
});

test("policy v1 (and the legacy default) stays byte-identical to the pre-policy bundle", () => {
  // Pinned before the policy existed: any drift here would shift persisted chunk ids and the source
  // digest input fingerprint of every legacy session.
  const expectedManifestSha256 = "8e97e9a9c713cf8fb7521165a3345b3c0d3e92e9ecbbb2fdeb7f6022a8b45069";
  const expectedChunkTextSha256 = "57526fddf226e9bcf1f29f691a9b50b3d66c329bbcc3e0b3381c242728d37e36";
  for (const options of [undefined, {}, { promptPolicyVersion: "v1" as const }, { promptPolicyVersion: undefined }]) {
    const bundle = buildSourceBundleFromArchive(createPolicyFixtureArchive(), options);
    assert.ok(bundle);
    assert.equal(bundle.promptPolicyVersion, "v1");
    assert.equal(sha256Hex(JSON.stringify(sourceBundleManifest(bundle))), expectedManifestSha256);
    const chunks = buildSourceBundlePromptChunks(bundle, "fixture-document");
    assert.equal(chunks.length, 2);
    assert.equal(sha256Hex(chunks.map((chunk) => chunk.text).join("\n\n")), expectedChunkTextSha256);
    assert.equal(bundle.files.find((file) => file.path === "refs.bib")?.promptRole, "source_text");
    assert.equal(chunks.some((chunk) => chunk.parts.some((part) => part.path === "refs.bib")), true);
    for (const chunk of chunks) {
      assert.doesNotMatch(chunk.text, /SUPPORT TEXT FILES/);
    }
    assert.equal("promptPolicyVersion" in sourceBundleManifest(bundle), false);
  }
});

test("policy v2 single-text bundles keep their lone file as prompt source text", () => {
  assert.equal(buildSourceBundleFromSingleText("@article{a,}", "refs.bib").files[0]?.promptRole, "source_text");
  const loneSupportFile = buildSourceBundleFromSingleText("@article{a,}", "refs.bib", { promptPolicyVersion: "v2" });
  assert.equal(loneSupportFile.files[0]?.promptRole, "source_text");
  assert.equal(loneSupportFile.archiveEntries[0]?.includedInPrompt, true);
  const loneSupportChunks = buildSourceBundlePromptChunks(loneSupportFile);
  assert.equal(loneSupportChunks.length, 1);
  assert.equal(loneSupportChunks[0]?.parts.length, 1);
  assert.match(loneSupportChunks[0]?.text ?? "", /@article\{a,\}/);
  assert.match(loneSupportChunks[0]?.text ?? "", /SUPPORT TEXT FILES \(inventory-only\): none/);
  assert.equal(
    buildSourceBundleFromSingleText("x,y\n", "table.csv", { promptPolicyVersion: "v2" }).files[0]?.promptRole,
    "source_text",
  );
  assert.equal(resolveSourcePromptPolicyVersion(undefined), "v1");
  assert.equal(resolveSourcePromptPolicyVersion("v1"), "v1");
  assert.equal(resolveSourcePromptPolicyVersion("v2"), "v2");
  assert.equal(resolveSourcePromptPolicyVersion("v3"), "v1");
});

const SHA256_HEX = /[0-9a-f]{64}/;

test("the locator manifest drops every content hash but keeps the complete bundle facts", () => {
  const bundle = buildSourceBundleFromArchive(createPolicyFixtureArchive(), { promptPolicyVersion: "v2" });
  assert.ok(bundle);
  const complete = sourceBundleManifest(bundle);
  const locator = sourceBundleLocatorManifest(bundle);

  assert.match(JSON.stringify(complete), SHA256_HEX);
  assert.doesNotMatch(JSON.stringify(locator), SHA256_HEX);
  assert.equal(locator.manifestDetail, "locator");
  // Everything that is not a hash survives the projection unchanged.
  for (const key of [
    "sourceType", "promptPolicyVersion", "supportTextFileCount", "mainFile", "coverageStatus",
    "coverageIssues", "textFileCount", "promptTextFileCount", "textGraphicAssetCount",
    "archiveEntryCount", "dependencyOrder", "unresolvedDependencies", "unreferencedTextFiles",
  ]) {
    assert.deepEqual(locator[key], complete[key], key);
  }
  const completeFiles = complete.files as Array<Record<string, unknown>>;
  const locatorFiles = locator.files as Array<Record<string, unknown>>;
  assert.equal(locatorFiles.length, completeFiles.length);
  assert.deepEqual(
    locatorFiles,
    completeFiles.map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "sha256"))),
  );
  const completeEntries = complete.archiveEntries as Array<Record<string, unknown>>;
  const locatorEntries = locator.archiveEntries as Array<Record<string, unknown>>;
  assert.deepEqual(
    locatorEntries,
    completeEntries.map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "sha256"))),
  );
  // The complete manifest (fingerprint input, persisted file) is untouched by the projection.
  assert.deepEqual(sourceBundleManifest(bundle), complete);
});

test("the locator manifest is an explicit allowlist that accounts for every complete-manifest key", () => {
  // A top-level field added to sourceBundleManifest later must be classified here on purpose:
  // either allowlisted (hash-free) or deliberately left out of the prompt projection. The
  // allowlist can never let a new hash-bearing field through by spreading the complete manifest.
  for (const policy of ["v1", "v2"] as const) {
    const bundle = buildSourceBundleFromArchive(createPolicyFixtureArchive(), { promptPolicyVersion: policy });
    assert.ok(bundle);
    const complete = sourceBundleManifest(bundle);
    const locator = sourceBundleLocatorManifest(bundle);
    const projectedTopLevel = new Set([...SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS, "files", "archiveEntries"]);
    assert.deepEqual(
      Object.keys(complete).filter((key) => !projectedTopLevel.has(key)),
      [],
      `${policy}: every complete-manifest key is classified by the locator allowlist`,
    );
    assert.deepEqual(
      Object.keys(locator).sort(),
      [...Object.keys(complete), "manifestDetail"].sort(),
      `${policy}: the locator manifest carries exactly the complete keys plus manifestDetail`,
    );
    assert.doesNotMatch(JSON.stringify(locator), SHA256_HEX);
  }
});

test("locator inventory projection rewrites only the inventory header line of a chunk", () => {
  const bundle = buildSourceBundleFromArchive(createPolicyFixtureArchive(), { promptPolicyVersion: "v2" });
  assert.ok(bundle);
  const [chunk] = buildSourceBundlePromptChunks(bundle, "fixture-document");
  assert.ok(chunk);
  const original = chunk.text;
  const inventoryLineOf = (text: string): string =>
    text.split("\n").find((line) => line.startsWith("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS:")) ?? "";
  assert.match(inventoryLineOf(original), SHA256_HEX);

  const first = projectSourceBundleChunkInventoryForLocatorPrompt(original);
  const firstLine = inventoryLineOf(first);
  assert.doesNotMatch(firstLine, SHA256_HEX);
  const listed = JSON.parse(firstLine.slice("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: ".length)) as Array<Record<string, unknown>>;
  assert.deepEqual(
    listed.map((entry) => Object.keys(entry).sort()),
    listed.map(() => ["path", "size", "type"]),
  );
  assert.deepEqual(listed.map((entry) => entry.path).sort(), ["figures/plot.pdf", "figures/sketch.svg"]);

  const later = projectSourceBundleChunkInventoryForLocatorPrompt(original, {
    listedUnderChunkId: "document_001_source_chunk_0001",
  });
  assert.match(
    inventoryLineOf(later),
    /^INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: 2 entries, identical to the list printed once under source chunk document_001_source_chunk_0001 of this document$/,
  );

  // Everything else is byte-identical: the caution line stays on every chunk, and the part
  // markers (with their hashes) plus the source bytes are untouched.
  const partSection = (text: string): string => text.slice(text.indexOf("\nBEGIN SOURCE FILE PART "));
  for (const projected of [first, later]) {
    assert.equal(partSection(projected), partSection(original));
    assert.match(projected, /Do not claim visual inspection from metadata alone\./);
    assert.equal(
      projected.split("\n").filter((line) => !line.startsWith("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS:")).join("\n"),
      original.split("\n").filter((line) => !line.startsWith("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS:")).join("\n"),
    );
    assert.match(partSection(projected), /file_sha256=[0-9a-f]{64} part_sha256=[0-9a-f]{64}/);
  }

  // A chunk without inventory entries, or with an unparseable header, is returned unchanged.
  const single = buildSourceBundlePromptChunks(buildSourceBundleFromSingleText("A $x$ line.\n", "main.tex"))[0]!.text;
  assert.match(single, /INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: none/);
  assert.equal(projectSourceBundleChunkInventoryForLocatorPrompt(single), single);
  const damaged = original.replace(/^(INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: )\[/m, "$1{not json");
  assert.equal(projectSourceBundleChunkInventoryForLocatorPrompt(damaged), damaged);
});

function createStyleLayeringFixtureArchive(): Buffer {
  return createTar([
    {
      path: "main.tex",
      content: [
        "\\documentclass{custom}",
        "\\usepackage{macros}",
        "\\usepackage{layout}",
        "\\usepackage{overrides}",
        "\\begin{document}",
        "\\titleblock",
        "Vector $\\vecx$ and $\\vecy$ appear inline; the operator appears in a display:",
        "\\begin{equation}",
        "  \\Trace(\\vecz) = 0",
        "\\end{equation}",
        "Text-mode use of \\layoutmark only.",
        "\\end{document}",
      ].join("\n"),
    },
    {
      path: "custom.cls",
      content: [
        "\\NeedsTeXFormat{LaTeX2e}",
        "\\ProvidesClass{custom}",
        "\\LoadClass{article}",
        "\\newcommand{\\titleblock}{\\maketitle}",
      ].join("\n"),
    },
    {
      path: "macros.sty",
      content: [
        "\\ProvidesPackage{macros}",
        "\\newcommand{\\vecx}{\\mathbf{x}}",
        "\\DeclareMathOperator{\\Trace}{tr}",
        "% \\newcommand{\\commentedout}{unused}",
      ].join("\n"),
    },
    {
      path: "layout.sty",
      content: [
        "\\ProvidesPackage{layout}",
        "\\RequirePackage{geometry}",
        "\\setlength{\\parindent}{0pt}",
        "\\newcommand{\\layoutmark}{\\textbf{mark}}",
        "\\input{layout-defaults.def}",
      ].join("\n"),
    },
    {
      path: "layout-defaults.def",
      content: "\\setlength{\\parskip}{4pt}\n",
    },
    {
      path: "overrides.sty",
      content: [
        "\\ProvidesPackage{overrides}",
        "\\renewcommand{\\vecy}{\\mathbf{y}}",
        "\\let\\vecz\\vecx",
      ].join("\n"),
    },
    { path: "run.cfg", content: "tolerance=1e-6\n" },
    { path: "data/table.csv", content: "x,y\n1,2\n" },
  ]);
}

test("policy v2 demotes style/class files to support text unless they define a command used in body math", () => {
  const bundle = buildSourceBundleFromArchive(createStyleLayeringFixtureArchive(), { promptPolicyVersion: "v2" });
  assert.ok(bundle);
  assert.equal(bundle.mainFile, "main.tex");
  const roleByPath = new Map(bundle.files.map((file) => [file.path, file.promptRole]));
  // \newcommand{\vecx} and \DeclareMathOperator{\Trace} are used inside body math → retained.
  assert.equal(roleByPath.get("macros.sty"), "source_text");
  // Layout-only definitions (\layoutmark is used, but only in text mode) → demoted.
  assert.equal(roleByPath.get("layout.sty"), "support_text");
  // \renewcommand / \let are not new definitions even though \vecy and \vecz appear in body math.
  assert.equal(roleByPath.get("overrides.sty"), "support_text");
  // A class whose only new command is used outside math → demoted.
  assert.equal(roleByPath.get("custom.cls"), "support_text");
  // A configuration file reached only through a demoted style file follows it.
  assert.equal(roleByPath.get("layout-defaults.def"), "support_text");
  // A configuration file nothing reaches keeps its classification.
  assert.equal(roleByPath.get("run.cfg"), "source_text");
  assert.equal(roleByPath.get("main.tex"), "source_text");
  assert.equal(roleByPath.get("data/table.csv"), "source_text");

  // Archive entries mirror the final role, and chunk assembly follows it.
  const entryByPath = new Map(bundle.archiveEntries.map((entry) => [entry.path, entry]));
  assert.equal(entryByPath.get("layout.sty")?.includedInPrompt, false);
  assert.equal(entryByPath.get("layout.sty")?.includedAsText, true);
  assert.equal(entryByPath.get("macros.sty")?.includedInPrompt, true);
  assert.equal(entryByPath.get("run.cfg")?.includedInPrompt, true);
  const chunks = buildSourceBundlePromptChunks(bundle, "fixture-document");
  const chunkPaths = new Set(chunks.flatMap((chunk) => chunk.parts.map((part) => part.path)));
  assert.equal(chunkPaths.has("macros.sty"), true);
  assert.equal(chunkPaths.has("layout.sty"), false);
  assert.equal(chunkPaths.has("overrides.sty"), false);
  assert.equal(chunkPaths.has("custom.cls"), false);
  assert.equal(chunkPaths.has("layout-defaults.def"), false);
  assert.equal(chunkPaths.has("run.cfg"), true);
  for (const chunk of chunks) {
    assert.match(
      chunk.text,
      /^SUPPORT TEXT FILES \(inventory-only\): custom\.cls, layout\.sty, layout-defaults\.def, overrides\.sty$/m,
    );
    assert.doesNotMatch(chunk.text, /parindent|parskip|LoadClass/);
  }
  const manifest = sourceBundleManifest(bundle);
  assert.equal(manifest.supportTextFileCount, 4);
  assert.equal(manifest.promptTextFileCount, 4);
  // Demoted files are no longer reported as unreferenced prompt text.
  assert.deepEqual(bundle.unreferencedTextFiles, ["run.cfg", "data/table.csv"]);
});

test("policy v1 keeps every style/class/configuration file as prompt source text with an unchanged fingerprint", () => {
  // Pinned on the pre-layering engine for this fixture: v1 chunk ids and manifest bytes must not move.
  const expectedManifestSha256 = "333ef3bdb496682b63c800487e8fc58cda1d7bb0b4ef89d152865ccb86cf2fe0";
  const expectedChunkTextSha256 = "4cbe992a21d58318434226f5537dedc472cbba2e001d8c77ee8c5deb62c97784";
  for (const options of [undefined, { promptPolicyVersion: "v1" as const }]) {
    const bundle = buildSourceBundleFromArchive(createStyleLayeringFixtureArchive(), options);
    assert.ok(bundle);
    for (const file of bundle.files) {
      assert.equal(file.promptRole, "source_text", file.path);
    }
    assert.equal(sha256Hex(JSON.stringify(sourceBundleManifest(bundle))), expectedManifestSha256);
    const chunks = buildSourceBundlePromptChunks(bundle, "fixture-document");
    assert.equal(sha256Hex(chunks.map((chunk) => chunk.text).join("\n\n")), expectedChunkTextSha256);
    assert.ok(chunks.some((chunk) => chunk.parts.some((part) => part.path === "layout.sty")));
  }
});

test("policy v2 style layering is scoped to multi-file bundles and body math reachability", () => {
  // A lone style file is still the whole source under single-text assembly.
  const lone = buildSourceBundleFromSingleText("\\newcommand{\\foo}{x}\n", "macros.sty", { promptPolicyVersion: "v2" });
  assert.equal(lone.files[0]?.promptRole, "source_text");

  // A command used only inside a nested body file reached from the main file still protects its style file.
  const nested = buildSourceBundleFromArchive(
    createTar([
      { path: "main.tex", content: "\\documentclass{article}\n\\usepackage{ops}\n\\begin{document}\n\\input{parts/body}\n\\end{document}\n" },
      { path: "parts/body.tex", content: "Inline \\( \\opA \\) and bracket \\[ \\opB \\] forms.\n" },
      { path: "ops.sty", content: "\\def\\opA{a}\n\\providecommand{\\opB}{b}\n" },
      { path: "plain.sty", content: "\\newcommand{\\opAlong}{c}\n" },
    ]),
    { promptPolicyVersion: "v2" },
  );
  assert.ok(nested);
  const nestedRoles = new Map(nested.files.map((file) => [file.path, file.promptRole]));
  assert.equal(nestedRoles.get("ops.sty"), "source_text");
  // \opAlong is a different command: \opA in math must not match it by prefix.
  assert.equal(nestedRoles.get("plain.sty"), "support_text");

  // A configuration file reached from a retained style file, or defining a used command itself, is kept.
  const guarded = buildSourceBundleFromArchive(
    createTar([
      { path: "main.tex", content: "\\documentclass{article}\n\\usepackage{keep}\n\\usepackage{drop}\n\\begin{document}\n$\\ka + \\kb$\n\\end{document}\n" },
      { path: "keep.sty", content: "\\newcommand{\\ka}{1}\n\\input{shared.cfg}\n" },
      { path: "drop.sty", content: "\\input{shared.cfg}\n\\input{defs.def}\n\\input{lost.clo}\n" },
      { path: "shared.cfg", content: "settingA=1\n" },
      { path: "defs.def", content: "\\newcommand{\\kb}{2}\n" },
      { path: "lost.clo", content: "settingB=2\n" },
    ]),
    { promptPolicyVersion: "v2" },
  );
  assert.ok(guarded);
  const guardedRoles = new Map(guarded.files.map((file) => [file.path, file.promptRole]));
  assert.equal(guardedRoles.get("keep.sty"), "source_text");
  assert.equal(guardedRoles.get("drop.sty"), "support_text");
  assert.equal(guardedRoles.get("shared.cfg"), "source_text");
  assert.equal(guardedRoles.get("defs.def"), "source_text");
  assert.equal(guardedRoles.get("lost.clo"), "support_text");
});

test("policy v2 style layering keeps a used command visible past stray `$` characters and verbatim spans", () => {
  const styleRoleFor = (body: string, styleContent = "\\newcommand{\\vecx}{x}\n"): string | undefined => {
    const bundle = buildSourceBundleFromArchive(
      createTar([
        {
          path: "main.tex",
          content: `\\documentclass{article}\n\\usepackage{macros}\n\\begin{document}\n${body}\n\\end{document}\n`,
        },
        { path: "macros.sty", content: styleContent },
      ]),
      { promptPolicyVersion: "v2" },
    );
    assert.ok(bundle);
    return bundle.files.find((file) => file.path === "macros.sty")?.promptRole;
  };
  // Sanity: without a math-mode use the style file is demoted, so every retained case below is load-bearing.
  assert.equal(styleRoleFor("Only text \\vecx here."), "support_text");
  // A `$` inside \verb is literal and must not flip the parity of the inline math that follows.
  assert.equal(styleRoleFor("Use \\verb|$| here. Then $\\vecx$."), "source_text");
  assert.equal(styleRoleFor("Use \\verb*+$+ here. Then $\\vecx$."), "source_text");
  // Same for a `$` inside a verbatim-style environment or an inline listing.
  assert.equal(styleRoleFor("\\begin{verbatim}\ncost $5\n\\end{verbatim}\n\nThen $\\vecx$."), "source_text");
  assert.equal(styleRoleFor("\\begin{lstlisting}[language=x]\nprint($x)\n\\end{lstlisting}\n\nThen $\\vecx$."), "source_text");
  assert.equal(styleRoleFor("Code \\lstinline{a$b} then $\\vecx$."), "source_text");
  // A stray `$` in prose only loses its own paragraph: the next paragraph's inline math is still seen.
  assert.equal(styleRoleFor("Price is 5$ each.\n\nThen $\\vecx$."), "source_text");
  assert.equal(styleRoleFor("Open \\( never closed.\n\nThen \\(\\vecx\\)."), "source_text");
  // Adjacent inline segments: the closing `$` of the first must not swallow the opening `$` of the second.
  assert.equal(styleRoleFor("$a$$\\vecx$"), "source_text");
  // A `$$` display still pairs with `$$`, and a display environment still counts.
  assert.equal(styleRoleFor("$$\\vecx$$"), "source_text");
  assert.equal(styleRoleFor("\\begin{align*}\n\\vecx &= 0\n\\end{align*}"), "source_text");
  // A `$` that is escaped or lives in a comment is not a delimiter.
  assert.equal(styleRoleFor("Costs \\$5 and $\\vecx$ % $ trailing"), "source_text");
  // Other new-definition forms protect their style file the same way; redefinitions still do not.
  assert.equal(styleRoleFor("$\\vecx$", "\\DeclareRobustCommand{\\vecx}{x}\n"), "source_text");
  assert.equal(styleRoleFor("$\\vecx$", "\\NewDocumentCommand\\vecx{m}{#1}\n"), "source_text");
  assert.equal(styleRoleFor("$\\vecx$", "\\DeclarePairedDelimiter\\vecx{\\lvert}{\\rvert}\n"), "source_text");
  assert.equal(styleRoleFor("$\\vecx$", "\\newcommandx{\\vecx}[1][1=0]{#1}\n"), "source_text");
  assert.equal(styleRoleFor("$\\vecx$", "\\RenewDocumentCommand\\vecx{m}{#1}\n"), "support_text");
  assert.equal(styleRoleFor("$\\vecx$", "\\renewcommand{\\vecx}{x}\n"), "support_text");
});

test("policy v2 style layering leaves a multi-file bundle without body TeX files untouched", () => {
  // No body text to compare against: nothing is demoted and no empty prompt chunk is produced.
  const bundle = buildSourceBundleFromArchive(
    createTar([
      { path: "macros.sty", content: "\\newcommand{\\q}{1}\n" },
      { path: "refs.bib", content: "@article{key, title={t}}\n" },
    ]),
    { promptPolicyVersion: "v2" },
  );
  assert.ok(bundle);
  const roleByPath = new Map(bundle.files.map((file) => [file.path, file.promptRole]));
  assert.equal(roleByPath.get("macros.sty"), "source_text");
  assert.equal(roleByPath.get("refs.bib"), "support_text");
  const chunks = buildSourceBundlePromptChunks(bundle, "fixture-document");
  assert.ok(chunks.length >= 1);
  for (const chunk of chunks) {
    assert.ok(chunk.parts.length > 0);
  }
  assert.ok(chunks.some((chunk) => chunk.parts.some((part) => part.path === "macros.sty")));
});
