import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import type { AuthorProfile } from "../src/types.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4PresentationService, V4PresentationIntegrityError, V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION,
  V4_PRESENTATION_RENDERER_VERSION, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION, type V4PresentationCompiler, type V4PresentationReceipt, type V4PresentationView } from "../src/v4/presentation.js";
import { renderManuscriptArticle, manuscriptAuthorSnapshot, normalizeSimpleMathMlForDisplay } from "../src/v4/manuscriptArticlePresentation.js";
import { renderV4ResearchArtifact } from "../src/v4/researchArtifactPresentation.js";
import { manuscriptFigureManifestHash } from "../src/v4/manuscriptFigureAssets.js";
import { inspectManuscriptDelivery, validateManuscriptDeliveryInspection } from "../src/v4/manuscriptDeliveryInspection.js";

// These PDF bytes test receipt mechanics only. Actual XeLaTeX/PDF visual QA is separate.
const fakePdf = Buffer.from(`%PDF-1.7\nSYNTHETIC TEST BYTES ${" ".repeat(600)}\n%%EOF\n`);
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const author = (name = "Saved Author"): AuthorProfile => ({ id: "saved-author-1", name, affiliation: "Saved Institute", address: "Saved Address",
  email: "saved@example.org", orcid: "0000-0000-0000-000X", fund: "Saved grant support" });
function content() { return { title: "Bounded analytical study", abstract: String.raw`We retain the accepted relation \(x=\frac{1}{2}\).`,
  sections: [{ id: "s1", heading: "Introduction", text: "Complete introduction paragraph.\n\nA second paragraph.", claimIds: ["internal-claim-not-main-text"], evidenceIds: ["internal-evidence-not-main-text"] },
    { id: "s2", heading: "Results", text: String.raw`The derived relation is $q=2r$.`, claimIds: ["c1"], evidenceIds: ["e1"] }],
  bibliography: [{ id: "b1", citation: "Source Writer, Recorded source title (2020).", evidenceArtifactId: "internal-bibliography-evidence", locator: "/text" }],
  figureTableReferences: [{ id: "fig1", caption: "Recorded figure caption only.", evidenceArtifactId: "private-evidence-id", locator: "/private/raw/path" }],
  summary: "Internal summary need not duplicate the abstract.", limitations: ["Accepted limitation remains visible."], scopeChanges: [], retainedClaimIds: ["c1"] }; }

async function fixture(t: TestContext, authors: AuthorProfile[] = [author()], compiler?: V4PresentationCompiler) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-manuscript-test-"));
  const store = new V4SessionStore(path.join(root, "science"));
  const controller = new V4Controller({ store, provider: { mode: "simulation", complete: async () => { throw new Error("No model calls are permitted by presentation tests."); } } });
  const initial = await controller.create({ seed: { syntheticPresentationFixtureOnly: true } });
  const savedBefore = JSON.stringify(await store.read(initial.id));
  const session = structuredClone(initial);
  session.stageProtocolId = "manual-research-v1";
  for (const [stageId, value] of [["manuscript_draft", content()], ["final_report", { outcome: "manuscript_candidate", report: "Accepted final report text.", publicationReady: false }]] as const) {
    const id = `${stageId}:${stageId}`;
    session.artifacts.push({ id, kind: stageId, stageId, content: value, sha256: digest(canonical(value)), author: "externally_supplied" });
    session.stages[stageId].status = "accepted"; session.stages[stageId].acceptedArtifactIds = [id];
  }
  // Source authors and upstream bylines must never become the manuscript byline.
  session.seed = { ...session.seed, sourceAuthors: "DO-NOT-USE-SOURCE-AUTHOR" };
  const scienceBefore = JSON.stringify(session);
  const readSession = async (id: string) => id === session.id ? structuredClone(session) : null;
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  const setAuthors = async (next: AuthorProfile[]) => { await metadata.edit(session.id, { expectedRevision: (await metadata.read()).revision, authors: next }, readSession); };
  if (authors.length) await setAuthors(authors);
  let compiles = 0;
  const services: V4PresentationService[] = [];
  const make = (nextCompiler: V4PresentationCompiler = compiler ?? (async () => ({ pdf: fakePdf, log: "Synthetic compiler receipt." }))) => {
    const service = new V4PresentationService({ rootPath: path.join(root, "presentations"), readSession,
      readAuthors: async id => (await metadata.read()).items.find(item => item.sessionId === id)?.authors ?? [],
      compiler: async input => { compiles++; return nextCompiler(input); } });
    services.push(service); return service;
  };
  const service = make();
  const directory = (receipt: V4PresentationReceipt) => path.join(root, "presentations", session.id, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  const tex = async (receipt: V4PresentationReceipt) => (await service.readFile(session.id, receipt.stageId, receipt.attemptId, "tex")).bytes.toString("utf8");
  t.after(async () => {
    services.forEach(instance => instance.dispose()); controller.dispose();
    assert.equal(JSON.stringify(session), scienceBefore); assert.equal(JSON.stringify(await store.read(initial.id)), savedBefore);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-manuscript-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, session, service, metadata, make, setAuthors, directory, tex, compiles: () => compiles };
}

async function historicalPrdFixture(f: Awaited<ReturnType<typeof fixture>>, current: V4PresentationReceipt, retainInspection = true) {
  const historical = (receipt: V4PresentationReceipt): V4PresentationReceipt => {
    const old = { ...receipt, rendererVersion: "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-prd-revtex-v1" };
    if (!retainInspection) { delete old.deliveryInspection; delete old.deliveryInspectionSha256; }
    old.presentationRecipeSha256 = digest(canonical({ authoritySha256: old.authoritySha256, rendererVersion: old.rendererVersion,
      authorSnapshotSha256: old.authorSnapshotSha256, figureManifestSha256: old.figureManifestSha256 }));
    return old;
  };
  // Synthetic temp history only. Real publication receipts are never rewritten.
  const old = historical(current), source = f.directory(current), destination = f.directory(old);
  assert.ok(source.startsWith(`${f.root}${path.sep}`)); assert.ok(destination.startsWith(`${f.root}${path.sep}`));
  await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.rename(source, destination);
  await fs.writeFile(path.join(destination, "manifest.json"), JSON.stringify(old));
  const claimPath = path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json");
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8")) as { sha256: string; receipt: V4PresentationReceipt };
  claim.receipt = historical(claim.receipt); claim.sha256 = digest(JSON.stringify(claim.receipt));
  await fs.writeFile(claimPath, JSON.stringify(claim));
  return { old, claimPath, manifestPath: path.join(destination, "manifest.json") };
}

test("manuscript article uses accepted prose and saved authors without scientific metadata as body", () => {
  const manuscript = content(), before = JSON.stringify(manuscript), tex = renderManuscriptArticle(manuscript, [author()]);
  assert.equal(JSON.stringify(manuscript), before);
  for (const visible of [manuscript.title, "Saved Author", "Saved Institute", "Saved Address", "saved@example.org", "ORCID:", "Saved grant support", manuscript.bibliography[0].citation, manuscript.limitations[0]]) assert.ok(tex.includes(visible));
  assert.ok(tex.includes("\\begin{abstract}")); assert.ok(tex.includes("\\section{Introduction}")); assert.ok(tex.includes("\\section{Results}"));
  assert.ok(tex.includes("\\begin{thebibliography}{1}")); assert.ok(tex.includes("\\begin{acknowledgments}"));
  assert.ok(tex.includes(String.raw`\(x=\frac{1}{2}\)`));
  assert.ok(tex.includes(String.raw`\documentclass[aps,prd,reprint,superscriptaddress,amsmath,amssymb,nofootinbib]{revtex4-2}`));
  assert.ok(tex.includes("\\maketitle")); assert.ok(!tex.includes("\\usepackage[a4paper"));
  for (const absent of ["internal-claim-not-main-text", "internal-evidence-not-main-text", "internal-bibliography-evidence", "private-evidence-id", "/private/raw/path", "\\section*{scopeChanges}", "Complete deterministic presentation"]) assert.ok(!tex.includes(absent));
  assert.ok(tex.includes("not embedded in this PDF")); assert.ok(tex.includes("Recorded figure caption only."));
  assert.ok(!tex.includes("\\includegraphics{")); assert.ok(!tex.includes("\\begin{tabular}"));
  assert.ok(tex.includes("\\section*{Referenced material not embedded}"));
});

test("simple bibliography MathML becomes literal readable notation; unknown and malicious markup stays visible and inert", () => {
  const math = '<math display="inline"><mrow><mn>2</mn><mo>+</mo><mn>1</mn></mrow></math>';
  const manuscript = content(); manuscript.bibliography[0].citation = `Recorded ${math}-flavor title.`;
  const before = JSON.stringify(manuscript), tex = renderManuscriptArticle(manuscript);
  assert.equal(normalizeSimpleMathMlForDisplay(`Title ${math}-flavor`), "Title 2+1-flavor");
  assert.ok(tex.includes("Recorded 2+1-flavor title.")); assert.ok(!tex.includes("<math")); assert.equal(JSON.stringify(manuscript), before);
  for (const unknown of [
    '<math><msub><mi>x</mi><mn>2</mn></msub></math>', '<math><mrow><mn>2</mn></math>',
    '<math><mn>&external;</mn></math>', '<math href="file:///secret"><mn>2</mn></math>',
    '<math><annotation>unknown annotation</annotation></math>', '<math><mrow class="unknown"><mn>2</mn></mrow></math>',
  ]) assert.equal(normalizeSimpleMathMlForDisplay(unknown), unknown);
  const attack = String.raw`<math><mtext>\input{secret}\write18{run}</mtext></math>`;
  manuscript.bibliography[0].citation = attack;
  const unsafeTex = renderManuscriptArticle(manuscript);
  assert.ok(unsafeTex.includes("textbackslash")); assert.ok(!unsafeTex.includes(String.raw`\input{`)); assert.ok(!unsafeTex.includes(String.raw`\write18{`));
});

test("author fields, headings, citations and unsafe math cannot inject TeX, files or commands", () => {
  const attack = String.raw`\end{document}\input{/secret}\write18{run}\csname input\endcsname % $ & # _ { }`;
  const profile = Object.fromEntries(Object.keys(author()).map(key => [key, key === "id" ? "safe-id" : attack])) as unknown as AuthorProfile;
  const manuscript = content(); manuscript.title = attack; manuscript.abstract = `Unsafe math \\(\\input{secret}\\) ${attack}`;
  manuscript.sections[0].heading = attack; manuscript.sections[0].text = attack; manuscript.bibliography[0].citation = attack;
  const tex = renderManuscriptArticle(manuscript, [profile]);
  for (const forbidden of [String.raw`\input{`, String.raw`\write18{`, String.raw`\csname input`, "\\include{", "\\catcode", "\\href{"]) assert.ok(!tex.includes(forbidden), forbidden);
  assert.equal(tex.match(/\\begin\{document\}/g)?.length, 1); assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
  assert.ok(tex.includes("\\textbackslash{}")); assert.ok(tex.includes("\\%")); assert.ok(tex.includes("\\&"));
});

test("empty saved authors do not borrow source citations; partial fields and Unicode names remain visible", () => {
  const noAuthors = renderManuscriptArticle(content(), []);
  assert.ok(!noAuthors.includes("Saved Author")); assert.ok(!noAuthors.includes("\\begin{acknowledgments}"));
  assert.ok(!noAuthors.includes("Anonymous")); assert.ok(!noAuthors.includes("Unknown author"));
  const partial = { ...author(""), affiliation: "Only saved affiliation", address: "", email: "", orcid: "", fund: "" };
  assert.ok(renderManuscriptArticle(content(), [partial]).includes("Only saved affiliation"));
  const unicode = renderManuscriptArticle(content(), [author("陈学 / Zoë")]);
  assert.ok(unicode.includes("陈")); assert.ok(unicode.includes("学")); assert.ok(unicode.includes("Zoë"));
  assert.ok(!unicode.includes("[U+9648]"));
  const punctuation = renderManuscriptArticle(content(), [{ ...author("陈学（合成测试）"), affiliation: "单位：中文标点，分号；感叹！问号？", fund: "资助：合成测试，未有真实资助。" }]);
  for (const character of ["（", "）", "：", "，", "；", "！", "？"]) assert.ok(punctuation.includes(`{\\APManuscriptCJK ${character}}`), `Fullwidth ${character} must use the CJK font`);
  assert.throws(() => manuscriptAuthorSnapshot([{ name: "invented incomplete profile" }]), /complete author profiles/);
});

test("production manuscript presentation path binds saved metadata separately and leaves accepted JSON exact", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: "article" });
  assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION);
  assert.deepEqual(receipt.authorSnapshot, [author()]); assert.equal(receipt.authorSnapshotSha256, digest(canonical([author()])));
  assert.equal(receipt.figureManifestSha256, manuscriptFigureManifestHash(receipt.figureManifest!));
  assert.equal(receipt.presentationRecipeSha256, digest(canonical({ authoritySha256: receipt.authoritySha256, rendererVersion: receipt.rendererVersion,
    authorSnapshotSha256: receipt.authorSnapshotSha256, figureManifestSha256: receipt.figureManifestSha256 })));
  const json = (await f.service.readFile(f.session.id, "manuscript_draft", receipt.attemptId, "json")).bytes.toString();
  assert.equal(json, `${JSON.stringify(content(), null, 2)}\n`); assert.ok(!json.includes("Saved Author"));
  const tex = await f.tex(receipt);
  assert.ok(tex.includes("Saved Author")); assert.ok(!tex.includes("DO-NOT-USE-SOURCE-AUTHOR"));
  assert.ok(!tex.includes("not a research paper or scientific acceptance"));
  assert.ok(tex.includes("Publication readiness has not been established")); assert.equal(f.compiles(), 1);
  assert.equal(Object.hasOwn(receipt, "isCurrentRecipe"), false);
  assert.deepEqual(await f.service.readViews(f.session.id, "manuscript_draft"), [{ ...receipt, isCurrentRecipe: true }]);
});

test("new delivery inspection is saved before compilation and keeps its exact initial hash and content in the final receipt", async t => {
  const f = await fixture(t);
  const claimPath = path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json");
  let initial: V4PresentationReceipt | undefined, initialClaimBytes: Buffer | undefined;
  const service = f.make(async () => {
    initialClaimBytes = await fs.readFile(claimPath);
    const claim = JSON.parse(initialClaimBytes.toString()) as { sha256: string; receipt: V4PresentationReceipt };
    initial = claim.receipt;
    assert.equal(claim.sha256, digest(JSON.stringify(initial))); assert.equal(initial.status, "pending");
    validateManuscriptDeliveryInspection(initial.deliveryInspection);
    assert.equal(initial.deliveryInspectionSha256, digest(canonical(initial.deliveryInspection)));
    assert.deepEqual(initial.deliveryInspection, inspectManuscriptDelivery({ manuscript: content(), authors: [author()], figures: initial.figureManifest }));
    assert.equal(initial.deliveryInspection.scientificAssessment, false);
    assert.deepEqual(await service.read(f.session.id, "manuscript_draft"), [initial]);
    return { pdf: fakePdf, log: "\n--- XeLaTeX pass 1 (no shell escape) ---\nLaTeX Warning: Reference `old' undefined.\n--- XeLaTeX pass 2 (no shell escape) ---\nLaTeX Warning: Reference `final' undefined.\n" };
  });
  const final = await service.render(f.session.id, "manuscript_draft", { requestId: "inspection-snapshot" });
  assert.ok(initial); assert.ok(initialClaimBytes); assert.equal(final.status, "succeeded");
  assert.deepEqual(final.deliveryInspection, initial.deliveryInspection); assert.equal(final.deliveryInspectionSha256, initial.deliveryInspectionSha256);
  assert.equal(final.deliveryInspectionSha256, digest(canonical(final.deliveryInspection)));
  assert.equal(final.deliveryInspection!.observationCounts.compile_unresolved_reference, 0);
  assert.ok(final.warnings.some(warning => warning.includes("final compile pass reports unresolved")));
  assert.deepEqual(await fs.readFile(claimPath), initialClaimBytes);
  const savedFinal = JSON.parse(await fs.readFile(path.join(f.directory(final), "manifest.json"), "utf8")) as V4PresentationReceipt;
  assert.deepEqual(savedFinal.deliveryInspection, initial.deliveryInspection); assert.equal(savedFinal.deliveryInspectionSha256, initial.deliveryInspectionSha256);
  assert.deepEqual(await f.make().read(f.session.id, "manuscript_draft"), [final]); assert.equal(f.compiles(), 1);
});

test("shipped v11 PRD inspection and its original hash remain readable and exportable after the renderer advances", async t => {
  const f = await fixture(t), current = await f.service.render(f.session.id, "manuscript_draft", { requestId: "v11-inspection-fixture" });
  const { old, claimPath, manifestPath } = await historicalPrdFixture(f, current);
  assert.deepEqual(old.deliveryInspection, current.deliveryInspection); assert.equal(old.deliveryInspectionSha256, current.deliveryInspectionSha256);
  const saved = new Map<string, Buffer>();
  for (const file of [claimPath, manifestPath, ...Object.values(old.files).map(value => path.join(f.directory(old), value.name))]) saved.set(file, await fs.readFile(file));
  const restarted = f.make();
  assert.deepEqual(await restarted.read(f.session.id, "manuscript_draft"), [old]);
  assert.deepEqual(await restarted.readViews(f.session.id, "manuscript_draft"), [{ ...old, isCurrentRecipe: false }]);
  assert.deepEqual((await restarted.readFile(f.session.id, "manuscript_draft", old.attemptId, "pdf")).bytes, fakePdf);
  assert.equal((await restarted.readSourcePackage(f.session.id, "manuscript_draft", old.attemptId)).contentType, "application/zip");
  const next = await restarted.render(f.session.id, "manuscript_draft", { requestId: "current-after-v11-inspection" });
  assert.equal(next.status, "succeeded"); assert.equal(next.attemptNumber, 1); assert.equal(f.compiles(), 2);
  for (const [file, bytes] of saved) assert.deepEqual(await fs.readFile(file), bytes, "Historical inspection, receipt and output bytes stay unchanged.");
});

test("earlier v11 PRD without inspection stays readable but a newly grafted final inspection is refused", async t => {
  const f = await fixture(t), current = await f.service.render(f.session.id, "manuscript_draft", { requestId: "v11-before-inspection" });
  const { old, manifestPath } = await historicalPrdFixture(f, current, false);
  assert.deepEqual(await f.make().read(f.session.id, "manuscript_draft"), [old]);
  await fs.writeFile(manifestPath, JSON.stringify({ ...old, deliveryInspection: current.deliveryInspection, deliveryInspectionSha256: current.deliveryInspectionSha256 }));
  await assert.rejects(f.service.read(f.session.id, "manuscript_draft"), V4PresentationIntegrityError);
  assert.equal(f.compiles(), 1);
});

for (const corruption of ["initial_hash", "initial_content", "initial_rebound", "final_hash", "final_content", "final_rebound"] as const)
  test(`historical v11 PRD ${corruption} inspection cannot bypass integrity by becoming a readable legacy recipe`, async t => {
    const f = await fixture(t), current = await f.service.render(f.session.id, "manuscript_draft", { requestId: `v11-${corruption}` });
    const { claimPath, manifestPath } = await historicalPrdFixture(f, current);
    const initial = corruption.startsWith("initial_"), target = initial ? claimPath : manifestPath;
    const record = JSON.parse(await fs.readFile(target, "utf8")), altered = (initial ? record.receipt : record) as V4PresentationReceipt;
    if (corruption.endsWith("_hash")) altered.deliveryInspectionSha256 = "0".repeat(64);
    else {
      altered.deliveryInspection!.observations[0].message = "Tampered historical fixture observation.";
      if (corruption.endsWith("_rebound")) altered.deliveryInspectionSha256 = digest(canonical(altered.deliveryInspection));
    }
    if (initial) record.sha256 = digest(JSON.stringify(altered));
    await fs.writeFile(target, JSON.stringify(record));
    await assert.rejects(f.service.read(f.session.id, "manuscript_draft"), V4PresentationIntegrityError);
    await assert.rejects(f.service.readSourcePackage(f.session.id, "manuscript_draft", current.attemptId), V4PresentationIntegrityError);
    await assert.rejects(f.service.render(f.session.id, "manuscript_draft", { requestId: "do-not-regenerate-v11", retry: true }), V4PresentationIntegrityError);
    assert.equal(f.compiles(), 1);
  });

for (const corruption of ["initial_missing", "initial_hash", "initial_content", "initial_rebound", "final_missing", "final_hash", "final_content", "final_rebound"] as const)
  test(`delivery inspection ${corruption} corruption rejects reads, exports and retries without recompilation`, async t => {
    const f = await fixture(t), receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: `inspection-${corruption}` });
    const initial = corruption.startsWith("initial_"), target = initial
      ? path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json") : path.join(f.directory(receipt), "manifest.json");
    const record = JSON.parse(await fs.readFile(target, "utf8"));
    const altered = (initial ? record.receipt : record) as V4PresentationReceipt;
    assert.ok(altered.deliveryInspection); assert.ok(altered.deliveryInspection.observations.length > 0);
    if (corruption.endsWith("_missing")) { delete altered.deliveryInspection; delete altered.deliveryInspectionSha256; }
    else if (corruption.endsWith("_hash")) altered.deliveryInspectionSha256 = "0".repeat(64);
    else {
      altered.deliveryInspection.observations[0].message = "Changed isolated fixture observation.";
      if (corruption.endsWith("_rebound")) altered.deliveryInspectionSha256 = digest(canonical(altered.deliveryInspection));
    }
    // Rebind the outer synthetic claim so these negatives exercise inspection
    // validation and initial/final agreement, not merely the outer journal hash.
    if (initial) record.sha256 = digest(JSON.stringify(altered));
    await fs.writeFile(target, JSON.stringify(record));
    await assert.rejects(f.service.read(f.session.id, "manuscript_draft"), V4PresentationIntegrityError);
    await assert.rejects(f.service.readSourcePackage(f.session.id, "manuscript_draft", receipt.attemptId), V4PresentationIntegrityError);
    await assert.rejects(f.service.render(f.session.id, "manuscript_draft", { requestId: "must-not-recompile-inspection", retry: true }), V4PresentationIntegrityError);
    assert.equal(f.compiles(), 1);
  });

test("PRD frontmatter keeps missing affiliations distinct and wraps CJK without changing metadata", () => {
  const profiles = [{ ...author("Name\nSurname"), affiliation: "", address: "", email: "long\naddress@example.org" },
    { ...author("陈学"), affiliation: "这是一段用于双栏稿件中文单位换行测试的很长单位名称", address: "北京\n中国" }];
  const before = JSON.stringify(profiles), tex = renderManuscriptArticle(content(), profiles);
  assert.ok(tex.includes("\\author{Name Surname}")); assert.ok(tex.includes("Email: long address@example.org"));
  assert.ok(tex.includes("\\noaffiliation\n\\author{")); assert.ok(tex.includes("\\hskip0pt\\relax"));
  assert.equal(JSON.stringify(profiles), before);
});

test("author changes invalidate only the display recipe and retain old PDF bytes and historical downloads", async t => {
  const f = await fixture(t);
  const first = await f.service.render(f.session.id, "manuscript_draft", { requestId: "first-name" });
  const saved = new Map<string, Buffer>();
  for (const name of await fs.readdir(f.directory(first))) if (name !== "compile") saved.set(name, await fs.readFile(path.join(f.directory(first), name)));
  const claimBefore = await fs.readFile(path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json"));
  await f.setAuthors([author("Updated Name")]);
  assert.deepEqual(await f.service.readViews(f.session.id, "manuscript_draft"), [{ ...first, isCurrentRecipe: false }]);
  await assert.rejects(f.service.render(f.session.id, "manuscript_draft", { requestId: "first-name", retry: false }), /already bound/);
  const second = await f.make().render(f.session.id, "manuscript_draft", { requestId: "new-name", retry: false });
  assert.equal(second.authoritySha256, first.authoritySha256); assert.notEqual(second.presentationRecipeSha256, first.presentationRecipeSha256);
  assert.equal(second.attemptNumber, 1); assert.ok((await f.tex(second)).includes("Updated Name")); assert.ok((await f.tex(first)).includes("Saved Author"));
  assert.deepEqual(await f.service.readViews(f.session.id, "manuscript_draft"), [{ ...first, isCurrentRecipe: false }, { ...second, isCurrentRecipe: true }]);
  for (const [name, bytes] of saved) assert.deepEqual(await fs.readFile(path.join(f.directory(first), name)), bytes);
  assert.deepEqual(await fs.readFile(path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json")), claimBefore);
  await f.setAuthors([author()]);
  assert.equal((await f.service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, true);
  await assert.rejects(f.service.render(f.session.id, "manuscript_draft", { requestId: "same-name-again", retry: true }), /successful immutable/);
});

test("each exact manuscript recipe has three attempts across restarts; author reversion never resets a spent recipe", async t => {
  const f = await fixture(t, [author()], async () => ({ log: "Injected compiler failure" }));
  for (let i = 1; i <= 3; i++) {
    const result = await f.make().render(f.session.id, "manuscript_draft", { requestId: `failure-${i}`, retry: i > 1 });
    assert.equal(result.attemptNumber, i); assert.equal(result.status, "failed");
  }
  await assert.rejects(f.make().render(f.session.id, "manuscript_draft", { requestId: "fourth", retry: true }), /three local.*manuscript recipe/);
  await f.setAuthors([author("Second saved name")]);
  const next = await f.make().render(f.session.id, "manuscript_draft", { requestId: "new-recipe", retry: true });
  assert.equal(next.attemptNumber, 1); assert.equal(f.compiles(), 4);
  await f.setAuthors([author()]);
  await assert.rejects(f.make().render(f.session.id, "manuscript_draft", { requestId: "spent-recipe-reversion", retry: true }), /three local/);
  assert.equal((await f.service.read(f.session.id, "manuscript_draft")).length, 4);
});

test("empty authors have a bound recipe and explicit warning; adding authors invalidates it", async t => {
  const f = await fixture(t, []);
  const receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: "empty-authors" });
  assert.deepEqual(receipt.authorSnapshot, []); assert.ok(receipt.warnings.some(item => item.includes("No author names")));
  await f.setAuthors([author()]);
  assert.equal((await f.service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, false);
  const named = await f.service.render(f.session.id, "manuscript_draft", { requestId: "named", retry: true });
  assert.equal(named.attemptNumber, 1); assert.notEqual(named.presentationRecipeSha256, receipt.presentationRecipeSha256);
});

test("title-only metadata edits keep recipe current and do not recompile a successful article", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: "title-fixture" });
  await f.metadata.edit(f.session.id, { expectedRevision: (await f.metadata.read()).revision, title: "Workspace display title only" }, async () => structuredClone(f.session));
  assert.equal((await f.service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, true);
  assert.deepEqual(await f.service.render(f.session.id, "manuscript_draft", { requestId: "title-fixture" }), receipt);
  assert.equal(f.compiles(), 1);
});

test("all saved display fields participate in author invalidation without adding a compile", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: "all-fields" });
  for (const field of ["name", "affiliation", "address", "email", "orcid", "fund"] as const) {
    await f.setAuthors([{ ...author(), [field]: `Changed ${field}` }]);
    assert.equal((await f.service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, false, field);
  }
  assert.equal(f.compiles(), 1); assert.deepEqual((await f.service.read(f.session.id, "manuscript_draft"))[0], receipt);
});

test("author changes during compilation retain the frozen snapshot and mark the finished PDF stale", async t => {
  const f = await fixture(t);
  const service = f.make(async () => { await f.setAuthors([author("Saved during compile")]); return { pdf: fakePdf, log: "Synthetic delayed snapshot fixture" }; });
  const receipt = await service.render(f.session.id, "manuscript_draft", { requestId: "frozen-during-compile" });
  assert.deepEqual(receipt.authorSnapshot, [author()]); assert.ok((await f.tex(receipt)).includes("Saved Author"));
  assert.equal((await service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, false);
  assert.equal(f.compiles(), 1);
});

test("three legacy authority attempts remain readable and do not exhaust the first article recipe", async t => {
  const f = await fixture(t, [author()], async () => ({ log: "Synthetic historical compiler failure" }));
  const oldReceipts: V4PresentationReceipt[] = [];
  for (let index = 1; index <= 3; index++) oldReceipts.push(await f.make().render(f.session.id, "manuscript_draft", { requestId: `legacy-fixture-${index}`, retry: index > 1 }));
  // Convert only this isolated fixture's manifests to the already shipped generic
  // identity. The input/output bytes stay fixed; no production history is rewritten.
  for (const [index, current] of oldReceipts.entries()) {
    const historical = (receipt: V4PresentationReceipt): V4PresentationReceipt => {
      const result = { ...receipt, rendererVersion: V4_PRESENTATION_RENDERER_VERSION };
      delete result.authorSnapshot; delete result.authorSnapshotSha256; delete result.presentationRecipeSha256;
      delete result.figureManifest; delete result.figureManifestSha256;
      delete result.deliveryInspection; delete result.deliveryInspectionSha256;
      return result;
    };
    const old = historical(current), source = f.directory(current), destination = f.directory(old);
    assert.ok(source.startsWith(`${f.root}${path.sep}`)); assert.ok(destination.startsWith(`${f.root}${path.sep}`));
    await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.rename(source, destination);
    await fs.writeFile(path.join(destination, "manifest.json"), JSON.stringify(old));
    const claimPath = path.join(f.root, "presentations", f.session.id, "claims", `claim-${index + 1}.json`);
    const claim = JSON.parse(await fs.readFile(claimPath, "utf8")) as { sha256: string; receipt: V4PresentationReceipt };
    claim.receipt = historical(claim.receipt); claim.sha256 = digest(JSON.stringify(claim.receipt));
    await fs.writeFile(claimPath, JSON.stringify(claim)); oldReceipts[index] = old;
  }
  const restarted = f.make(async () => ({ pdf: fakePdf, log: "Current article recipe" }));
  assert.deepEqual(await restarted.read(f.session.id, "manuscript_draft"), oldReceipts);
  const current = await restarted.render(f.session.id, "manuscript_draft", { requestId: "first-article-after-history", retry: false });
  assert.equal(current.attemptNumber, 1); assert.equal(current.status, "succeeded"); assert.equal(f.compiles(), 4);
  assert.deepEqual(await restarted.read(f.session.id, "manuscript_draft"), [...oldReceipts, current]);
  for (const receipt of oldReceipts) {
    assert.equal((await restarted.readFileLocation(f.session.id, "manuscript_draft", receipt.attemptId, "tex")).absolutePath, path.join(f.directory(receipt), "report.tex"));
  }
});

test("final report uses its existing report renderer and does not inherit the manuscript author recipe", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, "final_report", { requestId: "final-is-report" });
  assert.equal(receipt.rendererVersion, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION); assert.equal(receipt.authorSnapshot, undefined);
  assert.equal(receipt.presentationRecipeSha256, undefined); assert.ok((await f.tex(receipt)).includes("Final Report"));
  assert.ok(!(await f.tex(receipt)).includes("Saved Author"));
  await f.setAuthors([author("Changed after final")]);
  assert.equal((await f.service.readViews(f.session.id, "final_report"))[0].isCurrentRecipe, true);
  assert.ok(renderV4ResearchArtifact("final_report", content(), [author()]).includes("Deterministic reader presentation"));
});

for (const version of [1, 2, 3]) test(`historical article-v${version} recipe remains readable without grafting new figure metadata`, async t => {
  const f = await fixture(t), current = await f.service.render(f.session.id, "manuscript_draft", { requestId: `historical-article-${version}` });
  const historical = (receipt: V4PresentationReceipt): V4PresentationReceipt => {
    const old = { ...receipt, rendererVersion: `v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-article-v${version}` };
    delete old.figureManifest; delete old.figureManifestSha256;
    delete old.deliveryInspection; delete old.deliveryInspectionSha256;
    old.presentationRecipeSha256 = digest(canonical({ authoritySha256: old.authoritySha256, rendererVersion: old.rendererVersion, authorSnapshotSha256: old.authorSnapshotSha256 }));
    return old;
  };
  // Only isolated synthetic history is converted. Production receipts are immutable.
  const old = historical(current), source = f.directory(current), destination = f.directory(old);
  assert.ok(source.startsWith(`${f.root}${path.sep}`)); assert.ok(destination.startsWith(`${f.root}${path.sep}`));
  await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.rename(source, destination);
  await fs.writeFile(path.join(destination, "manifest.json"), JSON.stringify(old));
  const claimPath = path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json");
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8")) as { sha256: string; receipt: V4PresentationReceipt };
  claim.receipt = historical(claim.receipt); claim.sha256 = digest(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  const restarted = f.make(); assert.deepEqual(await restarted.read(f.session.id, "manuscript_draft"), [old]);
  assert.deepEqual((await restarted.readFile(f.session.id, "manuscript_draft", old.attemptId, "pdf")).bytes, fakePdf);
  assert.equal((await restarted.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, false);
  const manifestPath = path.join(destination, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify({ ...old, deliveryInspection: current.deliveryInspection, deliveryInspectionSha256: current.deliveryInspectionSha256 }));
  await assert.rejects(restarted.read(f.session.id, "manuscript_draft"), /Historical presentation cannot acquire a new delivery inspection/);
  await fs.writeFile(manifestPath, JSON.stringify(old));
  const next = await restarted.render(f.session.id, "manuscript_draft", { requestId: `new-prd-after-article-${version}` });
  assert.equal(next.attemptNumber, 1); assert.equal(next.status, "succeeded"); assert.notEqual(next.presentationRecipeSha256, old.presentationRecipeSha256);
});

test("author snapshot tampering fails closed without a second compile", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, "manuscript_draft", { requestId: "tamper" });
  const tampered = { ...receipt, authorSnapshot: [author("Tampered Name")] };
  await fs.writeFile(path.join(f.directory(receipt), "manifest.json"), JSON.stringify(tampered)); // Deliberate isolated integrity-negative fixture.
  await assert.rejects(f.service.read(f.session.id, "manuscript_draft"), V4PresentationIntegrityError);
  await assert.rejects(f.service.render(f.session.id, "manuscript_draft", { requestId: "must-not-recompile", retry: true }), V4PresentationIntegrityError);
  assert.equal(f.compiles(), 1);
});

test("GET and POST expose current recipe without persisting volatile UI state", async t => {
  const f = await fixture(t), router = createV4Router({} as V4Controller, { presentation: f.service });
  const invoke = async (method: "get" | "post", body?: unknown) => {
    const layer = router.stack.find(item => item.route?.path === "/sessions/:id/presentations/:stageId" && item.route.methods[method]);
    const handler = layer!.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
    return new Promise<unknown>((resolve, reject) => handler({ params: { id: f.session.id, stageId: "manuscript_draft" }, body, query: {} } as unknown as Request,
      { json: resolve, setHeader: () => undefined } as unknown as Response, reject));
  };
  const first = await invoke("post", { requestId: "route-render" }) as V4PresentationView;
  assert.equal(first.isCurrentRecipe, true);
  await f.setAuthors([author("Changed via saved metadata")]);
  assert.deepEqual(await invoke("get"), [{ ...first, isCurrentRecipe: false }]);
  assert.ok(!(await fs.readFile(path.join(f.directory(first), "manifest.json"), "utf8")).includes("isCurrentRecipe"));
  const next = await invoke("post", { requestId: "route-new-recipe", retry: false }) as V4PresentationView;
  assert.equal(next.isCurrentRecipe, true); assert.equal(next.attemptNumber, 1);
});
