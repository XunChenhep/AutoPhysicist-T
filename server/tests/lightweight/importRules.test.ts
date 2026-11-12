// Direct-import whitelist (implementation plan 1.5) and retired-identifier scan (charter 11).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const ENGINE_DIRECTORY = "server/src/lightweight";

/**
 * Reused modules outside the engine that are listed explicitly with the names they may give: every
 * server/src/v4 module (engine core M2-M4 reused none), and modules that import policy modules at module
 * level (implementation plan 1.5: the rule is judged by direct imports, and these are named here).
 * M5: the reading-version renderer takes the original page layout and the closed math grammar from the
 * source-authority renderer, and the TeX escape of the manuscript presentation.
 * M7: the source tools call the application's acquisition modules without changing them (implementation
 * plan M7 item 1; the old protocol catalogue, tools/export-v4-manual-protocol.mjs:9-20): the bounded HTTP
 * client and arXiv's spacing, the literature query URL, the metadata parsers, the PDF text extractor and the
 * arXiv source text decoder. liveFullText and fullTextCache are never imported (below, and transitively).
 * M7 review: the download limits of the bounded client, which one tool operation shares across its attempts.
 * M13a part C (design Part C): the reference matching cuts a .bib into its entries with the source-authority function, which imports
 * nothing (services/sourceBibliographyAuthority.ts, frozen, only imported).
 */
const NAMED_IMPORT_WHITELIST: Readonly<Record<string, readonly string[]>> = {
  "server/src/services/sourceAuthorityLatexRenderer.ts": ["sourceAuthorityDocumentPreamble", "safeManuscriptMathPreview"],
  "server/src/v4/manuscriptArticlePresentation.ts": ["escapeManuscriptText"],
  "server/src/v4/acquisitionHttp.ts": ["BoundedAcquisitionClient", "AcquisitionHttpReceipt", "ARXIV_MINIMUM_SPACING_MS", "ACQUISITION_LIMITS", "AcquisitionLimits"],
  "server/src/v4/liveLiterature.ts": ["liveLiteratureQueryUrl"],
  "server/src/v4/acquisitionMetadata.ts": ["parseAcquisitionArxivId", "parseArxivAtom", "parseInspireLiterature", "LiteratureHit"],
  "server/src/v4/sourcePackage.ts": ["defaultSourcePackagePdfExtractor", "SOURCE_PACKAGE_LIMITS", "SourcePackagePdfExtractor"],
  "server/src/services/arxivSourceText.ts": ["decodeArxivSourceTextFiles"],
  "server/src/services/sourceBibliographyAuthority.ts": ["extractSourceBibtexEntriesFromText"],
};
const V4_IMPORT_WHITELIST: readonly string[] = Object.keys(NAMED_IMPORT_WHITELIST).filter(target => target.startsWith("server/src/v4/"));
const FORBIDDEN_NAMES = [/^forwardWorkflow$/, /^forwardRuntimePolicy$/, /^MODEL_CAPACITY_POLICY$/, /^REGISTRY_STANDARD_/, /^V4Controller$/, /^sessionStore$/,
  /^V4ExecutionService$/, /^OpenAICompatibleAdapter$/, /^prepareAutomaticDispatch$/, /^liveFullText$/, /^fullTextCache$/];
const FORBIDDEN_MODULES = [/^server\/src\/v4\/.*Policy[^/]*$/, /^server\/src\/v4\/sessionStore\./, /^server\/src\/v4\/liveFullText\./, /^server\/src\/v4\/fullTextCache\./,
  /^server\/src\/v4\/controller\./, /^server\/src\/v4\/execution\./, /^server\/src\/adapters\/openaiCompatible\./, /^server\/src\/services\/orchestrator\./, /^server\/src\/services\/modelTokenBudget\./];
const MODEL_CAPACITY_MODULE = "shared/model-capacity.mjs";
const MODEL_CAPACITY_ALLOWED = new Set(["MODEL_CAPACITY_REQUEST_BYTES", "MODEL_CAPACITY_HTTP_JSON_BYTES", "MODEL_CAPACITY_RESPONSE_BYTES"]);
const WORKFLOW_DEFINITION_MODULE = "server/src/generated/workflowDefinition.generated.ts";

interface ImportRecord { file: string; specifier: string; target: string; names: string[]; namespace: boolean; dynamic: boolean }

function parseNames(clause: string): { names: string[]; namespace: boolean } {
  const names: string[] = [];
  let namespace = false;
  const braces = /\{([\s\S]*?)\}/.exec(clause);
  if (braces) for (const part of braces[1].split(",")) {
    const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
    if (name) names.push(name);
  }
  if (/\*\s+as\s+\w+/.test(clause)) namespace = true;
  const head = clause.replace(/\{[\s\S]*?\}/, "").replace(/\*\s+as\s+\w+/, "").replace(/^type\s+/, "").split(",")[0].trim();
  if (head) names.push(`default:${head}`);
  return { names, namespace };
}

/** Finds static, re-export, side-effect and dynamic imports and require calls in one source text. */
export function scanImports(file: string, source: string): ImportRecord[] {
  const records: ImportRecord[] = [];
  const resolve = (specifier: string) => {
    if (!specifier.startsWith(".")) return specifier;
    const absolute = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
    return absolute.replace(/\.js$/, ".ts");
  };
  for (const match of source.matchAll(/\b(?:import|export)\s+((?:type\s+)?[\w*${}\s,]*?)\s*from\s*["']([^"']+)["']/g)) {
    const { names, namespace } = parseNames(match[1]);
    records.push({ file, specifier: match[2], target: resolve(match[2]), names, namespace, dynamic: false });
  }
  for (const match of source.matchAll(/\bimport\s+["']([^"']+)["']/g)) records.push({ file, specifier: match[1], target: resolve(match[1]), names: [], namespace: true, dynamic: false });
  for (const match of source.matchAll(/\bimport\s*\(\s*([^)]*)\)/g)) records.push({ file, specifier: match[1], target: resolve(match[1].replace(/["'`]/g, "")), names: [], namespace: true, dynamic: true });
  for (const match of source.matchAll(/\brequire\s*\(\s*([^)]*)\)/g)) records.push({ file, specifier: match[1], target: match[1], names: [], namespace: true, dynamic: true });
  return records;
}

export function importViolations(records: ImportRecord[]): string[] {
  const violations: string[] = [];
  for (const record of records) {
    const where = `${record.file} imports ${record.specifier}`;
    if (record.dynamic) violations.push(`${where}: dynamic import or require is not allowed in the engine`);
    if (record.target.startsWith("server/src/v4/") && !V4_IMPORT_WHITELIST.includes(record.target)) violations.push(`${where}: server/src/v4 module not on the whitelist`);
    const named = NAMED_IMPORT_WHITELIST[record.target];
    if (named && (record.namespace || record.names.some(name => !named.includes(name)))) violations.push(`${where}: only ${named.join(", ")} may be imported from ${record.target}`);
    if (FORBIDDEN_MODULES.some(pattern => pattern.test(record.target))) violations.push(`${where}: forbidden module`);
    for (const name of record.names) if (FORBIDDEN_NAMES.some(pattern => pattern.test(name.replace(/^default:/, "")))) violations.push(`${where}: forbidden name ${name}`);
    if (record.target === MODEL_CAPACITY_MODULE || record.target.endsWith("/model-capacity.mjs")) {
      if (record.namespace || record.names.some(name => !MODEL_CAPACITY_ALLOWED.has(name))) violations.push(`${where}: only ${[...MODEL_CAPACITY_ALLOWED].join(", ")} may be imported`);
    }
    if (record.target === WORKFLOW_DEFINITION_MODULE && (record.file !== `${ENGINE_DIRECTORY}/stages.ts` || record.namespace || record.names.some(name => name !== "WORKFLOW_DEFINITION")))
      violations.push(`${where}: only stages.ts reads the frozen workflow definition, and only WORKFLOW_DEFINITION`);
  }
  return violations;
}

async function engineSources(): Promise<{ file: string; source: string }[]> {
  const out: { file: string; source: string }[] = [];
  async function visit(relative: string) {
    for (const entry of await fs.readdir(path.join(REPOSITORY, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await visit(child);
      else if (/\.(?:ts|mts|js|mjs)$/.test(entry.name)) out.push({ file: child, source: await fs.readFile(path.join(REPOSITORY, child), "utf8") });
    }
  }
  await visit(ENGINE_DIRECTORY);
  return out;
}

test("the import scanner detects every kind of forbidden import (self-test)", () => {
  const file = `${ENGINE_DIRECTORY}/example.ts`;
  const cases: [string, RegExp][] = [
    [`import { V4Controller } from "../v4/controller.js";`, /whitelist/],
    [`import type { Something } from "../v4/contextEconomyPolicy.js";`, /forbidden module/],
    [`import { forwardWorkflow } from "./anything.js";`, /forbidden name forwardWorkflow/],
    [`export { REGISTRY_STANDARD_MODEL_NAME } from "../services/modelTokenBudget.js";`, /forbidden/],
    [`import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";`, /forbidden name|only/],
    [`import * as capacity from "../../../shared/model-capacity.mjs";`, /only/],
    [`import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";`, /only stages\.ts/],
    [`const loaded = await import("../v4/liveFullText.js");`, /dynamic/],
    [`import { OpenAICompatibleAdapter as Adapter } from "../adapters/openaiCompatible.js";`, /forbidden/],
    [`import "../v4/sessionStore.js";`, /whitelist/],
  ];
  for (const [source, expected] of cases) {
    const violations = importViolations(scanImports(file, source));
    assert.ok(violations.some(violation => expected.test(violation)), `${source} -> ${violations.join("; ") || "no violation"}`);
  }
  assert.deepEqual(importViolations(scanImports(file, `import { MODEL_CAPACITY_REQUEST_BYTES } from "../../../shared/model-capacity.mjs";`)), []);
  // M5 named whitelist: only the listed names of the two reused rendering modules.
  const render = `${ENGINE_DIRECTORY}/render/example.ts`;
  assert.deepEqual(importViolations(scanImports(render, `import { safeManuscriptMathPreview, sourceAuthorityDocumentPreamble } from "../../services/sourceAuthorityLatexRenderer.js";`)), []);
  assert.deepEqual(importViolations(scanImports(render, `import { escapeManuscriptText } from "../../v4/manuscriptArticlePresentation.js";`)), []);
  for (const source of [`import { renderSourceDigestJsonAsLatex } from "../../services/sourceAuthorityLatexRenderer.js";`,
    `import * as renderer from "../../services/sourceAuthorityLatexRenderer.js";`, `import { renderManuscriptArticle } from "../../v4/manuscriptArticlePresentation.js";`])
    assert.ok(importViolations(scanImports(render, source)).some(violation => /only .* may be imported/.test(violation)), source);
  assert.deepEqual(importViolations(scanImports(`${ENGINE_DIRECTORY}/stages.ts`, `import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";`)), []);
});

test("server/src/lightweight imports nothing outside the direct-import rules", async () => {
  const sources = await engineSources();
  assert.ok(sources.length >= 10, "the engine sources were found");
  const records = sources.flatMap(({ file, source }) => scanImports(file, source));
  assert.deepEqual(importViolations(records), []);
  const definitionReaders = records.filter(record => record.target === WORKFLOW_DEFINITION_MODULE).map(record => record.file);
  assert.deepEqual([...new Set(definitionReaders)], [`${ENGINE_DIRECTORY}/stages.ts`], "stages.ts is the only importer of WORKFLOW_DEFINITION");
  for (const { file, source } of sources) if (file !== `${ENGINE_DIRECTORY}/stages.ts`) assert.ok(!/\bWORKFLOW_DEFINITION\b/.test(source), `${file} mentions WORKFLOW_DEFINITION`);
});

test("M13a B2 (decision D9): the manuscript article is a port in render/manuscript/; its files import from v4 only escapeManuscriptText, never renderManuscriptArticle, manuscriptMathPresentation, manuscriptAuthorFormat or manuscriptFigureAssets (and no type from them)", async () => {
  const file = `${ENGINE_DIRECTORY}/render/manuscript/example.ts`;
  for (const source of [`import { renderManuscriptProse } from "../../../v4/manuscriptMathPresentation.js";`, `import { parseManuscriptAuthorBlocks } from "../../../v4/manuscriptAuthorFormat.js";`,
    `import type { ManuscriptFigureManifestEntry } from "../../../v4/manuscriptFigureAssets.js";`, `import { renderManuscriptArticle } from "../../../v4/manuscriptArticlePresentation.js";`,
    `import { manuscriptAuthorSnapshot, escapeManuscriptText } from "../../../v4/manuscriptArticlePresentation.js";`])
    assert.ok(importViolations(scanImports(file, source)).length > 0, `refused: ${source}`);
  assert.deepEqual(importViolations(scanImports(file, `import { escapeManuscriptText } from "../../../v4/manuscriptArticlePresentation.js";`)), []);
  const sources = (await engineSources()).filter(source => source.file.startsWith(`${ENGINE_DIRECTORY}/render/manuscript/`));
  for (const name of ["article.ts", "fromMarkdown.ts"]) assert.ok(sources.some(source => source.file === `${ENGINE_DIRECTORY}/render/manuscript/${name}`), name);
  const fromV4 = sources.flatMap(source => scanImports(source.file, source.source)).filter(record => record.target.startsWith("server/src/v4/"));
  assert.deepEqual([...new Set(fromV4.map(record => `${record.target} ${record.names.join(",")}`))], ["server/src/v4/manuscriptArticlePresentation.ts escapeManuscriptText"]);
});

/**
 * Runtime imports of a module and of everything it imports, followed through relative specifiers (type-only
 * imports are erased at run time and are not followed). Used to prove that the engine never reaches
 * liveFullText or fullTextCache, not even through a reused module (implementation plan M7 item 1).
 */
async function runtimeClosure(entries: readonly string[]): Promise<Map<string, string>> {
  const reached = new Map<string, string>(); // module -> the module that imports it first
  const queue = entries.map(entry => ({ file: entry, from: "(engine)" }));
  while (queue.length) {
    const { file, from } = queue.shift()!;
    if (reached.has(file)) continue;
    reached.set(file, from);
    let source: string;
    try { source = await fs.readFile(path.join(REPOSITORY, file), "utf8"); } catch { continue; }
    for (const match of source.matchAll(/\b(?:import|export)\s+((?:type\s+)?[\w*${}\s,]*?)\s*from\s*["']([^"']+)["']/g)) {
      if (/^type\s/.test(match[1].trim()) || !match[2].startsWith(".")) continue;
      const names = /\{([\s\S]*?)\}/.exec(match[1]);
      if (names && !/\*/.test(match[1]) && names[1].split(",").map(item => item.trim()).filter(Boolean).every(item => item.startsWith("type "))
        && !match[1].replace(/\{[\s\S]*?\}/, "").trim().replace(/,$/, "")) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])).replace(/\.js$/, ".ts");
      queue.push({ file: target, from: file });
    }
    for (const match of source.matchAll(/\bimport\s+["']([^"']+)["']/g))
      if (match[1].startsWith(".")) queue.push({ file: path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1])).replace(/\.js$/, ".ts"), from: file });
  }
  return reached;
}

test("M7: no engine module reaches liveFullText or fullTextCache, directly or through a reused module; the source tools reach the acquisition modules they call", async () => {
  const sources = await engineSources();
  const closure = await runtimeClosure(sources.map(item => item.file));
  const forbidden = [...closure.keys()].filter(file => /(?:^|\/)(?:liveFullText|fullTextCache)\.ts$/.test(file));
  assert.deepEqual(forbidden.map(file => `${file} (imported by ${closure.get(file)})`), []);
  for (const reused of ["server/src/v4/acquisitionHttp.ts", "server/src/v4/liveLiterature.ts", "server/src/v4/acquisitionMetadata.ts", "server/src/v4/sourcePackage.ts", "server/src/services/arxivSourceText.ts"])
    assert.ok(closure.has(reused), `the source tools call ${reused}`);
  // Self-test: the closure follows a chain into a forbidden module.
  const chain = await runtimeClosure(["server/src/v4/liveFullText.ts"]);
  assert.ok(chain.has("server/src/v4/liveFullText.ts"));
  assert.ok(importViolations(scanImports(`${ENGINE_DIRECTORY}/tools/example.ts`, `import { retrieveLiveFullText } from "../../v4/liveFullText.js";`)).some(violation => /whitelist|forbidden/.test(violation)));
  assert.ok(importViolations(scanImports(`${ENGINE_DIRECTORY}/tools/example.ts`, `import { readFullTextCache } from "../../v4/fullTextCache.js";`)).some(violation => /whitelist|forbidden/.test(violation)));
});

/** Charter 11 mechanisms and legacy identities that must not return in any form. */
const RETIRED = [
  /retrievalGrant/i, /incrementLedger/i, /retrievalIncrement/i, /\bstageRequests\b/, /\btaskRequests\b/, /finalReport\w*Fallback/i, /final report fallback/i,
  /finalReportReserve/i, /acceptedArtifactIds?/, /definitionSha256/, /V4_DEFINITION_SHA256/, /V4Forward/, /forwardWorkflow/, /forwardRuntimePolicy/,
  /stageProtocolId/, /readingReceipt/i, /receiptBinding/i, /hashBackfill/i, /characterCoverage/i, /capacityNarrowing/i, /byteAdmission/i, /admissionLine/i,
  /MODEL_CAPACITY_POLICY/, /MODEL_CAPACITY_INPUT_TOKENS/, /REGISTRY_STANDARD_/, /repairLimit/i, /REPAIR_LIMIT/, /maxRepair/i, /skipManuscript/i,
  /\breturnStage\b/, /frozenPlan/i, /policyVersionBinding/i,
  // Engine core M3: the generated forward types and identifiers (workflowDefinition.generated.ts:1182-1187).
  /V4Forward(?:StageId|ArtifactKind|Disposition)/, /ManuscriptReviewRepairTarget/, /requiredArtifactKinds/, /runtimeStageOrder/,
  // Charter 11: quotas and grants per stage, tool, source or identity; fixed call ceilings; fixed candidate counts;
  // technical downgrade after a fixed number of repairs; skipping the manuscript; rolling back to earlier stages;
  // byte-derived admission and identity-based omission; a frozen plan.
  /\b[a-z]\w*Quota\w*/, /\bquota[A-Z]\w*/, /QUOTA/, /maxCallsPer/i, /perStageCallLimit/i, /callCeiling/i, /minCandidates/i, /candidateMinimum/i,
  /fixedCandidateCount/i, /fixedCombination/i, /technicalDowngrade/i, /downgradeCount/i, /skipWriting/i, /factualReport/i, /autoRollback/i,
  /rollbackStage/i, /jumpBack/i, /omitLiterature/i, /identityOmission/i, /inputAdmission/i, /tokenAdmission/i, /fixedCapacity/i, /exactCharacter/i,
  /planFreeze/i, /frozenContract/i,
  // v5 spellings whose behaviour conflicts with the charter: heading-based tool blocks and research briefs,
  // whole-batch tool rejection, a parse error instead of lenient entries, raw answers spliced into the brief.
  /\bV5[A-Z]\w*/, /decodeV5/, /toolParseError/, /## Tool requests/i, /Research brief/i, /optionalWorkAllowed/, /previousRawResponses/,
  /tool-resolutions/, /request_format/, /maxContinuations/, /validateV5ToolRequests/,
];

test("no retired charter-11 mechanism or legacy identity appears in the engine or its generated flow module", async () => {
  const sources = [...await engineSources(), { file: "server/src/generated/lightweightFlow.generated.ts",
    source: await fs.readFile(path.join(REPOSITORY, "server/src/generated/lightweightFlow.generated.ts"), "utf8") }];
  const hits: string[] = [];
  for (const { file, source } of sources)
    for (const pattern of RETIRED) for (const [index, line] of source.split("\n").entries()) if (pattern.test(line)) hits.push(`${file}:${index + 1} ${pattern}`);
  assert.deepEqual(hits, []);
  // Self-test of the scan itself.
  assert.ok(RETIRED.some(pattern => pattern.test("state.acceptedArtifactIds.push(id)")));
  assert.ok(RETIRED.some(pattern => pattern.test("if (task.definitionSha256 !== current) pause()")));
  for (const retired of ["type T = V4ForwardStageId", "const grant = retrievalQuota[stage]", "if (downgradeCount > 2) degrade()", "decodeV5Response(raw)",
    "## Tool requests", "response.toolParseError", "state.maxContinuations", "candidates.length < minCandidates"])
    assert.ok(RETIRED.some(pattern => pattern.test(retired)), `the scan finds: ${retired}`);
});

/**
 * M11a (implementation plan M11a item 3; charter 7, 8): the modules that advance the run and decide its branches never import
 * the records summary, the provenance registry or the reference matching (reference matching arrives with the manuscript
 * stages; any module named so is covered from now on), neither directly nor through a module they import at run time. The
 * engine is given the summary generator by the service (EngineOptions.recordsSummary) and the executors that register
 * provenance (EngineOptions.tools); what these modules record is never read to decide whether or where the run goes on.
 */
const ADVANCE_AND_BRANCH_MODULES = ["engine.ts", "splitter.ts", "commit.ts", "state.ts", "rounds.ts", "control.ts", "redo.ts", "toolRounds.ts", "toolRequests.ts",
  "calls.ts", "request.ts", "materials.ts", "stages.ts", "reviewer.ts", "reviewMode.ts"].map(name => `${ENGINE_DIRECTORY}/${name}`);
// M13a part D (design R19): the local part of the Final Report (localConclusion.ts) reads the records and writes only final/; it is one of them.
const RECORD_ONLY_MODULES = [/\/recordsSummary\.ts$/, /\/provenance\.ts$/, /referenceMatch\w*\.ts$/i, /\/tools\/python\.ts$/, /\/tools\/sources\.ts$/, /\/localConclusion\.ts$/];

test("M11a: the records summary, the provenance registry and the reference matching are never imported by the advance and branch modules, directly or through the modules they import (the service gives the engine the summary generator)", async () => {
  const closure = await runtimeClosure(ADVANCE_AND_BRANCH_MODULES);
  const reached = [...closure.keys()].filter(file => RECORD_ONLY_MODULES.some(pattern => pattern.test(file)));
  assert.deepEqual(reached.map(file => `${file} (imported by ${closure.get(file)})`), []);
  for (const module of ADVANCE_AND_BRANCH_MODULES) assert.ok(closure.has(module), `${module} exists and was scanned`);
  // The summary and provenance modules exist and are imported by the service layer only (and the executors, for provenance).
  const sources = await engineSources();
  const importersOf = (pattern: RegExp) => sources.filter(({ file, source }) => scanImports(file, source).some(record => pattern.test(record.target) && !/^type\s/.test(record.specifier))).map(item => item.file).sort();
  // M13a part D: the local part of the Final Report takes the summary's stage names and author wording (stageName, authorText); it is itself
  // imported by the service only.
  assert.deepEqual(importersOf(/\/recordsSummary\.ts$/), [`${ENGINE_DIRECTORY}/localConclusion.ts`, `${ENGINE_DIRECTORY}/service/service.ts`]);
  assert.deepEqual(importersOf(/\/localConclusion\.ts$/), [`${ENGINE_DIRECTORY}/service/service.ts`]);
  assert.ok(importersOf(/\/provenance\.ts$/).every(file => /\/(?:service|tools)\//.test(file)), importersOf(/\/provenance\.ts$/).join(", "));
  // Self-test: the closure finds such a module behind another one.
  const chain = await runtimeClosure([`${ENGINE_DIRECTORY}/service/service.ts`]);
  assert.ok(chain.has(`${ENGINE_DIRECTORY}/recordsSummary.ts`) && chain.has(`${ENGINE_DIRECTORY}/provenance.ts`), "the closure reaches them from the service");
});

test("M13a part C (design Part C): the reference matching (referenceMatch.ts) exists, is imported only by the records summary (and, from M13a part D, the local part of the Final Report), takes from outside the engine only parseAcquisitionArxivId and extractSourceBibtexEntriesFromText, and reaches neither the provenance module nor the source tools; the advance and branch modules never reach it (the test above)", async () => {
  const sources = await engineSources();
  const module = `${ENGINE_DIRECTORY}/referenceMatch.ts`;
  const own = sources.find(source => source.file === module);
  assert.ok(own, "referenceMatch.ts exists under the name importRules reserves");
  const importers = sources.filter(({ file, source }) => scanImports(file, source).some(record => record.target === module)).map(item => item.file).sort();
  assert.ok(importers.includes(`${ENGINE_DIRECTORY}/recordsSummary.ts`), importers.join(", "));
  assert.deepEqual(importers.filter(file => ![`${ENGINE_DIRECTORY}/recordsSummary.ts`, `${ENGINE_DIRECTORY}/localConclusion.ts`].includes(file)), []);
  const outside = scanImports(module, own.source).filter(record => !record.specifier.startsWith("./") && !record.specifier.startsWith("node:"));
  assert.deepEqual(outside.map(record => `${record.target} ${record.names.join(",")}`).sort(),
    ["server/src/services/sourceBibliographyAuthority.ts extractSourceBibtexEntriesFromText", "server/src/v4/acquisitionMetadata.ts parseAcquisitionArxivId"]);
  const closure = await runtimeClosure([module]);
  assert.deepEqual([...closure.keys()].filter(file => /\/(?:provenance|tools\/sources|tools\/python|recordsSummary)\.ts$/.test(file)), [], "the matching reads records; it never reaches the modules that write them");
  // Self-test: the named whitelist refuses any other name of the bibliography module.
  assert.ok(importViolations(scanImports(module, `import { resolveSourceBibtexAuthority } from "../services/sourceBibliographyAuthority.js";`)).some(violation => /only extractSourceBibtexEntriesFromText/.test(violation)));
});
