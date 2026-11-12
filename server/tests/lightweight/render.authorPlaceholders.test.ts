// Neutral presentation fixtures and a temporary synthetic queue task: no real
// research task, provider or TeX process.
// Saved profiles are inputs, not values to sanitize or update in persistence.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_DIFFERENCES, manuscriptArticleTex, markdownManuscriptPresentation, NO_DIFFERENCES,
  type ManuscriptAuthor } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";
import { renderManuscriptArticle } from "../../src/v4/manuscriptArticlePresentation.js";
import { prepareManuscript } from "../../src/lightweight/render/manuscript/prepare.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { constructedManuscriptTask, RecordingCompiler, saveAuthorSnapshot } from "./helpers/manuscriptPdf.js";

const markdown = "# Neutral presentation fixture\n\n## Abstract\n\nSynthetic text.\n\n## Body\n\nNo scientific claim.\n";
const article = manuscriptFromMarkdown(markdown);
const author = (extra: Partial<ManuscriptAuthor> = {}): ManuscriptAuthor => ({ id: "neutral-author", name: "Neutral Author",
  affiliation: "", address: "", email: "", orcid: "", fund: "", ...extra });
const optionalFields = ["affiliation", "address", "email", "orcid", "fund"] as const;

test("complete X-only optional markers are omitted in all author display locations, with a nonblocking field-only warning", () => {
  const profile = author({ affiliation: "XXXXX", address: " xXx, XXXX，XXX ", email: " XX ", orcid: "XXXX", fund: "Thanks for XXXX" });
  const result = markdownManuscriptPresentation(markdown, [profile]);
  assert.match(result.tex, /\\author\{Neutral Author\}\n\\noaffiliation/);
  assert.doesNotMatch(result.tex, /\\thanks\{|\\affiliation\{|\\begin\{acknowledgments\}|Thanks for XXXX|XXXXX/);
  assert.equal(result.warnings.length, 1);
  for (const field of optionalFields) assert.ok(result.warnings[0].includes(`author 1: ${field}`));
  assert.match(result.warnings[0], /saved author snapshot is unchanged/);
  assert.ok(!result.warnings[0].includes(profile.name) && !result.warnings[0].includes("XXXX"), "warnings identify positions and fields, not identity values");
});

test("a complete email address entered in the saved author profile is displayed as supplied", () => {
  const result = markdownManuscriptPresentation(markdown, [author({ email: "XXX@XXX.com" })]);
  assert.match(result.tex, /XXX@XXX\.com/);
  assert.deepEqual(result.warnings, []);
});

for (const value of ["XXX", "xxxx", " xXx ", "Thanks for XXX", "thanks FOR xxxx.", "Thanks\tfor\nXXXXX!"]) {
  test(`fund-only complete template is omitted without inventing an author or an empty acknowledgments section: ${JSON.stringify(value)}`, () => {
    const result = markdownManuscriptPresentation(markdown, [author({ name: "", fund: value })]);
    assert.doesNotMatch(result.tex, /\\author\{|\\begin\{acknowledgments\}|Saved author details/);
    assert.equal(result.warnings.length, 1);
    assert.ok(result.warnings[0].includes("author 1: fund"));
  });
}

test("legitimate mixed X-related text stays visible and a valid ORCID check digit X links from the byline", () => {
  const profiles = [author({ name: "XXX", affiliation: "X-ray Laboratory", address: "X Institute, Building XX",
    email: "xxx@example.test", orcid: "0000-0002-1694-233X", fund: "Thanks for XXX Foundation support." }),
  author({ id: "neutral-second", name: "X Writer", affiliation: "Xerox Research", address: "XX", orcid: "ORCID not supplied",
    fund: "Project XXX grants" })];
  const result = markdownManuscriptPresentation(markdown, profiles);
  const previous = manuscriptArticleTex(article, profiles, [], { ...LIGHTWEIGHT_DIFFERENCES, authorPlaceholders: false });
  assert.equal(result.tex, previous);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /invalid ORCID iD for author 2/);
  assert.match(result.tex, /\\author\{XXX\\APAuthorOrcid\{https:\/\/orcid\.org\/0000-0002-1694-233X\}\}/);
  assert.doesNotMatch(result.tex, /ORCID not supplied/);
  assert.match(result.tex, /Thanks for XXX Foundation support/);
});

for (const value of ["X", "XX", "TBA", "n/a", "[XXXX]", "Thanks for XXXX?", "Thanks for XXXX and support",
  "Grant XXXX", "Thanks for XXXXX Foundation.", "0000-0000-0000-000X"]) {
  test(`non-template author text is retained: ${JSON.stringify(value)}`, () => {
    const profiles = [author({ affiliation: value, address: value, email: value === "XX" ? "neutral@example.test" : value, fund: value })];
    const result = markdownManuscriptPresentation(markdown, profiles);
    assert.equal(result.tex, manuscriptArticleTex(article, profiles, [], { ...LIGHTWEIGHT_DIFFERENCES, authorPlaceholders: false }));
    assert.deepEqual(result.warnings, []);
  });
}

test("the special complete Thanks-for template is limited to funding, not arbitrary affiliation or address text", () => {
  const profiles = [author({ affiliation: "Thanks for XXXX", address: "Thanks for XXXX!", email: "Thanks for XXXX", orcid: "Thanks for XXXX." })];
  const result = markdownManuscriptPresentation(markdown, profiles);
  assert.equal(result.tex, manuscriptArticleTex(article, profiles, [], { ...LIGHTWEIGHT_DIFFERENCES, authorPlaceholders: false }));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /invalid ORCID iD for author 1/);
  assert.match(result.tex, /\\affiliation\{Thanks for XXXX, Thanks for XXXX!\}/);
  assert.match(result.tex, /\\thanks\{Email: Thanks for XXXX\}/);
});

test("nameless details and funding use the same display projection without dropping valid adjacent authors", () => {
  const profiles = [author({ name: "", affiliation: "XXXX", address: "XXX", email: "xxxx", orcid: "XXXXX", fund: "XXX" }),
    author({ id: "neutral-next", name: "", affiliation: "Useful Institute", orcid: "xxx", fund: "Real grant support" }),
    author({ id: "neutral-third", name: "Third Author", affiliation: "XXX", address: "Actual Street" })];
  const result = markdownManuscriptPresentation(markdown, profiles);
  assert.doesNotMatch(result.tex, /Saved author details \(name not supplied\): Useful Institute/);
  assert.ok(result.warnings.some(warning => /Saved author details without a name/.test(warning)));
  assert.match(manuscriptArticleTex(article, profiles, [], { ...LIGHTWEIGHT_DIFFERENCES, scholarlyFrontmatter: false }), /Saved author details \(name not supplied\): Useful Institute/);
  assert.match(result.tex, /\\author\{Third Author\}\n\\affiliation\{Actual Street\}/);
  assert.match(result.tex, /\\begin\{acknowledgments\}\nReal grant support\\par/);
  assert.doesNotMatch(result.tex, /ORCID: xxx|XXXXX|XXXX/);
  assert.equal((result.tex.match(/Saved author details/g) ?? []).length, 0);
  assert.ok(result.warnings[0].includes("author 1: fund") && result.warnings[0].includes("author 3: affiliation"));
});

test("optional marker display filtering never mutates a deeply frozen saved author snapshot", () => {
  const profiles = Object.freeze([Object.freeze(author({ affiliation: " XXXX ", fund: "Thanks for XXXX!", orcid: "XXX" }))]);
  const before = JSON.stringify(profiles);
  const result = markdownManuscriptPresentation(markdown, profiles);
  assert.equal(JSON.stringify(profiles), before);
  assert.equal(profiles[0].fund, "Thanks for XXXX!");
  assert.ok(result.warnings.length);
});

test("matching saved author fields appear in front matter only and leave the authored qualification in the body", () => {
  const profile = Object.freeze(author({ affiliation: "XXXXX", address: "Neutral Street", email: "neutral@example.test", orcid: "XXXX" }));
  const source = "# Neutral title\r\n\r\nNeutral Author\r\n\r\nAffiliation: XXXXX  \r\nAddress: Neutral Street  \r\nEmail: neutral@example.test  \r\nORCID: XXXX\r\n\r\nThe supplied identifiers remain unverified.\r\n\r\n## Abstract\r\n\r\nNeutral abstract.\r\n\r\n## Methods\r\n\r\nDistinct methods prose.";
  const { tex } = markdownManuscriptPresentation(source, [profile]);
  const [front, body] = tex.split("\\maketitle");
  assert.match(front, /\\author\{Neutral Author\}/);
  assert.match(front, /\\affiliation\{Neutral Street\}/);
  assert.match(front, /\\thanks\{Email: /);
  assert.doesNotMatch(body, /Neutral Author|Affiliation:|Address:|Email:|ORCID:|\\section\{Manuscript\}/);
  assert.match(body, /The supplied identifiers remain unverified\./);
  assert.match(body, /\\section\{Methods\}\nDistinct methods prose\./);
  assert.equal(profile.affiliation, "XXXXX");
  assert.match(manuscriptFromMarkdown(source).sections[0].text, /Affiliation: XXXXX/, "ordinary parsing preserves the source profile block");
});

test("uncertain author blocks and explicitly headed prose retain their original presentation", () => {
  const profile = author({ affiliation: "Neutral Institute", email: "neutral@example.test" });
  const matching = "Neutral Author\n\nAffiliation: Neutral Institute\nEmail: neutral@example.test\n\nQualification remains.";
  const cases: Array<{ body: string; profiles: ManuscriptAuthor[] }> = [
    { body: matching.replace("neutral@example.test", "different@example.test"), profiles: [profile] },
    { body: matching, profiles: [] },
    { body: matching, profiles: [profile, { ...profile, id: "other" }] },
    { body: matching.replace("Email: neutral@example.test", "Affiliation: Neutral Institute"), profiles: [profile] },
    { body: `## Manuscript\n\n${matching}`, profiles: [profile] },
    { body: `    ${matching}`, profiles: [profile] },
  ];
  for (const { body, profiles } of cases) {
    const { tex } = markdownManuscriptPresentation(`# Neutral title\n\n${body}`, profiles);
    assert.match(tex.split("\\maketitle")[1], /\\section\{Manuscript\}\nNeutral Author/);
    assert.match(tex, /Qualification remains\./);
  }
  const nameOnly = markdownManuscriptPresentation("# Neutral title\n\nNeutral Author\n\nA scientific paragraph follows.", [profile]);
  assert.match(nameOnly.tex.split("\\maketitle")[1], /Neutral Author/);
});

test("all-off historical rendering retains exact frozen v4 author bytes, including the original template text", () => {
  const profiles = [author({ name: "XXX", affiliation: "XXXXX", address: "xxx", email: "XXXX", orcid: "XXX", fund: "Thanks for XXXX" })];
  const result = manuscriptArticleTex(article, profiles, [], NO_DIFFERENCES);
  assert.equal(result, renderManuscriptArticle(article, profiles, []));
  assert.match(result, /\\affiliation\{XXXXX, xxx\}/);
  assert.match(result, /Thanks for XXXX/);
  assert.deepEqual([NO_DIFFERENCES.authorPlaceholders, NO_DIFFERENCES.horizontalSpacing], [false, false]);
});

test("empty and valid fund-only profiles retain existing behavior and need no required author fields", () => {
  assert.deepEqual(markdownManuscriptPresentation(markdown).warnings, []);
  const result = markdownManuscriptPresentation(markdown, [author({ name: "", fund: "Actual acknowledgment." })]);
  assert.doesNotMatch(result.tex, /\\author\{|Saved author details/);
  assert.match(result.tex, /\\begin\{acknowledgments\}\nActual acknowledgment\.\\par\n\\end\{acknowledgments\}/);
  assert.deepEqual(result.warnings, []);
});

test("production preparation and queue preserve original source/snapshot bytes and prior attempts while recording display-only omissions", async t => {
  const originalSource = `${markdown}\nLiteral body token XXXX remains.\n`;
  const { root, delivery } = await constructedManuscriptTask(t, { stageId: "manuscript_review",
    files: [{ givenName: "neutral.md", content: originalSource }],
    authors: [author({ affiliation: "XXXXX", orcid: "XXXX", fund: "Thanks for XXXX" })] });
  const store = new FileRunStore(root);
  const originalPaths = ["stages/23-manuscript_review/delivery.json", "stages/23-manuscript_review/files/neutral.md",
    "service/authors/authors-0001.json"];
  const originalBytes = await Promise.all(originalPaths.map(file => store.readBytes(file)));
  const prepared = await prepareManuscript(store, "manuscript_review", delivery);
  assert.ok(prepared?.compile);
  assert.equal(prepared.authorSnapshot?.version, 1);
  assert.deepEqual(prepared.authorSnapshot?.bytes, originalBytes[2], "the real saved snapshot bytes are used, not a sanitized replacement");
  assert.equal(prepared.warnings.length, 1);
  assert.match(prepared.compile.tex, /Literal body token XXXX remains/);
  assert.doesNotMatch(prepared.compile.tex, /\\affiliation\{XXXXX\}|ORCID: XXXX|Thanks for XXXX/);

  const compiler = new RecordingCompiler(), queue = new PdfQueue({ compiler: compiler.compile });
  try {
    queue.enqueue(root, "manuscript_review", "delivery", "manuscript");
    await queue.idle();
    const firstStatus = await readManuscriptPdfStatus(store, "manuscript_review");
    assert.ok(firstStatus);
    assert.equal(firstStatus.status, "available", "template warnings are not a PDF or delivery failure");
    assert.equal(firstStatus.attempts.length, 1);
    const first = firstStatus.attempts[0];
    assert.equal(first.renderer, "lightweight-manuscript-v23");
    assert.deepEqual(first.warnings, prepared.warnings);
    assert.ok(first.sourceDirectory && first.texPath && first.pdfPath && first.logPath);
    assert.equal(first.authorSnapshot?.version, 1);
    const copiedSnapshot = path.posix.join(path.posix.dirname(first.sourceDirectory), "author-snapshot.json");
    assert.deepEqual(await store.readBytes(copiedSnapshot), originalBytes[2]);
    const firstPaths = [first.texPath, first.pdfPath, first.logPath, copiedSnapshot];
    const firstBytes = await Promise.all(firstPaths.map(file => store.readBytes(file)));
    const firstRecord = JSON.stringify(first);
    assert.equal(compiler.inputs.length, 1);
    assert.equal(compiler.inputs[0].tex, prepared.compile.tex);
    assert.deepEqual(await Promise.all(originalPaths.map(file => store.readBytes(file))), originalBytes);

    await saveAuthorSnapshot(root, 2, [author({ affiliation: "Actual Institute", email: "revised@example.test", orcid: "0000-0002-1694-233X", fund: "Actual support." })]);
    const newSnapshot = await store.readBytes("service/authors/authors-0002.json");
    assert.equal((await readManuscriptPdfStatus(store, "manuscript_review"))?.attempts.length, 1, "saving a new snapshot does not regenerate an old attempt by itself");
    queue.enqueue(root, "manuscript_review", "regenerate", "manuscript");
    await queue.idle();
    const nextStatus = await readManuscriptPdfStatus(store, "manuscript_review");
    assert.ok(nextStatus);
    assert.equal(nextStatus.status, "available");
    assert.equal(nextStatus.attempts.length, 2);
    assert.equal(JSON.stringify(nextStatus.attempts[0]), firstRecord, "the first attempt's original warnings and metadata remain exact");
    const second = nextStatus.attempts[1];
    assert.equal(second.renderer, "lightweight-manuscript-v23");
    assert.equal(second.authorSnapshot?.version, 2);
    assert.ok(second.sourceDirectory && second.texPath);
    assert.deepEqual(await store.readBytes(path.posix.join(path.posix.dirname(second.sourceDirectory), "author-snapshot.json")), newSnapshot);
    assert.match(await store.readText(second.texPath), /\\affiliation\{Actual Institute\}/);
    assert.match(await store.readText(second.texPath), /\\thanks\{Email: revised@example\.test\}/);
    assert.match(await store.readText(second.texPath), /\\APAuthorOrcid\{https:\/\/orcid\.org\/0000-0002-1694-233X\}/);
    assert.match(await store.readText(second.texPath), /Actual support\./);
    assert.ok(!second.warnings?.some(warning => /Template-only optional author information/.test(warning)));
    assert.deepEqual(await Promise.all(firstPaths.map(file => store.readBytes(file))), firstBytes, "the second attempt never replaces the first TeX, PDF, log or copied snapshot");
    assert.deepEqual(await Promise.all(originalPaths.map(file => store.readBytes(file))), originalBytes, "delivery, authored source and original saved snapshot stay byte-identical");
    assert.equal(compiler.inputs.length, 2);
  } finally { await queue.dispose(); }
});
