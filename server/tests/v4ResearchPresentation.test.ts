import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4PresentationService, V4PresentationNotFoundError, V4PresentationIntegrityError, V4_PRESENTATION_STAGE_IDS,
  V4_PRESENTATION_RENDERER_VERSION, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION } from "../src/v4/presentation.js";
import { v4PresentationStage, renderV4ResearchArtifact } from "../src/v4/researchArtifactPresentation.js";
import { renderResearchArtifactJsonAsLatex, escapeSourceAuthorityLatexText } from "../src/services/sourceAuthorityLatexRenderer.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";

const fakePdf = Buffer.from(`%PDF-1.7\nSYNTHETIC RECEIPT TEST BYTES ONLY ${" ".repeat(600)}\n%%EOF\n`);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-research-presentation-test-"));
  const store = new V4SessionStore(path.join(root, "science"));
  const controller = new V4Controller({ store, provider: { mode: "simulation", complete: async () => { throw new Error("Presentation cannot call a scientific author."); } } });
  const initial = await controller.create({ seed: { syntheticPresentationFixtureOnly: true } });
  const before = JSON.stringify(await store.read(initial.id));
  // Presentation authority fixtures test projection/hash gates only; they do not claim scientific acceptance.
  const session: V4Session = structuredClone(initial);
  session.stageProtocolId = "manual-research-v1";
  for (const stageId of V4_PRESENTATION_STAGE_IDS) {
    const mapping = v4PresentationStage(stageId), content = { summary: `Synthetic ${mapping.label} view.`,
      fieldWithMath: String.raw`The complete conditional equation is \(q=2r\).`,
      exactUnsafeText: String.raw`Literal \input{never-read-this-file} and \write18{never-run-this-command}.`,
      extraAcceptedFields: { falseValue: false, nullValue: null, emptyString: "", emptyArray: [], emptyObject: {}, uniqueLastValue: "END-MARKER-UNTRUNCATED" } };
    const artifact: V4Artifact = { id: `${stageId}:${mapping.artifactKind}`, stageId, kind: mapping.artifactKind, content,
      sha256: hash(canonical(content)), author: "simulated_api" };
    session.artifacts.push(artifact); session.stages[stageId].status = "accepted"; session.stages[stageId].acceptedArtifactIds = [artifact.id];
  }
  let compiles = 0;
  const service = new V4PresentationService({ rootPath: path.join(root, "presentations"), readSession: async id => id === session.id ? structuredClone(session) : null,
    compiler: async () => { compiles++; return { pdf: fakePdf, log: "Synthetic compiler receipt; no TeX process was launched." }; } });
  t.after(async () => { service.dispose(); controller.dispose(); assert.equal(JSON.stringify(await store.read(initial.id)), before);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-research-presentation-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { root, session, service, compiles: () => compiles };
}

test("all registered accepted non-source stages publish exact JSON, TeX and PDF through the existing immutable receipt service", async t => {
  const f = await fixture(t), snapshot = JSON.stringify(f.session);
  const stages = V4_PRESENTATION_STAGE_IDS.filter(stage => !["source_resolution_digest", "source_formula_ledger"].includes(stage));
  assert.equal(stages.length, 23);
  for (const stage of stages) {
    const mapping = v4PresentationStage(stage);
    const artifact = f.session.artifacts.find(item => item.stageId === stage && item.kind === mapping.artifactKind)!;
    assert.deepEqual(await f.service.read(f.session.id, stage), []);
    const receipt = await f.service.render(f.session.id, stage, { requestId: `render-${stage}` });
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.artifactId, artifact.id); assert.equal(receipt.authoritySha256, artifact.sha256);
    const json = await f.service.readFile(f.session.id, stage, receipt.attemptId, "json");
    assert.equal(json.bytes.toString("utf8"), `${JSON.stringify(artifact.content, null, 2)}\n`);
    const tex = (await f.service.readFile(f.session.id, stage, receipt.attemptId, "tex")).bytes.toString("utf8");
    assert(tex.includes(escapeSourceAuthorityLatexText(mapping.label)));
    assert(tex.includes("END-MARKER-UNTRUNCATED")); assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{q=2r}`));
    assert(!tex.includes(String.raw`\input{never-read-this-file}`)); assert(!tex.includes(String.raw`\write18{never-run-this-command}`));
    assert.equal(tex.match(/\\begin\{document\}/g)?.length, 1);
    assert.equal(receipt.scientificAuthorityChanged, false); assert.equal(receipt.attemptNumber, 1);
  }
  assert.equal(f.compiles(), stages.length); assert.equal(JSON.stringify(f.session), snapshot);
});

test("nonmatching artifact kinds, IDs, accepted bindings and content hashes cannot be presented", async t => {
  for (const fault of ["kind", "id", "binding", "hash", "not-accepted"]) await t.test(fault, async sub => {
    const f = await fixture(sub), stage = "idea_generation", artifact = f.session.artifacts.find(item => item.kind === "idea_board")!;
    if (fault === "kind") artifact.kind = "idea_generation";
    if (fault === "id") artifact.id = "idea_generation:forged";
    if (fault === "binding") f.session.stages[stage].acceptedArtifactIds = [];
    if (fault === "hash") artifact.content.summary = "Unhashed altered science";
    if (fault === "not-accepted") f.session.stages[stage].status = "not_started";
    await assert.rejects(f.service.render(f.session.id, stage, { requestId: "forged-render" }),
      fault === "kind" || fault === "not-accepted" ? V4PresentationNotFoundError : V4PresentationIntegrityError);
    assert.equal(f.compiles(), 0); await assert.rejects(fs.stat(path.join(f.root, "presentations")), { code: "ENOENT" });
  });
});

test("generic research renderer preserves all deeply nested values without executing arbitrary TeX", () => {
  const dangerous = String.raw`\end{document}\input{/secret}\write18{command}\csname input\endcsname`;
  let nested: Record<string, unknown> = { leaf: "DEEP-LEAF-IS-STILL-PRESENT", dangerous };
  for (let index = 0; index < 35; index++) nested = { nested };
  const content = { title: dangerous, text: String.raw`Safe math \(x=\frac{1}{2}\), unsafe math \(\input{secret}\), no truncation.`, nested };
  const before = JSON.stringify(content), tex = renderResearchArtifactJsonAsLatex(content, String.raw`Research \input{title}`);
  assert.equal(JSON.stringify(content), before); assert.equal(tex, renderResearchArtifactJsonAsLatex(content, String.raw`Research \input{title}`));
  assert(tex.replaceAll("\\allowbreak{}", "").includes("DEEP-LEAF-IS-STILL-PRESENT")); assert(tex.includes("Complete nested JSON value")); assert(!tex.includes("presentation depth limit"));
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  assert(!tex.includes(String.raw`\input{`)); assert(!tex.includes(String.raw`\write18{`)); assert(!tex.includes(String.raw`\csname input`));
  assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
});

test("official stage aliases resolve without inventing alternate workflow or artifact names", () => {
  assert.deepEqual(v4PresentationStage("idea_generation"), { id: "idea_generation", artifactKind: "idea_board", label: "Idea Generation" });
  assert.deepEqual(v4PresentationStage("research_target_contract"), { id: "research_target_contract", artifactKind: "research_contract_bundle", label: "Research Contract" });
  assert.match(renderV4ResearchArtifact("final_report", { report: "Complete synthetic report." }), /Final Report/);
  assert.throws(() => v4PresentationStage("invented_stage"), /binding/);
});

test("native Idea reader appendix preserves exact JSON and text while printing scientific fields only once", async t => {
  const f = await fixture(t), stage = "idea_confirmation";
  const author = { action: "advance", read: "all", reason: "An authored provisional selection, not an independent pass.",
    synthesisQuestion: "UNIQUE-SCIENTIFIC-QUESTION: compare z_h and C_s^2.", selectedCandidateIds: ["I4", "I3"],
    unsupportedMetadata: { warning: "COMPLETE-QUARANTINE: keep this adverse text." } };
  const raw = JSON.stringify(author), content = { synthesisQuestion: author.synthesisQuestion, selectedCandidateIds: author.selectedCandidateIds,
    ideaAssessment: { schemaVersion: "v4-idea-assessment-v1", policy: { ...IDEA_ASSESSMENT_BINDING }, directorySha256: "a".repeat(64),
      rawResponse: raw, rawResponseSha256: hash(raw), mergedResponseJson: raw,
      quarantinedRows: [{ path: "unsupportedMetadata", rawJson: JSON.stringify(author.unsupportedMetadata), reason: "Not accepted as evidence." }],
      boundary: "mechanical authoring/copy binding only; scientific acceptance and publication candidacy are not inferred" } };
  const artifact = f.session.artifacts.find(item => item.stageId === stage)!;
  artifact.content = content; artifact.sha256 = hash(canonical(content));
  const before = JSON.stringify(f.session), json = `${JSON.stringify(content, null, 2)}\n`;
  const receipt = await f.service.render(f.session.id, stage, { requestId: "native-reader" });
  assert.equal(receipt.rendererVersion, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION);
  assert.equal((await f.service.readFile(f.session.id, stage, receipt.attemptId, "json")).bytes.toString(), json);
  assert((await f.service.readFile(f.session.id, stage, receipt.attemptId, "text")).bytes.toString().endsWith(json));
  const tex = (await f.service.readFile(f.session.id, stage, receipt.attemptId, "tex")).bytes.toString().replaceAll("\\allowbreak{}", "");
  assert.equal(tex.split("UNIQUE-SCIENTIFIC-QUESTION").length - 1, 1);
  assert.equal(tex.split("COMPLETE-QUARANTINE").length - 1, 1);
  assert(tex.indexOf("Authoring audit appendix") > tex.indexOf("UNIQUE-SCIENTIFIC-QUESTION"));
  assert.equal(JSON.stringify(f.session), before);
});

for (const [historicalVersion, stage] of [
  ["v4-research-presentation-v5-local_deterministic_json_to_tex-v12", "idea_confirmation"],
  ["v4-research-presentation-v5-local_deterministic_json_to_tex-v13", "source_resolution_digest"],
  ["v4-research-presentation-v5-local_deterministic_json_to_tex-v13-research-reader-v1", "final_report"],
]) test(`reader upgrade retains exact shipped ${historicalVersion} files for ${stage}`, async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, stage, { requestId: "historical-generic-fixture" });
  const old = { ...receipt, rendererVersion: historicalVersion };
  old.payloadSha256 = hash(JSON.stringify({ sessionId: old.sessionId, stageId: stage, authoritySha256: old.authoritySha256,
    rendererVersion: old.rendererVersion, retry: false }));
  const base = path.join(f.root, "presentations", f.session.id, stage, old.authoritySha256);
  const oldDirectory = path.join(base, old.rendererVersion, old.attemptId);
  await fs.mkdir(path.dirname(oldDirectory));
  // Historical recipe fixture, confined to the synthetic test root; no real records are edited.
  await fs.rename(path.join(base, receipt.rendererVersion, receipt.attemptId), oldDirectory);
  await fs.writeFile(path.join(oldDirectory, "manifest.json"), JSON.stringify(old));
  const claimPath = path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json");
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  claim.receipt.rendererVersion = old.rendererVersion; claim.receipt.payloadSha256 = old.payloadSha256;
  claim.sha256 = hash(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  const before = new Map(await Promise.all(["accepted.json", "report.txt", "report.tex", "report.pdf", "compile.log", "manifest.json"].map(async name => [name, await fs.readFile(path.join(oldDirectory, name))] as const)));
  const scientificBefore = JSON.stringify(f.session);
  assert.deepEqual(await f.service.readViews(f.session.id, stage), [{ ...old, isCurrentRecipe: false }]);
  assert.deepEqual((await f.service.readFile(f.session.id, stage, old.attemptId, "pdf")).bytes, fakePdf);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-new-recipe" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "explicit-reader-upgrade", retry: true });
  assert.equal(next.rendererVersion, stage === "source_resolution_digest" ? V4_PRESENTATION_RENDERER_VERSION : V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION);
  assert.equal(next.attemptNumber, 2);
  assert.equal(next.authoritySha256, old.authoritySha256);
  assert.deepEqual((await f.service.readViews(f.session.id, stage)).map(item => item.isCurrentRecipe), [false, true]);
  for (const [name, bytes] of before) assert.deepEqual(await fs.readFile(path.join(oldDirectory, name)), bytes);
  assert.equal(JSON.stringify(f.session), scientificBefore);
  await fs.writeFile(path.join(oldDirectory, "report.pdf"), Buffer.from("Altered historical PDF"));
  await assert.rejects(f.service.readFile(f.session.id, stage, old.attemptId, "pdf"), /immutable manifest/);
  await fs.writeFile(path.join(oldDirectory, "report.pdf"), before.get("report.pdf")!);
});

test("limited Final Report native export deduplicates only its reader view while preserving exact JSON, text and research authority", async t => {
  const f = await fixture(t);
  const keys = ["originalRequest", "actualTarget", "completedWork", "unexecutedWork", "evidenceAssessment", "failuresAndUncertainty", "nextSteps"];
  const sections = Object.fromEntries(keys.map((key, index) => [key, `FIXTURE-SECTION-${index}: complete synthetic paragraph.`]));
  const unresolvedIssues = ["FIXTURE-UNRESOLVED: no scientific verdict is supplied by this test."];
  const content = { schemaVersion: "v4-limited-final-report-v1", outcome: "evidence_insufficient", sections,
    evidenceIds: ["fixture:source"], unresolvedIssues, nextActions: ["FIXTURE-ACTION: inspect original records."], publicationReady: false,
    report: ["FINAL REPORT — API-AUTHORED LIMITED DELIVERY", "Not a candidate-paper acceptance or independent review.",
      ...keys.map(key => `${key}\n${sections[key]}`), "Bound unresolved issues", ...unresolvedIssues].join("\n\n"),
    deliveryMode: "api_authored_limited", scientificAcceptance: false };
  const artifact = f.session.artifacts.find(item => item.id === "final_report:final_report")!;
  artifact.content = content; artifact.sha256 = hash(canonical(content)); artifact.author = "externally_supplied";
  const snapshot = JSON.stringify(f.session), acceptedJson = `${JSON.stringify(content, null, 2)}\n`;
  const receipt = await f.service.render(f.session.id, "final_report", { requestId: "limited-reader-view" });
  assert.equal(receipt.status, "succeeded"); assert.equal(receipt.authoritySha256, artifact.sha256);
  assert.equal(receipt.scientificAuthorityChanged, false); assert.equal(f.compiles(), 1);
  const json = (await f.service.readFile(f.session.id, "final_report", receipt.attemptId, "json")).bytes.toString("utf8");
  const text = (await f.service.readFile(f.session.id, "final_report", receipt.attemptId, "text")).bytes.toString("utf8");
  const tex = (await f.service.readFile(f.session.id, "final_report", receipt.attemptId, "tex")).bytes.toString("utf8").replaceAll("\\allowbreak{}", "");
  assert.equal(json, acceptedJson); assert.ok(text.endsWith(acceptedJson));
  assert.equal(JSON.parse(json).report, content.report, "the engine-materialized report string is not rewritten");
  for (const marker of [...keys.map((_, index) => `FIXTURE-SECTION-${index}`), "FIXTURE-UNRESOLVED", "FIXTURE-ACTION"])
    assert.equal(tex.split(marker).length - 1, 1, `${marker} is shown once without changing the originals`);
  assert.ok(tex.includes("\\section*{Original request}")); assert.ok(tex.includes("\\section*{Audit appendix}"));
  assert.ok(!tex.includes("\\section*{report}")); assert.equal(JSON.stringify(f.session), snapshot);
});

test("native Literature snapshots bind presentation metadata, retain originals and permit only explicit append after a metadata recipe change", async t => {
  const f = await fixture(t), stage = "literature_survey", artifact = f.session.artifacts.find(item => item.stageId === stage)!;
  const raw = JSON.stringify({ summary: "BIBLIOGRAPHY-FIXTURE", read: "all" });
  artifact.content = { summary: "BIBLIOGRAPHY-FIXTURE", references: [{ evidenceArtifactId: "external:missing", locator: "/text", accessLevel: "abstract" }],
    literatureAssessment: { schemaVersion: "v4-literature-assessment-v1", directorySha256: "0".repeat(64), rawResponse: raw, rawResponseSha256: hash(raw), mergedResponseJson: raw } };
  artifact.sha256 = hash(canonical(artifact.content));
  const before = JSON.stringify(f.session), json = `${JSON.stringify(artifact.content, null, 2)}\n`;
  const receipt = await f.service.render(f.session.id, stage, { requestId: "literature-snapshot" });
  assert.equal(receipt.literatureSnapshot?.references[0].status, "unavailable");
  assert.equal(receipt.literatureSnapshotSha256, hash(canonical(receipt.literatureSnapshot)));
  assert.equal((await f.service.readFile(f.session.id, stage, receipt.attemptId, "json")).bytes.toString(), json);
  assert((await f.service.readFile(f.session.id, stage, receipt.attemptId, "text")).bytes.toString().endsWith(json));
  const tex = (await f.service.readFile(f.session.id, stage, receipt.attemptId, "tex")).bytes.toString();
  assert(tex.includes("Bibliographic title not available in bound evidence"));
  const directory = path.join(f.root, "presentations", f.session.id, stage, artifact.sha256, receipt.rendererVersion, receipt.attemptId);
  const manifestPath = path.join(directory, "manifest.json"), claimPath = path.join(f.root, "presentations", f.session.id, "claims", "claim-1.json");
  const old = structuredClone(receipt);
  old.literatureSnapshot!.warning = "Historical exact snapshot before a display metadata refresh.";
  old.literatureSnapshotSha256 = hash(canonical(old.literatureSnapshot));
  await fs.writeFile(manifestPath, JSON.stringify(old));
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  claim.receipt.literatureSnapshot = old.literatureSnapshot; claim.receipt.literatureSnapshotSha256 = old.literatureSnapshotSha256;
  claim.sha256 = hash(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  const preserved = await fs.readFile(manifestPath);
  assert.equal((await f.service.readViews(f.session.id, stage))[0].isCurrentRecipe, false);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-metadata-refresh" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "explicit-metadata-refresh", retry: true });
  assert.equal(next.attemptNumber, 2); assert.equal(next.authoritySha256, receipt.authoritySha256);
  assert.deepEqual(await fs.readFile(manifestPath), preserved);
  assert.deepEqual((await f.service.readViews(f.session.id, stage)).map(item => item.isCurrentRecipe), [false, true]);
  old.literatureSnapshot!.warning = "Unhashed tamper"; await fs.writeFile(manifestPath, JSON.stringify(old));
  await assert.rejects(f.service.read(f.session.id, stage), /snapshot binding mismatch/);
  old.literatureSnapshotSha256 = hash(canonical(old.literatureSnapshot)); await fs.writeFile(manifestPath, JSON.stringify(old));
  await assert.rejects(f.service.read(f.session.id, stage), /final manifest identity mismatch/, "rehashing a changed final snapshot cannot replace the initial binding");
  await fs.writeFile(manifestPath, preserved);
  claim.receipt.literatureSnapshot = old.literatureSnapshot; claim.receipt.literatureSnapshotSha256 = old.literatureSnapshotSha256;
  claim.sha256 = hash(JSON.stringify(claim.receipt)); await fs.writeFile(claimPath, JSON.stringify(claim));
  await assert.rejects(f.service.read(f.session.id, stage), /final manifest identity mismatch/, "changing only the initial snapshot cannot replace the final binding");
  assert.equal(JSON.stringify(f.session), before);
});
