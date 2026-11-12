import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("Research Target prompt distinguishes committed future work from available authority and unresolved blockers", () => {
  const source = fs.readFileSync(new URL("../src/services/orchestrator.ts", import.meta.url), "utf8");
  const start = source.indexOf("private async generateApiResearchTargetContractMarkdown(");
  const end = source.indexOf("const payload = await this.generateApiBackHalfArtifactPayload(", start);
  assert.ok(start >= 0 && end > start);
  const promptSource = source.slice(start, end);
  assert.match(promptSource, /currentStatus: "available \| planned \| conditional \| unresolved \| blocked"/);
  assert.match(promptSource, /currentStatus describes execution-route commitment, not the separate authorityStatus or feasibility verdict/);
  assert.match(promptSource, /Use available only for evidence or work actually in hand/);
  assert.match(promptSource, /Use planned for future acquisition, derivation, computation, or validation that this contract explicitly commits to executing through a concrete credible route and named failure\/stop condition/);
  assert.match(promptSource, /planned does NOT mean acquired, computed, or validated/);
  assert.match(promptSource, /Preserve authorityStatus=requires_external_data, requires_new_derivation, or unresolved/);
  assert.match(promptSource, /preserve a fragile verdict when warranted/);
  assert.match(promptSource, /Use conditional or unresolved for a prerequisite that still lacks a credible committed route/);
  assert.match(promptSource, /these statuses are blocking when on criticalPath/);
  assert.match(promptSource, /unresolvedCriticalNodes must contain every and only criticalPath node whose currentStatus is neither available nor planned/);
  assert.match(promptSource, /Never relabel an uncommitted or unroutable premise planned merely to pass the gate/);
});
