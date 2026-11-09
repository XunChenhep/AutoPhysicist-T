import assert from "node:assert/strict";
import test from "node:test";

import {
  THEORY_DERIVATION_ADDENDUM_MESSAGES,
  validateTheoryDerivationAddendumArtifactJson,
} from "../src/services/orchestrator.js";

function validArtifact(): Record<string, unknown> {
  return {
    title: "Exactness obstruction in an analytic horizon map",
    summary: "The analytic obstruction is established; independent numerical certification remains pending.",
    scientificSections: [
      {
        id: "model",
        title: "Model and exact reduction",
        blocks: [
          {
            type: "prose",
            text: "We begin from the source-normalized analytic map on a connected regular domain.",
          },
          {
            type: "equation",
            id: "eq-source",
            latex: "x=1",
            explanation: "This relation fixes the source normalization.",
            provenanceStatus: "adopted-from-source",
            derivedFromEquationIds: [],
            sourceLocators: ["Ref. 1, Eq. (1)"],
          },
          {
            type: "equation",
            id: "eq-derived",
            latex: "y=x+1",
            explanation: "Direct substitution gives the derived relation.",
            provenanceStatus: "derived-here",
            derivedFromEquationIds: ["eq-source"],
            sourceLocators: [],
          },
        ],
      },
    ],
    sourceCitations: [
      {
        bibtexKey: "source_1",
        title: "Source paper",
        url: "https://example.test/source",
        usage: ["Source normalization and Eq. (1)"],
      },
    ],
  };
}

function sectionsOf(artifact: Record<string, unknown>): Array<Record<string, unknown>> {
  return artifact.scientificSections as Array<Record<string, unknown>>;
}

function blocksOf(section: Record<string, unknown>): Array<Record<string, unknown>> {
  return section.blocks as Array<Record<string, unknown>>;
}

test("Theory Derivation Addendum accepts a complete scientific block graph", () => {
  assert.deepEqual(validateTheoryDerivationAddendumArtifactJson(validArtifact()), []);
});

test("Theory Derivation Addendum requires complete blocks, unique IDs, and valid provenance", () => {
  const artifact = validArtifact();
  const sections = sectionsOf(artifact);
  const blocks = blocksOf(sections[0]);
  delete blocks[0].text;
  delete blocks[1].latex;
  delete blocks[1].explanation;
  blocks[1].provenanceStatus = "asserted-unproven";
  blocks[1].derivedFromEquationIds = "eq-source";
  blocks[1].sourceLocators = [];
  blocks.push({
    type: "equation",
    id: "eq-derived",
    latex: "z=y+1",
    explanation: "A duplicate equation identifier is invalid.",
    provenanceStatus: "adopted-from-source",
    derivedFromEquationIds: [],
    sourceLocators: [],
  });
  sections.push({
    id: "model",
    title: "Duplicate section",
    blocks: [{ type: "prose", text: "This duplicate section identifier is invalid." }],
  });

  const issues = validateTheoryDerivationAddendumArtifactJson(artifact);
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustBeNonEmptyString("scientificSections[0].blocks[0].text"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustBeNonEmptyString("scientificSections[0].blocks[1].latex"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustBeNonEmptyString("scientificSections[0].blocks[1].explanation"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustBeExplicitStringArray("scientificSections[0].blocks[1].derivedFromEquationIds"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.provenanceStatusMustBeKnown("scientificSections[0].blocks[1]"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.adoptedEquationRequiresSourceLocators("scientificSections[0].blocks[3]"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.duplicatesId("scientificSections[0].blocks[3].id", "equation ID", "eq-derived"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.duplicatesId("scientificSections[1].id", "section ID", "model"),
  ));
});

test("Theory Derivation Addendum dependency references must exist, be unique, and not self-reference", () => {
  const artifact = validArtifact();
  const derived = blocksOf(sectionsOf(artifact)[0])[2];
  derived.derivedFromEquationIds = ["missing-equation", "eq-derived", "missing-equation"];

  const issues = validateTheoryDerivationAddendumArtifactJson(artifact);
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustNotContainDuplicateValues("scientificSections[0].blocks[2].derivedFromEquationIds"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.dependencyReferencesMissingEquation(
      "scientificSections[0].blocks[2].derivedFromEquationIds[0]",
      "missing-equation",
    ),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.dependencyMustNotSelfReference(
      "scientificSections[0].blocks[2].derivedFromEquationIds[1]",
      "eq-derived",
    ),
  ));
});

test("Theory Derivation Addendum source citations require complete unique citation authority", () => {
  const artifact = validArtifact();
  const citations = artifact.sourceCitations as Array<Record<string, unknown>>;
  citations[0].url = "";
  citations[0].usage = [];
  citations.push({
    bibtexKey: "source_1",
    title: "Second source",
    url: "https://example.test/second",
    usage: ["Comparator context"],
  });

  const issues = validateTheoryDerivationAddendumArtifactJson(artifact);
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustBeNonEmptyString("sourceCitations[0].url"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.mustNotBeEmpty("sourceCitations[0].usage"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.duplicatesId("sourceCitations[1].bibtexKey", "citation key", "source_1"),
  ));
});

test("Theory Derivation Addendum rejects internal metadata in manuscript-facing fields", () => {
  const artifact = validArtifact();
  artifact.summary = "status=passed_with_minor_conditions after Derivation Review";
  const blocks = blocksOf(sectionsOf(artifact)[0]);
  blocks[0].text = "This API-authored workflow handoff is ready for the downstream stage.";
  blocks[2].explanation = "repairRoute sends the accepted artifact to Calculation-Need Check.";

  const issues = validateTheoryDerivationAddendumArtifactJson(artifact);
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("summary", "review metadata"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("summary", "raw status assignment"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("scientificSections[0].blocks[0].text", "workflow metadata"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("scientificSections[0].blocks[0].text", "API-authorship metadata"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("scientificSections[0].blocks[0].text", "routing or handoff metadata"),
  ));
  assert.ok(issues.includes(
    THEORY_DERIVATION_ADDENDUM_MESSAGES.bodyMetadataLeak("scientificSections[0].blocks[2].explanation", "artifact-transport metadata"),
  ));
});
