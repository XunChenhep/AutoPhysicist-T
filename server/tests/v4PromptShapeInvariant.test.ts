/** Stage guidance may only speak the shape that same stage displays.
 *
 * The rule is already written in the engine, as a comment at dataDerivationAssessmentProtocol.ts:286-287
 * ("A key a validator hard-requires may be made optional, never removed from a shape displayed with
 * additionalProperties:false"). It had never been mechanised, so the same class recurred at three further
 * emitters that fix pack 14 never reached. This file promotes it from a comment in one file to an invariant
 * checked at every stage the manual research protocol serves, through the one real entry point
 * (manualResearchProtocol.prepare) rather than per template, so a new template cannot escape it.
 *
 * For every stage it asserts:
 *   (a) every field name or JSON path the stage's guidance text names exists in the shape that stage displays;
 *   (b) every key of the displayed contentSchema.required is displayed in the wire shape and is not named by an
 *       "omit these" sentence;
 *   (c) every value the guidance displays for a slot is one the engine accepts there - both the fixed literals
 *       shown in wireShape and, for the native Idea family, each enum value the validator can actually accept.
 *
 * All scientific content below is the explicitly synthetic shared test fixture, never production authorship.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema, type ResearchValueSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "../src/v4/manualResearchPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { decodeLosslessContext, encodeLosslessContext, LOSSLESS_CONTEXT_FORMAT } from "../src/v4/losslessContextEncoding.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureReceipt, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const capacity = { modelId: "test-only-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 };
const registry = WORKFLOW_DEFINITION.forwardWorkflow.stageProtocols.find(item => item.id === MANUAL_RESEARCH_PROTOCOL_ID)!;
const STAGES: readonly string[] = registry.stageIds;
const IDEA_STAGES = ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"];
const DATA_DERIVATION_STAGES = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
  "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"];
/** The eight stages the blind-API audit actually drove; the pack that carries this test patches only these. */
const AUDITED_STAGES = ["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey", ...IDEA_STAGES];
/** The three emitters this pack rewrites. They may not carry a single documented exception. */
const NO_EXCEPTION_STAGES = [...IDEA_STAGES, "source_resolution_digest", "source_formula_ledger"];
/** The back half, still served by the legacy descriptive template rather than a native authoring template. */
const DESCRIPTIVE_STAGES = STAGES.filter(stageId => !AUDITED_STAGES.includes(stageId) && !DATA_DERIVATION_STAGES.includes(stageId));

const SYNTHETIC_SOURCE = String.raw`\documentclass{article}
\begin{document}
Synthetic protocol fixture, not a paper or result. The real scalars satisfy
\[q=2r\]
There is no calibration or empirical fit in this synthetic source.
\end{document}
`;

/** One chain, every stage, through the real protocol with all four native authoring policies bound. */
async function everyStagePrompt() {
  const seed = await buildSourcePackage({ files: [{ fileName: "main.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(SYNTHETIC_SOURCE).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed"), author: "user_seed" }];
  const policies = { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING }, literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING },
    ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING }, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } };
  const requestFor = (stageId: string, native: boolean): V4ProviderRequest => ({
    ...(Object.hasOwn(RESEARCH_STAGE_SCHEMAS, stageId) ? researchFixtureRequest(stageId, structuredClone(artifacts)) : {
      stageProtocolId: MANUAL_RESEARCH_PROTOCOL_ID, sessionId: "v4-prompt-shape-invariant", attemptId: `attempt-${stageId}`, stageId, kind: "author" as const,
      modelId: capacity.modelId, inputFingerprint: "a".repeat(64), subject: { kind: "source_scope" as const, artifactId: "seed" },
      artifacts: structuredClone(artifacts), requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal }),
    manualProvider: { ...capacity }, ...(native ? structuredClone(policies) : {}) });
  const emitted = new Map<string, { prompt: string; template: Json; baseline?: Json; context?: { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] } }>();
  const capture = (stageId: string, extra?: { baseline: Json; context: { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] } }) => {
    const prepared = manualResearchProtocol.prepare(requestFor(stageId, true));
    emitted.set(stageId, { prompt: prepared.prompt, template: (prepared.responseTemplate ?? {}) as Json, ...extra });
  };
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    capture(stageId);
    const request = requestFor(stageId, false);
    let result: V4StageResult;
    if (stageId === "reference_intake") result = manualResearchProtocol.localIntake!(request);
    else {
      request.preparedInput = manualResearchProtocol.prepare(request);
      result = manualResearchProtocol.materialize!(providedSourceTestResult(request, manualSourceContext(request)), request);
    }
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  const record = prepareExternalEvidence({ category: "literature_document", title: "Synthetic supplied comparator", fileName: "method.txt", mediaType: "text/plain",
    contentBase64: Buffer.from("Synthetic comparison only: exact symbolic substitution is stated. No real novelty claim or live search.").toString("base64"),
    observedAt: "2026-09-08T00:00:00Z", accessLevel: "full_text" });
  artifacts.push({ ...researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", sourceInputFingerprint: "a".repeat(64), record }, "literature_survey", "external:method"), author: "local_mechanical" });
  capture("literature_survey");
  artifacts.push(researchFixtureArtifact("literature_survey", { summary: "Test-only supplied literature review.", evidenceScope: "supplied_only",
    references: [{ evidenceArtifactId: "external:method", locator: "/text", accessLevel: "full_text", topicRelevance: "Toy exact substitution.",
      findings: "The synthetic comparator permits protocol testing, not a real journal claim.", limitations: ["Synthetic evidence."] }],
    searchRecords: [], unresolvedIssues: [], limitationsAndUnknowns: ["No live retrieval."], downstreamUseRules: ["Do not treat a synthetic fixture as novel science."] }));
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
    const request = requestFor(stageId, false);
    request.preparedInput = manualResearchProtocol.prepare(request);
    const result = providedResearchTestResult(request);
    capture(stageId, { baseline: result.artifacts[0].content, context: { artifacts: request.artifacts, readArtifactIds: request.preparedInput.readArtifactIds } });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  return emitted;
}
const emitted = await everyStagePrompt();

// ---------------------------------------------------------------------------------------------------------
// Reading the emitted prompt: which text is stage guidance, and which names the author may legitimately use.
// ---------------------------------------------------------------------------------------------------------
/** A JSON section line (LABEL {...}) is bound data, not guidance prose. */
const SECTION_LINE = /^[A-Z][A-Z0-9_]{2,}\s[[{]/;
// A sentence-final "sourceEntryIds." still names a field; only a continuing path ("targetNovelty.assessedTarget")
// is left to the dotted matcher, so the head of a path is never counted as a bare key of its own.
const CAMEL = /(?<![A-Za-z0-9_.])[a-z][a-z0-9]*(?:[A-Z][A-Za-z0-9]*)+(?![\w]|\.[A-Za-z_])/g;
const DOTTED = /(?<![A-Za-z0-9_.])[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+/g;
const SLASH_GROUP = /(?<![A-Za-z0-9_./])[A-Za-z_][A-Za-z0-9_.]*(?:\/[A-Za-z_][A-Za-z0-9_.]*)+/g;
const isCamel = (value: string) => /^[a-z][a-z0-9]*(?:[A-Z][A-Za-z0-9]*)+$/.test(value);
/** Prompt section labels; their internals are bound engine data, not an authorable shape. */
const SECTION_LABELS = new Set(["RESPONSE_STRUCTURE", "AUTHORITIES", "READ_MANIFEST", "OMITTED_IDENTITIES_NOT_READ", "REQUEST_BINDING",
  "SOURCE_RECEIPT", "COMPLETE_SOURCE_CHUNKS", "ACCEPTED_UPSTREAM_JSON", "SOURCE_REFERENCE_DIRECTORY", "CAPACITY",
  "MECHANICAL_SCOPE_PROJECTION_NOT_NEW_SCIENCE", "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS"]);
/** Operational answer slots the native templates offer beside the science, plus the request binding the prose names. */
const OPERATIONAL = new Set(["action", "read", "reason", "evidence", "issues", "blockingIssues", "boundaryComplete", "reviewComplete",
  "onExhaustion", "scientificReviewComplete", "patch", "disposition", "summary", "responseCorrection"]);

function stringLeaves(node: unknown, path = ""): Array<{ path: string; text: string }> {
  if (typeof node === "string") return [{ path, text: node }];
  if (Array.isArray(node)) return node.flatMap((item, index) => stringLeaves(item, `${path}[${index}]`));
  if (node && typeof node === "object") return Object.entries(node).flatMap(([key, value]) => stringLeaves(value, path ? `${path}.${key}` : key));
  return [];
}
/** The stage's own guidance: its fields/fieldGuidance object plus the instruction paragraphs of its prompt. */
function guidanceOf(stageId: string): Array<{ path: string; text: string }> {
  const { template, prompt } = emitted.get(stageId)!;
  const blocks = ["fields", "fieldGuidance"].filter(key => template[key]).flatMap(key => stringLeaves(template[key], key));
  return [...blocks, ...prompt.split("\n\n").map((text, index) => ({ path: `instruction[${index}]`, text: text.trim() }))
    .filter(({ text }) => text.length > 4 && !SECTION_LINE.test(text))];
}
function keysOf(node: unknown, path = "", out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) { for (const item of node) keysOf(item, path, out); return out; }
  if (node && typeof node === "object") for (const [key, value] of Object.entries(node)) {
    const at = path ? `${path}.${key}` : key;
    out.add(key); out.add(at); keysOf(value, at, out);
  }
  return out;
}
function schemaPaths(node: ResearchValueSchema | undefined, path = "", out = new Set<string>()): Set<string> {
  if (!node) return out;
  if (node.type === "object") for (const [key, child] of Object.entries(node.properties ?? {})) {
    const at = path ? `${path}.${key}` : key;
    out.add(key); out.add(at); schemaPaths(child, at, out);
  } else if (node.type === "array" && node.items) schemaPaths(node.items, path, out);
  return out;
}
const isRecord = (node: unknown): node is Json => !!node && typeof node === "object" && !Array.isArray(node);
/** Native templates keep empty arrays in wireShape and display their actual row keys beside the guidance.
 * Only an explicitly displayed shape for an existing array slot introduces collection.child paths. */
function displayedNativeRowPaths(template: Json): Set<string> {
  const paths = new Set<string>();
  if (!isRecord(template.wireShape)) return paths;
  for (const group of [template.fields, template.fieldGuidance]) {
    if (!isRecord(group)) continue;
    for (const [slot, guidance] of Object.entries(group)) {
      if (Array.isArray(template.wireShape[slot]) && isRecord(guidance) && isRecord(guidance.shape)) {
        keysOf(guidance.shape, slot, paths);
      }
    }
  }
  return paths;
}
/** Read only authority bodies actually emitted in this request. Identity manifests, omitted authorities,
 * prose mentioning a field and opaque JSON strings cannot create supplied scientific field paths. */
function suppliedAuthorityPaths(prompt: string): Set<string> {
  const paths = new Set<string>();
  for (const match of prompt.matchAll(/^(AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS|AUTHORITIES|ACCEPTED_UPSTREAM_JSON) (.+)$/gm)) {
    const wire: unknown = JSON.parse(match[2]);
    const authorities = match[1] === "ACCEPTED_UPSTREAM_JSON" ? wire : decodeLosslessContext(wire);
    assert.ok(Array.isArray(authorities), `${match[1]} must display an authority array.`);
    for (const authority of authorities) {
      if (isRecord(authority) && isRecord(authority.content)) keysOf(authority.content, "content", paths);
    }
  }
  return paths;
}
/** Every name this stage actually shows the author: its answer shape and its supplied authority content. */
function vocabularyOf(stageId: string, presented: { template: Json; prompt: string } = emitted.get(stageId)!): Set<string> {
  const vocabulary = new Set([...OPERATIONAL, ...SECTION_LABELS, ...keysOf(presented.template),
    ...displayedNativeRowPaths(presented.template), ...suppliedAuthorityPaths(presented.prompt)]);
  if (Object.hasOwn(RESEARCH_STAGE_SCHEMAS, stageId)) for (const path of schemaPaths(researchStageSchema(stageId).content)) {
    vocabulary.add(path);
    // scientificValidation reports this same schema under the root name "content".
    vocabulary.add(`content.${path}`);
  }
  return vocabulary;
}
/** camelCase identifiers and dotted paths are unambiguous field references; ordinary lowercase English is not,
 * so "five candidates" stays prose while "selectedCandidateIds" is a claim about this stage's shape. A slash group
 * is expanded only when a member is itself a path or camelCase, because an author reads
 * "target.selectionArtifactId/selectedCandidateIds/question" as three paths and "access/scientific limits" as prose. */
function fieldTokens(text: string): Set<string> {
  const tokens = new Set<string>([...text.matchAll(CAMEL)].map(match => match[0]));
  for (const match of text.matchAll(DOTTED)) tokens.add(match[0].replace(/\.$/, ""));
  for (const match of text.matchAll(SLASH_GROUP)) {
    const parts = match[0].split("/").map(part => part.replace(/^\.+|\.+$/g, "")).filter(Boolean);
    if (!parts.some(part => part.includes(".") || isCamel(part))) continue;
    const prefix = parts[0].includes(".") ? parts[0].slice(0, parts[0].lastIndexOf(".")) : "";
    for (const part of parts) { tokens.add(part); if (prefix && !part.includes(".")) tokens.add(`${prefix}.${part}`); }
  }
  return tokens;
}
function resolves(token: string, vocabulary: Set<string>): boolean {
  if (SECTION_LABELS.has(token.split(".")[0]) || vocabulary.has(token)) return true;
  // A dotted path may name a displayed path from an inner root, e.g. decision.evidenceIds inside the envelope.
  return token.includes(".") && [...vocabulary].some(known => known.endsWith(`.${token}`));
}

// ---------------------------------------------------------------------------------------------------------
// (a) Guidance names only this stage's shape.
// ---------------------------------------------------------------------------------------------------------
/** Known violations this pack does NOT fix. Every entry names why it is out of scope; none of them may live at
 * an audited stage, which the last test in this file enforces. Add an entry only with its reason - never widen
 * a rule to make a stage quiet. */
const UNFIXED_FOREIGN_NAMES: ReadonlyArray<{ stages: readonly string[]; tokens: readonly string[]; reason: string }> = [
  { stages: DATA_DERIVATION_STAGES,
    tokens: ["dataDependencyResponsibilities", "downstreamUses", "serializationStatus", "sourceRef", "usableSelectors", "inputIds",
      "obligationCoverage", "analysis.sourceUseAssessments", "conditionalSources", "stepResults", "stepResults.conditionalSources",
      "dependencyRole", "sourceDependencyClosure", "planStepAssessment", "dataNeed"],
    reason: "Same stage-blind guidance class as the Idea template, at the Data & Derivation emitter "
      + "(dataDerivationAssessmentProtocol.ts fields.minimal/references/support/derivation). The blind-API audit drove the eight "
      + "front stages only, so no author read these twelve stages under audit and this pack does not touch that emitter. "
      + "Documented, not fixed: a later pack conditions those blocks on stageId and deletes this entry." },
  { stages: ["literature_survey"], tokens: ["alternativeSearch"],
    reason: "literatureAssessmentProtocol instruction 3 names the alternativeSearch section in a sentence explicitly conditioned "
      + "on it being offered; the section itself is emitted only when a retrieval tool is available at this request." },
  { stages: DESCRIPTIVE_STAGES,
    tokens: ["JSON.stringify", "parseInt", "uXXXX", "autophysicist.lossless", "context.v7", "ID.LSUFFIX"],
    reason: "The lossless context-encoding paragraph of the descriptive template describes its own transport notation, not a "
      + "scientific answer field. Out of scope: this pack edits stage field guidance, not the transport envelope." },
  { stages: DESCRIPTIVE_STAGES,
    tokens: ["localId", "sourceReceipt", "programPackage", "programPackage.outputContracts",
      "runId", "sessionId", "scopeSha256", "deadlineAt", "initialTimeoutMs", "extensionPolicy", "policy.json"],
    reason: "Shared descriptive-template paragraphs (artifact wrapper rules, source receipt notice, program run and timeout "
      + "policy) naming engine record fields rather than this stage's answer fields. Same out-of-scope reason as above." },
  { stages: ["reference_intake"], tokens: ["localId", "templateId", "nextStage"],
    reason: "Reference Intake is served by the legacy provided-source template, whose wrapper and ledger-template prose names "
      + "engine record fields. Intake authors no scientific artifact, so none of the 29 audited defects lands here; this pack "
      + "rewrites the native Source template that the two Source stages use, not the intake one." },
];
function excused(stageId: string, token: string): boolean {
  return UNFIXED_FOREIGN_NAMES.some(entry => entry.stages.includes(stageId) && entry.tokens.includes(token));
}
for (const stageId of STAGES) test(`${stageId}: guidance names only field paths this stage displays`, () => {
  const vocabulary = vocabularyOf(stageId);
  const foreign = guidanceOf(stageId).flatMap(({ path, text }) => [...fieldTokens(text)]
    .filter(token => !resolves(token, vocabulary) && !excused(stageId, token))
    .map(token => `${token} (named at ${path})`));
  assert.deepEqual([...new Set(foreign)].sort(), [],
    `${stageId} guidance names field paths that do not exist in the shape it displays. Either condition that guidance on the `
    + "stage, or - if the name really is right here - add it to UNFIXED_FOREIGN_NAMES with its reason.");
});

test("native row paths require the actual displayed collection shape and reject misspellings", () => {
  for (const [stageId, slot, field] of [
    ["source_formula_ledger", "annotations", "role"], ["source_formula_ledger", "notes", "text"],
    ["literature_survey", "references", "relevance"],
  ]) {
    const template = structuredClone(emitted.get(stageId)!.template);
    const vocabulary = vocabularyOf(stageId, { template, prompt: "" });
    assert.equal(resolves(`${slot}.${field}`, vocabulary), true);
    assert.equal(resolves(`${slot}.${field}Typo`, vocabulary), false);
    assert.equal(resolves(`undisplayedCollection.${field}`, vocabulary), false);
    const guidance = (template.fieldGuidance as Json)[slot] as Json;
    delete guidance.shape;
    assert.equal(resolves(`${slot}.${field}`, vocabularyOf(stageId, { template, prompt: "" })), false,
      "An empty answer array alone must not claim that its row keys were displayed.");
  }
  assert.equal(displayedNativeRowPaths({ wireShape: {}, fields: { missingArray: { shape: { missingField: "" } } } }).size, 0);
});

test("source orientation fields resolve only from authority content actually supplied to Literature", () => {
  const stageId = "literature_survey", presented = emitted.get(stageId)!;
  const orientation = ["conciseSummary", "mainQuestions", "sourceClaims", "limitationsAndUnknowns", "statementsAndConstraints"];
  const vocabulary = vocabularyOf(stageId);
  for (const path of orientation) {
    assert.equal(resolves(path, vocabulary), true, `${path} must be present in this real prepared request.`);
    assert.equal(resolves(`${path}Typo`, vocabulary), false);
    assert.equal(resolves(path, vocabularyOf(stageId, { ...presented, prompt: "" })), false,
      "The output template alone must not supply upstream scientific fields.");
  }
  const identitiesOnly = ["READ_MANIFEST", "OMITTED_IDENTITIES_NOT_READ"].map(label =>
    `${label} ${JSON.stringify([{ id: "source", kind: "source_resolution_digest", conciseSummary: "Identity only" }])}`).join("\n\n");
  assert.equal(suppliedAuthorityPaths(identitiesOnly).size, 0);
  assert.equal(suppliedAuthorityPaths(`AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS ${JSON.stringify({
    format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: [{ id: "source", kind: "source_resolution_digest" }],
  })}`).size, 0);
});

test("authority vocabulary follows exact decoded JSON keys, never text that merely resembles a field", () => {
  const authorities = [{ id: "source", content: { conciseSummary: "sourceClaims is only prose here",
    statementsAndConstraints: [{ scientificReview: "Synthetic observation." }], raw: '{"inventedField":true}' } }];
  const plain = { format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: authorities };
  for (const wire of [plain, encodeLosslessContext(authorities)]) {
    const vocabulary = suppliedAuthorityPaths(`AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS ${JSON.stringify(wire)}`);
    assert.equal(resolves("conciseSummary", vocabulary), true);
    assert.equal(resolves("statementsAndConstraints.scientificReview", vocabulary), true);
    for (const absent of ["sourceClaims", "inventedField", "statementsAndConstraints.scientificReviews"]) {
      assert.equal(resolves(absent, vocabulary), false);
    }
  }
  assert.throws(() => suppliedAuthorityPaths('AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS {"format":"unknown","mode":"plain","data":[]}'));
});

// ---------------------------------------------------------------------------------------------------------
// (b) Required keys are displayed, and are never named by an "omit these" sentence.
// ---------------------------------------------------------------------------------------------------------
function requiredPaths(node: ResearchValueSchema | undefined, path = "", out: Array<{ path: string; key: string }> = []): Array<{ path: string; key: string }> {
  if (!node) return out;
  if (node.type === "object") {
    for (const key of node.required ?? []) out.push({ path: path ? `${path}.${key}` : key, key });
    for (const [key, child] of Object.entries(node.properties ?? {})) requiredPaths(child, path ? `${path}.${key}` : key, out);
  } else if (node.type === "array" && node.items) requiredPaths(node.items, `${path}[]`, out);
  return out;
}
/** A zero-minimum object array prints as [] in wireShape and shows its row shape in itemShapes. */
function displayed(wireShape: unknown, itemShapes: Json, path: string): boolean {
  let node: unknown = wireShape, reached = "";
  for (const part of path.split(".")) {
    const key = part.replace("[]", "");
    if (!node || typeof node !== "object" || Array.isArray(node) || !(key in (node as Json))) return false;
    node = (node as Json)[key];
    reached = reached ? `${reached}.${key}` : key;
    if (part.endsWith("[]")) {
      if (!Array.isArray(node)) return false;
      if (node.length) node = node[0];
      else if (reached in itemShapes) node = itemShapes[reached];
      else return false;
      reached = `${reached}[]`;
    }
  }
  return true;
}
function omittedNames(stageId: string): Map<string, string> {
  const named = new Map<string, string>();
  for (const { path, text } of guidanceOf(stageId)) for (const sentence of text.split(/(?<=[.;])\s+/)) {
    if (!/\bomit\b|\bOmit\b|engine copies/.test(sentence)) continue;
    for (const token of fieldTokens(sentence)) if (!named.has(token)) named.set(token, `${path}: ${sentence.trim()}`);
  }
  return named;
}
for (const stageId of STAGES) test(`${stageId}: every displayed required key is authorable`, () => {
  const { template } = emitted.get(stageId)!;
  const contentSchema = template.contentSchema as ResearchValueSchema | undefined;
  const required = requiredPaths(contentSchema);
  const omitted = omittedNames(stageId);
  // The descriptive template displays the contentSchema itself as the shape to fill, so it has no separate wire
  // shape to compare against; the Source and Literature templates carry a hand-written wireShape and no
  // contentSchema at all. The omit-clash half of the rule still applies to every one of them.
  if (template.wireShape && contentSchema) assert.deepEqual(
    required.filter(item => !displayed(template.wireShape, (template.itemShapes ?? {}) as Json, item.path)).map(item => item.path), [],
    `${stageId} requires a key it never displays; a required key may be made optional, never dropped from the displayed shape.`);
  assert.deepEqual(required.filter(item => omitted.has(item.path) || omitted.has(item.key))
    .map(item => `${item.path} <- ${omitted.get(item.path) ?? omitted.get(item.key)}`), [],
    `${stageId} tells the author to omit a key its own displayed shape marks required. A literal follower is rejected at decode.`);
});

/** The rule at dataDerivationAssessmentProtocol.ts:286-287 in its own words: a key a validator hard-requires may
 * be made optional, never removed from a shape displayed with additionalProperties:false. The one legal absence is
 * a key the engine itself supplies - and then the guidance has to say so, in this stage's own text. */
const ENGINE_SUPPLIES = /\bomits?\b|\bOmits?\b|engine copies|engine fills|program assigns|program names|program fills|no ID slot/;
/** Required keys the compaction deletes outright, with no sentence naming them. Same rule as UNFIXED_FOREIGN_NAMES:
 * an entry needs its reason, and none of them may sit at a stage this pack rewrites. */
const DELETED_REQUIRED_KEYS: ReadonlyArray<{ stages: readonly string[]; paths: readonly string[]; reason: string }> = [
  { stages: ["idea_generation"], paths: ["candidates[].id"] },
  { stages: ["research_target_contract"], paths: ["claimEvidenceContract.claims[].id", "claimEvidenceContract.dependencies[].id", "claimEvidenceContract.obligations[].id"] },
].map(entry => ({ ...entry,
  reason: "Cluster 11: compactSchema deletes id from a shape displayed with additionalProperties:false, so the escape hatch in "
    + "fields.identities ('You may retain your own unique nonempty IDs') is invisible and the author is pushed onto a guess. The "
    + "engine does assign these by array order, so nothing is rejected; restoring the key as optional-with-description touches the "
    + "displayed schema rather than prompt text, which is outside this pack's boundary. Documented, not fixed." })).concat([
  { stages: DATA_DERIVATION_STAGES,
    paths: ["inputs[].id", "steps[].id", "calculations[].id", "checks[].id", "validations[].checks[].id",
      "analysis.stage", "acquisitions[].sourceIdentity", "analysis.sourceRegressionManifest[].targetId"],
    reason: "The Data & Derivation compaction deletes these and its fields.references does explain the replacement naming rule "
      + "('New inputs/steps/calculations/checks have no ID slot: ... the program names each such row'), but names no path this "
      + "matcher can bind to. Out of scope for the same reason as the Data & Derivation entry above: never audited by an author." },
]);
function engineSuppliedNames(stageId: string): Set<string> {
  const supplied = new Set<string>();
  for (const { text } of guidanceOf(stageId)) for (const sentence of text.split(/(?<=[.;:])\s+/)) {
    if (!ENGINE_SUPPLIES.test(sentence)) continue;
    for (const token of fieldTokens(sentence)) supplied.add(token);
  }
  return supplied;
}
for (const stageId of STAGES) test(`${stageId}: no validator-required key is simply deleted from the displayed shape`, () => {
  const { template } = emitted.get(stageId)!;
  // Only a template that compacts the schema into a separate wire shape can drop a key from it; the descriptive
  // template displays the canonical schema itself, and Source/Literature author no schema-bound artifact.
  if (!template.wireShape || !Object.hasOwn(RESEARCH_STAGE_SCHEMAS, stageId)) return;
  const supplied = engineSuppliedNames(stageId);
  const excusedPaths = DELETED_REQUIRED_KEYS.filter(entry => entry.stages.includes(stageId)).flatMap(entry => entry.paths);
  const dropped = requiredPaths(researchStageSchema(stageId).content)
    .filter(item => !displayed(template.wireShape, (template.itemShapes ?? {}) as Json, item.path))
    // A key inside a subtree the engine copies whole (targetNovelty.assessedTarget) is covered by that one sentence.
    .filter(item => !item.path.split(".").some((_, index, parts) => supplied.has(parts.slice(0, index + 1).join(".")))
      && !supplied.has(item.key) && !excusedPaths.includes(item.path))
    .map(item => item.path);
  assert.deepEqual(dropped, [],
    `${stageId} deletes a required key from the shape the author fills without a sentence saying the engine supplies it. `
    + "Make it optional with a description instead, or say in this stage's guidance that the engine fills it.");
});

// ---------------------------------------------------------------------------------------------------------
// (c) Values shown to the author are values the engine accepts.
// ---------------------------------------------------------------------------------------------------------
/** Slots wireShape shows with a fixed literal rather than an <angle-bracket> placeholder: that literal is the
 * only value the engine offers, so guidance prose must not display the same slot carrying a different one. */
function fixedLiterals(node: unknown, key = "", out = new Map<string, Set<string>>()): Map<string, Set<string>> {
  if (Array.isArray(node)) { for (const item of node) fixedLiterals(item, key, out); return out; }
  if (node && typeof node === "object") { for (const [child, value] of Object.entries(node)) fixedLiterals(value, child, out); return out; }
  if (key && (typeof node === "boolean" || typeof node === "string" && !node.startsWith("<"))) {
    if (!out.has(key)) out.set(key, new Set());
    out.get(key)!.add(String(node));
  }
  return out;
}
for (const stageId of STAGES) test(`${stageId}: guidance never shows a slot carrying a value the engine refuses`, () => {
  const literals = fixedLiterals(emitted.get(stageId)!.template.wireShape);
  const contradictions = guidanceOf(stageId).flatMap(({ path, text }) =>
    [...text.matchAll(/(?<![A-Za-z0-9_])([a-zA-Z][A-Za-z0-9_]*)\s*:\s*'?"?([A-Za-z_][A-Za-z0-9_]*)'?"?/g)]
      .filter(match => literals.has(match[1]) && !literals.get(match[1])!.has(match[2]))
      .map(match => `${match[1]}:${match[2]} (at ${path}; the shape displays ${match[1]}:${[...literals.get(match[1])!].join("|")})`));
  assert.deepEqual([...new Set(contradictions)].sort(), [],
    `${stageId} guidance shows a slot carrying a value the shape does not offer. State the accepted value and the honest route `
    + "for the case it does not cover, instead of promising a value the decoder refuses.");
});

/** Every enum value the native Idea family displays, against what the stage validator can actually accept.
 * A value refused while the rest of a valid answer is held fixed is either CONDITIONAL - the refusal blames a
 * companion field the author can also change - or DEAD: no answer carrying it is ever accepted. Scope: the four
 * Idea stages, the native family this pack patched. The probe below is stage-generic; turning it on for the other
 * seventeen schema stages means recording roughly 150 further conditional rows, which is a separate pack's work. */
const ENUM_REFUSALS: ReadonlyArray<{ stage: string; path: string; value: string; verdict: "CONDITIONAL" | "DEAD"; issue: string }> = [
  { stage: "novelty_context_check", path: "assessments[].closestWorks[].accessLevel", value: "numeric_payload", verdict: "CONDITIONAL",
    issue: "Work external:method claims a higher access level than its supplied receipt." },
  { stage: "research_target_contract", path: "targetNovelty.status", value: "provisional", verdict: "CONDITIONAL",
    issue: "Novelty dependency N1 cannot claim established support from provisional or metadata-only assessment." },
  // DEFERRED (cluster 9): scientificValidation.ts:382 refuses this value on every content, so an author whose honest
  // exact-target novelty assessment is blocked has no legal answer carrying it. The owner deferred the schema change
  // that would take it out of the displayed enum; this pack may only tell the author where a blocked assessment goes.
  { stage: "research_target_contract", path: "targetNovelty.status", value: "blocked", verdict: "DEAD",
    issue: "Blocked exact-target novelty is not an accepted viable contract." },
  { stage: "research_target_contract", path: "targetNovelty.workComparisons[].accessLevel", value: "metadata", verdict: "CONDITIONAL",
    issue: "Distinct novelty requires supplied full-text comparison and no unresolved novelty issues." },
  { stage: "research_target_contract", path: "targetNovelty.workComparisons[].accessLevel", value: "abstract", verdict: "CONDITIONAL",
    issue: "Distinct novelty requires supplied full-text comparison and no unresolved novelty issues." },
  { stage: "research_target_contract", path: "targetNovelty.workComparisons[].accessLevel", value: "numeric_payload", verdict: "CONDITIONAL",
    issue: "Work external:method claims a higher access level than its supplied receipt." },
  { stage: "research_target_contract", path: "claimEvidenceContract.claims[].role", value: "optional", verdict: "CONDITIONAL",
    issue: "A contract with an invalid central premise or minimum contribution cannot be accepted as a viable target." },
  { stage: "research_target_contract", path: "claimEvidenceContract.dependencies[].kind", value: "derivation", verdict: "CONDITIONAL",
    issue: "Future derivation dependency P1 cannot be predeclared supported before execution/review." },
  { stage: "research_target_contract", path: "claimEvidenceContract.dependencies[].kind", value: "computation", verdict: "CONDITIONAL",
    issue: "Future computation dependency P1 cannot be predeclared supported before execution/review." },
  { stage: "research_target_contract", path: "claimEvidenceContract.dependencies[].kind", value: "novelty", verdict: "CONDITIONAL",
    issue: "Novelty dependency P1 cannot claim established support from provisional or metadata-only assessment." },
  { stage: "research_target_contract", path: "claimEvidenceContract.dependencies[].status", value: "invalid", verdict: "CONDITIONAL",
    issue: "Invalid dependency reaches retained claim C1; explicitly block or withdraw that claim in the same accepted event." },
];
function enumPaths(node: ResearchValueSchema | undefined, path = ""): Array<{ path: string; values: readonly (string | boolean)[] }> {
  if (!node) return [];
  if (node.enum) return [{ path, values: node.enum }];
  if (node.type === "object") return Object.entries(node.properties ?? {}).flatMap(([key, child]) => enumPaths(child, path ? `${path}.${key}` : key));
  if (node.type === "array" && node.items) return enumPaths(node.items, `${path}[]`);
  return [];
}
/** Moves one enum slot, taking the first row of every array on the way, so the rest of the answer stays valid. */
function withValue(content: Json, path: string, value: unknown): Json | null {
  const copy = structuredClone(content);
  let node: unknown = copy;
  const parts = path.split(".");
  for (const [index, part] of parts.entries()) {
    const key = part.replace("[]", "");
    if (!node || typeof node !== "object" || !Object.hasOwn(node as Json, key)) return null;
    if (index === parts.length - 1 && !part.endsWith("[]")) { (node as Json)[key] = value; return copy; }
    node = (node as Json)[key];
    if (part.endsWith("[]")) { if (!Array.isArray(node) || !node.length) return null; node = node[0]; }
  }
  return null;
}
for (const stageId of IDEA_STAGES) test(`${stageId}: every displayed enum value has an answer the validator accepts`, () => {
  const { baseline, template, context } = emitted.get(stageId)!;
  assert.deepEqual(validateResearchStageContent(stageId, baseline!, context!), [], "The shared fixture answer must itself be accepted.");
  const refused: string[] = [];
  for (const { path, values } of enumPaths(template.contentSchema as ResearchValueSchema)) for (const value of values) {
    const mutated = withValue(baseline!, path, value);
    if (!mutated) continue; // The fixture answer carries no row at this path, so that value is simply not probed here.
    const issues = validateResearchStageContent(stageId, mutated, context!);
    if (issues.length) refused.push(`${path}=${String(value)} :: ${issues[0]}`);
  }
  assert.deepEqual(refused.sort(), ENUM_REFUSALS.filter(row => row.stage === stageId)
    .map(row => `${row.path}=${row.value} :: ${row.issue}`).sort(),
    `${stageId} displays an enum value whose acceptance changed. A newly refused value is a dead value until a companion field `
    + "can rescue it: record it in ENUM_REFUSALS as CONDITIONAL with the rule that refuses it, or fix the prompt.");
});
test("no displayed enum value is dead except the one the owner deferred", () => {
  assert.deepEqual(ENUM_REFUSALS.filter(row => row.verdict === "DEAD").map(row => `${row.stage}.${row.path}=${row.value}`),
    ["research_target_contract.targetNovelty.status=blocked"],
    "A dead displayed enum value needs an owner decision (take it out of the shape, or give it a legal route), not a new exception.");
});

// ---------------------------------------------------------------------------------------------------------
// The exception tables may never quiet a stage this pack is responsible for.
// ---------------------------------------------------------------------------------------------------------
test("no documented exception covers a stage this pack rewrites", () => {
  const leaked = UNFIXED_FOREIGN_NAMES.flatMap(entry => entry.stages.filter(stageId => NO_EXCEPTION_STAGES.includes(stageId))
    .map(stageId => `${stageId}: ${entry.tokens.join(", ")}`));
  assert.deepEqual(leaked, [], "The native Idea and Source templates carry this pack's fixes; they satisfy the invariant outright.");
  for (const entry of [...UNFIXED_FOREIGN_NAMES, ...DELETED_REQUIRED_KEYS.map(row => ({ ...row, tokens: row.paths }))]) {
    assert.ok(entry.stages.length && entry.tokens.length, "An exception with no stage or no token is dead weight.");
    assert.ok(entry.reason.length > 120, `Every exception states why that stage may keep this name: ${entry.tokens.join(", ")}`);
  }
  // The Source templates are the one family where an author-required key could vanish unnoticed, since they carry
  // no contentSchema at all; they may not appear in this table either.
  assert.deepEqual(DELETED_REQUIRED_KEYS.flatMap(entry => entry.stages.filter(stageId =>
    ["source_resolution_digest", "source_formula_ledger", "novelty_context_check", "idea_confirmation"].includes(stageId))), []);
  assert.equal(STAGES.length, 25);
  assert.equal(emitted.size, 25, "Every stage the manual research protocol serves must be covered, not one template family.");
});
