// Neutral blacklist scan (implementation plan M4 item 6; flow-revision-procedure.md): the prompt texts
// name no paper, run or physical system used during development. The scan is part of
// check:lightweight-flow; here it runs on the repository and on constructed projects.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkToolEntries, TOOL_NAMES, toolCapabilityLists, toolSpec } from "../../src/lightweight/toolRequests.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const SCAN = path.join(REPOSITORY, "tools/lightweight/scan-prompts.mjs");

function scan(root?: string) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [SCAN, ...(root ? ["--root", root] : [])], { encoding: "utf8", env, windowsHide: true });
}

test("the neutral blacklist scan passes on the repository's prompt texts and prompt export, and check:lightweight-flow runs it", async () => {
  const result = scan();
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  assert.match(result.stdout, /Neutral blacklist scan: \d+ prompt files, 0 hits\./);
  const scripts = (JSON.parse(await fs.readFile(path.join(REPOSITORY, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.match(scripts["check:lightweight-flow"], /node tools\/lightweight\/scan-prompts\.mjs/);
  assert.match(scripts.check, /npm run check:lightweight-flow/);
});

test("the scan reports development paper ids, any arXiv-style id, development run ids and system names, with file, line and column; neutral text passes", async t => {
  const root = await tempDirectory(t);
  const stages = path.join(root, "shared/lightweight-flow/stages");
  await fs.mkdir(stages, { recursive: true });
  await fs.mkdir(path.join(root, "shared/lightweight-flow/common"), { recursive: true });
  await fs.mkdir(path.join(root, "docs/lightweight"), { recursive: true });
  await fs.writeFile(path.join(root, "shared/lightweight-flow/common/honesty.md"), "Say which files you read and in what range.\nReport an adverse result as it is.\n");
  await fs.writeFile(path.join(root, "docs/lightweight/flow-prompts.txt"), "version: 0.1.0\ncontentSha256: 5b2c9bbb0123456789abcdef\n");
  const clean = scan(root);
  assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
  assert.match(clean.stdout, /2 prompt files, 0 hits/);

  await fs.writeFile(path.join(stages, "01-reference_intake.md"), [
    "Read the source (for example arXiv:2512.01836) first.",
    "Compare with 2401.99999v2 and hep-th/0603001.",
    "Like the Holographic   QCD model with a dilaton near the CEP.",
    "The run 9C71FB40 showed it.",
    "Neutral line: state the conventions you use.",
  ].join("\n"));
  const dirty = scan(root);
  assert.equal(dirty.status, 1);
  const report = dirty.stderr;
  for (const expected of [
    /stages\/01-reference_intake\.md:1:\d+: development arXiv id "2512\.01836"/,
    /stages\/01-reference_intake\.md:2:\d+: paper identifier "2401\.99999v2"/,
    /stages\/01-reference_intake\.md:2:\d+: paper identifier "hep-th\/0603001"/,
    /stages\/01-reference_intake\.md:3:\d+: development system name "Holographic"/,
    /stages\/01-reference_intake\.md:3:\d+: development system name "QCD"/,
    /stages\/01-reference_intake\.md:3:\d+: development system name "dilaton"/,
    /stages\/01-reference_intake\.md:3:\d+: development system name "CEP"/,
    /stages\/01-reference_intake\.md:4:\d+: development run id "9C71FB40"/,
  ]) assert.match(report, expected);
  assert.ok(!/:5:/.test(report), "the neutral line is not reported");
  assert.match(report, /Reword neutrally or delete/);
  assert.ok(!/concept|Receptor/.test(report), "acronyms match whole words only");
});

test("M7 review: the engine source is scanned too (its rejection texts, tool results and notes reach requests); a development id there is reported with file, line and column", async t => {
  const root = await tempDirectory(t);
  await fs.mkdir(path.join(root, "shared/lightweight-flow/common"), { recursive: true });
  await fs.writeFile(path.join(root, "shared/lightweight-flow/common/honesty.md"), "Say which files you read.\n");
  const engine = path.join(root, "server/src/lightweight/tools");
  await fs.mkdir(engine, { recursive: true });
  await fs.writeFile(path.join(engine, "neutral.ts"), "export const accepted = \"an identifier written as YYMM.NNNNN or archive/YYMMNNN\";\n");
  const clean = scan(root);
  assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
  assert.match(clean.stdout, /2 prompt files, 0 hits/, "the engine source counts among the scanned files");
  await fs.writeFile(path.join(root, "server/src/lightweight/toolRequests.ts"),
    "const ok = 1;\nconst acceptable = `url: for example 2512.01836, arXiv:2401.99999v2 or https://arxiv.org/abs/2512.01836`;\n");
  const dirty = scan(root);
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /server\/src\/lightweight\/toolRequests\.ts:2:\d+: development arXiv id "2512\.01836"/);
  assert.match(dirty.stderr, /server\/src\/lightweight\/toolRequests\.ts:2:\d+: paper identifier "2401\.99999v2"/);
  assert.ok(!/neutral\.ts/.test(dirty.stderr), "the neutral engine file is not reported");
});

test("M7 review: every text the tool request checks give the model (accepted forms, notes on adjusted values) and the capability text of every tool pass the neutral scan", async () => {
  const { scanText } = await import(pathToFileURL(SCAN).href) as { scanText: (text: string, file: string) => { match: string; category: string }[] };
  const texts: string[] = [];
  const unusable: unknown[] = [{}, 12.5, "", "../x", "a\u0000b", ["\u0000"], "https://doi.org/10.1103/PhysRevD.1.1", "not an identifier", -1e12];
  for (const tool of TOOL_NAMES) {
    texts.push(...checkToolEntries([{ tool }], [tool]).flatMap(entry => entry.problems.map(problem => problem.acceptable)));
    for (const param of toolSpec(tool).params) for (const value of unusable) {
      const [entry] = checkToolEntries([{ tool, [param.key]: value, unknownKey: value }], [tool]);
      texts.push(...entry.problems.map(problem => problem.acceptable), ...entry.adjustments.map(adjustment => adjustment.detail), ...entry.defects.map(defect => defect.detail));
    }
  }
  texts.push(...checkToolEntries([{ tool: "unknown" }, "not an object", { tool: "python" }], ["read_file"]).flatMap(entry => entry.problems.map(problem => problem.acceptable)));
  const capability = toolCapabilityLists(TOOL_NAMES);
  texts.push(capability.toolList, capability.rulePrompts);
  const hits = texts.flatMap((text, index) => scanText(text, `text ${index}`).map(hit => `${hit.category} "${hit.match}" in: ${text.slice(0, 160)}`));
  assert.deepEqual(hits, []);
  assert.ok(texts.some(text => /YYMM\.NNNNN/.test(text)), "the accepted form of an arXiv identifier is among the texts (acquire with an unusable url)");
});
