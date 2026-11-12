import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDerivationPlanCoverageIndex,
  collectSourceFormulaLedgerEntryIds,
  validateDerivationExecutionArtifactJson,
} from "../src/services/derivationExecutionContract.js";

function validArtifact(): Record<string, unknown> {
  return {
    stage: "derivation_execution",
    serializationStatus: "complete",
    title: "Complete derivation",
    summary: "Summary",
    derivation: "Connected derivation prose.",
    equations: ["x=y"],
    symbolTable: ["x: quantity"],
    dataRequirements: [],
    computationTargets: ["Evaluate the observable."],
    checks: ["Check the stated limit."],
    revisionNote: "",
    equationConventionLock: ["Lock the source convention."],
    algebraAudit: ["Substitute and verify the limiting case."],
    coverageManifest: [
      {
        planStepId: "D-1",
        status: "covered",
        evidence: ["Equation chain"],
        unresolvedReason: "",
      },
    ],
    sourceDependencyClosure: [
      {
        sourceEntryId: "eq-1",
        dependencyRole: "load_bearing",
        reason: "Required by the selected calculation.",
        sourceLocator: "source.tex:10",
        downstreamUses: ["D-1"],
      },
    ],
    sourceRegressionManifest: [
      {
        targetId: "R-1",
        quantityOrBehavior: "Printed source checkpoint",
        sourceLocator: "source.tex:20",
        referenceType: "numeric",
        referenceValueOrBehavior: "1.0",
        acceptanceCriterion: "Compare at source-reported precision.",
        status: "required",
      },
    ],
    continuationItems: [],
  };
}

test("collectSourceFormulaLedgerEntryIds preserves every canonical ledger category", () => {
  const content = JSON.stringify({
    equations: [{ id: "eq-1" }],
    inlineMathEntries: [{ id: "inline-1" }],
    parametersAndQuantities: [{ id: "parameter-1" }],
    statementsAndConstraints: [{ id: "constraint-1" }],
    reportedTables: [{
      id: "table-container-not-a-closure-entry",
      columns: [{ id: "column-coordinate-not-a-closure-entry" }],
      rows: [{
        id: "table-row-1",
        cells: [{
          id: "forbidden-cell-id-must-never-enter-closure",
          columnId: "column-coordinate-not-a-closure-entry",
          valueOrExpression: "4.2",
        }],
      }],
    }],
  });
  assert.deepEqual(
    collectSourceFormulaLedgerEntryIds(content),
    ["eq-1", "inline-1", "parameter-1", "constraint-1", "table-row-1"],
  );
});

test("collectSourceFormulaLedgerEntryIds ignores table, column, and cell identities", () => {
  const ids = collectSourceFormulaLedgerEntryIds(JSON.stringify({
    reportedTables: [{
      id: "table-1",
      columns: [{ id: "column-1" }],
      rows: [
        { id: "row-1", cells: [{ id: "cell-1" }] },
        { id: "  row-2  ", cells: [{ id: "cell-2" }] },
      ],
    }],
  }));

  assert.deepEqual(ids, ["row-1", "row-2"]);
});

test("validateDerivationExecutionArtifactJson accepts a structurally complete API artifact", () => {
  assert.doesNotThrow(() =>
    validateDerivationExecutionArtifactJson(validArtifact(), {
      expectedSourceLedgerEntryIds: ["eq-1"],
      expectedPlanStepIds: ["D-1"],
      minimumPlanCoverageEntries: 1,
    }),
  );
});

test("validateDerivationExecutionArtifactJson rejects an omitted source-ledger entry", () => {
  assert.throws(
    () =>
      validateDerivationExecutionArtifactJson(validArtifact(), {
        expectedSourceLedgerEntryIds: ["eq-1", "warp-factor"],
        expectedPlanStepIds: ["D-1"],
        minimumPlanCoverageEntries: 1,
      }),
    /omitted Source Formula Ledger entries: warp-factor/,
  );
});

test("buildDerivationPlanCoverageIndex preserves explicit IDs and assigns deterministic fallbacks", () => {
  assert.deepEqual(
    buildDerivationPlanCoverageIndex([
      "Derivation step D-1 - lock equations",
      "Derive the observable without an explicit ID",
      "Derivation step D-1 - duplicated label",
    ]),
    [
      { planStepId: "D-1", planStepText: "Derivation step D-1 - lock equations" },
      {
        planStepId: "derivation-step-002",
        planStepText: "Derive the observable without an explicit ID",
      },
      {
        planStepId: "derivation-step-003",
        planStepText: "Derivation step D-1 - duplicated label",
      },
    ],
  );
});

test("validateDerivationExecutionArtifactJson requires the exact selected-plan step IDs", () => {
  const missing = validArtifact();
  assert.throws(
    () => validateDerivationExecutionArtifactJson(missing, {
      expectedPlanStepIds: ["D-1", "D-2"],
      minimumPlanCoverageEntries: 2,
    }),
    /selected plan has 2 derivation steps/,
  );

  const unexpected = validArtifact();
  unexpected.coverageManifest = [
    ...(unexpected.coverageManifest as unknown[]),
    {
      planStepId: "invented-step",
      status: "covered",
      evidence: ["Unbound evidence"],
      unresolvedReason: "",
    },
  ];
  assert.throws(
    () => validateDerivationExecutionArtifactJson(unexpected, {
      expectedPlanStepIds: ["D-1", "D-2"],
      minimumPlanCoverageEntries: 2,
    }),
    /omitted selected-plan step IDs: D-2/,
  );

  assert.throws(
    () => validateDerivationExecutionArtifactJson(unexpected, {
      expectedPlanStepIds: ["D-1"],
      minimumPlanCoverageEntries: 1,
    }),
    /unknown selected-plan step IDs: invented-step/,
  );
});

test("validateDerivationExecutionArtifactJson rejects missing internal audit structures", () => {
  const artifact = validArtifact();
  delete artifact.algebraAudit;
  assert.throws(
    () => validateDerivationExecutionArtifactJson(artifact),
    /missing algebraAudit/,
  );
});

test("validateDerivationExecutionArtifactJson requires an explicit regression classification", () => {
  const artifact = validArtifact();
  artifact.sourceRegressionManifest = [];
  assert.throws(
    () => validateDerivationExecutionArtifactJson(artifact),
    /non-empty array field sourceRegressionManifest/,
  );
});
