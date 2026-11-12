import assert from "node:assert/strict";
import test from "node:test";
import { markdownManuscriptPresentation, type ManuscriptAuthor } from "../../src/lightweight/render/manuscript/article.js";
import { manuscriptFromMarkdown } from "../../src/lightweight/render/manuscript/fromMarkdown.js";

const author: ManuscriptAuthor = {
  id: "neutral-byline", name: "A. Neutral", affiliation: "Neutral Institute", address: "Neutral Town",
  email: "neutral@example.test", orcid: "XXXX", fund: "",
};
const byline = "**A. Neutral**  \nNeutral Institute · Neutral Town  \nEmail neutral@example.test · ORCID XXXX";
const source = (leading: string) => `# Neutral article\n\n${leading}\n\n## Abstract\n\nAbstract text.\n\n## Introduction\n\nIntroduction text.\n\n## Acknowledgment\n\nAuthor-provided acknowledgment.`;

test("a complete repeated compact byline leaves Introduction as the first numbered section", () => {
  const markdown = source(byline);
  const { tex } = markdownManuscriptPresentation(markdown, [author]);
  const [frontMatter, body] = tex.split("\\maketitle");
  assert.match(frontMatter, /\\author\{A\. Neutral\}/);
  assert.match(frontMatter, /\\begin\{abstract\}\s*Abstract text\./);
  assert.deepEqual([...body.matchAll(/\\section\{([^}]+)\}/g)].map(match => match[1]), ["Introduction", "Acknowledgment"]);
  assert.doesNotMatch(body, /Neutral Town|neutral@example\.test|ORCID XXXX/);
  assert.match(body, /Author-provided acknowledgment\./);
  assert.equal(manuscriptFromMarkdown(markdown).sections[0].text, byline, "plain parsing retains the authored source block");
});

test("nonmatching or explicitly headed compact profiles preserve their prose and heading", () => {
  for (const leading of [byline.replace("Neutral Town", "Other Town"), `${byline}\n\nQualification remains.`, `## Manuscript\n\n${byline}`]) {
    const { tex } = markdownManuscriptPresentation(source(leading), [author]);
    const body = tex.split("\\maketitle")[1];
    assert.match(body, /\\section\{Manuscript\}/);
    assert.match(body, /ORCID XXXX/);
    if (leading.includes("Qualification")) assert.match(body, /Qualification remains\./);
  }
});

test("only a standalone acknowledgment consisting of the exact saved funding template is omitted", () => {
  const profile = { ...author, fund: "Thanks for XXXX" };
  const markdown = `${source(byline).replace("Author-provided acknowledgment.", profile.fund)}\n\n## References\n\n[anchor] Neutral reference (2021).\n\n## Supplement\n\nSupplement text.`;
  const { tex } = markdownManuscriptPresentation(markdown, [profile]);
  assert.doesNotMatch(tex, /\\section\{Acknowledgment\}|Thanks for XXXX/);
  assert.match(tex, /\\bibitem\{reference-1\} Neutral reference \(2021\)\.[\s\S]*\\section\{Supplement\}/);
  assert.equal(manuscriptFromMarkdown(markdown).sections.find(section => section.heading === "Acknowledgment")?.text, profile.fund);

  for (const [text, fund] of [[profile.fund, ""], ["Thanks for YYYY", profile.fund], ["Thanks for XXXX Foundation support.", profile.fund],
    [`${profile.fund}\n\n### Support\n\nAdditional acknowledgment.`, profile.fund]]) {
    const result = markdownManuscriptPresentation(markdown.replace(profile.fund, text), [{ ...profile, fund }]);
    assert.match(result.tex, /\\section\{Acknowledgment\}/);
    assert.ok(result.tex.includes(text.split("\n")[0]));
  }
});
