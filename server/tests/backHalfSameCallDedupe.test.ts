import assert from "node:assert/strict";
import fs from "node:fs";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY,
  buildReviewTextStrippedProjection,
  diffProjectionPaths,
  WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  buildEmbeddedJsonTransportHandoff,
  buildManuscriptReviewEvidenceBundle,
  type ManuscriptPdfInspection,
} from "../src/services/manuscriptReviewEvidence.js";
import { jsonExcerptBundleHasNonEmptyExcerpt, splitEmbeddedJsonCopy } from "../src/services/workflow/json.js";
import {
  renderFeedbackNotesWithAttachedRecordPointer,
  replaceValuesDuplicatingAttachedBodies,
} from "../src/services/workflow/promptDedupe.js";
import {
  buildProgramPlanCoverageIndexPromptCopy,
  PROGRAM_PLAN_COVERAGE_ITEM_TEXT_TRANSPORT_NOTE,
  type ProgramPlanCoverageIndex,
} from "../src/services/programDataPreparation.js";
import { buildWorkflowArtifactPack, parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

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

// ---------------------------------------------------------------------------------------
// (1) Derivation Review handoff: reviewText split per key, differing entries carried
// ---------------------------------------------------------------------------------------

function reviewWithExtraKeys(): Record<string, unknown> {
  const structured = {
    id: "review-1",
    status: "needs_revision",
    summary: "summary",
    checks: [{ id: "c1", status: "pass" }],
    repairRoute: "derivation_plan",
  };
  return {
    ...structured,
    reviewText: JSON.stringify({
      ...structured,
      status: "passed_with_advisories",
      downscopeReason: "authored only inside the copy",
      droppedClaimId: "C3",
    }),
    authorshipBoundary: "API-authored",
  };
}

test("splitEmbeddedJsonCopy separates byte-identical entries from the rest", () => {
  const split = splitEmbeddedJsonCopy(reviewWithExtraKeys(), "reviewText");
  assert.ok(split);
  assert.deepEqual(split.duplicateKeys, ["id", "summary", "checks", "repairRoute"]);
  assert.deepEqual(split.carried, {
    status: "passed_with_advisories",
    downscopeReason: "authored only inside the copy",
    droppedClaimId: "C3",
  });
  assert.equal(splitEmbeddedJsonCopy({ reviewText: "prose review" }, "reviewText"), undefined);
  assert.equal(splitEmbeddedJsonCopy({ reviewText: "[1,2]" }, "reviewText"), undefined);
  assert.equal(splitEmbeddedJsonCopy({}, "reviewText"), undefined);
});

test("the transport handoff strips reviewText and carries every entry that is not in the record", () => {
  const record = reviewWithExtraKeys();
  const handoff = buildEmbeddedJsonTransportHandoff(JSON.stringify(record), "derivation-review/derivation-review.json", ["reviewText"]);
  const parsed = JSON.parse(handoff.content) as Record<string, unknown>;
  assert.deepEqual(handoff.removedFields, ["reviewText"]);
  assert.deepEqual(handoff.carriedKeys, ["status", "downscopeReason", "droppedClaimId"]);
  assert.equal(handoff.sourceSha256.length, 64);
  assert.equal(parsed.reviewText, undefined);
  assert.equal(parsed.status, "needs_revision", "the top-level verdict is unchanged");
  assert.deepEqual(parsed[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], {
    status: "passed_with_advisories",
    downscopeReason: "authored only inside the copy",
    droppedClaimId: "C3",
  });
  const dedupe = parsed.transportDeduplication as Record<string, unknown>;
  assert.equal(dedupe.sourceSha256, handoff.sourceSha256);
  const facts = dedupe.removedExactEmbeddedCopies as Array<Record<string, unknown>>;
  assert.deepEqual(facts[0]?.carriedKeys, ["status", "downscopeReason", "droppedClaimId"]);
  assert.deepEqual(facts[0]?.duplicateKeys, ["id", "summary", "checks", "repairRoute"]);
  assert.equal(facts[0]?.characterCount, String(record.reviewText).length);
  // A prose reviewText stays exactly as written; nothing is carried.
  const prose = buildEmbeddedJsonTransportHandoff(JSON.stringify({ status: "passed", reviewText: "prose review" }), "r.json", ["reviewText"]);
  assert.deepEqual(prose.removedFields, []);
  assert.equal((JSON.parse(prose.content) as Record<string, unknown>).reviewText, "prose review");
  assert.equal((JSON.parse(prose.content) as Record<string, unknown>)[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], undefined);
});

test("the policy projection applies the same per-key rule and registers the omission", () => {
  const record = reviewWithExtraKeys();
  const projection = buildReviewTextStrippedProjection(record);
  const diff = diffProjectionPaths(record, projection.body);
  assert.deepEqual(diff.changedPaths, []);
  assert.deepEqual(diff.omittedPaths, ["reviewText"]);
  assert.ok(WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.derivation_review?.keys.reviewText);
  assert.deepEqual(projection.omittedKeys, ["reviewText"]);
  assert.deepEqual(projection.body[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], {
    status: "passed_with_advisories",
    downscopeReason: "authored only inside the copy",
    droppedClaimId: "C3",
  });
  assert.deepEqual(projection.removedExactEmbeddedCopies[0]?.carriedKeys, ["status", "downscopeReason", "droppedClaimId"]);
  assert.equal(projection.body.status, "needs_revision");
});

test("replay: the archived Derivation Review's reviewText is an exact copy; the handoff carries nothing extra and saves its bytes", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248040");
  if (!prompt) return;
  const marker = parseWorkflowArtifactMarkers(prompt).find((entry) => entry.label === "Derivation Review JSON");
  assert.ok(marker);
  const handoff = buildEmbeddedJsonTransportHandoff(marker.content, marker.sourcePath ?? "", ["reviewText"]);
  assert.deepEqual(handoff.removedFields, ["reviewText"]);
  assert.deepEqual(handoff.carriedKeys, []);
  const saved = marker.content.length - handoff.content.length;
  t.diagnostic(`Derivation Review handoff: ${marker.content.length} -> ${handoff.content.length} chars (-${saved})`);
  assert.ok(saved >= 4_000, `expected at least 4K chars saved, saw ${saved}`);
});

test("every call that attaches the Derivation Review goes through the shared handoff helper", () => {
  const helper = methodText("buildDerivationReviewHandoffAttachment");
  assert.match(helper, /buildEmbeddedJsonTransportHandoff\(\s*raw,\s*formatWorkflowArtifactPathForReport\(entry\.path\),\s*\["reviewText"\],\s*\)/);
  assert.match(helper, /DERIVATION_REVIEW_HANDOFF_FILE_NAME/);
  assert.match(helper, /path: undefined,\s*recordPath: entry\.path,\s*content: handoff\.content,\s*required: entry\.required \?\? true/);
  assert.match(helper, /if \(!handoff\.removedFields\.length\) \{\s*return \[\{ \.\.\.entry, content: raw \}\];/, "a copy-free record is attached as before");
  const sites = [
    ["applyProgramDataPreparationWithoutRepairRollback", "program-data-preparation-derivation-review"],
    ["generateApiComputationReviewPayload", "derivation-review-json"],
    ["generateApiEvidenceLedgerPayload", "evidence-synthesis-derivation-review"],
    ["generateApiManuscriptDraftPayload", 'label: "Derivation Review JSON"'],
    ["generateApiFinalReportPayload", 'label: "Derivation Review JSON"'],
    ["buildDerivationPlanContextForPrompt", "derivation-plan-repair-derivation-review"],
    ["generateDerivationBoard", "derivation-previous-review"],
    ["writeProgramPlanningHandoffArtifact", "program-planning-derivation-review"],
    ["checkPaperReadiness", 'label: "Derivation Review JSON"'],
  ] as const;
  for (const [method, marker] of sites) {
    const text = methodText(method);
    const index = text.indexOf("buildDerivationReviewHandoffAttachment(session, {");
    assert.ok(index >= 0, `${method} routes the Derivation Review through the shared handoff`);
    assert.ok(text.slice(index, index + 400).includes(marker), `${method} keeps its Derivation Review entry (${marker})`);
  }
  // Manuscript Review and Journal-Fit Review receive the same rule through the evidence bundle.
  for (const method of ["generateApiManuscriptReviewPayload", "generateApiJournalFitReviewPayload"]) {
    assert.match(methodText(method), /reviewEvidence\.derivationReviewJsonHandoff/);
  }
  // Claim Decisions receives it through the policy table (same per-key rule).
  assert.match(methodText("generateApiClaimReconciliationPayload"), /"derivation_review",\s*\{ label: "Derivation Review JSON"/);
  assert.equal((orchestratorText.match(/buildDerivationReviewHandoffAttachment\(session, \{/g) ?? []).length, sites.length);
});

// ---------------------------------------------------------------------------------------
// (2)(3) Evidence Synthesis: idea identity provenance, no inline Calculation-Need subset
// ---------------------------------------------------------------------------------------

test("Evidence Inventory sends idea identity only when the attached Idea Report carries the idea; Claim Decisions points at the attached Calculation-Need Check", (t) => {
  const inventory = methodText("generateApiEvidenceLedgerPayload");
  assert.match(inventory, /JSON\.stringify\(ideaReportRecord\)\.includes\(JSON\.stringify\(selectedIdea\.id\)\)/);
  assert.match(inventory, /ideaReportCarriesSelectedIdea\s*\?\s*JSON\.stringify\(buildPostTargetIdeaIdentityProvenance\(selectedIdea\), null, 2\)\s*:\s*JSON\.stringify\(selectedIdea, null, 2\)/);
  assert.match(inventory, /"Selected idea and scientific scope:"/, "the complete idea stays inline when the report does not carry it");
  const claims = methodText("generateApiClaimReconciliationPayload");
  assert.match(claims, /const calculationNeedCheckAttached = parseWorkflowArtifactMarkers\(upstreamArtifacts\)\.some\(\s*\(marker\) => marker\.label === "Calculation-Need Check JSON",\s*\)/);
  assert.match(claims, /calculationNeedCheckAttached\s*\?\s*"\[read assumptionClasses and scopeReconciliation from the Calculation-Need Check JSON registered in the bundle below; they are not repeated here\]"/);
  assert.match(claims, /workflow\.calculationNeedCheck\?\.scopeReconciliation \?\?\s*null/, "the inline subset survives for a call without the attachment");

  const prompt = readArchivedRequestPrompt(t, "1787774248040");
  if (!prompt) return;
  const heading = "Selected idea and scientific scope:";
  const start = prompt.indexOf(heading);
  const end = prompt.indexOf("\nComplete upstream scientific artifact bundle:", start);
  assert.ok(start >= 0 && end > start);
  const inlineIdea = JSON.parse(prompt.slice(start + heading.length, end).trim()) as { id: string };
  const ideaReport = parseWorkflowArtifactMarkers(prompt).find((entry) => entry.label === "Idea Report JSON");
  assert.ok(ideaReport && ideaReport.content.includes(JSON.stringify(inlineIdea.id)), "the archived Idea Report carries the selected idea, so identity provenance applies");
  t.diagnostic(`Evidence Inventory replay: inline selected idea ${end - start} chars -> identity provenance`);
  assert.ok(end - start >= 30_000);
});

// ---------------------------------------------------------------------------------------
// (4) Program Planning Handoff bootstrap: duplicate bodies replaced by pointers
// ---------------------------------------------------------------------------------------

test("replaceValuesDuplicatingAttachedBodies swaps a top-level value byte-identical to an attached body for a pointer stub", () => {
  const ledger = { schemaVersion: "ledger-v1", entries: [{ id: "e1", text: "x" }] };
  const pack = buildWorkflowArtifactPack([
    { id: "correction-ledger", label: "Active API Correction Ledger JSON", content: `${JSON.stringify(ledger, null, 2)}\n`, sourcePath: "s/ledger.json", required: true },
    { id: "other", label: "Other JSON", content: JSON.stringify({ unrelated: true }, null, 2), required: true },
  ]);
  const markers = parseWorkflowArtifactMarkers(pack.text).map((marker) => ({ id: marker.id, sha256: marker.sha256, content: marker.content }));
  const bootstrap = {
    schemaVersion: "bootstrap-v4",
    title: "Program Planning Handoff",
    apiCorrectionLedger: ledger,
    transportPolicy: { a: true },
    planningRules: ["rule"],
  };
  const result = replaceValuesDuplicatingAttachedBodies(bootstrap, markers);
  assert.deepEqual(result.replacedKeys.map((entry) => entry.key), ["apiCorrectionLedger"]);
  const stub = result.body.apiCorrectionLedger as { $duplicateOf: string; sha256: string };
  assert.equal(stub.$duplicateOf, pack.artifacts[0].id);
  assert.equal(stub.sha256, pack.artifacts[0].sha256);
  assert.equal(result.body.title, "Program Planning Handoff");
  assert.deepEqual(result.body.transportPolicy, { a: true });
  assert.deepEqual(result.body.planningRules, ["rule"]);
  assert.deepEqual(bootstrap.apiCorrectionLedger, ledger, "the source object is untouched");
  // A value that differs by one byte is not replaced.
  const different = replaceValuesDuplicatingAttachedBodies({ apiCorrectionLedger: { ...ledger, schemaVersion: "ledger-v2" } }, markers);
  assert.deepEqual(different.replacedKeys, []);
});

test("Program Planning Handoff keeps the complete bootstrap on disk, sends the deduplicated copy, and prints the repair inventory only during repair", () => {
  const handoff = methodText("writeProgramPlanningHandoffArtifact");
  assert.match(handoff, /await fs\.writeFile\(inputJsonPath, `\$\{JSON\.stringify\(inputBundle, null, 2\)\}\\n`, "utf8"\);/);
  assert.match(handoff, /bootstrapWithoutPaths: Partial<typeof inputBundle> = \{ \.\.\.inputBundle \}/);
  assert.match(handoff, /delete bootstrapWithoutPaths\.authoritativeArtifactPaths/);
  assert.match(handoff, /replaceValuesDuplicatingAttachedBodies\(\s*bootstrapWithoutPaths,\s*parseWorkflowArtifactMarkers\(authoritativeArtifactPack\)/);
  assert.match(handoff, /JSON\.stringify\(bootstrapPromptCopy, null, 2\)/);
  assert.doesNotMatch(handoff, /JSON\.stringify\(inputBundle, null, 2\),\n\s*"",/);
  assert.match(handoff, /\.\.\.\(repairEvidenceInventory\s*\?\s*\[\s*"",\s*"Prior Program Execution artifacts registered for API-selected exact reads during repair:",\s*repairEvidenceInventory\.artifactPack\.text,\s*\]\s*:\s*\[\]\)/);
  assert.doesNotMatch(handoff, /\[no Program Planning repair execution inventory is active\]/);
  assert.match(handoff, /A bootstrap value shown as \{ \$duplicateOf, sha256 \} is byte-identical to the registered artifact with that id/);
  assert.match(handoff, /authoritativeArtifactPaths: Object\.fromEntries\(/, "the persisted bootstrap still carries the path map");
});

// ---------------------------------------------------------------------------------------
// (5) Program Data Preparation bootstrap: coverage items without text in the prompt copy
// ---------------------------------------------------------------------------------------

test("the plan coverage index prompt copy drops item text and keeps every binding field; the validator input keeps the text", () => {
  const index: ProgramPlanCoverageIndex = {
    schemaVersion: "autophysicist-program-plan-coverage-index-v1",
    programPlanId: "plan-1",
    items: [
      { itemId: "pdp-1", category: "plan_field", sourcePointer: "/title", text: "title text" },
      { itemId: "pdp-2", category: "program_step", sourcePointer: "/programSteps/0", text: "{\"id\":\"s1\"}" },
    ],
  };
  const copy = buildProgramPlanCoverageIndexPromptCopy(index);
  assert.deepEqual(copy.items, [
    { itemId: "pdp-1", category: "plan_field", sourcePointer: "/title" },
    { itemId: "pdp-2", category: "program_step", sourcePointer: "/programSteps/0" },
  ]);
  assert.equal(copy.programPlanId, "plan-1");
  assert.equal(copy.itemTextTransport, PROGRAM_PLAN_COVERAGE_ITEM_TEXT_TRANSPORT_NOTE);
  assert.equal(index.items[0].text, "title text", "the index itself is untouched");
  const preparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  assert.match(preparation, /\{ \.\.\.inputBundle, planCoverageIndex: buildProgramPlanCoverageIndexPromptCopy\(planCoverageIndex\) \}/);
  assert.match(preparation, /await fs\.writeFile\(inputJsonPath, `\$\{JSON\.stringify\(inputBundle, null, 2\)\}\\n`, "utf8"\);/);
  assert.equal((preparation.match(/planCoverageItems: planCoverageIndex\.items/g) ?? []).length, 2, "the validator id and the validator both bind the complete items");
  const prompt = functionText("buildApiAuthoredProgramDataPreparationPrompt");
  assert.match(prompt, /bootstrap: ProgramDataPreparationBootstrapPromptCopy/);
  assert.match(prompt, /bootstrap\.planCoverageIndex items carry itemId, category, and sourcePointer only; each item's text is the exact value at that RFC 6901 sourcePointer inside the attached Programming Plan JSON/);
});

// ---------------------------------------------------------------------------------------
// (7) Journal-Fit Review: audit reuse (no second PDF parse) and page-text projection
// ---------------------------------------------------------------------------------------

async function writeManuscriptFixture(workspacePath: string): Promise<{ texPath: string; jsonPath: string; pdfPath: string }> {
  const manuscriptDirectory = path.join(workspacePath, "manuscript-draft");
  await fsp.mkdir(manuscriptDirectory, { recursive: true });
  const texPath = path.join(manuscriptDirectory, "manuscript.tex");
  const jsonPath = path.join(manuscriptDirectory, "manuscript.json");
  const pdfPath = path.join(manuscriptDirectory, "manuscript.pdf");
  await fsp.writeFile(texPath, "\\documentclass{article}\n\\begin{document}\nBody \\cite{key_a}.\n\\end{document}\n", "utf8");
  await fsp.writeFile(jsonPath, `${JSON.stringify({ status: "drafted", paper: { title: "Fixture" } }, null, 2)}\n`, "utf8");
  await fsp.writeFile(pdfPath, Buffer.from("%PDF-1.4 fixture bytes"));
  await fsp.writeFile(path.join(manuscriptDirectory, "manuscript.bbl"), "\\bibitem{key_a}\nEntry A\n", "utf8");
  return { texPath, jsonPath, pdfPath };
}

test("a second evidence bundle with byte-identical inputs reuses the earlier audit's PDF inspection and omits page text from the call copy only", async (t) => {
  const workspacePath = await fsp.mkdtemp(path.join(os.tmpdir(), "autophysicist-audit-reuse-"));
  t.after(() => fsp.rm(workspacePath, { recursive: true, force: true }));
  const fixture = await writeManuscriptFixture(workspacePath);
  let inspections = 0;
  const inspector = async (): Promise<ManuscriptPdfInspection> => {
    inspections += 1;
    return {
      parseStatus: "parsed_without_complete_previews",
      pageCount: 2,
      pages: [
        { page: 1, extractedTextCharacters: 20, extractedWordCount: 4, compiledReadingOrderText: "page one reading order", textDensityRelativeToMostPopulatedPage: 1 },
        { page: 2, extractedTextCharacters: 10, extractedWordCount: 2, compiledReadingOrderText: "page two", textDensityRelativeToMostPopulatedPage: 0.5 },
      ],
    };
  };
  const common = {
    workspacePath,
    manuscriptTexPath: fixture.texPath,
    manuscriptJsonPath: fixture.jsonPath,
    manuscriptPdfPath: fixture.pdfPath,
    pdfInspector: inspector,
  };
  const review = await buildManuscriptReviewEvidenceBundle({
    ...common,
    outputDirectory: path.join(workspacePath, "manuscript-review", "input"),
  });
  assert.equal(inspections, 1);
  assert.deepEqual(review.citationKeysUsedByManuscript, ["key_a"]);
  assert.deepEqual(review.compiledBblCitationKeys, ["key_a"]);
  assert.match(review.compileAuditJson, /"compiledReadingOrderText": "page one reading order"/, "Manuscript Review keeps the page text");
  assert.equal(review.reusedCompileAuditPath, undefined);
  const reviewAudit = JSON.parse(review.compileAuditJson) as { inputIdentity: Record<string, string> };
  assert.equal(reviewAudit.inputIdentity.schemaVersion, "autophysicist-manuscript-review-audit-input-identity-v1");

  const journalFit = await buildManuscriptReviewEvidenceBundle({
    ...common,
    outputDirectory: path.join(workspacePath, "journal-fit-review", "input"),
    reuseAuditFrom: { compileAuditPath: review.compileAuditPath },
    promptProjection: { omitPageText: true },
  });
  assert.equal(inspections, 1, "the identical inputs reuse the earlier inspection: no second PDF parse");
  assert.equal(journalFit.reusedCompileAuditPath, "manuscript-review/input/manuscript-compile-render-audit.json");
  assert.doesNotMatch(journalFit.compileAuditJson, /"compiledReadingOrderText":/, "the call copy omits the page text");
  assert.match(journalFit.compileAuditJson, /"pageTextTransport"/);
  assert.match(journalFit.compileAuditJson, /"extractedTextCharacters": 20/);
  assert.match(journalFit.compileAuditJson, /"reusedFromAuditPath": "manuscript-review\/input\/manuscript-compile-render-audit.json"/);
  const diskAudit = await fsp.readFile(journalFit.compileAuditPath, "utf8");
  assert.match(diskAudit, /"compiledReadingOrderText": "page one reading order"/, "the disk audit keeps the page text");
  assert.doesNotMatch(diskAudit, /pageTextTransport/);

  // AP_MANUSCRIPT_AUDIT_PAGE_TEXT=1 restores the text in the call copy.
  process.env.AP_MANUSCRIPT_AUDIT_PAGE_TEXT = "1";
  try {
    const forced = await buildManuscriptReviewEvidenceBundle({
      ...common,
      outputDirectory: path.join(workspacePath, "journal-fit-review-forced", "input"),
      reuseAuditFrom: { compileAuditPath: review.compileAuditPath },
      promptProjection: { omitPageText: true },
    });
    assert.match(forced.compileAuditJson, /"compiledReadingOrderText": "page one reading order"/);
    assert.equal(inspections, 1);
  } finally {
    delete process.env.AP_MANUSCRIPT_AUDIT_PAGE_TEXT;
  }

  // A changed manuscript changes the identity: the PDF is inspected again.
  await fsp.writeFile(fixture.texPath, "\\documentclass{article}\n\\begin{document}\nChanged \\cite{key_a}.\n\\end{document}\n", "utf8");
  const changed = await buildManuscriptReviewEvidenceBundle({
    ...common,
    outputDirectory: path.join(workspacePath, "journal-fit-review-changed", "input"),
    reuseAuditFrom: { compileAuditPath: review.compileAuditPath },
    promptProjection: { omitPageText: true },
  });
  assert.equal(inspections, 2);
  assert.equal(changed.reusedCompileAuditPath, undefined);
});

test("Journal-Fit Review reuses the Manuscript Review audit and omits page text; Manuscript Review keeps it", () => {
  const journalFit = methodText("generateApiJournalFitReviewPayload");
  assert.match(journalFit, /reuseAuditFrom: \{\s*compileAuditPath: path\.join\(\s*workspacePath,\s*"autophysicist-output",\s*session\.id,\s*"manuscript-review",\s*"input",\s*"manuscript-compile-render-audit\.json",\s*\),\s*\}/);
  assert.match(journalFit, /promptProjection: \{ omitPageText: true \}/);
  assert.match(journalFit, /Its per-page reading-order text is not repeated in this call/);
  const review = methodText("generateApiManuscriptReviewPayload");
  assert.doesNotMatch(review, /promptProjection/);
  assert.doesNotMatch(review, /reuseAuditFrom/);
});

// ---------------------------------------------------------------------------------------
// (8) Data Intake Validation: no path echo; discovery excerpts only when non-empty
// ---------------------------------------------------------------------------------------

test("an excerpt bundle counts as present only with at least one non-empty excerpt text", () => {
  assert.equal(jsonExcerptBundleHasNonEmptyExcerpt(JSON.stringify({ excerpts: [] })), false);
  assert.equal(jsonExcerptBundleHasNonEmptyExcerpt(JSON.stringify({ excerpts: [{ status: "unavailable", excerpt: "   " }] })), false);
  assert.equal(jsonExcerptBundleHasNonEmptyExcerpt(JSON.stringify({ excerpts: [{ status: "metadata_only", excerpt: "abstract text" }] })), true);
  assert.equal(jsonExcerptBundleHasNonEmptyExcerpt(""), false);
  assert.equal(jsonExcerptBundleHasNonEmptyExcerpt("not json"), false);
  const intake = methodText("generateApiDataIntakeValidationArtifact");
  assert.doesNotMatch(intake, /Mechanical upload\/acquisition manifests/);
  assert.doesNotMatch(intake, /resolvedDataPaths\.map\(\(filePath\) => formatWorkflowArtifactPathForReport\(filePath\)\)/);
  assert.match(intake, /jsonExcerptBundleHasNonEmptyExcerpt\(\s*await fs\.readFile\(publicScholarlyEvidencePath, "utf8"\)\.catch\(\(\) => ""\),\s*\)/);
  assert.match(intake, /dataCsvPaths: resolvedDataPaths\.filter/, "the CSV path list the stage returns is unchanged");
});

// ---------------------------------------------------------------------------------------
// (9) Derivation Execution repair rerun: the attached review is not repeated as a note
// ---------------------------------------------------------------------------------------

test("a feedback note byte-equal to an attached-record note renders as the pointer line; every other note renders verbatim", () => {
  const rendered = renderFeedbackNotesWithAttachedRecordPointer({
    notes: ["Keep this note.", "Derivation Review returned needs_revision after 0/1 rounds.  Review summary: s"],
    attachedRecordNotes: ["Derivation Review returned needs_revision after 0/1 rounds. Review summary: s"],
    pointerLine: "[pointer]",
    emptyText: "No user feedback yet.",
  });
  assert.equal(rendered.text, "1. Keep this note.\n2. [pointer]");
  assert.deepEqual(rendered.pointerPositions, [2]);
  const untouched = renderFeedbackNotesWithAttachedRecordPointer({
    notes: ["Keep this note."],
    attachedRecordNotes: [],
    pointerLine: "[pointer]",
    emptyText: "No user feedback yet.",
  });
  assert.equal(untouched.text, "1. Keep this note.");
  assert.equal(
    renderFeedbackNotesWithAttachedRecordPointer({ notes: [], attachedRecordNotes: ["x"], pointerLine: "[p]", emptyText: "No user feedback yet." }).text,
    "No user feedback yet.",
  );
  const prompt = functionText("buildDerivationGenerationPrompt");
  assert.match(prompt, /attachedReviewRepairNotes: readonly string\[\] = \[\]/);
  assert.match(prompt, /renderFeedbackNotesWithAttachedRecordPointer\(\{\s*notes: userFeedbackNotes,\s*attachedRecordNotes: attachedReviewRepairNotes,\s*pointerLine: DERIVATION_REVIEW_REPAIR_FEEDBACK_POINTER_LINE/);
  const board = methodText("generateDerivationBoard");
  assert.match(board, /buildDerivationReviewRepairFeedbackNote\(previousReviewRecord\)/);
  assert.match(board, /buildDerivationReviewRepairFeedbackNote\(previousReviewRecord, rounds\)/);
  assert.match(board, /expectedSourceLedgerEntryIds,\s*attachedReviewRepairNotes,\s*\)/);
  const fingerprintIndex = board.indexOf("const inputFingerprint = this.buildDerivationCheckpointFingerprint(");
  const notesIndex = board.indexOf("const attachedReviewRepairNotes");
  assert.ok(notesIndex >= 0 && fingerprintIndex > notesIndex);
  assert.match(board.slice(fingerprintIndex, fingerprintIndex + 400), /genuineFeedbackNotes,\s*\);/, "the checkpoint fingerprint is built from the stored notes, not the rendering");
});

test("inherited v3 compatibility: the charter records the same-call duplicate removals", () => {
  assert.match(charterText, /apiAuthoredReviewFieldsNotInRecord/);
  assert.match(charterText, /\$duplicateOf/);
  assert.match(charterText, /AP_MANUSCRIPT_AUDIT_PAGE_TEXT/);
});
