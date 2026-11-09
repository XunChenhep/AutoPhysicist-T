import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  buildTheoryDerivationAddendumPrompt,
  formatWorkflowArtifactPathForReport,
  parseWorkflowArtifactJsonPhase,
  validateTheoryDerivationAddendumArtifactJson,
} from "../src/services/orchestrator.js";
import {
  API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY,
  diffProjectionPaths,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  buildTheoryDerivationAddendumInputProjection,
  describeTheoryAddendumDerivationOmission,
  isRegisteredTheoryAddendumDerivationOmission,
  isRegisteredTheoryAddendumReviewOmission,
  projectTheoryAddendumDerivationInput,
  projectTheoryAddendumReviewInput,
  THEORY_ADDENDUM_CLOSURE_INDEX_KEYS,
  THEORY_ADDENDUM_CLOSURE_OMITTED_ENTRY_KEYS,
  THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS,
  THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS,
  THEORY_DERIVATION_ADDENDUM_CHECKPOINT_FINGERPRINT_ID,
  THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION,
} from "../src/services/workflow/theoryAddendumInput.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const promptCatalogText = fs.readFileSync(path.join(repoRoot, "docs/autophysicist_workflow_prompts.txt"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function functionNode(name: string): ts.FunctionDeclaration {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.getText(sourceFile) === name) {
      return statement;
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

function functionText(name: string): string {
  return functionNode(name).getText(sourceFile);
}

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

// ---------------------------------------------------------------------------------------
// Fixtures (generic records shaped like the accepted artifacts; no domain vocabulary)
// ---------------------------------------------------------------------------------------

function derivationFixture(): Record<string, unknown> {
  return {
    stage: "derivation_execution",
    serializationStatus: "complete",
    title: "Finalized derivation",
    summary: "One-sentence summary of the derivation.",
    derivation: "Step 1: starting from the locked premise, substituting the trial form yields the central relation.",
    equations: ["y = a x -- adopted from source block 2", "z = y + 1"],
    symbolTable: ["\\alpha: dimensionless parameter"],
    dataRequirements: ["Input handoff I-1: accepted inputs from Data Intake Validation."],
    computationTargets: ["Calculation obligation C-1: evaluate the central relation on the validated grid."],
    checks: ["Validation gate V-1: tests the central relation against the source limit."],
    revisionNote: "",
    equationConventionLock: [{ symbol: "\\alpha", convention: "dimensionless", sourceLocator: "source section 2" }],
    algebraAudit: [{ step: "substitution of the trial form", result: "verified" }],
    coverageManifest: [
      { planStepId: "derivation-step-001", status: "covered", evidence: ["Step 1"], unresolvedReason: "" },
    ],
    sourceDependencyClosure: [
      {
        sourceEntryId: "EQ-1",
        dependencyRole: "load_bearing",
        reason: "defines the premise every later step consumes",
        sourceLocator: "source section 2, block 1",
        downstreamUses: ["Step 1"],
      },
      {
        sourceEntryId: "EQ-2",
        dependencyRole: "supporting",
        reason: "origin of the closed form adopted in Step 1",
        sourceLocator: "source section 3, block 4",
        downstreamUses: ["provenance of Step 1"],
        apiNote: "an extra per-entry key the API added",
      },
      {
        sourceEntryId: "PAR-1",
        dependencyRole: "not_applicable",
        reason: "not consumed by the selected plan",
        sourceLocator: "",
        downstreamUses: [],
      },
      {
        sourceEntryId: "ST-1",
        dependencyRole: "unresolved",
        reason: "the source states it without a locator the plan can bind",
        sourceLocator: "source appendix",
        downstreamUses: [],
      },
      "free-text closure entry kept as written",
    ],
    sourceRegressionManifest: [
      {
        targetId: "REG-1",
        quantityOrBehavior: "central value at the reported optimum",
        sourceLocator: "source results table",
        referenceType: "numeric",
        referenceValueOrBehavior: "1.0 as printed",
        acceptanceCriterion: "reproduced to the stated precision",
        status: "required",
      },
    ],
    continuationItems: [],
    apiExtraField: { kept: true },
  };
}

function reviewFixture(options: { divergentCopy?: boolean } = {}): Record<string, unknown> {
  const apiFields: Record<string, unknown> = {
    status: "passed_with_minor_conditions",
    artifactReadiness: "ready_for_calculation",
    projectPublicationReadiness: "pending_computation",
    journalLevelStatus: "minor_revision",
    summary: "The derivation is consistent and source-grounded.",
    checks: [{ id: "ADR1", label: "source equations", status: "pass", evidence: "every adopted relation is bound to a locator" }],
    journalLevelIssues: ["one presentation issue"],
    requiredJournalActions: ["state the convention in the manuscript"],
    journalLevelChecks: ["dimensional consistency"],
    recommendation: "Proceed to Calculation-Need Check.",
    repairRoute: "none",
    blockingFailure: false,
    centralClaimDerivationGap: "none",
    loadBearingStepAudit: [{ step: "central relation", status: "derived_here", loadBearing: true }],
  };
  const embedded = options.divergentCopy
    ? { ...apiFields, reviewerNotes: "a field the API wrote only inside its JSON copy" }
    : apiFields;
  return {
    id: "api-derivation-review-abcd1234",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "idea one",
    selectedPlanId: "plan-1",
    selectedPlanTitle: "plan one",
    derivationId: "derivation-1",
    derivationTitle: "Finalized derivation",
    reviewerModelId: "model-1",
    reviewerLabel: "API-authored derivation reviewer",
    status: apiFields.status,
    summary: apiFields.summary,
    checks: apiFields.checks,
    failedChecks: [],
    journalLevelStatus: apiFields.journalLevelStatus,
    journalLevelIssues: apiFields.journalLevelIssues,
    requiredJournalActions: apiFields.requiredJournalActions,
    journalLevelChecks: apiFields.journalLevelChecks,
    repairAttempt: 0,
    maxRepairAttempts: 1,
    forcedProceedAfterMaxRepairs: false,
    allowedToProceed: true,
    artifactReadiness: apiFields.artifactReadiness,
    projectPublicationReadiness: apiFields.projectPublicationReadiness,
    centralClaimDerivationGap: apiFields.centralClaimDerivationGap,
    loadBearingStepAudit: apiFields.loadBearingStepAudit,
    blockingFailure: apiFields.blockingFailure,
    dataIntakeStatus: "validated",
    recommendation: apiFields.recommendation,
    repairRoute: apiFields.repairRoute,
    validationMode: "api_stepwise_derivation_review",
    localTemplateUsed: false,
    reviewedArtifacts: [{ label: "Derivation Plan", path: "plan.pdf" }],
    reviewText: JSON.stringify(embedded, null, 2),
    authorshipBoundary: "API-authored derivation review supplied by the selected model; the local application only normalized, stored, and rendered it.",
  };
}

function reviewContractKeys(): string[] {
  const line = orchestratorText.match(/"Required JSON keys: ([^"]+)\.",/)?.[1];
  assert.ok(line, "the Derivation Review prompt states its required JSON keys");
  return line.split(",").map((key) => key.trim()).filter(Boolean);
}

interface ArchivedAddendumCall {
  userMessage: string;
  citationAnchor: string;
  derivation: Record<string, unknown>;
  review: Record<string, unknown>;
  derivationPrettyText: string;
  reviewPrettyText: string;
  derivationSha256: string;
  reviewSha256: string;
}

const DERIVATION_LABEL = "Accepted finalized Derivation Execution artifactJson (sole scientific content authority):\n";
const REVIEW_LABEL = "Passed Derivation Review artifactJson (acceptance, limitations, and presentation constraints):\n";
const CITATION_LABEL = "Primary-source citation anchor (citation metadata only; not an additional scientific authority):\n";

function readArchivedAddendumCall(t: TestContext, id: string): ArchivedAddendumCall | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    request?: { messages?: Array<{ role?: string; content: string }> };
  };
  const userMessage = request.request?.messages?.[0]?.content ?? "";
  const citationStart = userMessage.indexOf(CITATION_LABEL);
  const derivationStart = userMessage.indexOf(`\n\n${DERIVATION_LABEL}`);
  const reviewStart = userMessage.indexOf(`\n\n${REVIEW_LABEL}`);
  const shaStart = userMessage.indexOf("\n\nAccepted artifactJson SHA-256: ");
  assert.ok(citationStart > 0 && derivationStart > citationStart && reviewStart > derivationStart && shaStart > reviewStart);
  const citationAnchor = userMessage.slice(citationStart + CITATION_LABEL.length, derivationStart);
  const derivationPrettyText = userMessage.slice(derivationStart + 2 + DERIVATION_LABEL.length, reviewStart);
  const reviewPrettyText = userMessage.slice(reviewStart + 2 + REVIEW_LABEL.length, shaStart);
  const derivationSha256 = userMessage.match(/^Accepted artifactJson SHA-256: ([a-f0-9]{64})$/m)?.[1] ?? "";
  const reviewSha256 = userMessage.match(/^Derivation Review SHA-256: ([a-f0-9]{64})$/m)?.[1] ?? "";
  return {
    userMessage,
    citationAnchor,
    derivation: JSON.parse(derivationPrettyText) as Record<string, unknown>,
    review: JSON.parse(reviewPrettyText) as Record<string, unknown>,
    derivationPrettyText,
    reviewPrettyText,
    derivationSha256,
    reviewSha256,
  };
}

function assertClosureIndexComplete(original: Record<string, unknown>, projectedBody: Record<string, unknown>): void {
  const originalClosure = original.sourceDependencyClosure as unknown[];
  const projectedClosure = projectedBody.sourceDependencyClosure as unknown[];
  assert.ok(Array.isArray(originalClosure) && Array.isArray(projectedClosure));
  assert.equal(projectedClosure.length, originalClosure.length, "every closure entry of every role is kept");
  originalClosure.forEach((entry, index) => {
    const projected = projectedClosure[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      assert.deepEqual(projected, entry, `non-record closure entry ${index} passes through`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const projectedRecord = projected as Record<string, unknown>;
    for (const key of THEORY_ADDENDUM_CLOSURE_INDEX_KEYS) {
      if (Object.prototype.hasOwnProperty.call(record, key)) {
        assert.deepEqual(projectedRecord[key], record[key], `closure entry ${index} keeps ${key}`);
      }
    }
    assert.deepEqual(
      Object.keys(projectedRecord),
      THEORY_ADDENDUM_CLOSURE_INDEX_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(record, key)),
      `closure entry ${index} carries only the index fields`,
    );
  });
}

function assertDerivationOmissionsRegistered(original: Record<string, unknown>, projectedBody: Record<string, unknown>, label: string): void {
  const diff = diffProjectionPaths(original, projectedBody);
  assert.deepEqual(diff.changedPaths, [], `${label}: no kept value was rewritten`);
  for (const omittedPath of diff.omittedPaths) {
    assert.ok(isRegisteredTheoryAddendumDerivationOmission(omittedPath), `${label}: omitted ${omittedPath} is registered`);
    assert.ok(describeTheoryAddendumDerivationOmission(omittedPath), `${label}: omitted ${omittedPath} has a reason`);
  }
  assert.ok(diff.omittedPaths.length > 0, `${label}: the projection omits something`);
}

function assertReviewOmissionsRegistered(original: Record<string, unknown>, projectedBody: Record<string, unknown>, label: string): void {
  const diff = diffProjectionPaths(original, projectedBody);
  assert.deepEqual(diff.changedPaths, [], `${label}: no kept value was rewritten`);
  for (const omittedPath of diff.omittedPaths) {
    assert.ok(isRegisteredTheoryAddendumReviewOmission(omittedPath), `${label}: omitted ${omittedPath} is registered`);
  }
  for (const key of Object.keys(original)) {
    if (key === "reviewText" || THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes(key)) continue;
    assert.ok(Object.prototype.hasOwnProperty.call(projectedBody, key), `${label}: API-side key ${key} is kept`);
    assert.deepEqual(projectedBody[key], original[key], `${label}: ${key} is verbatim`);
  }
}

// ---------------------------------------------------------------------------------------
// Derivation Execution projection
// ---------------------------------------------------------------------------------------

test("Derivation Execution projection: registered handoff/transport keys omitted, closure reduced to the locator index for every role, everything else verbatim", () => {
  const original = derivationFixture();
  const projection = projectTheoryAddendumDerivationInput(original);
  assert.deepEqual(
    [...projection.omittedKeys].sort(),
    Object.keys(THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS).sort(),
  );
  assert.deepEqual(
    Object.keys(projection.body),
    Object.keys(original).filter((key) => !projection.omittedKeys.includes(key)),
    "kept keys stay in their original order",
  );
  // The plan's kept authorities travel verbatim: the regression manifest, the coverage
  // manifest, the convention lock, the algebra audit, and any extra API-authored key.
  for (const key of ["sourceRegressionManifest", "coverageManifest", "equationConventionLock", "algebraAudit", "equations", "symbolTable", "derivation", "apiExtraField", "revisionNote"]) {
    assert.deepEqual(projection.body[key], original[key], `${key} is verbatim`);
  }
  assertClosureIndexComplete(original, projection.body);
  assert.equal(projection.closureEntryCount, 5);
  const roles = (projection.body.sourceDependencyClosure as Array<Record<string, unknown> | string>)
    .filter((entry): entry is Record<string, unknown> => typeof entry === "object")
    .map((entry) => entry.dependencyRole);
  assert.deepEqual(roles, ["load_bearing", "supporting", "not_applicable", "unresolved"], "no role is filtered");
  assert.deepEqual(projection.closureOmittedEntryKeys, ["apiNote", "downstreamUses", "reason"]);
  assertDerivationOmissionsRegistered(original, projection.body, "fixture derivation");
  for (const key of Object.keys(THEORY_ADDENDUM_CLOSURE_OMITTED_ENTRY_KEYS)) {
    assert.equal(describeTheoryAddendumDerivationOmission(`sourceDependencyClosure[].${key}`), THEORY_ADDENDUM_CLOSURE_OMITTED_ENTRY_KEYS[key]);
  }
  assert.ok(describeTheoryAddendumDerivationOmission("sourceDependencyClosure[].apiNote"));
  assert.equal(describeTheoryAddendumDerivationOmission("sourceDependencyClosure[].sourceLocator"), undefined, "an index field is never an omission");
  assert.equal(isRegisteredTheoryAddendumDerivationOmission("coverageManifest"), false, "coverageManifest is not an omission");
  assert.equal(isRegisteredTheoryAddendumDerivationOmission("sourceRegressionManifest"), false, "sourceRegressionManifest is not an omission");
  assert.equal(isRegisteredTheoryAddendumDerivationOmission("derivation"), false);
  // The registry is exactly the measure's list.
  assert.deepEqual(Object.keys(THEORY_ADDENDUM_DERIVATION_OMITTED_KEYS).sort(), [
    "checks",
    "computationTargets",
    "continuationItems",
    "dataRequirements",
    "serializationStatus",
    "stage",
  ]);
  assert.deepEqual([...THEORY_ADDENDUM_CLOSURE_INDEX_KEYS], ["sourceEntryId", "dependencyRole", "sourceLocator"]);
  // A closure that is not an array passes through unchanged; a legacy record without one has no index.
  const objectClosure = { ...derivationFixture(), sourceDependencyClosure: { note: "not a list" } };
  assert.deepEqual(projectTheoryAddendumDerivationInput(objectClosure).body.sourceDependencyClosure, { note: "not a list" });
  const { sourceDependencyClosure: _dropped, ...withoutClosure } = derivationFixture();
  void _dropped;
  assert.equal(projectTheoryAddendumDerivationInput(withoutClosure).closureEntryCount, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(projectTheoryAddendumDerivationInput(withoutClosure).body, "sourceDependencyClosure"), false);
});

// ---------------------------------------------------------------------------------------
// Derivation Review handoff
// ---------------------------------------------------------------------------------------

test("Derivation Review handoff: reviewText split per key with carried entries, frozen engine metadata omitted, no API-authored field dropped", () => {
  const original = reviewFixture({ divergentCopy: true });
  const projection = projectTheoryAddendumReviewInput(original);
  assert.deepEqual([...projection.omittedEngineMetadataKeys].sort(), [...THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS].sort(), "every frozen key was present on the engine-shaped record and omitted");
  assert.deepEqual(projection.omittedKeys, ["reviewText", ...projection.omittedEngineMetadataKeys]);
  for (const key of THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS) {
    assert.equal(Object.prototype.hasOwnProperty.call(projection.body, key), false, `${key} omitted`);
  }
  assert.equal(projection.body.reviewText, undefined);
  assert.deepEqual(projection.body[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], {
    reviewerNotes: "a field the API wrote only inside its JSON copy",
  });
  assert.deepEqual(projection.carriedKeys, ["reviewerNotes"]);
  assert.equal(projection.removedExactEmbeddedCopies[0]?.field, "reviewText");
  assertReviewOmissionsRegistered(original, projection.body, "fixture review");
  // Engine-derived but non-frozen bookkeeping that the reviewer may read stays (failedChecks).
  assert.deepEqual(projection.body.failedChecks, []);
  // Every key the Derivation Review contract requires of the API is kept verbatim.
  for (const key of reviewContractKeys()) {
    assert.deepEqual(projection.body[key], original[key], `contract key ${key} kept verbatim`);
  }
  // An exact embedded copy carries nothing; a prose reviewText stays as written.
  const exact = projectTheoryAddendumReviewInput(reviewFixture());
  assert.equal(exact.body[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], undefined);
  assert.deepEqual(exact.carriedKeys, []);
  const prose = projectTheoryAddendumReviewInput({ ...reviewFixture(), reviewText: "prose review text" });
  assert.equal(prose.body.reviewText, "prose review text");
  assert.deepEqual(prose.omittedKeys, prose.omittedEngineMetadataKeys);
  // An API-only record (no engine metadata) projects to itself.
  const apiOnly = Object.fromEntries(
    Object.entries(reviewFixture()).filter(([key]) => key !== "reviewText" && !THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes(key)),
  );
  assert.deepEqual(projectTheoryAddendumReviewInput(apiOnly).body, apiOnly);
  assert.deepEqual(projectTheoryAddendumReviewInput(apiOnly).omittedKeys, []);
});

test("the frozen engine-metadata list names only keys the engine assigns in buildApiAuthoredDerivationReviewArtifact and none of the API's required review keys", () => {
  const builder = functionNode("buildApiAuthoredDerivationReviewArtifact");
  let returned: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      returned = node.expression;
    }
    ts.forEachChild(node, visit);
  };
  visit(builder);
  assert.ok(returned, "the builder returns an object literal");
  const assigned = new Map<string, string>();
  for (const property of returned.properties) {
    if (ts.isPropertyAssignment(property)) {
      assigned.set(property.name.getText(sourceFile), property.initializer.getText(sourceFile));
    } else if (ts.isShorthandPropertyAssignment(property)) {
      assigned.set(property.name.getText(sourceFile), property.name.getText(sourceFile));
    }
  }
  const apiPayloadReferences = /\b(?:parsed|sourceRecord|readApiText|journalGate|rawChecks|content)\b/;
  for (const key of THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS) {
    const initializer = assigned.get(key);
    assert.ok(initializer !== undefined, `${key} is assigned by the engine builder`);
    assert.doesNotMatch(initializer, apiPayloadReferences, `${key} is not read from the API payload (initializer: ${initializer})`);
  }
  // reviewText is the API's own text; it is split, never listed as engine metadata.
  assert.equal(THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes("reviewText"), false);
  const contractKeys = reviewContractKeys();
  assert.ok(contractKeys.length >= 14);
  for (const key of contractKeys) {
    assert.ok(assigned.has(key), `${key} reaches the stored record`);
    assert.equal(THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS.includes(key), false, `${key} is API-authored and never frozen`);
  }
  // The frozen list is exactly the measure's list.
  assert.deepEqual([...THEORY_ADDENDUM_REVIEW_ENGINE_METADATA_KEYS], [
    "id",
    "createdAt",
    "selectedIdeaId",
    "selectedIdeaTitle",
    "selectedPlanId",
    "selectedPlanTitle",
    "derivationId",
    "derivationTitle",
    "reviewerModelId",
    "reviewerLabel",
    "validationMode",
    "localTemplateUsed",
    "reviewedArtifacts",
    "authorshipBoundary",
    "repairAttempt",
    "maxRepairAttempts",
    "forcedProceedAfterMaxRepairs",
    "allowedToProceed",
    "dataIntakeStatus",
  ]);
});

// ---------------------------------------------------------------------------------------
// The combined input projection and the checkpoint fingerprint
// ---------------------------------------------------------------------------------------

test("the combined projection carries transport headers, compact bodies, and fingerprint inputs that ignore the review timestamp and embedded copy", () => {
  const projection = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: derivationFixture(),
    derivationArtifactPath: "autophysicist-output\\s1\\derivation\\top-derivation.json",
    derivationReview: reviewFixture({ divergentCopy: true }),
    derivationReviewPath: "autophysicist-output/s1/derivation-review/derivation-review.json",
  });
  const derivationHeader = JSON.parse(projection.derivationText) as Record<string, unknown>;
  assert.equal(derivationHeader.schemaVersion, THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION);
  assert.equal(derivationHeader.sourceArtifactPath, "autophysicist-output/s1/derivation/top-derivation.json");
  assert.equal(derivationHeader.sourceArtifactSha256, projection.derivationSourceSha256);
  assert.match(String(derivationHeader.projectionAuthority), /locator index/);
  assert.deepEqual(derivationHeader.omittedTopLevelKeys, projection.derivation.omittedKeys);
  const closureTransport = derivationHeader.sourceDependencyClosureTransport as Record<string, unknown>;
  assert.equal(closureTransport.entryCount, 5);
  assert.match(String(closureTransport.rule), /sourceEntryId, dependencyRole, and sourceLocator/);
  assert.deepEqual(closureTransport.omittedEntryKeys, ["apiNote", "downstreamUses", "reason"]);
  assert.deepEqual(derivationHeader.sourceRegressionManifest, derivationFixture().sourceRegressionManifest);
  assert.equal(derivationHeader.dataRequirements, undefined);
  assert.equal(projection.derivationText.includes("\n"), false, "compact JSON");

  const reviewHeader = JSON.parse(projection.reviewText) as Record<string, unknown>;
  assert.equal(reviewHeader.schemaVersion, THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION);
  assert.equal(reviewHeader.sourceArtifactPath, "autophysicist-output/s1/derivation-review/derivation-review.json");
  assert.equal(reviewHeader.sourceArtifactSha256, projection.reviewSourceSha256);
  assert.deepEqual(reviewHeader.omittedTopLevelKeys, ["reviewText", ...projection.review.omittedEngineMetadataKeys]);
  assert.deepEqual(reviewHeader.removedExactEmbeddedCopies, [
    {
      field: "reviewText",
      characterCount: String(reviewFixture({ divergentCopy: true }).reviewText).length,
      sha256: projection.review.removedExactEmbeddedCopies[0]?.sha256,
      carriedKeys: ["reviewerNotes"],
    },
  ]);
  assert.equal(reviewHeader.createdAt, undefined);
  assert.equal(reviewHeader.reviewText, undefined);
  assert.equal(reviewHeader.status, "passed_with_minor_conditions");
  assert.deepEqual(reviewHeader[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY], { reviewerNotes: "a field the API wrote only inside its JSON copy" });
  assert.equal(projection.reviewText.includes("\n"), false, "compact JSON");

  // Source hashes are the SHA-256 of the pretty-printed complete records (the prior prompt's SHA lines).
  assert.equal(projection.derivationSourceChars, JSON.stringify(derivationFixture(), null, 2).length);
  assert.equal(projection.reviewSourceChars, JSON.stringify(reviewFixture({ divergentCopy: true }), null, 2).length);

  // Fingerprint inputs: the projected bodies only.
  assert.equal(projection.fingerprintInput.derivation, JSON.stringify(projection.derivation.body));
  assert.equal(projection.fingerprintInput.review, JSON.stringify(projection.review.body));
  const resaved = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: { ...derivationFixture(), dataRequirements: ["a different handoff list"], stage: "other" },
    derivationReview: {
      ...reviewFixture({ divergentCopy: true }),
      id: "api-derivation-review-ffffffff",
      createdAt: "2026-02-02T00:00:00.000Z",
      reviewerModelId: "model-2",
      reviewText: JSON.stringify({ ...JSON.parse(String(reviewFixture({ divergentCopy: true }).reviewText)) }),
    },
  });
  assert.equal(resaved.fingerprintInput.derivation, projection.fingerprintInput.derivation, "omitted derivation keys do not move the fingerprint");
  assert.equal(resaved.fingerprintInput.review, projection.fingerprintInput.review, "createdAt/id/reviewer/reviewText formatting do not move the fingerprint");
  assert.notEqual(resaved.reviewSourceSha256, projection.reviewSourceSha256, "the provenance hash still tracks the complete record");
  const scientificChange = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: { ...derivationFixture(), derivation: "a different derivation text" },
    derivationReview: { ...reviewFixture(), summary: "a different verdict summary" },
  });
  assert.notEqual(scientificChange.fingerprintInput.derivation, projection.fingerprintInput.derivation);
  assert.notEqual(scientificChange.fingerprintInput.review, projection.fingerprintInput.review);
  const closureChange = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: {
      ...derivationFixture(),
      sourceDependencyClosure: [{ sourceEntryId: "EQ-1", dependencyRole: "load_bearing", sourceLocator: "a moved locator" }],
    },
    derivationReview: reviewFixture(),
  });
  assert.notEqual(closureChange.fingerprintInput.derivation, projection.fingerprintInput.derivation, "a locator change moves the fingerprint");
});

test("inherited v3 compatibility: engine wiring: the Addendum call builds the projection, hashes it under theory-derivation-addendum-v4, and the prompt names the locator index", () => {
  assert.equal(THEORY_DERIVATION_ADDENDUM_CHECKPOINT_FINGERPRINT_ID, "theory-derivation-addendum-v4");
  const addendum = methodText("generateAndExportTheoryDerivationAddendum");
  assert.match(addendum, /buildTheoryDerivationAddendumInputProjection\(\{[\s\S]*?derivationArtifactJson: getApiAuthoredDerivationArtifactJson\(finalDerivation\)[\s\S]*?derivationReview,[\s\S]*?\}\)/);
  assert.match(
    addendum,
    /this\.buildDerivationCheckpointFingerprint\(\s*THEORY_DERIVATION_ADDENDUM_CHECKPOINT_FINGERPRINT_ID,\s*addendumInputProjection\.fingerprintInput\.derivation,\s*addendumInputProjection\.fingerprintInput\.review,\s*sourceCitationContext,\s*\)/,
  );
  assert.doesNotMatch(addendum, /theory-derivation-addendum-v3/);
  assert.doesNotMatch(orchestratorText, /"theory-derivation-addendum-v3"/);
  assert.match(addendum, /buildTheoryDerivationAddendumPrompt\(\s*sourceCitationContext,\s*addendumInputProjection,\s*\)/);
  assert.match(addendum, /inputFingerprintId: THEORY_DERIVATION_ADDENDUM_CHECKPOINT_FINGERPRINT_ID/);
  assert.match(addendum, /checkpoint\.inputFingerprint === addendumInputFingerprint/);
  const prompt = functionText("buildTheoryDerivationAddendumPrompt");
  assert.match(prompt, /inputProjection\.derivationText/);
  assert.match(prompt, /inputProjection\.reviewText/);
  assert.match(prompt, /sourceDependencyClosure is a locator index - \{sourceEntryId, dependencyRole, sourceLocator\} for every entry of every role in original order/);
  assert.match(prompt, /the complete record is the Derivation Execution JSON at the header's sourceArtifactPath/);
  assert.match(prompt, /engine-written record metadata listed in the header omitted/);
  assert.doesNotMatch(prompt, /JSON\.stringify\(derivationReview/);
  // The requirement that forbids the omitted handoff lists in the theory section is unchanged.
  assert.match(functionText("buildTheoryDerivationAddendumRequirements"), /Do not include Data Requirements, Computation Targets, Checks, CSV names, program modules, grids, or execution instructions\./);
  // Prompt catalog and charter follow the code.
  assert.match(promptCatalogText, /compact engine field-subset projection: the transport header lists the omitted handoff\/transport keys/);
  assert.match(charterText, /theory-derivation-addendum-v4/);
  assert.match(charterText, /workflow\/theoryAddendumInput\.ts/);
});

test("engine wiring: both header source paths are the workspace-relative artifact locators, for the absolute derivation path and the relative persisted review path alike", () => {
  const addendum = methodText("generateAndExportTheoryDerivationAddendum");
  assert.match(
    addendum,
    /derivationArtifactPath: finalDerivation\.jsonPath\s*\?\s*formatWorkflowArtifactPathForReport\(finalDerivation\.jsonPath\)\s*:\s*""/,
  );
  assert.match(
    addendum,
    /derivationReviewPath: workflow\.derivationReviewJsonPath\s*\?\s*formatWorkflowArtifactPathForReport\(workflow\.derivationReviewJsonPath\)\s*:\s*""/,
  );
  // sourceAuditRelativePath resolves its input against process.cwd() and falls back to that
  // absolute path, which misplaces the persisted workspace-relative derivationReviewJsonPath
  // under the server package; the Addendum header must never use it.
  assert.doesNotMatch(addendum, /sourceAuditRelativePath\(/);
  // The path expression on both persisted forms: storage keeps derivationReviewJsonPath as a
  // workspace-relative locator while the derivation's jsonPath is an absolute path.
  const reviewLocator = "autophysicist-output/s1/derivation-review/derivation-review.json";
  const derivationLocator = "autophysicist-output/s1/derivation/top-derivation.json";
  assert.equal(formatWorkflowArtifactPathForReport(reviewLocator), reviewLocator, "a relative locator is idempotent");
  assert.equal(formatWorkflowArtifactPathForReport(reviewLocator.replace(/\//g, "\\")), reviewLocator);
  assert.equal(
    formatWorkflowArtifactPathForReport(`D:\\projects\\workspace root\\${derivationLocator.replace(/\//g, "\\")}`),
    derivationLocator,
    "an absolute Windows path under the workspace becomes the locator",
  );
  assert.equal(formatWorkflowArtifactPathForReport(`/srv/workspace/${derivationLocator}`), derivationLocator);
  const projection = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: derivationFixture(),
    derivationArtifactPath: formatWorkflowArtifactPathForReport(`D:\\projects\\workspace root\\${derivationLocator.replace(/\//g, "\\")}`),
    derivationReview: reviewFixture(),
    derivationReviewPath: formatWorkflowArtifactPathForReport(reviewLocator),
  });
  assert.equal((JSON.parse(projection.derivationText) as Record<string, unknown>).sourceArtifactPath, derivationLocator);
  assert.equal((JSON.parse(projection.reviewText) as Record<string, unknown>).sourceArtifactPath, reviewLocator);
  for (const text of [projection.derivationText, projection.reviewText]) {
    const header = JSON.parse(text) as Record<string, unknown>;
    assert.doesNotMatch(String(header.sourceArtifactPath), /^(?:[A-Za-z]:|\/)/, "never an absolute path");
  }
});

test("a record whose top-level key equals a transport header key is a mechanical error, never a silent header overwrite", () => {
  assert.throws(
    () =>
      buildTheoryDerivationAddendumInputProjection({
        derivationArtifactJson: { ...derivationFixture(), sourceArtifactSha256: "a record field named like the header" },
        derivationReview: reviewFixture(),
      }),
    /Derivation Execution transport: the record's top-level key sourceArtifactSha256 collide/,
  );
  assert.throws(
    () =>
      buildTheoryDerivationAddendumInputProjection({
        derivationArtifactJson: derivationFixture(),
        derivationReview: { ...reviewFixture(), omittedTopLevelKeys: [], schemaVersion: "x" },
      }),
    /Derivation Review transport: the record's top-level keys omittedTopLevelKeys, schemaVersion collide/,
  );
  // The engine-shaped records carry no header-named key, and the header fields are the engine's.
  const projection = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: derivationFixture(),
    derivationReview: reviewFixture({ divergentCopy: true }),
  });
  for (const text of [projection.derivationText, projection.reviewText]) {
    const header = JSON.parse(text) as Record<string, unknown>;
    assert.equal(header.schemaVersion, THEORY_DERIVATION_ADDENDUM_INPUT_SCHEMA_VERSION);
    assert.equal(header.sourceArtifactPath, "");
  }
});

// ---------------------------------------------------------------------------------------
// Replay against the archived Theory Derivation Addendum call (relay id 1787774247927)
// ---------------------------------------------------------------------------------------

test("replay: the archived Addendum call shrinks by the measured margin, keeps every closure id/locator and every API review field, and omits only registered keys", (t) => {
  const archived = readArchivedAddendumCall(t, "1787774247927");
  if (!archived) return;
  const projection = buildTheoryDerivationAddendumInputProjection({
    derivationArtifactJson: archived.derivation,
    derivationArtifactPath: "autophysicist-output/session/derivation/top-derivation.json",
    derivationReview: archived.review,
    derivationReviewPath: "autophysicist-output/session/derivation-review/derivation-review.json",
  });
  // The provenance hashes equal the SHA lines the archived prompt printed for the complete records.
  assert.equal(projection.derivationSourceSha256, archived.derivationSha256);
  assert.equal(projection.reviewSourceSha256, archived.reviewSha256);
  assert.equal(projection.derivationSourceChars, archived.derivationPrettyText.length);
  assert.equal(projection.reviewSourceChars, archived.reviewPrettyText.length);

  const replayPrompt = buildTheoryDerivationAddendumPrompt(archived.citationAnchor, projection);
  const inputsSpan = (text: string): string => {
    const start = text.indexOf("\n\nAccepted finalized Derivation Execution artifactJson (");
    const end = text.indexOf("\n\nAccepted artifactJson SHA-256");
    assert.ok(start > 0 && end > start, "the prompt carries the two labeled inputs ahead of the SHA lines");
    return text.slice(start, end);
  };
  const archivedInputs = inputsSpan(archived.userMessage);
  const replayInputs = inputsSpan(replayPrompt);
  const inputsSaved = archivedInputs.length - replayInputs.length;
  const saved = archived.userMessage.length - replayPrompt.length;
  t.diagnostic(
    `Theory Derivation Addendum replay: labeled inputs ${archivedInputs.length} -> ${replayInputs.length} chars (${inputsSaved} saved, ~${Math.round(inputsSaved / 3 / 100) / 10}K tokens); ` +
      `whole prompt ${archived.userMessage.length} -> ${replayPrompt.length} (${saved} saved; the replay carries the requirement lines added after the archive); ` +
      `derivation ${projection.derivationSourceChars} -> ${projection.derivationText.length}, review ${projection.reviewSourceChars} -> ${projection.reviewText.length}`,
  );
  // Measured on the archive: labeled inputs 46_149 -> 29_016 (17_133 saved; derivation
  // 31612 -> 21301, review 14348 -> 6884, labels +~640); whole prompt 51_932 -> 36_058.
  // coverageManifest stays (the requirements do not forbid plan-coverage records), so the
  // floors below are the measured margins, not the plan's estimate.
  assert.ok(inputsSaved >= 16_500, `expected at least 16.5K chars saved on the two inputs, saw ${inputsSaved}`);
  assert.ok(saved >= 15_000, `expected at least 15K chars saved on the whole prompt, saw ${saved}`);
  assert.ok(replayPrompt.length <= 37_000, `expected the replayed prompt at most 37K chars, saw ${replayPrompt.length}`);
  assert.ok(replayPrompt.includes(archived.citationAnchor));
  assert.ok(replayPrompt.includes("\nRequirements:\n"));

  // Closure: every id, role, and locator of every role, in order.
  assertClosureIndexComplete(archived.derivation, projection.derivation.body);
  const archivedClosure = archived.derivation.sourceDependencyClosure as Array<Record<string, unknown>>;
  const roles = new Set(archivedClosure.map((entry) => String(entry.dependencyRole)));
  assert.ok(roles.has("supporting") && roles.has("load_bearing"), "the archived closure carries more than one role");
  assert.ok(archivedClosure.length >= 40);
  assert.deepEqual(projection.derivation.closureOmittedEntryKeys, ["downstreamUses", "reason"]);
  const projectedLocators = (projection.derivation.body.sourceDependencyClosure as Array<Record<string, unknown>>)
    .map((entry) => String(entry.sourceLocator ?? ""))
    .filter(Boolean);
  assert.equal(projectedLocators.length, archivedClosure.map((entry) => String(entry.sourceLocator ?? "")).filter(Boolean).length);
  // Every omitted path is registered; the kept authorities are verbatim.
  assertDerivationOmissionsRegistered(archived.derivation, projection.derivation.body, "archived derivation");
  assert.deepEqual([...projection.derivation.omittedKeys].sort(), ["checks", "computationTargets", "continuationItems", "dataRequirements", "serializationStatus", "stage"]);
  for (const key of ["sourceRegressionManifest", "coverageManifest", "equationConventionLock", "algebraAudit", "equations", "symbolTable", "derivation", "title", "summary"]) {
    assert.deepEqual(projection.derivation.body[key], archived.derivation[key], `${key} verbatim`);
  }
  assertReviewOmissionsRegistered(archived.review, projection.review.body, "archived review");
  assert.deepEqual(projection.review.omittedKeys.slice(0, 1), ["reviewText"], "the archived reviewText is an embedded JSON copy");
  assert.deepEqual(projection.review.carriedKeys, [], "the archived copy is exact per key");
  for (const key of reviewContractKeys()) {
    assert.deepEqual(projection.review.body[key], archived.review[key], `contract key ${key} verbatim`);
  }
});

test("replay: the archived accepted Addendum response passes the validator unchanged", (t) => {
  const responsePath = path.join(relayArchive, "resp-1787774247927.txt");
  if (!fs.existsSync(responsePath)) {
    t.skip("recorded live relay response is not present in this checkout");
    return;
  }
  const artifactJson = parseWorkflowArtifactJsonPhase(fs.readFileSync(responsePath, "utf8"));
  assert.deepEqual(validateTheoryDerivationAddendumArtifactJson(artifactJson), []);
  // Every adopted equation block names at least one source locator (the mechanical provenance rule).
  const sections = artifactJson.scientificSections as Array<Record<string, unknown>>;
  let adopted = 0;
  for (const section of sections) {
    for (const block of section.blocks as Array<Record<string, unknown>>) {
      if (block.type === "equation" && block.provenanceStatus === "adopted-from-source") {
        adopted += 1;
        assert.ok(Array.isArray(block.sourceLocators) && block.sourceLocators.length >= 1);
      }
    }
  }
  assert.ok(adopted >= 1);
});
