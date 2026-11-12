import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, validateResearchStageDisposition, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { V4ExecutionService, type V4ExecutionSource } from "../src/v4/execution.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest, researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4StageResult } from "../src/v4/types.js";

const declaration = { outputId: "FIG1", sourceOutputIds: ["O1"], claimIds: ["C1"], generatorPath: "main.py", visualRole: "illustration_only",
  rationale: "Illustrates the separately retained exact numerical result only; no scientific conclusion depends on appearance." };
const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 255]); // Synthetic byte identity, never a claimed decodable/visually checked image.
type StageCase = { result: V4StageResult; context: ResearchValidationContext };
function rehash(artifact: V4Artifact): void { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; }
function stages(withIllustration = true, imagePath = "out/figure.png"): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(), cases = new Map<string, StageCase>();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "program_execution") {
      const receipt = researchFixtureReceipt(artifacts), record = rec(receipt.content.record);
      if (withIllustration) record.outputs = [...rows(record.outputs), { outputId: "FIG1", relativePath: `outputs/${imagePath}`, sha256: executionHash(pngBytes), bytes: pngBytes.length, contentBase64: pngBytes.toString("base64") }];
      delete record.receiptSha256; record.receiptSha256 = executionHash(executionCanonical(record)); rehash(receipt); artifacts.push(receipt);
    }
    const request = researchFixtureRequest(stageId, structuredClone(artifacts)), result = providedResearchTestResult(request), c = result.artifacts[0].content;
    if (stageId === "programming_plan" && withIllustration) { rows(c.algorithms)[0].outputs = ["O1", "FIG1"]; c.supplementaryOutputs = [structuredClone(declaration)]; }
    if (stageId === "program_data_preparation" && withIllustration) {
      c.supplementaryOutputs = [structuredClone(declaration)];
      rec(c.programPackage).outputContracts = [...rows(rec(c.programPackage).outputContracts), { id: "FIG1", relativePath: imagePath, kind: "image", claimIds: ["C1"] }];
    }
    if (stageId === "program_execution" && withIllustration) c.outputAssessments = [...rows(c.outputAssessments), { outputId: "FIG1", status: "present", evidenceIds: ["external:receipt"], reason: "Synthetic receipt retains exact bytes, not visual QA." }];
    if (stageId === "computation_review" && withIllustration) {
      (c.reviewedArtifactIds as string[]).push("programming_plan:programming_plan");
      c.outputAssessments = [...rows(c.outputAssessments), { outputId: "FIG1", status: "supplementary_not_visually_reviewed", convergence: "Use validated O1, not pixels.", uncertainty: "No visual inspection performed.",
        independentControl: "The exact generator/source binding is present; illustration is not an independent control.", evidenceIds: ["external:receipt", "program_data_preparation:program_data_preparation"],
        supplementaryDisclosure: { visualInspection: "not_performed", limitation: "Appearance was not reviewed; this picture supplies no additional scientific evidence." } }];
      (c.limitations as string[]).push("FIG1 is supplementary and not visually reviewed.");
    }
    cases.set(stageId, { result, context: { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(a => a.id),
      verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts), allowSupplementaryOutputs: true } });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stageId));
    if (stageId === "evidence_synthesis") break;
  }
  return cases;
}
const fixture = stages();
function get(stageId: string): StageCase { return structuredClone(fixture.get(stageId)!); }
function issues(stageId: string, mutate?: (content: Record<string, unknown>, item: StageCase) => void): string[] {
  const item = get(stageId); mutate?.(item.result.artifacts[0].content, item);
  return validateResearchStageContent(stageId, item.result.artifacts[0].content, item.context);
}
function upstream(item: StageCase, kind: string): V4Artifact { return item.context.artifacts.find(a => a.kind === kind)!; }
function auxiliary(c: Record<string, unknown>): Record<string, unknown> { return rows(c.outputAssessments).find(a => a.outputId === "FIG1")!; }

test("supplementary schemas are capability-selected and leave the frozen historical registry unchanged", () => {
  const before = JSON.stringify(RESEARCH_STAGE_SCHEMAS);
  for (const stage of ["programming_plan", "program_data_preparation", "computation_review"]) {
    assert.equal(researchStageSchema(stage), RESEARCH_STAGE_SCHEMAS[stage]);
    assert.notEqual(researchStageSchema(stage, true), RESEARCH_STAGE_SCHEMAS[stage]);
    assert.equal(Object.isFrozen(researchStageSchema(stage, true).content), true);
  }
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), before);
  assert.equal(researchStageSchema("programming_plan").content.properties!.supplementaryOutputs, undefined);
  assert.equal(researchStageSchema("computation_review").content.properties!.outputAssessments.items!.properties!.status.enum!.includes("supplementary_not_visually_reviewed"), false);
  assert.deepEqual(researchStageSchema("computation_review", true).requiredInputKinds, researchStageSchema("computation_review").requiredInputKinds,
    "The new capability alone does not add a Programming Plan input; only actual frozen supplementary declarations do.");
});

for (const stage of ["programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"])
  test(`supplementary illustration ${stage} preserves complete decisive text evidence without claiming image inspection`, () => {
    const item = get(stage);
    assert.deepEqual(validateResearchStageContent(stage, item.result.artifacts[0].content, item.context), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
    if (stage === "computation_review") {
      assert.equal(auxiliary(item.result.artifacts[0].content).status, "supplementary_not_visually_reviewed");
      assert.equal(rec(auxiliary(item.result.artifacts[0].content).supplementaryDisclosure).visualInspection, "not_performed");
    }
  });

for (const [label, mutate, expected] of [
  ["unknown output", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].outputId = "NEW"; }, /planned output IDs/],
  ["unknown source", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].sourceOutputIds = ["NEW"]; }, /numeric source IDs/],
  ["circular source", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].sourceOutputIds = ["FIG1"]; }, /numeric source IDs/],
  ["unknown claim", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].claimIds = ["C-new"]; }, /frozen claim IDs/],
  ["unsafe generator", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].generatorPath = "../plot.py"; }, /safe declared generator/],
  ["decisive visual role", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].visualRole = "decisive_visual_test"; }, /must be one of illustration_only/],
  ["duplicate declaration", (c: Record<string, unknown>) => { c.supplementaryOutputs = [...rows(c.supplementaryOutputs), structuredClone(declaration)]; }, /planned output IDs/],
] as const) test(`supplementary planning rejects ${label}`, () => assert.match(issues("programming_plan", mutate).join(" "), expected));

for (const [label, mutate, expected] of [
  ["late declaration drift", (c: Record<string, unknown>) => { rows(c.supplementaryOutputs)[0].rationale = "Changed after plan."; }, /exactly preserve/],
  ["unprovided generator", (c: Record<string, unknown>, item: StageCase) => {
    rows(c.supplementaryOutputs)[0].generatorPath = "unprovided.py";
    rows(upstream(item, "programming_plan").content.supplementaryOutputs)[0].generatorPath = "unprovided.py";
  }, /actual complete generator/],
  ["arbitrary binary illustration", (c: Record<string, unknown>) => { rows(rec(c.programPackage).outputContracts)[1].kind = "binary"; }, /illustration-only image/],
  ["binary numeric source", (c: Record<string, unknown>) => { rows(rec(c.programPackage).outputContracts)[0].kind = "binary"; }, /JSON\/CSV\/text/],
  ["image claim drift", (c: Record<string, unknown>) => { rows(rec(c.programPackage).outputContracts)[1].claimIds = ["C-new"]; }, /unchanged claim bindings/],
  ["numeric claim coverage missing", (c: Record<string, unknown>) => { rows(rec(c.programPackage).outputContracts)[0].claimIds = ["C-new"]; }, /cannot introduce a claim|decisive non-supplementary output coverage/],
] as const) test(`supplementary preparation rejects ${label}`, () => assert.match(issues("program_data_preparation", mutate).join(" "), expected));

test("absence of the optional field means no supplementary permission, not an inferred extension", () => {
  const item = get("computation_review");
  delete upstream(item, "programming_plan").content.supplementaryOutputs;
  delete upstream(item, "program_data_preparation").content.supplementaryOutputs;
  assert.match(validateResearchStageContent("computation_review", item.result.artifacts[0].content, item.context).join(" "), /no predeclared supplementary/);
  item.context.allowSupplementaryOutputs = false;
  assert.match(validateResearchStageContent("computation_review", item.result.artifacts[0].content, item.context).join(" "), /must be one of validated, invalid, unresolved|not a declared scientific field/);
});

test("a new-policy text-only review has no additional Programming Plan reading gate", () => {
  const item = stages(false).get("computation_review")!;
  item.context.artifacts = item.context.artifacts.filter(a => a.kind !== "programming_plan");
  item.context.readArtifactIds = item.context.artifacts.map(a => a.id);
  assert.deepEqual(validateResearchStageContent("computation_review", item.result.artifacts[0].content, item.context), []);
});

for (const [label, mutate, expected] of [
  ["missing disclosure", (c: Record<string, unknown>) => { delete auxiliary(c).supplementaryDisclosure; }, /explicitly disclose/],
  ["empty visual limitation", (c: Record<string, unknown>) => { rec(auxiliary(c).supplementaryDisclosure).limitation = ""; }, /non-empty/],
  ["false visual inspection", (c: Record<string, unknown>) => { rec(auxiliary(c).supplementaryDisclosure).visualInspection = "performed"; }, /not_performed/],
  ["fake image validation", (c: Record<string, unknown>) => { auxiliary(c).status = "validated"; delete auxiliary(c).supplementaryDisclosure; }, /cannot be promoted|binary metadata/],
  ["missing numeric source review", (c: Record<string, unknown>) => { rows(c.outputAssessments)[0].status = "unresolved"; }, /every predeclared numerical source/],
  ["missing package evidence", (c: Record<string, unknown>) => { auxiliary(c).evidenceIds = ["external:receipt"]; }, /exact verified receipt and complete generator/],
  ["missing complete plan reading", (_c: Record<string, unknown>, item: StageCase) => { item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== "programming_plan:programming_plan"); }, /required input programming_plan/],
  ["missing explicit plan review", (c: Record<string, unknown>) => { c.reviewedArtifactIds = (c.reviewedArtifactIds as string[]).filter(id => id !== "programming_plan:programming_plan"); }, /decisive programming_plan/],
  ["numeric decisive output reclassified", (c: Record<string, unknown>) => { rows(c.outputAssessments)[0].status = "supplementary_not_visually_reviewed"; }, /no predeclared supplementary/],
  ["actual failed check", (c: Record<string, unknown>) => { rows(c.checks)[0].status = "failed"; }, /cannot retain failed or unresolved checks/],
] as const) test(`supplementary review rejects ${label}`, () => assert.match(issues("computation_review", mutate).join(" "), expected));

for (const [label, mutate] of [
  ["missing image", (record: Record<string, unknown>) => { record.outputs = rows(record.outputs).filter(o => o.outputId !== "FIG1"); }],
  ["changed image bytes", (record: Record<string, unknown>) => { rows(record.outputs)[1].contentBase64 = Buffer.from("changed").toString("base64"); }],
  ["changed image path", (record: Record<string, unknown>) => { rows(record.outputs)[1].relativePath = "another.png"; }],
  ["unarchived work path alias", (record: Record<string, unknown>) => { rows(record.outputs)[1].relativePath = "out/figure.png"; }],
  ["extra archive prefix", (record: Record<string, unknown>) => { rows(record.outputs)[1].relativePath = "outputs/outputs/out/figure.png"; }],
  ["wrong output identity", (record: Record<string, unknown>) => { rows(record.outputs)[1].outputId = "FIG-other"; }],
  ["changed image byte count", (record: Record<string, unknown>) => { rows(record.outputs)[1].bytes = pngBytes.length + 1; }],
  ["changed image hash", (record: Record<string, unknown>) => { rows(record.outputs)[1].sha256 = executionHash("not-the-image"); }],
] as const) test(`supplementary review rejects ${label} even when numerical sources are validated`, () => {
  assert.match(issues("computation_review", (_c, item) => { mutate(rec(item.context.artifacts.find(a => a.id === "external:receipt")!.content.record)); }).join(" "), /actual complete hash-bound image bytes/);
});

for (const unsafePath of ["../figure.png", "out/../figure.png", "/figure.png", "out\\figure.png", ".engine/figure.png"])
  test(`supplementary review rejects unsafe contract path ${unsafePath} without throwing`, () => {
    assert.match(issues("computation_review", (_c, item) => {
      rows(rec(upstream(item, "program_data_preparation").content.programPackage).outputContracts)[1].relativePath = unsafePath;
      rows(rec(item.context.artifacts.find(a => a.id === "external:receipt")!.content.record).outputs)[1].relativePath = `outputs/${unsafePath}`;
    }).join(" "), /actual complete hash-bound image bytes/);
  });

// Run only a fixed trusted toy program in an isolated temporary directory. This
// verifies the production receipt namespace, not physics or visual image quality.
for (const imagePath of ["out/nested/figure.png", "outputs/figure.png"])
  test(`real execution receipt supports the declared supplementary image at ${imagePath}`, async t => {
    const item = stages(true, imagePath).get("computation_review")!, preparation = upstream(item, "program_data_preparation");
    const programPackage = rec(preparation.content.programPackage);
    rows(programPackage.files)[0].content = [
      "import base64,json",
      "from pathlib import Path",
      'Path("result.json").write_text(json.dumps({"q": 2 * 3}) + "\\n", encoding="utf-8")',
      `Path(${JSON.stringify(imagePath)}).parent.mkdir(parents=True, exist_ok=True)`,
      `Path(${JSON.stringify(imagePath)}).write_bytes(base64.b64decode(${JSON.stringify(pngBytes.toString("base64"))}))`,
      "",
    ].join("\n");
    rehash(preparation);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-supplementary-"));
    const pythonExecutable = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
      ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
    const source: V4ExecutionSource = {
      sessionId: "v4-research-test", stageId: "program_execution", inputFingerprint: "a".repeat(64),
      packageArtifactId: preparation.id, packageArtifactSha256: preparation.sha256, inputs: [],
      programPackage: programPackage as unknown as V4ExecutionSource["programPackage"],
    };
    const service = new V4ExecutionService({ rootPath: path.join(root, "journal"), pythonExecutable,
      limits: { timeoutMs: 5000 }, resolveSource: async () => structuredClone(source) });
    t.after(async () => {
      service.dispose();
      const relative = path.relative(os.tmpdir(), root);
      assert.ok(path.isAbsolute(root) && relative && !relative.startsWith("..") && !path.isAbsolute(relative)
        && path.basename(root).startsWith("ap-v4-supplementary-"));
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });
    const scope = await service.prepare(source.sessionId);
    const run = await service.execute(source.sessionId, { requestId: "fixed-test-image", scopeSha256: scope.scopeSha256,
      executionIntent: "task_start_or_continue" });
    assert.equal(run.status, "completed", JSON.stringify(run.receipt?.issues));
    const actualReceipt = run.receipt!;
    assert.deepEqual(actualReceipt.missingOutputIds, []);
    const image = actualReceipt.outputs.find(output => output.outputId === "FIG1")!;
    assert.equal(image.relativePath, `outputs/${imagePath}`);
    assert.equal(image.sha256, executionHash(pngBytes));
    assert.deepEqual(await service.readReceiptFile(source.sessionId, run.runId, image.relativePath), pngBytes);
    const journal = await service.read(source.sessionId);
    assert.deepEqual(journal?.attempts[0].receipt, actualReceipt, "Review uses the exact persisted execution receipt.");
    const receiptArtifact = item.context.artifacts.find(a => a.id === "external:receipt")!;
    receiptArtifact.content.record = structuredClone(actualReceipt); rehash(receiptArtifact);
    assert.deepEqual(validateResearchStageContent("program_execution", upstream(item, "program_execution").content, item.context), []);
    assert.deepEqual(validateResearchStageContent("computation_review", item.result.artifacts[0].content, item.context), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
    assert.equal(auxiliary(item.result.artifacts[0].content).status, "supplementary_not_visually_reviewed");
  });

test("nonpass scientific findings remain adverse even with a correctly disclosed auxiliary image", () => {
  const item = get("computation_review"), c = item.result.artifacts[0].content;
  c.status = "failed"; c.scopeChanges = []; rows(c.checks)[0].status = "failed";
  assert.deepEqual(validateResearchStageContent("computation_review", c, item.context), []);
  assert.match(validateResearchStageDisposition(item.result, item.context).join(" "), /Nonpass scientific status/);
  item.result.disposition = "close_evidence_insufficient";
  assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
});

test("prospective negative-result and error guidance is capability-gated, with no retrospective relaxation", () => {
  const oldContract = researchAuthoringGuidance("research_target_contract", true).join(" ");
  assert.doesNotMatch(oldContract, /PROSPECTIVE TWO-SIDED QUESTION/);
  assert.match(researchAuthoringGuidance("research_target_contract", true, true).join(" "), /PROSPECTIVE TWO-SIDED QUESTION.*Do not replace.*after seeing results/s);
  assert.match(researchAuthoringGuidance("computation_review", true, true).join(" "), /SEPARATE ERROR AND OUTCOME.*tiny numerical error.*large model inconsistency/s);
  assert.match(researchAuthoringGuidance("computation_review", true, true).join(" "), /supplementary_not_visually_reviewed.*neither visual validation/s);
});
