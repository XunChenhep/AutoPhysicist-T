import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { MODEL_CAPACITY_POLICY, fixedManualProvider } from "../shared/model-capacity.mjs";
import { BACKEND_ORIGIN } from "../shared/local-runtime.mjs";

// Explicit operator action only. Never called from startup, polling or scientific
// continuation. It changes one capacity receipt, not any scientific input/output.
const [sessionId, revisionText, output] = process.argv.slice(2);
assert.match(sessionId ?? "", /^v4-[0-9a-f-]{36}$/i);
assert.match(revisionText ?? "", /^(0|[1-9][0-9]*)$/);
const expectedRevision = Number(revisionText);
assert.ok(Number.isSafeInteger(expectedRevision));
const destination = path.resolve(output ?? "");
assert.ok(destination.startsWith(path.resolve("output/qa") + path.sep));
const base = `${BACKEND_ORIGIN}/api/v4/sessions/${sessionId}`;
const get = async () => {
  const response = await fetch(base, { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200);
  return response.json();
};
await mkdir(destination, { recursive: true });
const beforePath = path.join(destination, "before-capacity-adoption.json");
let before;
try { before = JSON.parse(await readFile(beforePath, "utf8")); }
catch (error) {
  if (error.code !== "ENOENT") throw error;
  before = await get();
  assert.equal(before.id, sessionId);
  assert.equal(before.revision, expectedRevision);
  assert.equal(before.status, "paused");
  assert.equal(before.activeAttemptId, null);
  assert.equal(before.activeCommandKey, null);
  assert.equal(before.terminal, null);
  assert.equal(before.capacityPolicyAdoption, undefined);
  await writeFile(beforePath, JSON.stringify(before, null, 2) + "\n", { flag: "wx" });
}
assert.equal(before.id, sessionId);
assert.equal(before.revision, expectedRevision);
assert.ok(before.manualProvider);
const response = await fetch(`${base}/capacity-policy`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ expectedRevision, policyId: MODEL_CAPACITY_POLICY.id }),
  signal: AbortSignal.timeout(15000),
});
assert.equal(response.status, 200, "No automatic retry. Inspect the preserved receipt before repeating the exact command.");
const after = await response.json();
assert.equal(after.id, sessionId);
assert.equal(after.revision, expectedRevision + 1);
assert.equal(after.capacityPolicyAdoption.policyId, MODEL_CAPACITY_POLICY.id);
assert.equal(after.capacityPolicyAdoption.previousRevision, expectedRevision);
assert.deepEqual(after.capacityPolicyAdoption.manualProvider, fixedManualProvider(before.manualProvider.modelId));
const restored = structuredClone(after);
delete restored.capacityPolicyAdoption;
restored.revision = before.revision;
assert.deepEqual(restored, before, "Only revision and capacity receipt may differ; research and deadlines are immutable.");
assert.deepEqual(await get(), after);
const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const receipt = {
  observedAt: new Date().toISOString(), sessionId,
  beforeRevision: before.revision, afterRevision: after.revision,
  beforeSha256: sha(before), afterSha256: sha(after),
  capacityPolicyAdoption: after.capacityPolicyAdoption,
  scientificHistoryAndBudgetsUnchanged: true, stageId: after.stageId, status: after.status,
  totalRequests: after.totalRequests, activeAttemptId: after.activeAttemptId,
  providerCallsMade: 0, workflowAdvanced: false,
};
await writeFile(path.join(destination, `capacity-adoption-receipt-${Date.now()}.json`), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(receipt, null, 2));
