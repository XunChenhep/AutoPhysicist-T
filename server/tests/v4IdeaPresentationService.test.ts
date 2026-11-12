/** Presentation-only integration: explicitly synthetic authorities and compiler, no network or model calls. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { decodeIdeaAssessment, prepareIdeaAssessment, IDEA_ASSESSMENT_STAGES } from "../src/v4/ideaAssessmentProtocol.js";
import { ideaPresentationContext } from "../src/v4/ideaPresentationContext.js";
import { V4PresentationService, V4PresentationIntegrityError, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION,
  V4_IDEA_PRESENTATION_RENDERER_VERSION, V4_PRESENTATION_RENDERER_VERSION, type V4PresentationReceipt } from "../src/v4/presentation.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { syntheticIdeaWire } from "./helpers/v4IdeaWireFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => sha(canonical(value));
const fakePdf = Buffer.from(`%PDF-1.7\nSYNTHETIC PRESENTATION RECEIPT TEST ONLY ${" ".repeat(600)}\n%%EOF\n`);
const stage = "novelty_context_check";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-idea-presentation-"));
  const session = { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation",
    id: "v4-idea-presentation-fixture", stageProtocolId: "manual-research-v1", ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
    artifacts: researchFixtureInitialArtifacts(), stages: {}, attempts: [] } as unknown as V4Session;
  for (const artifact of session.artifacts) session.stages[artifact.stageId] = {
    status: "accepted", acceptedArtifactIds: session.artifacts.filter(item => item.stageId === artifact.stageId).map(item => item.id),
  } as V4Session["stages"][string];
  for (const stageId of IDEA_ASSESSMENT_STAGES) {
    const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, session.artifacts), ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
      manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 32768, safetyTokens: 2048 } };
    const prepared = prepareIdeaAssessment(request, session.artifacts), inputBytes = Buffer.byteLength(prepared.prompt);
    request.preparedInput = { ...prepared, protocolId: "manual-research-v1", protocolSha256: sha("synthetic protocol fixture"),
      promptSha256: sha(prepared.prompt), inputBytes, inputTokenUpperBound: inputBytes, ...request.manualProvider!,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: session.artifacts.map(item => item.id), sourceReceipts: [] };
    const raw = JSON.stringify(syntheticIdeaWire(providedResearchTestResult(request))), result = decodeIdeaAssessment(raw, request);
    const output = result.artifacts[0], artifact = researchFixtureArtifact(output.kind, output.content, stageId);
    session.artifacts.push(artifact);
    session.stages[stageId] = { status: "accepted", acceptedArtifactIds: [artifact.id] } as V4Session["stages"][string];
    session.attempts.push({ id: request.attemptId, commandKey: `test:${stageId}`, stageId, kind: "author", modelId: request.modelId,
      ownerId: "synthetic", ownerPid: process.pid, status: "accepted", inputFingerprint: request.inputFingerprint, subject: request.subject,
      startedAt: 0, deadlineAt: 120_000, response: raw, responseSha256: sha(raw), error: null, preparedInput: request.preparedInput });
  }
  let compiles = 0;
  const services: V4PresentationService[] = [];
  const make = () => {
    const service = new V4PresentationService({ rootPath: root, readSession: async id => id === session.id ? structuredClone(session) : null,
      compiler: async () => { compiles++; return { pdf: fakePdf, log: "Injected local compiler fixture; no TeX process or model ran." }; } });
    services.push(service); return service;
  };
  const service = make();
  t.after(async () => { services.forEach(item => item.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-idea-presentation-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const directory = (receipt: V4PresentationReceipt) => path.join(root, session.id, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  const addMetadata = (index: number) => session.artifacts.push(researchFixtureArtifact("external_evidence", {
    admission: "operator_supplied", record: { category: "supporting_document", text: `Synthetic later metadata ${index}.` },
  }, "literature_survey", `external:later-metadata-${index}`));
  return { root, session, service, make, directory, addMetadata, compiles: () => compiles };
}

test("all four native Idea stages freeze display context under an independent reader version and retain exact accepted JSON/text", async t => {
  const f = await fixture(t), before = JSON.stringify(f.session);
  assert.equal(V4_IDEA_PRESENTATION_RENDERER_VERSION, `${V4_PRESENTATION_RENDERER_VERSION}-idea-reader-v1`);
  for (const stageId of IDEA_ASSESSMENT_STAGES) {
    const artifact = f.session.artifacts.find(item => item.stageId === stageId)!;
    const receipt = await f.service.render(f.session.id, stageId, { requestId: `native:${stageId}` });
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_IDEA_PRESENTATION_RENDERER_VERSION);
    assert.deepEqual(receipt.ideaSnapshot, ideaPresentationContext(f.session, artifact));
    assert.equal(receipt.ideaSnapshotSha256, hash(receipt.ideaSnapshot));
    assert.ok(receipt.ideaSnapshot!.artifactAliases.length > 0);
    assert.equal(receipt.presentationRecipeSha256, undefined, "Idea snapshots must not activate manuscript recipe budgets.");
    assert.equal(receipt.literatureSnapshot, undefined);
    const json = `${JSON.stringify(artifact.content, null, 2)}\n`;
    assert.equal((await f.service.readFile(f.session.id, stageId, receipt.attemptId, "json")).bytes.toString(), json);
    assert.ok((await f.service.readFile(f.session.id, stageId, receipt.attemptId, "text")).bytes.toString().endsWith(json));
    const tex = (await f.service.readFile(f.session.id, stageId, receipt.attemptId, "tex")).bytes.toString().replaceAll("\\allowbreak{}", "");
    assert.ok(tex.includes("Evidence directory and bibliography"), "the saved snapshot must reach the Idea renderer through the research adapter");
    assert.ok(tex.includes(receipt.ideaSnapshot!.bindingSha256), "the rendered audit binds the exact display context saved in the receipt");
    assert.deepEqual(await f.make().readViews(f.session.id, stageId), [{ ...receipt, isCurrentRecipe: true }]);
  }
  assert.equal(f.compiles(), 4); assert.equal(JSON.stringify(f.session), before);
});

test("unbound native-shaped fixtures retain the generic reader without acquiring an Idea snapshot", async t => {
  const f = await fixture(t); delete f.session.ideaAssessmentPolicy;
  const receipt = await f.service.render(f.session.id, stage, { requestId: "unbound-generic" });
  assert.equal(receipt.rendererVersion, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION);
  assert.equal(receipt.ideaSnapshot, undefined); assert.equal(receipt.ideaSnapshotSha256, undefined);
});

test("Idea snapshot hash binds request id, duplicate suppression and current-recipe views across explicit metadata refreshes", async t => {
  const f = await fixture(t), first = await f.service.render(f.session.id, stage, { requestId: "first" });
  assert.deepEqual(await f.make().render(f.session.id, stage, { requestId: "first" }), first);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "duplicate", retry: true }), /successful immutable presentation/);
  assert.equal(f.compiles(), 1);
  const manifest = path.join(f.directory(first), "manifest.json"), preserved = await fs.readFile(manifest);
  f.addMetadata(1);
  assert.deepEqual((await f.service.readViews(f.session.id, stage)).map(item => item.isCurrentRecipe), [false]);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "first" }), /already bound to another presentation payload/);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-refresh" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "refresh", retry: true });
  assert.equal(next.authoritySha256, first.authoritySha256); assert.equal(next.rendererVersion, first.rendererVersion);
  assert.equal(next.attemptNumber, 2); assert.notEqual(next.ideaSnapshotSha256, first.ideaSnapshotSha256);
  assert.deepEqual(await fs.readFile(manifest), preserved);
  assert.deepEqual((await f.make().readViews(f.session.id, stage)).map(item => item.isCurrentRecipe), [false, true]);
});

test("historical generic Idea files remain readable and upgrades or snapshot changes share the authority-wide three-attempt budget", async t => {
  const f = await fixture(t), current = await f.service.render(f.session.id, stage, { requestId: "old-fixture" });
  const old = structuredClone(current);
  old.rendererVersion = V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION;
  delete old.ideaSnapshot; delete old.ideaSnapshotSha256;
  old.payloadSha256 = sha(JSON.stringify({ sessionId: old.sessionId, stageId: stage, authoritySha256: old.authoritySha256,
    rendererVersion: old.rendererVersion, retry: false }));
  const oldDirectory = f.directory(old), currentDirectory = f.directory(current);
  assert.ok(path.resolve(oldDirectory).startsWith(`${path.resolve(f.root)}${path.sep}`));
  assert.ok(path.resolve(currentDirectory).startsWith(`${path.resolve(f.root)}${path.sep}`));
  await fs.mkdir(path.dirname(oldDirectory)); await fs.rename(currentDirectory, oldDirectory);
  await fs.writeFile(path.join(oldDirectory, "manifest.json"), JSON.stringify(old));
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  claim.receipt.rendererVersion = old.rendererVersion; claim.receipt.payloadSha256 = old.payloadSha256;
  delete claim.receipt.ideaSnapshot; delete claim.receipt.ideaSnapshotSha256;
  claim.sha256 = sha(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  const files = new Map(await Promise.all(["accepted.json", "report.txt", "report.tex", "report.pdf", "manifest.json"].map(async name =>
    [name, await fs.readFile(path.join(oldDirectory, name))] as const)));
  assert.deepEqual(await f.make().readViews(f.session.id, stage), [{ ...old, isCurrentRecipe: false }]);
  assert.deepEqual((await f.service.readFile(f.session.id, stage, old.attemptId, "pdf")).bytes, fakePdf);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-upgrade" }), /explicit retry:true/);
  const upgraded = await f.service.render(f.session.id, stage, { requestId: "upgrade", retry: true });
  assert.equal(upgraded.attemptNumber, 2); assert.equal(upgraded.rendererVersion, V4_IDEA_PRESENTATION_RENDERER_VERSION);
  f.addMetadata(1);
  const third = await f.service.render(f.session.id, stage, { requestId: "metadata-third", retry: true });
  assert.equal(third.attemptNumber, 3); assert.equal(third.authoritySha256, old.authoritySha256);
  f.addMetadata(2);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "fourth", retry: true }), /three local presentation attempts for this authority/);
  for (const [name, bytes] of files) assert.deepEqual(await fs.readFile(path.join(oldDirectory, name)), bytes);
  assert.equal(f.compiles(), 3);
});

test("Idea snapshot absence, tampering, rehashing and cross-renderer metadata fail closed in final manifests and initial claims", async t => {
  const f = await fixture(t), receipt = await f.service.render(f.session.id, stage, { requestId: "integrity" });
  const manifestPath = path.join(f.directory(receipt), "manifest.json"), manifest = await fs.readFile(manifestPath);
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), originalClaim = await fs.readFile(claimPath);
  const corruptions: Array<[string, (copy: V4PresentationReceipt) => void, RegExp]> = [
    ["unhashed change", copy => { copy.ideaSnapshot!.warning += " changed"; }, /Idea.*snapshot binding mismatch/],
    ["rehash final only", copy => { copy.ideaSnapshot!.warning += " changed"; copy.ideaSnapshotSha256 = hash(copy.ideaSnapshot); }, /final manifest identity mismatch/],
    ["missing required snapshot", copy => { delete copy.ideaSnapshot; delete copy.ideaSnapshotSha256; }, /Idea.*snapshot binding mismatch/],
    ["unrelated renderer", copy => { copy.rendererVersion = V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION; }, /Idea.*snapshot binding mismatch/],
    ["unrelated stage", copy => { copy.stageId = "literature_survey"; }, /Idea.*snapshot binding mismatch/],
  ];
  for (const [name, mutate, pattern] of corruptions) {
    const copy = structuredClone(receipt); mutate(copy); await fs.writeFile(manifestPath, JSON.stringify(copy));
    await assert.rejects(f.make().read(f.session.id, stage), pattern, name);
    await fs.writeFile(manifestPath, manifest);
  }
  const claim = JSON.parse(originalClaim.toString());
  claim.receipt.ideaSnapshot.warning += " changed"; claim.receipt.ideaSnapshotSha256 = hash(claim.receipt.ideaSnapshot);
  claim.sha256 = sha(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  await assert.rejects(f.make().read(f.session.id, stage), /final manifest identity mismatch/);
  delete claim.receipt.ideaSnapshot; delete claim.receipt.ideaSnapshotSha256;
  claim.sha256 = sha(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  await assert.rejects(f.make().render(f.session.id, "idea_confirmation", { requestId: "other-stage" }), V4PresentationIntegrityError);
  assert.equal(f.compiles(), 1, "every claim is validated before reserving another presentation");
  await fs.writeFile(claimPath, originalClaim);
  assert.deepEqual(await f.make().read(f.session.id, stage), [receipt]);
});
