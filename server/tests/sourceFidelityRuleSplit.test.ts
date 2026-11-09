import assert from "node:assert/strict";
import test from "node:test";
import {
  WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES,
  WORKFLOW_SOURCE_FIDELITY_RULES,
  buildSourceFormulaLedgerPrompt,
  buildTopicSummaryPrompt,
} from "../src/services/orchestrator.js";

// The six authority dimensions are Source Digest / Source Formula Ledger schema vocabulary.
// Downstream stages must preserve the source-authored disposition in their own fields and must not
// declare these fields, so the sentence that enumerates them is a source-authority-only rule.
const SIX_DIMENSION_LIST =
  "objectiveFunction, dataSelectionAndRange, weightingAndErrorModel, optimizerAndHyperparameters, initializationBoundsAndConvergence, and parameterUncertaintyAndCovariance";
const SOURCE_SCHEMA_SCOPE_RULE_PREFIX =
  "- Source-authority schema scope: only Source Digest and Source Formula Ledger declare calibrationAndInferenceAudit or calibrationAndInferenceProvenance fields.";
const SOURCE_ONLY_VOCABULARY = /objectiveFunction|parameterUncertaintyAndCovariance|calibrationAndInferenceAudit|calibrationAndInferenceProvenance|Source-authority schema scope/;

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

test("the downstream source-fidelity subset keeps five rules and none of the Source schema vocabulary", () => {
  assert.equal(WORKFLOW_SOURCE_FIDELITY_RULES.length, 5);
  const [locator, transcription, provenance, conditionalUse, downstreamScope] =
    WORKFLOW_SOURCE_FIDELITY_RULES;
  assert.match(locator, /^- Source-locator fidelity:/);
  assert.match(transcription, /^- Source-transcription completeness:/);
  assert.match(provenance, /^- Calibration\/inference provenance fidelity:/);
  assert.match(
    conditionalUse,
    /^- Calibrated or inferred parameters must remain sourceAuthorityRole=source_reported_baseline and extrapolationUse=conditional\./,
  );
  assert.match(downstreamScope, /^- Downstream schema scope:/);
  assert.match(downstreamScope, /Do not add Source-only top-level fields to a downstream schema/);
  for (const rule of WORKFLOW_SOURCE_FIDELITY_RULES) {
    assert.doesNotMatch(rule, SOURCE_ONLY_VOCABULARY, `downstream rule leaked Source-only vocabulary: ${rule.slice(0, 60)}`);
  }
});

test("the source-authority-only rules carry the dimension list and the Source schema scope", () => {
  assert.equal(WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES.length, 2);
  const [dimensionAudit, sourceScope] = WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES;
  assert.match(dimensionAudit, /^- Audit every source-visible calibration\/inference group across exactly these authority dimensions: /);
  assert.ok(dimensionAudit.includes(SIX_DIMENSION_LIST));
  assert.match(dimensionAudit, /unresolvedMaterialTag=calibration-authority:<provenance-id>:<dimension>/);
  assert.ok(sourceScope.startsWith(SOURCE_SCHEMA_SCOPE_RULE_PREFIX));
  // The two sets are disjoint: no rule is carried twice by the source-authority builders.
  for (const rule of WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES) {
    assert.ok(!WORKFLOW_SOURCE_FIDELITY_RULES.includes(rule));
  }
});

test("Source Digest and Source Formula Ledger prompts carry every fidelity rule exactly once", () => {
  const digestPrompt = buildTopicSummaryPrompt(
    "source-identifier",
    ["note one"],
    "[resolved source context]",
    ["chunk-1", "chunk-2"],
  );
  const ledgerPrompt = buildSourceFormulaLedgerPrompt(
    "source-identifier",
    "[digest summary]",
    "[complete resolved source context]",
  );
  for (const [label, prompt] of [
    ["Source Digest", digestPrompt],
    ["Source Formula Ledger", ledgerPrompt],
  ] as const) {
    for (const rule of [...WORKFLOW_SOURCE_FIDELITY_RULES, ...WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES]) {
      assert.equal(countOccurrences(prompt, rule), 1, `${label} must carry once: ${rule.slice(0, 60)}`);
    }
    assert.ok(prompt.includes(SIX_DIMENSION_LIST), `${label} must carry the six-dimension audit list`);
    // The downstream subset precedes the source-authority-only rules, and both sit before the schema.
    const subsetIndex = prompt.indexOf(WORKFLOW_SOURCE_FIDELITY_RULES[0]);
    const authorityIndex = prompt.indexOf(WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES[0]);
    const schemaIndex = prompt.indexOf("Required JSON shape:");
    assert.ok(subsetIndex !== -1 && subsetIndex < authorityIndex && authorityIndex < schemaIndex, label);
  }
});
