import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  buildCitationPlanPromptProjection,
  buildLiteratureSurveyInventoryStrippedProjection,
  buildProjectionAttachmentInput,
  buildSelectedLiteratureReferencesSubsetProjection,
  diffProjectionPaths,
  WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY,
  WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION,
  type WorkflowAttachmentArtifactKind,
  type WorkflowAttachmentOmittedKeyRegistry,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  collectBblCitationKeys,
  dedupeBibtexEntriesByKey,
  resolveLiteratureReferenceRecordsTransport,
} from "../src/services/workflow/literatureTransport.js";
import { collectBibtexKeys, collectManuscriptCitationKeys } from "../src/services/manuscriptReviewEvidence.js";
import { parseWorkflowArtifactMarkers, type ParsedWorkflowArtifactMarker } from "../src/services/workflowPromptInput.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const ENGINE_NOTE_PREFIX = "Source bibliography key";

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function functionText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.getText(sourceFile) === name) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

function readArchivedRequestPrompt(t: TestContext, id: string): string | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  return typeof request.prompt === "string" && request.prompt
    ? request.prompt
    : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
}

function archivedMarker(markers: ParsedWorkflowArtifactMarker[], label: string): ParsedWorkflowArtifactMarker {
  const marker = markers.find((entry) => entry.label === label);
  assert.ok(marker, `archived prompt carries ${label}`);
  return marker;
}

/** Text of a top-level prompt segment (heading line through the next heading). */
function promptSegment(prompt: string, heading: string, nextHeading: string): string {
  const start = prompt.indexOf(heading);
  assert.ok(start >= 0, `prompt carries the heading ${heading}`);
  const end = prompt.indexOf(nextHeading, start + heading.length);
  return prompt.slice(start, end >= 0 ? end : prompt.length);
}

function assertOmissionsRegistered(
  kind: WorkflowAttachmentArtifactKind,
  original: unknown,
  projected: unknown,
  registry: WorkflowAttachmentOmittedKeyRegistry,
  label: string,
): void {
  const diff = diffProjectionPaths(original, projected);
  assert.deepEqual(diff.changedPaths, [], `${label}: a projection must never rewrite a kept value`);
  for (const omittedPath of diff.omittedPaths) {
    const topLevel = !omittedPath.includes(".") && !omittedPath.includes("[");
    const registered = topLevel
      ? Object.prototype.hasOwnProperty.call(registry.keys, omittedPath) ||
        registry.patterns.some((entry) => entry.pattern.test(omittedPath))
      : Object.prototype.hasOwnProperty.call(registry.nestedPaths, omittedPath);
    assert.ok(registered, `${label}: omitted ${kind} path ${omittedPath} is not registered with a reason`);
  }
  for (const reason of [...Object.values(registry.keys), ...registry.patterns.map((entry) => entry.reason), ...Object.values(registry.nestedPaths)]) {
    assert.ok(reason.trim().length > 20, `${label}: every registered omission carries a reason`);
  }
}

// ---------------------------------------------------------------------------------------
// Compiled bibliography: one entry per key
// ---------------------------------------------------------------------------------------

test("bibtex dedupe keeps the first entry per key, every unkeyed block, and reports the repeats", () => {
  const bibtex = [
    "@comment{merged database}",
    "@article{key_a,",
    "  title = {First A},",
    "  year = {2001},",
    "}",
    "",
    "@misc{key_b,",
    "  title = {Only B},",
    "}",
    "",
    "@article{key_a,",
    "  title = {Second A (repeated key)},",
    "}",
    "",
    "@book{Key_C,",
    "  title = {Case differs from key_c},",
    "}",
    "@book{key_c,",
    "  title = {Lower-case c},",
    "}",
  ].join("\n");
  const result = dedupeBibtexEntriesByKey(bibtex);
  assert.equal(result.entryCount, 5);
  assert.equal(result.uniqueKeyCount, 4, "keys match exactly; a case variant is a different key");
  assert.deepEqual(result.duplicateKeys, ["key_a"]);
  assert.deepEqual(collectBibtexKeys(result.text), ["key_a", "key_b", "Key_C", "key_c"]);
  assert.match(result.text, /First A/);
  assert.doesNotMatch(result.text, /Second A/);
  assert.match(result.text, /@comment\{merged database\}/);
  // Idempotent and byte-stable on a database without repeats.
  assert.equal(dedupeBibtexEntriesByKey(result.text).text, result.text);
  assert.equal(dedupeBibtexEntriesByKey("").text, "");
});

test("bibtex dedupe never drops bytes of an unbalanced entry", () => {
  const bibtex = "@article{broken,\n  title = {no closing brace\n@article{ok,\n  title = {fine},\n}\n";
  const result = dedupeBibtexEntriesByKey(bibtex);
  assert.match(result.text, /no closing brace/);
  assert.match(result.text, /title = \{fine\}/);
  assert.equal(result.entryCount, 2);
});

// ---------------------------------------------------------------------------------------
// Reference records: dropped only when every record is represented elsewhere in the call
// ---------------------------------------------------------------------------------------

test("reference records are omitted only when every key is compiled and every note is empty, an engine key note, or carried by the plan", () => {
  const bibliographyKeys = new Set(["k1", "k2", "k3", "k4"]);
  const citationPlanNotes = new Set(["abstract of k2"]);
  const represented = resolveLiteratureReferenceRecordsTransport({
    references: [
      { bibtexKey: "k1" },
      { bibtexKey: "k2", note: "abstract of k2" },
      { bibtexKey: "k3", note: `${ENGINE_NOTE_PREFIX} k3.` },
      { bibtexKey: "k4", note: "   " },
    ],
    bibliographyKeys,
    citationPlanNotes,
    engineNotePrefix: ENGINE_NOTE_PREFIX,
  });
  assert.equal(represented.omitted, true);
  assert.equal(represented.recordCount, 4);
  const foreignNote = resolveLiteratureReferenceRecordsTransport({
    references: [{ bibtexKey: "k1" }, { bibtexKey: "k2", note: "a note the plan does not carry" }],
    bibliographyKeys,
    citationPlanNotes,
    engineNotePrefix: ENGINE_NOTE_PREFIX,
  });
  assert.equal(foreignNote.omitted, false);
  assert.deepEqual(foreignNote.keysWithUnrepresentedNote, ["k2"]);
  const foreignKey = resolveLiteratureReferenceRecordsTransport({
    references: [{ bibtexKey: "k1" }, { bibtexKey: "k9" }],
    bibliographyKeys,
    citationPlanNotes,
    engineNotePrefix: ENGINE_NOTE_PREFIX,
  });
  assert.equal(foreignKey.omitted, false);
  assert.deepEqual(foreignKey.keysNotInBibliography, ["k9"]);
  assert.equal(
    resolveLiteratureReferenceRecordsTransport({ references: [], bibliographyKeys, citationPlanNotes, engineNotePrefix: ENGINE_NOTE_PREFIX }).omitted,
    false,
    "an empty record list never claims omission",
  );
  // An empty engine prefix cannot make every note an engine note.
  assert.equal(
    resolveLiteratureReferenceRecordsTransport({
      references: [{ bibtexKey: "k1", note: "x" }],
      bibliographyKeys,
      citationPlanNotes,
      engineNotePrefix: "",
    }).omitted,
    false,
  );
});

// ---------------------------------------------------------------------------------------
// Citation plan projection: note kept, database-carried fields omitted (registered)
// ---------------------------------------------------------------------------------------

test("citation plan projection keeps every bucket field and the note, omits only database-carried reference fields", () => {
  const plan = [
    {
      bucket: "core_method",
      label: "Core",
      rationale: "why",
      targetSections: ["Introduction"],
      minimumCitationCount: 2,
      references: [
        { title: "T1", url: "https://example.org/1", source: "search", note: "abstract one", bibtexKey: "k1", authors: "A", year: "2001", journal: "J", doi: "10.1/x" },
        { title: "T2", url: "https://example.org/2", source: "search", bibtexKey: "k2", authors: "B" },
      ],
    },
  ];
  const projection = buildCitationPlanPromptProjection(plan);
  assertOmissionsRegistered("citation_plan", plan, projection.body, WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.citation_plan!, "plan");
  assert.deepEqual(projection.body[0].references, [
    { bibtexKey: "k1", title: "T1", year: "2001", doi: "10.1/x", note: "abstract one" },
    { bibtexKey: "k2", title: "T2" },
  ]);
  assert.deepEqual([...projection.noteSet], ["abstract one"]);
  assert.equal(projection.referenceCount, 2);
  assert.equal(projection.body[0].minimumCitationCount, 2);
});

// ---------------------------------------------------------------------------------------
// Literature Survey projection: only referenceInventory omitted
// ---------------------------------------------------------------------------------------

function surveyFixture(): Record<string, unknown> {
  return {
    status: "complete",
    summary: "summary",
    referenceInventory: [
      { candidateNumber: 1, title: "one", bibtexKey: "k1", sourceContext: true, classification: "preserved_source_context" },
      { candidateNumber: 2, title: "two", bibtexKey: "k2", classification: "core" },
    ],
    referenceAssessments: [{ candidateNumber: 2, classification: "core", reason: "r", downstreamUse: "u" }],
    carryForwardCandidateNumbers: [2],
    companionSourceCandidates: [],
    citationPlan: [{ bucket: "core_method", candidateNumbers: [2] }],
    defensibleOpenQuestions: [{ id: "G1", text: "q", candidateRefs: [2] }],
    coverage: { reviewedCandidateNumbers: [2] },
    limitations: [],
  };
}

test("literature survey projection omits referenceInventory only, keeps every assessment, and registers the omission", () => {
  const survey = surveyFixture();
  const projection = buildLiteratureSurveyInventoryStrippedProjection(survey);
  assertOmissionsRegistered("literature_survey", survey, projection.body, WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.literature_survey!, "survey");
  assert.deepEqual(projection.omittedKeys, ["referenceInventory"]);
  assert.equal(projection.inventoryRowCount, 2);
  assert.deepEqual(projection.body.referenceAssessments, survey.referenceAssessments);
  assert.deepEqual(projection.body.defensibleOpenQuestions, survey.defensibleOpenQuestions);
  assert.deepEqual(Object.keys(projection.body), Object.keys(survey).filter((key) => key !== "referenceInventory"));
  // Legacy schema without the key: the projection is the record itself.
  const { referenceInventory: _inventory, ...legacy } = survey;
  assert.ok(_inventory);
  const legacyProjection = buildLiteratureSurveyInventoryStrippedProjection(legacy);
  assert.deepEqual(legacyProjection.omittedKeys, []);
  assert.deepEqual(legacyProjection.body, legacy);
  const input = buildProjectionAttachmentInput(
    "literature_survey",
    { id: "survey", label: "Literature Survey JSON", content: JSON.stringify(survey), sourcePath: "s/survey.json", required: false },
    projection,
  );
  assert.equal(input.sourcePath, undefined);
  assert.equal(input.required, false);
  assert.match(input.label, /^Literature Survey JSON \(engine projection: referenceInventory omitted/);
  const parsed = JSON.parse(input.content) as Record<string, unknown>;
  assert.equal(parsed.schemaVersion, WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION);
  assert.equal(parsed.sourceArtifactPath, "s/survey.json");
  assert.equal(String(parsed.sourceArtifactSha256).length, 64);
  assert.deepEqual(parsed.omittedTopLevelKeys, ["referenceInventory"]);
  assert.equal(parsed.referenceInventory, undefined);
});

// ---------------------------------------------------------------------------------------
// Selected references subset (Manuscript Review)
// ---------------------------------------------------------------------------------------

function selectedReferencesFixture(): Record<string, unknown> {
  return {
    schemaVersion: "autophysicist-literature-selected-v1",
    selectionAuthority: "api_literature_survey",
    selectedCandidateNumbers: [1, 2, 3, 4],
    citedCandidateIndexes: [1, 2],
    references: [
      { title: "A", url: "u-a", source: "arXiv", abstract: "abstract a", note: "abstract a", authors: "AA", year: "2001", bibtexKey: "eprint_0001_0001v2", doi: "d-a", candidateNumber: 1 },
      { title: "B", url: "u-b", source: "arXiv", abstract: "abstract b", note: "a different note", authors: "BB", year: "2002", bibtexKey: "key_b", candidateNumber: 2 },
      { title: "C", url: "u-c", source: "search", authors: "CC", year: "2003", bibtexKey: "key_c", journal: "J", candidateNumber: 3 },
      { title: "D", url: "u-d", source: "search", abstract: "abstract d", note: "abstract d", authors: "DD", year: "2004", bibtexKey: "key_d", doi: "d-d", candidateNumber: 4 },
    ],
  };
}

test("selected references subset keeps rows cited by the manuscript (even outside the .bbl), the .bbl, or the plan; other rows become identity index rows", () => {
  const record = selectedReferencesFixture();
  const manuscriptKeys = collectManuscriptCitationKeys("Text \\cite{eprint_0001_0001} and \\citep[p.~2]{key_zzz}.");
  const bblKeys = collectBblCitationKeys("\\bibitem[Bee]{key_b}\nB entry\n\\bibitem{key_x}\n");
  assert.deepEqual(manuscriptKeys, ["eprint_0001_0001", "key_zzz"]);
  assert.deepEqual(bblKeys, ["key_b", "key_x"]);
  const projection = buildSelectedLiteratureReferencesSubsetProjection(record, {
    citationKeys: [...manuscriptKeys, ...bblKeys, "key_c"],
  });
  assertOmissionsRegistered(
    "selected_literature_references",
    record,
    projection.body,
    WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.selected_literature_references!,
    "selected references",
  );
  const rows = projection.body.references as Array<Record<string, unknown>>;
  assert.equal(rows.length, 4, "row count and order are preserved");
  // eprint_0001_0001v2 is cited by the manuscript as eprint_0001_0001 (version-suffix tolerant) and is not in the .bbl.
  assert.equal(rows[0].bibtexKey, "eprint_0001_0001v2");
  assert.equal(rows[0].abstract, "abstract a");
  assert.equal(rows[0].note, undefined, "a note byte-identical to the abstract is dropped");
  assert.equal(rows[0].url, "u-a");
  // key_b comes from the .bbl; its note differs from the abstract and stays.
  assert.equal(rows[1].note, "a different note");
  assert.equal(rows[1].abstract, "abstract b");
  // key_c is a plan key with no abstract; complete.
  assert.deepEqual(rows[2], record.references ? (record.references as unknown[])[2] : undefined);
  // key_d is cited by nothing: identity index only.
  assert.deepEqual(rows[3], { candidateNumber: 4, bibtexKey: "key_d", title: "D", year: "2004" });
  assert.equal(projection.subsetRowCount, 3);
  assert.equal(projection.indexOnlyRowCount, 1);
  assert.deepEqual(projection.subsetCitationKeys, ["eprint_0001_0001v2", "key_b", "key_c"]);
  assert.deepEqual(projection.body.selectedCandidateNumbers, [1, 2, 3, 4], "top-level triage fields verbatim");
  assert.equal(projection.body.selectionAuthority, "api_literature_survey");
  const transport = projection.body.referenceTransport as Record<string, unknown>;
  assert.equal(transport.subsetRowCount, 3);
  assert.equal(transport.indexOnlyRowCount, 1);
});

// ---------------------------------------------------------------------------------------
// Archived replays
// ---------------------------------------------------------------------------------------

test("replay: the archived Manuscript Draft call loses at least 216K chars across the bibliography, reference records, citation plan, and survey", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248054");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const survey = archivedMarker(markers, "Literature Survey JSON");
  const surveyRecord = JSON.parse(survey.content) as Record<string, unknown>;
  const registry = WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY;

  // Survey: only referenceInventory omitted; every assessment kept; open-question candidate
  // references resolvable through the assessments that stay in the projection.
  const surveyProjection = buildLiteratureSurveyInventoryStrippedProjection(surveyRecord);
  assertOmissionsRegistered("literature_survey", surveyRecord, surveyProjection.body, registry.literature_survey!, "archived survey");
  assert.deepEqual(surveyProjection.omittedKeys, ["referenceInventory"]);
  assert.ok(surveyProjection.inventoryRowCount >= 100);
  const assessments = surveyProjection.body.referenceAssessments as Array<Record<string, unknown>>;
  assert.equal(assessments.length, (surveyRecord.referenceAssessments as unknown[]).length);
  const assessedCandidates = new Set(assessments.map((entry) => Number(entry.candidateNumber)));
  const openQuestions = surveyProjection.body.defensibleOpenQuestions as Array<Record<string, unknown>>;
  assert.ok(openQuestions.length > 0);
  for (const question of openQuestions) {
    for (const reference of (question.candidateRefs as unknown[]) ?? []) {
      assert.ok(assessedCandidates.has(Number(reference)), `open question ${String(question.id)} candidate ${String(reference)} resolves in referenceAssessments`);
    }
  }
  const surveyInput = buildProjectionAttachmentInput(
    "literature_survey",
    { id: survey.id, label: survey.label, content: survey.content, sourcePath: survey.sourcePath, required: survey.required },
    surveyProjection,
  );
  const surveySaved = survey.content.length - surveyInput.content.length;

  // Compiled bibliography: one entry per key.
  const bibSegment = promptSegment(prompt, "Compiled bibliography (", "\nLiterature reference records:");
  const bibText = bibSegment.slice(bibSegment.indexOf("\n") + 1);
  const dedupe = dedupeBibtexEntriesByKey(bibText);
  assert.ok(dedupe.entryCount > dedupe.uniqueKeyCount, `the archived merge repeats keys (${dedupe.entryCount} entries, ${dedupe.uniqueKeyCount} keys)`);
  assert.deepEqual(collectBibtexKeys(dedupe.text), [...new Set(collectBibtexKeys(bibText))], "the key set is unchanged");
  const bibSaved = bibText.length - dedupe.text.length;

  // Citation plan projection and reference records.
  const planSegment = prompt.slice(prompt.indexOf("API-authored citation plan:"));
  const planJson = planSegment.slice(planSegment.indexOf("\n") + 1).trim();
  const plan = JSON.parse(planJson) as Array<Record<string, unknown>>;
  const planProjection = buildCitationPlanPromptProjection(plan);
  assertOmissionsRegistered("citation_plan", plan, planProjection.body, registry.citation_plan!, "archived plan");
  const planSaved = planJson.length - JSON.stringify(planProjection.body, null, 2).length;
  assert.ok(planSaved > 0);
  const recordsSegment = promptSegment(prompt, "Literature reference records:", "\nAPI-authored citation plan:");
  const records = JSON.parse(recordsSegment.slice(recordsSegment.indexOf("\n") + 1).trim()) as Array<{ bibtexKey?: string; note?: string }>;
  const transport = resolveLiteratureReferenceRecordsTransport({
    references: records,
    bibliographyKeys: collectBibtexKeys(dedupe.text),
    citationPlanNotes: planProjection.noteSet,
    engineNotePrefix: ENGINE_NOTE_PREFIX,
  });
  assert.equal(transport.omitted, true, `every archived record key is compiled and its note represented (${transport.keysNotInBibliography.join(",")} | ${transport.keysWithUnrepresentedNote.join(",")})`);
  for (const record of records) {
    assert.ok(collectBibtexKeys(dedupe.text).includes(record.bibtexKey ?? ""), `record ${record.bibtexKey} is a compiled key`);
    const note = record.note ?? "";
    assert.ok(!note.trim() || note.startsWith(ENGINE_NOTE_PREFIX) || planProjection.noteSet.has(note), `record ${record.bibtexKey} note has another copy or is an engine note`);
  }
  const recordsSaved = recordsSegment.length;

  const saved = surveySaved + bibSaved + planSaved + recordsSaved;
  t.diagnostic(`Manuscript Draft replay: survey -${surveySaved}, bibliography -${bibSaved} (${dedupe.entryCount} -> ${dedupe.uniqueKeyCount} entries), reference records -${recordsSaved}, citation plan -${planSaved}; total -${saved} chars`);
  assert.ok(saved >= 216_000, `expected at least 216K chars saved, saw ${saved}`);
});

test("replay: the archived Manuscript Review call's selected references lose at least 60K chars and keep every top-level field", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248055");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const selected = archivedMarker(markers, "Selected Literature References JSON");
  const manuscript = archivedMarker(markers, "Complete Manuscript Draft TeX");
  const bbl = markers.find((entry) => /^Resolved Compiled Bibliography/.test(entry.label));
  const record = JSON.parse(selected.content) as Record<string, unknown>;
  const manuscriptKeys = collectManuscriptCitationKeys(manuscript.content);
  const bblKeys = bbl ? collectBblCitationKeys(bbl.content) : [];
  assert.ok(manuscriptKeys.length > 0 && bblKeys.length > 0);
  // The citation plan is not attached to Manuscript Review; its assigned keys are the
  // audit's citationPlanCoverageFacts (the same keys the live call reads from workflow state).
  const audit = JSON.parse(archivedMarker(markers, "Manuscript Compile and Render Audit JSON").content) as {
    bibliographyFacts: { citationPlanCoverageFacts: { bucketFacts: Array<{ assignedCitationKeys: string[] }> } };
  };
  const planKeys = audit.bibliographyFacts.citationPlanCoverageFacts.bucketFacts.flatMap((bucket) => bucket.assignedCitationKeys);
  assert.ok(planKeys.length > 0);
  const projection = buildSelectedLiteratureReferencesSubsetProjection(record, { citationKeys: [...manuscriptKeys, ...bblKeys, ...planKeys] });
  // Every manuscript-cited key that the file carries is a complete row, .bbl or not.
  const rowsByKey = new Map((projection.body.references as Array<Record<string, unknown>>).map((row) => [String(row.bibtexKey), row]));
  for (const key of manuscriptKeys) {
    const row = rowsByKey.get(key);
    if (row) assert.ok(Object.keys(row).length > 4, `${key} stays a complete row`);
  }
  assertOmissionsRegistered(
    "selected_literature_references",
    record,
    projection.body,
    WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.selected_literature_references!,
    "archived selected references",
  );
  for (const key of Object.keys(record)) {
    if (key === "references") continue;
    assert.deepEqual(projection.body[key], record[key], `${key} verbatim`);
  }
  assert.equal((projection.body.references as unknown[]).length, (record.references as unknown[]).length);
  assert.ok(projection.subsetRowCount > 0 && projection.indexOnlyRowCount > 0);
  const input = buildProjectionAttachmentInput(
    "selected_literature_references",
    { id: selected.id, label: selected.label, content: selected.content, sourcePath: selected.sourcePath, required: selected.required },
    projection,
  );
  const saved = selected.content.length - input.content.length;
  t.diagnostic(`Manuscript Review replay: selected references ${selected.content.length} -> ${input.content.length} chars (-${saved}; ${projection.subsetRowCount} complete rows, ${projection.indexOnlyRowCount} index rows)`);
  assert.ok(saved >= 55_000, `expected at least 55K chars saved, saw ${saved}`);
});

test("replay: the archived Evidence Inventory call's survey loses at least 80K chars through the same projection", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248040");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const survey = archivedMarker(markers, "Literature Survey JSON");
  const projection = buildLiteratureSurveyInventoryStrippedProjection(JSON.parse(survey.content) as Record<string, unknown>);
  const input = buildProjectionAttachmentInput(
    "literature_survey",
    { id: survey.id, label: survey.label, content: survey.content, sourcePath: survey.sourcePath, required: survey.required },
    projection,
  );
  const saved = survey.content.length - input.content.length;
  t.diagnostic(`Evidence Inventory replay: survey ${survey.content.length} -> ${input.content.length} chars (-${saved})`);
  assert.ok(saved >= 80_000, `expected at least 80K chars saved, saw ${saved}`);
});

// ---------------------------------------------------------------------------------------
// Wiring: the three manuscript-facing calls and the staging use the same helpers
// ---------------------------------------------------------------------------------------

test("inherited v3 compatibility: Manuscript Draft, Manuscript Review, and Evidence Inventory carry the literature set once; staging dedupes the compiled database", () => {
  const draft = methodText("generateApiManuscriptDraftPayload");
  assert.match(draft, /buildLiteratureSurveyProjectionAttachment\(session, \{\s*label: "Literature Survey JSON"/);
  assert.match(draft, /dedupeBibtexEntriesByKey\(bibliographyParts\.join\("\\n\\n"\)\)/);
  assert.match(draft, /collectBibtexKeys\(sourceBibliography\)/);
  assert.match(draft, /buildCitationPlanPromptProjection\(/);
  assert.match(draft, /resolveLiteratureReferenceRecordsTransport\(\{/);
  assert.match(draft, /engineNotePrefix: SOURCE_BIBLIOGRAPHY_KEY_NOTE_PREFIX/);
  assert.match(draft, /literatureReferenceRecordsTransport\.omitted\s*\?\s*\[\]\s*:\s*\["Literature reference records:", literatureReferences \|\| "\[none\]", ""\]/);
  assert.match(draft, /JSON\.stringify\(citationPlanProjection\.body, null, 2\)/);
  assert.doesNotMatch(draft, /JSON\.stringify\(workflow\.literatureCitationPlan \?\? \[\], null, 2\)/);
  assert.match(draft, /the selected reference records are not repeated in this call because every record's key is in the database/);
  assert.match(draft, /The Literature reference records describe the same selected bibliography\./, "the original rule sentence survives for the non-omitted case");

  const review = methodText("generateApiManuscriptReviewPayload");
  assert.match(review, /buildSelectedLiteratureReferencesSubsetAttachment\(/);
  assert.match(review, /manuscript: reviewEvidence\.citationKeysUsedByManuscript/);
  assert.match(review, /compiledBbl: reviewEvidence\.compiledBblCitationKeys/);
  assert.doesNotMatch(review, /\{ label: "Selected Literature References JSON", path: workflow\.literatureSelectedReferencesPath \},\n\s*\.\.\.\(await this\.buildStagePolicyAttachments/);

  const inventory = methodText("generateApiEvidenceLedgerPayload");
  assert.match(inventory, /buildLiteratureSurveyProjectionAttachment\(session, \{\s*id: "evidence-synthesis-literature-survey",\s*label: "Literature Survey JSON",\s*path: workflow\.literatureSurveyJsonPath,\s*required: false,/);

  const staging = functionText("stageSavedBibliographyForLatexCompilation");
  assert.match(staging, /dedupeBibtexEntriesByKey\(bibliographyParts\.join\("\\n\\n"\)\)\.text/);

  const surveyHelper = methodText("buildLiteratureSurveyProjectionAttachment");
  assert.match(surveyHelper, /hasOwnProperty\.call\(record, "referenceInventory"\)/);
  assert.match(surveyHelper, /path: undefined,\s*recordPath: entry\.path/);
  const subsetHelper = methodText("buildSelectedLiteratureReferencesSubsetAttachment");
  assert.match(subsetHelper, /if \(!citationKeys\.manuscript\.length && !citationKeys\.compiledBbl\.length\) \{\s*return \[entry\];/, "complete file when neither manuscript nor .bbl keys exist");

  assert.match(charterText, /referenceInventory/);
  assert.match(charterText, /one entry per key/);
});
