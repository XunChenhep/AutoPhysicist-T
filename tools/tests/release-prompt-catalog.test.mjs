/** Read-only source catalogue checks. All exporter writes are captured in memory. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { syncV4ManualProtocolCatalog } from "../export-v4-manual-protocol.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const catalogPath = path.join(root, "docs/v4-manual-research-protocol-catalog.txt");
const recoverySources = ["responseRecoveryPolicy", "responseRecoveryTypes", "sameStageCorrection", "responseCorrectionSource",
  "responseRecoveryGuidance", "jsonSyntaxLocation", "sourceAuthoringTemplate", "rejectedResponseDiagnostics", "researchRequiredInputs", "unacceptedStageRecovery", "maintenanceStageRecovery", "scientificRepairDiagnostics"].map(name => `server/src/v4/${name}.ts`);
const continuitySources = ["stageContinuityPolicy", "stageContinuityTypes", "stageContinuityAdmission", "stageContinuationSource",
  "dataDependencyResponsibilities", "retrievalOperationalFacts"].map(name => `server/src/v4/${name}.ts`);
const integritySources = ["evidenceIntegrityPolicy", "scientificEvidenceIntegrity", "recordedScientificStatus", "fullTextCache", "contractAlignmentGuidance", "scientificBindingGuidance"]
  .map(name => `server/src/v4/${name}.ts`);
const deliverySources = ["reviewRecordGuidance", "manuscriptDeliveryGuidance", "manuscriptDeliveryInspection", "manuscriptAuthorFormat", "manuscriptMathPresentation"]
  .map(name => `server/src/v4/${name}.ts`);
const literatureSources = ["literatureAssessmentPolicy", "literatureAssessmentProtocol", "compactAssessmentJson"].map(name => `server/src/v4/${name}.ts`);
const ideaSources = ["ideaAssessmentPolicy", "ideaAssessmentProtocol"].map(name => `server/src/v4/${name}.ts`);
const dataDerivationSources = ["dataDerivationAssessmentPolicy", "dataDerivationAssessmentAdoption", "dataDerivationProtocolGuidance", "protocolAdoptionCorrection", "dataDerivationAssessmentProtocol", "dataAssessmentBindings", "derivationAssessmentBindings", "derivationSourceUse", "scientificCorrectionPatch", "scientificValidationDiagnostics"].map(name => `server/src/v4/${name}.ts`);
const programAmendmentSources = ["programAmendmentPolicy", "programAmendment", "programAmendmentBindings"].map(name => `server/src/v4/${name}.ts`);
const dataSupplySources = ["dataSupplyPolicy", "dataSupplyResources"].map(name => `server/src/v4/${name}.ts`);
const supplementHistorySources = ["supplementHistory", "supplementHistoryProtocol"].map(name => `server/src/v4/${name}.ts`);
const discoveryIncrementSources = ["dataSourceDiscoveryPolicy", "dataSourceDiscovery", "retrievalIncrementPolicy", "retrievalIncrementLedger"].map(name => `server/src/v4/${name}.ts`);
const parentPrimaryReuseSources = ["server/src/v4/parentPrimaryReuse.ts"];

function captureCatalog(t) {
  let catalog;
  const writes = t.mock.method(fs, "writeFileSync", (filename, value, encoding) => {
    assert.equal(filename, catalogPath); assert.equal(encoding, "utf8"); catalog = value;
  });
  t.mock.method(console, "log", () => {});
  syncV4ManualProtocolCatalog(false);
  assert.equal(writes.mock.callCount(), 1); assert.equal(typeof catalog, "string");
  return { catalog, writes };
}

test("v4 portable inspection catalogue includes exact recovery and continuity sources with their real byte hashes", t => {
  const { catalog } = captureCatalog(t);
  const paths = [...catalog.matchAll(/^SOURCE (.+)$/gm)].map(match => match[1]);
  assert.equal(paths.length, 113); assert.equal(new Set(paths).size, paths.length);
  for (const relative of [...recoverySources, ...continuitySources, ...integritySources, ...deliverySources, ...literatureSources, ...ideaSources, ...dataDerivationSources, ...programAmendmentSources, ...dataSupplySources, ...supplementHistorySources, ...parentPrimaryReuseSources, ...discoveryIncrementSources, "server/src/v4/maintenanceContextProbe.ts", "server/src/v4/providerInputAdmission.ts", "server/src/v4/programReliabilityGuidance.ts", "server/src/v4/executionStore.ts"]) {
    assert(paths.includes(relative), `Missing production rules or wire types: ${relative}`);
    const text = fs.readFileSync(path.join(root, relative), "utf8");
    const block = `SOURCE ${relative}\nSHA256 ${createHash("sha256").update(text).digest("hex")}\n${text.trimEnd()}\n`;
    assert.equal(catalog.split(block).length - 1, 1, `Exact production block must appear once: ${relative}`);
  }
});

test("catalogue includes exact bound recovery limits and retains its non-executable handoff disclaimer", t => {
  const { catalog } = captureCatalog(t), workflow = JSON.parse(fs.readFileSync(path.join(root, "workflow-definition.json"), "utf8"));
  assert(catalog.includes(`Provider-enforced input admission (explicit creation binding or paused-checkpoint adoption, future requests only): ${JSON.stringify(workflow.providerInputAdmissionPolicy)}`));
  assert(catalog.includes(`Current-stage program amendment (append-only, shared one-time allowance, explicit old-checkpoint adoption): ${JSON.stringify(workflow.programAmendmentPolicy)}`));
  assert(catalog.includes(`Data supply and current-stage technical hold (creation-bound; availability is not reading): ${JSON.stringify(workflow.dataSupplyPolicy)}`));
  assert(catalog.includes(`Explicit pristine-fork history admission (historical records only; no current primary-text or reading grant): ${JSON.stringify(workflow.supplementHistoryPolicy)}`));
  assert(catalog.includes(`Data source discovery before contract acceptance (creation-bound, exact authored query intent, no implicit reading): ${JSON.stringify(workflow.dataSourceDiscoveryPolicy)}`));
  assert(catalog.includes(`Explicit retrieval increments (separate ledger, fixed branch ownership, no renewed request or time budget): ${JSON.stringify(workflow.retrievalIncrementPolicy)}`));
  assert(catalog.includes(`Explicit frozen-parent primary reuse (verified saved bytes, unchanged retrieval usage, current contract adapter, available but not read): ${JSON.stringify(workflow.parentPrimaryReusePolicy)}`));
  assert(catalog.includes(`New-session response recovery policy (historical absence is immutable): ${JSON.stringify(workflow.responseRecoveryPolicy)}`));
  assert(catalog.includes(`New-session stage continuity policy (historical absence is immutable): ${JSON.stringify(workflow.stageContinuityPolicy)}`));
  assert(catalog.includes(`New-session evidence integrity policy (historical absence is immutable): ${JSON.stringify(workflow.evidenceIntegrityPolicy)}`));
  assert(catalog.includes(`Native literature assessment policy (explicit creation binding only): ${JSON.stringify(workflow.literatureAssessmentPolicy)}`));
  assert(catalog.includes(`Native four-stage Idea assessment policy (explicit creation binding only): ${JSON.stringify(workflow.ideaAssessmentPolicy)}`));
  assert(catalog.includes(`Native Data and Derivation assessment policy (explicit creation binding only): ${JSON.stringify(workflow.dataDerivationAssessmentPolicy)}`));
  assert(catalog.includes(`Explicit paused-checkpoint Data and Derivation adoption (separate receipt, future requests only): ${JSON.stringify(workflow.dataDerivationAssessmentAdoptionPolicy)}`));
  assert(catalog.includes(`Unaccepted-stage recovery and prepared native correction exhaustion (no new allowance): ${JSON.stringify(workflow.unacceptedStageRecoveryPolicy)}`));
  assert(catalog.includes(`Explicit bounded maintenance grant (operator-bound checkpoint only, no usage refund or scientific acceptance): ${JSON.stringify(workflow.maintenanceStageRecoveryPolicy)}`));
  assert(catalog.includes(`Explicit second reference-repair maintenance grant (separate policy, prior grant preserved, shared caps unchanged): ${JSON.stringify(workflow.referenceRepairMaintenancePolicy)}`));
  assert(catalog.includes(`Typed source use and conditional-result recording (new prepared capability, no automatic scientific support): ${JSON.stringify(workflow.derivationSourceUsePolicy)}`));
  assert(catalog.includes(`Explicit source-use repair maintenance grant (two correction-only stage slots, task limits unchanged): ${JSON.stringify(workflow.sourceUseConditionalMaintenancePolicy)}`));
  assert(catalog.includes(`Rule-owned scientific correction and exact native patch (new prepared capability only): ${JSON.stringify(workflow.scientificCorrectionPolicy)}`));
  assert(catalog.includes(`Explicit scientific-routing maintenance grant (one science-only slot, no format allowance): ${JSON.stringify(workflow.scientificRoutingMaintenancePolicy)}`));
  assert.match(catalog, /inspection catalogue, NOT a scientific answer or a request to execute code/);
  assert.match(catalog, /export the already reserved \/api\/v4\/sessions\/:id\/manual-request/);
  assert.match(catalog, /Do not paste this entire catalogue into a model/);
  const entrypoint = fs.readFileSync(path.join(root, "tools/export-workflow-prompts.mjs"), "utf8");
  assert.match(entrypoint, /syncV4ManualProtocolCatalog\(checkOnly\)/);
});

test("check-only mode rejects a stale catalogue missing recovery rules without writing any replacement", t => {
  const { catalog, writes } = captureCatalog(t), readFile = fs.readFileSync.bind(fs);
  let archived = catalog;
  t.mock.method(fs, "readFileSync", (filename, ...args) => path.resolve(String(filename)) === catalogPath ? archived : readFile(filename, ...args));
  const exists = fs.existsSync.bind(fs);
  t.mock.method(fs, "existsSync", filename => path.resolve(String(filename)) === catalogPath || exists(filename));
  syncV4ManualProtocolCatalog(true);
  archived = catalog.replace("SOURCE server/src/v4/responseRecoveryGuidance.ts", "SOURCE missing-response-recovery-guidance");
  assert.throws(() => syncV4ManualProtocolCatalog(true), /catalogue is stale/);
  for (const name of ["jsonSyntaxLocation", "sourceAuthoringTemplate", "sourceAssessmentPolicy", "sourceAssessmentProtocol", "contractAlignmentGuidance", "scientificBindingGuidance", "manuscriptDeliveryGuidance", "manuscriptDeliveryInspection", "manuscriptAuthorFormat", "programReliabilityGuidance", "executionStore", "programAmendmentPolicy", "programAmendment", "programAmendmentBindings"]) {
    archived = catalog.replace(`SOURCE server/src/v4/${name}.ts`, `SOURCE missing-${name}`);
    assert.throws(() => syncV4ManualProtocolCatalog(true), /catalogue is stale/);
  }
  assert.equal(writes.mock.callCount(), 1, "Only the captured setup export occurred; check-only never writes.");
});
