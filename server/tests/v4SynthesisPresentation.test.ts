/** Mechanical presentation tests with synthetic science and compiler bytes. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4PresentationService, V4PresentationIntegrityError, V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION,
  V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION, type V4PresentationReceipt } from "../src/v4/presentation.js";
import { synthesisPresentationContext, synthesisPresentationContentHash as hash, synthesisReaderContextMatchesArtifact } from "../src/v4/synthesisPresentationContext.js";
import { renderV4ResearchArtifact } from "../src/v4/researchArtifactPresentation.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";

const stageId = "evidence_synthesis";
const historicalSynthesisRendererVersion = "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-evidence-synthesis-adverse-reader-v1";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fakePdf = Buffer.from(`%PDF-1.7\nSYNTHETIC COMPILER OUTPUT ONLY ${" ".repeat(600)}\n%%EOF\n`);
const artifact = (id: string, kind: string, content: Record<string, unknown>, author: V4Artifact["author"] = "externally_supplied"): V4Artifact =>
  ({ id, kind, stageId, content, sha256: hash(content), author });

function scienceFixture() {
  const evidence = artifact("external:source", "external_evidence", { title: "SYNTHETIC-READ-DESCRIPTOR", text: "TEST INPUT ONLY" });
  const science = { summary: String.raw`BOUNDED-CONDITIONAL-RESULT \(q=2r\).`, contributionStatus: "insufficient",
    contributionReason: "MISSING-DECISIVE-COMPARISON", limitations: ["NO-PUBLICATION-READINESS"], scopeChanges: [],
    claimAssessments: [{ claimId: "C1", status: "insufficient", reason: "EXACT-CLAIM-LIMIT", evidenceIds: [evidence.id] }],
    dependencyAssessments: [{ dependencyId: "D1", status: "unresolved", reason: "EXACT-DEPENDENCY-LIMIT", evidenceIds: [evidence.id] }],
    obligationAssessments: [{ obligationId: "O1", status: "unresolved", reason: "EXACT-OBLIGATION-LIMIT", evidenceIds: [evidence.id] }],
    provenanceDistinctions: ["NO-COMPUTATION-PERFORMED"], unknownScience: { finalValue: "EXACT-UNKNOWN-LAST-SCIENCE",
      literalUnsafe: String.raw`\input{secret}\write18{command}` } };
  const main = artifact(`${stageId}:${stageId}`, stageId, science);
  const response = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId, disposition: "close_evidence_insufficient",
    artifacts: [{ kind: stageId, content: science }], decision: { summary: "EXACT-ORIGINAL-BOUNDARY-EXPLANATION",
      reviewStatus: "complete", readArtifactIds: [evidence.id], evidenceIds: [evidence.id], blockingIssues: ["OPEN-BOUNDARY-ISSUE"],
      unresolvedIssues: ["EXACT-UNRESOLVED-ISSUE"], remainingClaims: "insufficient", remainingContribution: "insufficient" },
    unknownAuthorField: "EXACT-UNKNOWN-ENVELOPE-FIELD" };
  const raw = JSON.stringify(response), attemptId = "accepted-synthesis-attempt", reason = "MECHANICAL-RECORDED-REASON";
  const issue = { stageId, kind: "evidence_insufficient" as const, reason, decisionAttemptId: attemptId };
  const diagnostic = artifact(`${stageId}:workflow_downgrade:1`, "workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
    authoredResponse: raw, responseSha256: sha(raw), scientificAcceptance: false }, "local_mechanical");
  const session = { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-synthesis-reader-fixture",
    stageProtocolId: "manual-research-v1", forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    stages: { [stageId]: { status: "failed", acceptedArtifactIds: [main.id], reason, requests: 1 } }, artifacts: [evidence, main, diagnostic],
    forwardCompletion: { outcome: "evidence_insufficient", issues: [issue] }, totalRequests: 1,
    attempts: [{ id: attemptId, stageId, kind: "author", status: "accepted", response: raw, responseSha256: sha(raw),
      preparedInput: { protocolId: "manual-research-v1", prompt: "SYNTHETIC-PROMPT", promptSha256: sha("SYNTHETIC-PROMPT"),
        readArtifactIds: [evidence.id], responseTemplate: { templateKind: "descriptive_schema_not_a_scientific_answer",
          envelope: { schemaVersion: "autophysicist-v4-stage-result-v1", stageId } } } }] } as unknown as V4Session;
  return { session, main, evidence, diagnostic, response, raw };
}

async function fixture(t: TestContext) {
  const f = scienceFixture(), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-synthesis-presentation-"));
  let compiles = 0;
  const services: V4PresentationService[] = [];
  const make = () => {
    const service = new V4PresentationService({ rootPath: root, readSession: async id => id === f.session.id ? structuredClone(f.session) : null,
      compiler: async () => { compiles++; return { pdf: fakePdf, log: "Synthetic receipt only: no TeX, scientific author or retrieval was called." }; } });
    services.push(service); return service;
  };
  t.after(async () => { services.forEach(service => service.dispose());
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-synthesis-presentation-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const directory = (receipt: V4PresentationReceipt) => path.join(root, receipt.sessionId, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  return { ...f, root, make, service: make(), directory, compiles: () => compiles };
}

/** Synthetic history only: real claims and presentation directories are never migrated. */
async function seedHistoricalSynthesis(f: Awaited<ReturnType<typeof fixture>>, receipt: V4PresentationReceipt) {
  const old = { ...receipt, rendererVersion: historicalSynthesisRendererVersion };
  old.payloadSha256 = sha(JSON.stringify({ sessionId: old.sessionId, stageId: old.stageId, authoritySha256: old.authoritySha256,
    rendererVersion: old.rendererVersion, retry: false, synthesisSnapshotSha256: old.synthesisSnapshotSha256 }));
  const claimPath = path.join(f.root, f.session.id, "claims", `claim-${old.attemptNumber}.json`);
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  claim.receipt.rendererVersion = old.rendererVersion; claim.receipt.payloadSha256 = old.payloadSha256;
  claim.sha256 = sha(JSON.stringify(claim.receipt));
  const currentDirectory = f.directory(receipt), historicalDirectory = f.directory(old);
  assert.equal(path.dirname(path.resolve(f.root)), path.resolve(os.tmpdir()));
  assert.match(path.basename(f.root), /^v4-synthesis-presentation-/);
  for (const directory of [currentDirectory, historicalDirectory])
    assert(path.resolve(directory).startsWith(`${path.resolve(f.root)}${path.sep}`));
  await fs.mkdir(path.dirname(historicalDirectory), { recursive: true });
  await fs.rename(currentDirectory, historicalDirectory);
  await fs.writeFile(path.join(historicalDirectory, "manifest.json"), JSON.stringify(old));
  await fs.writeFile(claimPath, JSON.stringify(claim));
  return old;
}

test("exact v13 adverse synthesis files stay readable and unchanged when the current recipe is explicitly appended", async t => {
  const f = await fixture(t), before = JSON.stringify(f.session);
  const old = await seedHistoricalSynthesis(f, await f.service.render(f.session.id, stageId, { requestId: "historical-v13" }));
  const names = ["accepted.json", "report.txt", "report.tex", "report.pdf", "compile.log", "manifest.json"];
  const saved = new Map(await Promise.all(names.map(async name => [name, await fs.readFile(path.join(f.directory(old), name))] as const)));
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), claimBytes = await fs.readFile(claimPath);
  assert.deepEqual(await f.make().readViews(f.session.id, stageId), [{ ...old, isCurrentRecipe: false }]);
  for (const [kind, name] of [["json", "accepted.json"], ["text", "report.txt"], ["tex", "report.tex"], ["pdf", "report.pdf"], ["log", "compile.log"]] as const)
    assert.deepEqual((await f.make().readFile(f.session.id, stageId, old.attemptId, kind)).bytes, saved.get(name));
  await assert.rejects(f.service.render(f.session.id, stageId, { requestId: "implicit-upgrade" }), /explicit retry:true/);
  assert.equal(f.compiles(), 1);
  const next = await f.service.render(f.session.id, stageId, { requestId: "explicit-upgrade", retry: true });
  assert.equal(next.rendererVersion, V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION); assert.equal(next.attemptNumber, 2);
  assert.equal(next.authoritySha256, old.authoritySha256); assert.deepEqual(next.synthesisSnapshot, old.synthesisSnapshot);
  assert.deepEqual((await f.make().readViews(f.session.id, stageId)).map(row => row.isCurrentRecipe), [false, true]);
  for (const [name, bytes] of saved) assert.deepEqual(await fs.readFile(path.join(f.directory(old), name)), bytes);
  assert.deepEqual(await fs.readFile(claimPath), claimBytes);
  assert.equal(JSON.stringify(f.session), before); assert.equal(f.compiles(), 2);
});

test("exact recorded insufficient synthesis gets a separate immutable reader without changing science", async t => {
  const f = await fixture(t), before = JSON.stringify(f.session), context = synthesisPresentationContext(f.session, f.main)!;
  assert(synthesisReaderContextMatchesArtifact(f.main.content, context));
  const receipt = await f.service.render(f.session.id, stageId, { requestId: "recorded-adverse" });
  assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION);
  assert.deepEqual(receipt.synthesisSnapshot, context); assert.equal(receipt.synthesisSnapshotSha256, hash(context));
  assert.equal(context.rawResponse, f.raw); assert.equal(context.adverseDecision.scientificAcceptance, false);
  assert.equal(receipt.scientificAuthorityChanged, false); assert.equal(receipt.dataSnapshot, undefined);
  const json = (await f.service.readFile(f.session.id, stageId, receipt.attemptId, "json")).bytes.toString();
  assert.equal(json, `${JSON.stringify(f.main.content, null, 2)}\n`);
  assert.match((await f.service.readFile(f.session.id, stageId, receipt.attemptId, "text")).bytes.toString(), /Recorded adverse stage JSON.*stage remains failed/);
  const tex = (await f.service.readFile(f.session.id, stageId, receipt.attemptId, "tex")).bytes.toString();
  for (const marker of ["Evidence insufficient. Stage not scientifically accepted.", "EXACT-CLAIM-LIMIT", "EXACT-DEPENDENCY-LIMIT",
    "EXACT-OBLIGATION-LIMIT", "MISSING-DECISIVE-COMPARISON", "NO-COMPUTATION-PERFORMED", "EXACT-UNKNOWN-LAST-SCIENCE",
    "EXACT-ORIGINAL-BOUNDARY-EXPLANATION", "EXACT-UNKNOWN-ENVELOPE-FIELD", "MECHANICAL-RECORDED-REASON"])
    assert(tex.includes(marker), marker);
  assert(tex.indexOf("Stage not scientifically accepted") < tex.indexOf("BOUNDED-CONDITIONAL-RESULT"));
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{q=2r}`));
  assert(!tex.includes(String.raw`\input{secret}`)); assert(!tex.includes(String.raw`\write18{command}`));
  assert(!tex.includes("Deterministic reader presentation of accepted research fields"));
  assert.deepEqual(await f.make().readViews(f.session.id, stageId), [{ ...receipt, isCurrentRecipe: true }]);
  assert.equal((await f.make().readFileLocation(f.session.id, stageId, receipt.attemptId, "pdf")).sha256, receipt.files.pdf!.sha256);
  assert.deepEqual(await f.make().render(f.session.id, stageId, { requestId: "recorded-adverse" }), receipt);
  await assert.rejects(f.service.render(f.session.id, stageId, { requestId: "duplicate" }), /successful immutable presentation/);
  assert.equal(JSON.stringify(f.session), before); assert.equal(f.compiles(), 1);
});

test("lawful final repaired or continued responses bind the decision attempt rather than earlier stage history", () => {
  for (const kind of ["author", "scientific_repair", "format_repair", "transport_retry", "artifact_access", "continuation"] as const) {
    const f = scienceFixture(); f.session.attempts[0].kind = kind;
    f.session.attempts.unshift({ ...structuredClone(f.session.attempts[0]), id: "prior-attempt", status: "rejected", response: "prior invalid answer" });
    f.diagnostic.content.rejectedResponseDiagnostics = [{ attemptId: "prior-attempt", issues: ["FORMATTING-ONLY-TEST-HISTORY"] }];
    f.diagnostic.sha256 = hash(f.diagnostic.content);
    const context = synthesisPresentationContext(f.session, f.main)!;
    assert.equal(context.attemptId, "accepted-synthesis-attempt"); assert.equal(context.rawResponse, f.raw);
    assert.deepEqual(context.diagnosticMetadata.rejectedResponseDiagnostics, f.diagnostic.content.rejectedResponseDiagnostics);
    assert(synthesisReaderContextMatchesArtifact(f.main.content, context));
  }
});

type F = ReturnType<typeof scienceFixture>;
const rehashDiagnostic = (f: F) => { f.diagnostic.sha256 = hash(f.diagnostic.content); };
const rebindRaw = (f: F) => { const raw = JSON.stringify(f.response), attempt = f.session.attempts[0];
  attempt.response = raw; attempt.responseSha256 = sha(raw); f.diagnostic.content.authoredResponse = raw;
  f.diagnostic.content.responseSha256 = sha(raw); rehashDiagnostic(f); };
test("failed synthesis permission cannot be obtained by stale, mismatched, unaccepted or tampered bindings", async t => {
  const changes: Array<[string, (f: F) => void]> = [
    ["not recorded", f => { f.session.stages[stageId].acceptedArtifactIds = []; }],
    ["technical failure", f => { f.session.forwardCompletion!.issues[0].kind = "technical_stop"; }],
    ["other scientific failure", f => { f.session.forwardCompletion!.issues[0].kind = "invalid_premise"; }],
    ["missing issue", f => { f.session.forwardCompletion!.issues = []; }],
    ["duplicate issue", f => { f.session.forwardCompletion!.issues.push(structuredClone(f.session.forwardCompletion!.issues[0])); }],
    ["stale stage reason", f => { f.session.stages[stageId].reason = "changed"; }],
    ["wrong decision attempt", f => { f.session.forwardCompletion!.issues[0].decisionAttemptId = "other"; }],
    ["duplicate attempt id", f => { f.session.attempts.push(structuredClone(f.session.attempts[0])); }],
    ["unaccepted attempt", f => { f.session.attempts[0].status = "rejected"; }],
    ["wrong attempt stage", f => { f.session.attempts[0].stageId = "derivation_review"; }],
    ["unhashed raw response", f => { f.session.attempts[0].response += " "; }],
    ["prompt tamper", f => { f.session.attempts[0].preparedInput!.prompt += " "; }],
    ["wrong template stage", f => { (f.session.attempts[0].preparedInput!.responseTemplate.envelope as Record<string, unknown>).stageId = "derivation_review"; }],
    ["raw content differs", f => { f.response.artifacts[0].content = { ...f.response.artifacts[0].content, summary: "changed" }; rebindRaw(f); }],
    ["wrong disposition with rehashed raw", f => { f.response.disposition = "advance"; rebindRaw(f); }],
    ["incomplete boundary", f => { f.response.decision.reviewStatus = "unreviewed"; rebindRaw(f); }],
    ["reading not supplied", f => { f.session.attempts[0].preparedInput!.readArtifactIds = []; }],
    ["duplicate supplied id", f => { f.session.attempts[0].preparedInput!.readArtifactIds.push(f.evidence.id); }],
    ["unread citation", f => { f.response.decision.evidenceIds = ["external:unread"]; rebindRaw(f); }],
    ["source tamper", f => { f.evidence.content.text = "modified"; }],
    ["unhashed artifact", f => { f.main.content.summary = "changed"; }],
    ["duplicate artifact", f => { f.session.artifacts.push(structuredClone(f.main)); }],
    ["local science", f => { f.main.author = "local_mechanical"; }],
    ["missing diagnostic", f => { f.session.artifacts = f.session.artifacts.filter(a => a !== f.diagnostic); }],
    ["wrong diagnostic id", f => { f.diagnostic.id = `${stageId}:workflow_downgrade:2`; }],
    ["duplicate diagnostic", f => { f.session.artifacts.push(structuredClone(f.diagnostic)); }],
    ["unhashed downgrade", f => { f.diagnostic.content.reason = "changed"; }],
    ["rehashed wrong diagnostic reason", f => { f.diagnostic.content.reason = "changed"; rehashDiagnostic(f); }],
    ["rehashed replaced response", f => { f.diagnostic.content.authoredResponse = "{}"; rehashDiagnostic(f); }],
    ["rehashed scientific acceptance", f => { f.diagnostic.content.scientificAcceptance = true; rehashDiagnostic(f); }],
    ["rehashed wrong diagnostic attempt", f => { f.diagnostic.content.decisionAttemptId = "other"; rehashDiagnostic(f); }],
  ];
  for (const [name, change] of changes) await t.test(name, async sub => {
    const f = await fixture(sub); change(f);
    await assert.rejects(f.service.render(f.session.id, stageId, { requestId: "forged" }), V4PresentationIntegrityError);
    assert.equal(f.compiles(), 0); assert.deepEqual(await fs.readdir(f.root), []);
  });
});

for (const historical of [false, true]) test(`${historical ? "historical v13" : "current"} receipt and file readback rejects altered snapshots even when hashes are recomputed`, async t => {
  const f = await fixture(t), rendered = await f.service.render(f.session.id, stageId, { requestId: "readback" });
  const receipt = historical ? await seedHistoricalSynthesis(f, rendered) : rendered;
  const manifestPath = path.join(f.directory(receipt), "manifest.json"), saved = await fs.readFile(manifestPath);
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), savedClaim = await fs.readFile(claimPath);
  const rebindSnapshot = (copy: V4PresentationReceipt) => {
    copy.synthesisSnapshot!.bindingSha256 = hash({ ...copy.synthesisSnapshot, bindingSha256: "" });
    copy.synthesisSnapshotSha256 = hash(copy.synthesisSnapshot);
  };
  const changes: Array<[string, (copy: V4PresentationReceipt) => void]> = [
    ["missing snapshot", copy => { delete copy.synthesisSnapshot; delete copy.synthesisSnapshotSha256; }],
    ["renderer substitution", copy => { copy.rendererVersion = V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION; }],
    ["session substitution", copy => { copy.synthesisSnapshot!.sessionId = "v4-other"; rebindSnapshot(copy); }],
    ["raw changed", copy => { copy.synthesisSnapshot!.rawResponse += " "; }],
    ["wrong artifact", copy => { copy.synthesisSnapshot!.authoritySha256 = "f".repeat(64); rebindSnapshot(copy); }],
    ["scientific acceptance changed", copy => { (copy.synthesisSnapshot!.adverseDecision as Record<string, unknown>).scientificAcceptance = true; rebindSnapshot(copy); }],
    ["fully rehashed final warning", copy => { copy.synthesisSnapshot!.warning += " changed"; rebindSnapshot(copy); }],
  ];
  for (const [name, change] of changes) {
    const copy = structuredClone(receipt); change(copy); await fs.writeFile(manifestPath, JSON.stringify(copy));
    await assert.rejects(f.make().read(f.session.id, stageId), V4PresentationIntegrityError, name);
    await assert.rejects(f.make().readFileLocation(f.session.id, stageId, receipt.attemptId, "pdf"), V4PresentationIntegrityError, name);
    await fs.writeFile(manifestPath, saved);
  }
  // Rehashing both journal and manifest still cannot replace the live attempt snapshot.
  const copy = structuredClone(receipt); copy.synthesisSnapshot!.preparedInputSha256 = "f".repeat(64); rebindSnapshot(copy);
  const claim = JSON.parse(savedClaim.toString()); claim.receipt.synthesisSnapshot = copy.synthesisSnapshot;
  claim.receipt.synthesisSnapshotSha256 = copy.synthesisSnapshotSha256; claim.sha256 = sha(JSON.stringify(claim.receipt));
  await fs.writeFile(manifestPath, JSON.stringify(copy)); await fs.writeFile(claimPath, JSON.stringify(claim));
  await assert.rejects(f.make().readFile(f.session.id, stageId, receipt.attemptId, "pdf"), /current recorded attempt binding/);
  await fs.writeFile(manifestPath, saved); await fs.writeFile(claimPath, savedClaim);
  assert.deepEqual(await f.make().readViews(f.session.id, stageId), [{ ...receipt, isCurrentRecipe: !historical }]);
  f.session.attempts[0].preparedInput!.prompt += " new";
  f.session.attempts[0].preparedInput!.promptSha256 = sha(f.session.attempts[0].preparedInput!.prompt);
  await assert.rejects(f.make().read(f.session.id, stageId), /current recorded attempt binding/);
  assert.equal(f.compiles(), 1);
});

test("reader refuses mismatched adverse content instead of silently falling back to an accepted generic label", () => {
  const f = scienceFixture(), context = synthesisPresentationContext(f.session, f.main)!;
  assert.throws(() => renderV4ResearchArtifact(stageId, { ...f.main.content, summary: "changed" }, [], [], undefined, undefined, context), /exact bound/);
  const forged = structuredClone(context); forged.adverseDecision.reason = "changed";
  assert.throws(() => renderV4ResearchArtifact(stageId, f.main.content, [], [], undefined, undefined, forged), /exact bound/);
});

test("accepted generic synthesis retains its existing renderer and does not acquire an adverse snapshot", async t => {
  const f = await fixture(t); f.session.stages[stageId].status = "accepted";
  const receipt = await f.service.render(f.session.id, stageId, { requestId: "generic" });
  assert.equal(receipt.rendererVersion, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION);
  assert.equal(receipt.synthesisSnapshot, undefined);
});
