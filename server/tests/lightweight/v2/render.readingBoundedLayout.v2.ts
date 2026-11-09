// Neutral real-rendering regressions. Test-only TeX controls are inserted AFTER
// normal Markdown rendering; they never extend authored math or product grammar.
// M352_READING_LAYOUT_EVIDENCE optionally preserves constructed PDFs, TeX and
// logs outside the candidate. No provider, service, research task or old output.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { PDFParse } from "pdf-parse";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { renderMarkdownBody, renderMarkdownDocument } from "../../../src/lightweight/render/markdown.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const pageMark = (name: string) => `\\write16{M352PAGE:${name}:\\thepage}`;

function document(bodyTex: string, controls = ""): string {
  // Preserve the real reading preamble/font choices, omitting only test title
  // chrome so an exact neutral page-foot load can be applied to the body.
  return renderMarkdownDocument({ title: "Neutral fixture", notices: [], body: "BODYPLACEHOLDER", sections: [] })
    .replace("\\section*{Neutral fixture}\n\\hrule\\vspace{0.8em}\nBODYPLACEHOLDER\\par", `${controls}\n${bodyTex}`);
}

async function compile(name: string, tex: string, source: string) {
  const result = await compileWithXelatex({ tex, bibtex: "never", signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.ok(result.pdf, `${result.failure}\n${result.log.slice(-4_000)}`);
  assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
  const parser = new PDFParse({ data: result.pdf });
  let parsed;
  try { parsed = await parser.getText(); } finally { await parser.destroy(); }
  // The wrapper retains both terminal output and the final .log; inspect the
  // actual final transcript once, so executed tags are not double counted.
  const transcript = result.log.lastIndexOf("--- final reading.log ---");
  assert.ok(transcript >= 0, "the real final compiler transcript is retained");
  const lastPass = result.log.slice(transcript);
  const evidence = process.env.M352_READING_LAYOUT_EVIDENCE;
  if (evidence) {
    const directory = path.join(evidence, name);
    await fs.mkdir(directory, { recursive: true });
    await Promise.all(Object.entries({ "reading.pdf": result.pdf, "reading.tex": tex, "compile.log": result.log,
      "source.md": source, "text.txt": parsed.text, "pages.json": JSON.stringify(parsed.pages, null, 2) + "\n",
      "evidence.json": JSON.stringify({ constructed: true, sourceSha256: digest(source), pages: parsed.total,
        missingCharacters: lastPass.match(/Missing character: [^\n]*/g) ?? [], warnings: result.warnings ?? [] }, null, 2) + "\n" })
      .map(([file, bytes]) => fs.writeFile(path.join(directory, file), bytes)));
  }
  return { ...result, parsed, lastPass };
}

function shippedPages(log: string): Map<string, number> {
  return new Map([...log.matchAll(/M352PAGE:([A-Za-z0-9-]+):(\d+)/g)].map(match => [match[1]!, Number(match[2])]));
}

test("real XeLaTeX compiles untagged split in the reading fitter while keeping the native tagged split", async () => {
  const split = String.raw`\begin{split}
 x&=\frac{a+b}{c},\\
 y&=d-e .
\end{split}`;
  const source = ["First neutral relation.", `\\[\n${split}\n\\]`, "A tagged control.", `$$\n${split}\\tag{N7}\n$$`, "End of the neutral fixture."].join("\n\n");
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: source, sections: [] }, { boundedTaggedDisplayFit: true });
  const result = await compile("untagged-split", tex, source);
  assert.doesNotMatch(result.lastPass, /Package amsmath Error|Overfull \\[hv]box|Missing character:/);
  assert.match(result.parsed.text, /\(N7\)/);
  assert.match(result.parsed.text, /End of the neutral fixture/);
});

function boundaryTex(label: string, body: string, enabled: boolean): { tex: string; source: string } {
  const source = `**${label}**\n\n${body}`;
  const before = digest(source);
  let rendered = renderMarkdownBody(source, { standaloneBoldKeepWithNext: enabled });
  const words = label.split(" ");
  rendered = rendered.replace(`\\textbf{${label}}`, `\\textbf{${words[0]}${pageMark("heading-start")} ${words.slice(1).join(" ")}${pageMark("heading-end")}}`)
    .replace("BODYFIRST", `BODYFIRST${pageMark("body-first")}`)
    .replace("BODYLAST", `BODYLAST${pageMark("body-last")}`);
  assert.equal(digest(source), before, "source bytes remain authoritative");
  // The neutral page has room for the former unguarded one-line label, but
  // insufficient room for the first two prose lines (a real orphan baseline).
  const controls = "\\noindent PRELUDE\\par\\vspace*{140pt}";
  return { source, tex: document(rendered, controls).replace("a4paper,margin=2.2cm", "a4paper,left=2.2cm,right=2.2cm,top=2.2cm,textheight=180pt") };
}

test("real XeLaTeX: standalone bold opt-in moves a formerly orphaned label with initial ordinary prose (V2, neutral)", async () => {
  const label = "Neutral boundary heading";
  const body = "BODYFIRST. Ordinary neutral prose follows the complete bold paragraph. It supplies enough words for several real lines while retaining the original phrasing and ordinary page breaking. BODYLAST.";
  const off = boundaryTex(label, body, false), on = boundaryTex(label, body, true);
  const baseline = await compile("bold-boundary-off", off.tex, off.source);
  const repaired = await compile("bold-boundary-on", on.tex, on.source);
  const oldPages = shippedPages(baseline.lastPass), newPages = shippedPages(repaired.lastPass);
  assert.ok(oldPages.get("heading-end")! < oldPages.get("body-first")!, "flag-off fixture really reproduces a page-foot orphan");
  assert.equal(newPages.get("heading-start"), newPages.get("heading-end"));
  assert.equal(newPages.get("heading-end"), newPages.get("body-first"));
  assert.ok(newPages.get("heading-start")! > 1, "the guard really crosses the initial page boundary");
  assert.equal(on.source, off.source);
  for (const result of [baseline, repaired]) assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.lastPass));
});

test("real XeLaTeX: a two-line bold label stays whole and long following prose still spans pages (V2, neutral)", async () => {
  const label = "Neutral heading keeps every boundary word together while the following ordinary paragraph begins on the same page";
  assert.ok([...label].length <= 120);
  const body = "BODYFIRST. " + "Ordinary neutral prose remains freely breakable across the page boundary and retains every authored word. ".repeat(85) + "BODYLAST.";
  const fixture = boundaryTex(label, body, true);
  const result = await compile("bold-two-line-long-prose", fixture.tex, fixture.source);
  const pages = shippedPages(result.lastPass);
  assert.equal(pages.get("heading-start"), pages.get("heading-end"), "both label lines share one page");
  assert.equal(pages.get("heading-end"), pages.get("body-first"));
  assert.ok(pages.get("body-last")! > pages.get("body-first")!, "the following paragraph remains page-breakable");
  assert.ok(result.parsed.total >= 4, "the long ordinary paragraph actually crosses several short test pages");
  assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.lastPass));
  const firstBodyPage = result.parsed.pages.find(page => page.num === pages.get("body-first"))!;
  assert.ok(firstBodyPage.text.includes("BODYFIRST"));
  // Real extracted line breaks prove the bounded label is two lines, rather
  // than a vacuous short-heading test. Pixels are reviewed separately.
  const headingText = firstBodyPage.text.slice(firstBodyPage.text.indexOf("Neutral heading"), firstBodyPage.text.indexOf("BODYFIRST"));
  assert.ok(headingText.trim().includes("\n"), "the real neutral heading occupies two lines");
});

const PREFIX = String.raw`\alpha_i^2+\beta_j^3+\frac{u_{k_1}^{2}}{v_{m_2}^{3}}+\mathrm{MeV}+{\rm GeV}`;
const WIDTH_CASES = [
  ["below", "\\dimexpr\\linewidth-1sp\\relax", false], ["equal", "\\linewidth", false],
  ["above-one-sp", "\\dimexpr\\linewidth+1sp\\relax", true],
  ["tuple-one-percent", "1.01234244\\linewidth", true], ["tuple-five-percent", "1.05585858\\linewidth", true],
  ["six-percent", "1.06\\linewidth", true], ["cap-minus-one-sp", "\\dimexpr\\linewidth*11/10-1sp\\relax", true],
  ["cap", "\\dimexpr\\linewidth*11/10\\relax", true], ["cap-plus-one-sp", "\\dimexpr\\linewidth*11/10+1sp\\relax", false],
  ["eleven-percent", "1.11\\linewidth", false], ["twenty-five-percent", "1.25\\linewidth", false],
] as const;

test("real XeLaTeX: tagged display fit uses actual scaled-point bounds and preserves readable ordinary and starred tags (V2, neutral)", async () => {
  const fixtures = WIDTH_CASES.map(([name], index) => `CASE${index + 1}.\n\n\\[${PREFIX}\\tag${name === "cap" ? "*" : ""}{T${index + 1}}\\]`);
  const tail = "Afterwards $r_i^2$ and \\[s=t\\] remain ordinary. ENDNEUTRAL.";
  const source = fixtures.join("\n\n") + "\n\n" + tail;
  const before = digest(source);
  let rendered = fixtures.map((fixture, at) => {
    const [name, width] = WIDTH_CASES[at]!;
    const index = at + 1;
    let display = renderMarkdownBody(fixture, { boundedTaggedDisplayFit: true });
    assert.ok(display.includes("\\sbox{\\APSourceMathBox}"), "test reaches the production bounded wrapper");
    // A neutral visible formula is placed in an exact-width test-only hbox.
    // Every source token survives; dimensions are never public math syntax.
    const controlled = `\\hbox to ${width}{$\\displaystyle ${PREFIX}$\\hfil}`;
    display = display.replaceAll(PREFIX, controlled);
    display = display.replace("\\ifdim\\wd\\APSourceMathBox>\\linewidth", "\\typeout{M352DIM:" + name + ":W=\\number\\wd\\APSourceMathBox:L=\\number\\linewidth:C=\\number\\dimexpr\\linewidth*11/10\\relax}\\ifdim\\wd\\APSourceMathBox>\\linewidth");
    display = display.replaceAll(`\\tag${name === "cap" ? "*" : ""}{T${index}}`, `\\typeout{M352TAG:${name}}\\tag${name === "cap" ? "*" : ""}{T${index}}`);
    return `\\def\\MCase{${name}}\n${display}`;
  }).join("\n") + "\n" + renderMarkdownBody(tail, { boundedTaggedDisplayFit: true });
  rendered = rendered.replace("Afterwards", "\\def\\MCase{unrelated}Afterwards");
  const controls = String.raw`\let\MRealFitMath\APSourceFitMath
\renewcommand{\APSourceFitMath}[2]{\typeout{M352FIT:\MCase}\MRealFitMath{#1}{#2}}
\typeout{M352LINEWIDTH:\number\linewidth}
`;
  const result = await compile("tagged-scaled-point-bounds", document(rendered, controls), source);
  assert.equal(digest(source), before);
  const dimensions = new Map([...result.lastPass.matchAll(/M352DIM:([a-z-]+):W=(\d+):L=(\d+):C=(\d+)/g)]
    .map(match => [match[1]!, { width: Number(match[2]), line: Number(match[3]), cap: Number(match[4]) }]));
  const fitNames = [...result.lastPass.matchAll(/M352FIT:([a-z-]+)/g)].map(match => match[1]);
  for (const [name, , expectedFit] of WIDTH_CASES) {
    const dim = dimensions.get(name);
    assert.ok(dim, `actual TeX dimensions recorded for ${name}`);
    assert.equal(fitNames.filter(value => value === name).length, expectedFit ? 1 : 0, `bounded fit branch: ${name}`);
    assert.equal((result.lastPass.match(new RegExp(`M352TAG:${name}(?:\\r?\\n|$)`, "g")) ?? []).length, 1, `tag executes once outside measurement: ${name}`);
    if (expectedFit) assert.ok(dim.line / dim.width >= 1 / 1.10 - 1 / dim.line, "relative principal scale stays above the documented rounded floor");
  }
  const line = dimensions.get("equal")!.line, cap = dimensions.get("cap")!.cap;
  assert.equal(dimensions.get("below")!.width, line - 1);
  assert.equal(dimensions.get("equal")!.width, line);
  assert.equal(dimensions.get("above-one-sp")!.width, line + 1);
  assert.equal(dimensions.get("cap-minus-one-sp")!.width, cap - 1);
  assert.equal(dimensions.get("cap")!.width, cap);
  assert.equal(dimensions.get("cap-plus-one-sp")!.width, cap + 1);
  assert.ok(/Overfull \\hbox/.test(result.lastPass), "beyond-cap displays retain honest original-width diagnostics");
  assert.ok(!/Missing character:/.test(result.lastPass));
  const flat = result.parsed.text.replace(/\s+/g, "");
  for (let index = 1; index <= WIDTH_CASES.length; index++) assert.equal((flat.match(new RegExp(`T${index}(?!\\d)`, "g")) ?? []).length, 1, `tag T${index} appears once in PDF`);
  assert.ok(flat.includes("T8") && !flat.includes("(T8)"), "starred tag preserves authored unparenthesized presentation");
  for (const piece of ["MeV", "GeV", "Afterwards", "ENDNEUTRAL"]) assert.ok(flat.includes(piece));
});

test("real XeLaTeX: near-cap dense tuple and separate nested-index fraction remain readable with exact tags (V2, neutral)", async () => {
  const tuple = String.raw`\mathbf q=(\alpha_1^2,\beta_2^3,0.1234567890123456\,\mathrm{MeV},0.2234567890123456\,{\rm GeV},0.3234567890123456\,\mathrm{MeV},0.4234567890123456\,{\rm GeV})`;
  const fraction = String.raw`F_{i_j}^{k_l}=\frac{a_{i_1}^{2}+b_{j_2}^{3}}{c_{m_3}^{4}}+\frac{d_{i_2}^{2}+e_{j_3}^{3}}{f_{m_4}^{4}}+\frac{g_{i_3}^{2}+h_{j_4}^{3}}{r_{m_5}^{4}}`;
  const cases = [["tuple", tuple, "\\tag{R1}"], ["fraction", fraction, "\\tag*{R2}"]] as const;
  const fixtures = cases.map(([name, prefix, tag]) => `Neutral ${name} at the minimum permitted relative scale.\n\n\\[${prefix}${tag}\\]`);
  const source = fixtures.join("\n\n") + "\n\nFollowing inline $z_i^2$ and \\[u=v\\] keep normal typography. ENDREADABILITY.";
  const before = digest(source);
  const rendered = cases.map(([name, prefix, tag], index) => {
    let display = renderMarkdownBody(fixtures[index]!, { boundedTaggedDisplayFit: true, horizontalSpacing: true });
    assert.ok(display.includes("\\sbox{\\APSourceMathBox}"), "ordinary safe authored formula reaches the bounded fitter");
    const controlled = `\\hbox to \\dimexpr\\linewidth*11/10\\relax{$\\displaystyle ${prefix}$\\hfil}`;
    display = display.replaceAll(prefix, controlled)
      .replace("\\begingroup\\sbox", `\\sbox{\\MNatural}{$\\displaystyle ${prefix}$}\\typeout{M352NAT:${name}:\\number\\wd\\MNatural}\\begingroup\\sbox`)
      .replaceAll(tag, `\\typeout{M352READTAG:${name}}${tag}`);
    return `\\def\\MCase{${name}}\n${display}`;
  }).join("\n") + "\n" + renderMarkdownBody("Following inline $z_i^2$ and \\[u=v\\] keep normal typography. ENDREADABILITY.");
  const controls = String.raw`\newsavebox{\MNatural}
\let\MRealFitMath\APSourceFitMath
\renewcommand{\APSourceFitMath}[2]{\typeout{M352READFIT:\MCase}\MRealFitMath{#1}{#2}}
\typeout{M352READCAP:\number\dimexpr\linewidth*11/10\relax}
`;
  const result = await compile("tagged-cap-readability", document(rendered, controls), source);
  assert.equal(digest(source), before);
  assert.ok(!/Overfull \\[hv]box|Missing character:/.test(result.lastPass), "complete neutral glyphs fit without clipping or missing symbols");
  const cap = Number(/M352READCAP:(\d+)/.exec(result.lastPass)![1]);
  const natural = new Map([...result.lastPass.matchAll(/M352NAT:([a-z]+):(\d+)/g)].map(match => [match[1]!, Number(match[2])]));
  assert.ok(natural.get("tuple")! >= 0.85 * cap, "dense tuple genuinely occupies most of the target width");
  assert.ok(natural.get("tuple")! <= cap, "test width padding never clips the dense tuple");
  for (const [name] of cases) {
    assert.ok(result.lastPass.includes(`M352READFIT:${name}`));
    assert.equal((result.lastPass.match(new RegExp(`M352READTAG:${name}(?:\\r?\\n|$)`, "g")) ?? []).length, 1);
  }
  const flat = result.parsed.text.replace(/\s+/g, "");
  for (const phrase of ["0.1234567890123456", "0.2234567890123456", "0.3234567890123456", "0.4234567890123456", "MeV", "GeV", "(R1)", "R2", "ENDREADABILITY"]) assert.ok(flat.includes(phrase));
  assert.ok(!flat.includes("(R2)"));
});
