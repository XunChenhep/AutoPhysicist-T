import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { resolveStageAttachmentForm } from "../src/services/workflow/attachmentPolicy.js";

const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const sourceFile = ts.createSourceFile(
  orchestratorPath,
  orchestratorText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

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

test("Calculation-Need registers the Theory Derivation Addendum only when its JSON path exists, through the stage attachment policy", () => {
  const generation = methodText("generateApiCalculationNeedCheckPayload");
  // Path-guarded (its absence is never a MISSING marker) and routed through the per-stage
  // attachment policy, which omits it from this call on policy-pinned sessions while a legacy
  // session (no pinned version) still receives the optional complete body.
  const conditionalEntry = generation.match(
    /\.\.\.\(workflow\.derivationAddendumJsonPath\s*\?\s*await this\.buildStagePolicyAttachments\(session, "Calculation-Need Check", "derivation_addendum", \{[\s\S]*?id:\s*"calculation-need-derivation-addendum"[\s\S]*?\}\)\s*:\s*\[\]\),/,
  )?.[0] ?? "";

  assert.ok(conditionalEntry, "the optional Addendum entry must be path-guarded and policy-routed");
  assert.match(conditionalEntry, /path:\s*workflow\.derivationAddendumJsonPath/);
  assert.match(conditionalEntry, /required:\s*false/);
  assert.doesNotMatch(conditionalEntry, /required:\s*true/);
  assert.equal(
    generation.match(/id:\s*"calculation-need-derivation-addendum"/g)?.length,
    1,
  );
  assert.equal(
    resolveStageAttachmentForm("Calculation-Need Check", "derivation_addendum", { policyVersion: "v1" }),
    "omit",
  );
  assert.equal(resolveStageAttachmentForm("Calculation-Need Check", "derivation_addendum", {}), "full");
  // The two pre-validation acquisition records are omitted the same way; their precedence facts
  // stay in the Current Data Authority Precedence JSON the call still carries.
  for (const kind of ["data_auto_acquisition", "data_upload_manifest"] as const) {
    assert.equal(resolveStageAttachmentForm("Calculation-Need Check", kind, { policyVersion: "v1" }), "omit");
    assert.match(
      generation,
      new RegExp(`buildStagePolicyAttachments\\(session, "Calculation-Need Check", "${kind}"`),
    );
  }
  assert.match(generation, /Current Data Authority Precedence JSON/);
});

test("Calculation-Need keeps Addendum authority supplemental and non-blocking", () => {
  const generation = methodText("generateApiCalculationNeedCheckPayload");

  assert.match(
    generation,
    /optional manuscript-facing supplement; does not override Final Derivation Execution or Latest Derivation Review/,
  );
  assert.match(
    generation,
    /optional manuscript-facing supplement only\. It does not override Final Derivation Execution or the latest Derivation Review\./,
  );
  assert.match(
    generation,
    /Do not place the Addendum itself in requiredInputs or readinessChecks, and never treat its absence as a blocker or repair reason\./,
  );
});
