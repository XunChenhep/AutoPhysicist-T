import assert from "node:assert/strict";
import test from "node:test";
import { renderResearchArtifactJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";
import { renderDataReaderBody } from "../src/services/dataReaderPresentation.js";
import { dataAuthoringRemainders } from "../src/services/dataAuthoringRemainders.js";
import { dataPresentationContext } from "../src/v4/dataPresentationContext.js";
import { renderV4ResearchArtifact } from "../src/v4/researchArtifactPresentation.js";
import { dataReaderFixture, sha } from "./helpers/v4DataReaderFixture.js";

const render = (fixture: ReturnType<typeof dataReaderFixture>) => renderResearchArtifactJsonAsLatex(fixture.artifact.content, "Data reader", { dataContext: fixture.context }).replaceAll("\\allowbreak{}", "");
test("Data reader foregrounds exact decision and input facts, distinguishes supplied unread, and moves audit hashes to appendix", () => {
  const f = dataReaderFixture(), before = JSON.stringify(f.session), tex = render(f);
  for (const marker of ["SUMMARY-SCIENCE", "data\\_required", "EXACT-RECORDED-DECISION", "EXACT-RECORDED-ISSUE", "SUPPLIED-BUT-UNREAD-LIMITATION",
    "PRIMARY-IDENTITY-AND-READING-LIMITATION", "OBLIGATION-FULL-REASON", "UNKNOWN-INPUT-CAUTION", "UNKNOWN-SCIENCE-CONCLUSION", "central", "supplied", "NEED-EXACT", "OBLIGATION-EXACT"]) assert(tex.includes(marker), marker);
  assert(tex.indexOf("SUMMARY-SCIENCE") < tex.indexOf("Input inventory"));
  assert.match(tex, /Supplied but not declared read[^\n]*A2/i);
  assert(tex.indexOf(f.context.rawResponseSha256) > tex.indexOf("Identity and authoring audit appendix"));
  assert(!tex.includes("UNREAD-SOURCE-TEXT")); assert(!tex.includes("Item 1"));
  assert.deepEqual(dataAuthoringRemainders(f.artifact.content, f.context), []);
  assert.equal(JSON.stringify(f.session), before);
});

test("Contract, Acquisition and Intake map every table field and retain complete long prose and unknown nested values", () => {
  const common = { summary: "SYNTHETIC-SUMMARY", limitations: ["EXACT-LIMITATION"], scopeChanges: [] };
  const fixtures = [
    dataReaderFixture("data_contract", { ...common, requirements: [{ dataNeedId: "NEED-EXACT", sourceIdentity: "arXiv:2501.00001v1", requiredAccess: "full_text",
      quantities: ["EXACT-QUANTITY"], unitsAndNormalization: "EXACT-UNITS", uncertaintyRequirement: "EXACT-UNCERTAINTY", domainCoverage: "EXACT-DOMAIN",
      independenceRequirement: "EXACT-INDEPENDENCE", disjointFromDataNeedIds: [], acceptanceChecks: ["EXACT-CHECK-CRITERION"], fallbackBoundary: "EXACT-FALLBACK", extra: "EXACT-EXTRA" }] }),
    dataReaderFixture("data_auto_acquisition", { ...common, acquisitions: [{ dataNeedId: "NEED-EXACT", sourceIdentity: "arXiv:2501.00001v1", accessLevel: "full_text", status: "supplied",
      evidenceArtifactIds: ["external:descriptor"], reason: "EXACT-SUPPLY-REASON-AVAILABLE-NOT-READ", extra: "EXACT-ACQUISITION-EXTRA" }] }),
    dataReaderFixture("data_intake_validation", { ...common, status: "blocked", validations: [{ dataNeedId: "NEED-EXACT", status: "unresolved", evidenceArtifactIds: ["external:descriptor"], usableSelectors: ["/text"],
      checks: [{ id: "CHECK1", subjectId: "NEED-EXACT", status: "unresolved", method: "EXACT-CHECK-METHOD", finding: "EXACT-CHECK-FINDING", evidenceIds: ["external:descriptor"], extra: "EXACT-CHECK-EXTRA" }],
      unitsAndNormalization: "EXACT-INTAKE-UNITS", uncertaintyAssessment: "EXACT-INTAKE-UNCERTAINTY", independenceAssessment: "EXACT-INTAKE-INDEPENDENCE",
      independenceStatus: "unresolved", reason: "EXACT-INTAKE-REASON", unknown: ["EXACT-INTAKE-UNKNOWN"] }] }) ];
  function strings(value: unknown): string[] { return typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []; }
  for (const f of fixtures) {
    const body = renderDataReaderBody(f.artifact.content, f.context, { literal: value => value, prose: value => value }).join("\n");
    for (const value of strings(f.science)) assert(body.includes(value), `${f.context.stageId}: ${value}`);
    assert.deepEqual(dataAuthoringRemainders(f.artifact.content, f.context), []);
  }
});

test("unknown raw fields, malformed response carriers and correction patch values remain visible without accepted status", () => {
  const f = dataReaderFixture(undefined, undefined, { newField: { newNested: "RAW-ONLY-ADVERSE-SCIENCE" } });
  assert(render(f).includes("RAW-ONLY-ADVERSE-SCIENCE"));
  assert.deepEqual(dataAuthoringRemainders(f.artifact.content, f.context), [{ path: "newField", authoredValue: { newNested: "RAW-ONLY-ADVERSE-SCIENCE" } }]);
  const context = { ...f.context, rawResponse: "UNPARSEABLE-EXACT-ORIGINAL" };
  const body = renderDataReaderBody(f.artifact.content, context, { literal: value => value, prose: value => value }).join("\n");
  assert(body.includes(context.rawResponse)); assert(body.includes("No earlier declaration is inferred"));
  context.rawResponse = JSON.stringify({ patch: { read: ["A1"], unknownPatch: "PATCH-ONLY-SCIENCE" } });
  assert(dataAuthoringRemainders(f.artifact.content, context).some(row => row.authoredValue === "PATCH-ONLY-SCIENCE"));
});

test("reader context binds exact accepted attempt and frozen aliases without importing later inventory or previous reads", () => {
  const f = dataReaderFixture(), before = JSON.stringify(f.session);
  assert.deepEqual(dataPresentationContext(f.session, f.artifact), f.context);
  assert.equal(JSON.stringify(f.session), before);
  f.session.artifacts.push({ ...structuredClone(f.unread), id: "external:later-text" });
  assert.deepEqual(dataPresentationContext(f.session, f.artifact), f.context);
  const mutations = [() => { f.session.attempts[0].response += " "; }, () => { f.evidence.content.newField = "corrupt"; },
    () => { f.session.attempts[0].preparedInput!.responseTemplate.directorySha256 = sha("different"); },
    () => { f.session.stages.data_need_check.status = "failed"; }];
  for (const mutate of mutations) {
    const previous = structuredClone(f.session); mutate();
    assert.throws(() => dataPresentationContext(f.session, f.artifact), /Data presentation/);
    Object.assign(f.session, previous); f.evidence = f.session.artifacts[0];
  }
});

test("Data reader routes only explicitly bound four-stage contexts; unrelated and tampered content retain generic recipes", () => {
  const f = dataReaderFixture();
  assert(!renderResearchArtifactJsonAsLatex(f.artifact.content, "Generic").includes("Identity and authoring audit appendix"));
  assert(!renderV4ResearchArtifact("derivation_plan", f.artifact.content, [], [], undefined, f.context).includes("Identity and authoring audit appendix"));
  const tampered = structuredClone(f.artifact.content); tampered.summary = "CHANGED-CONTENT";
  const tex = renderResearchArtifactJsonAsLatex(tampered, "Generic", { dataContext: f.context });
  assert(tex.includes("CHANGED-CONTENT")); assert(!tex.includes("Identity and authoring audit appendix"));
});

test("Data reader retains undelimited notation literally and applies the existing closed math grammar", () => {
  const f = dataReaderFixture("data_contract", { summary: String.raw`s_h T_mu + rho_h; \(x=\frac{1}{2}\); \(\input{secret}\)`, limitations: [String.raw`\write18{bad} \end{document}`], requirements: [], scopeChanges: [] });
  const tex = render(f);
  assert(tex.includes(String.raw`s\_h T\_mu + rho\_h`)); assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  assert(!tex.includes(String.raw`\input{secret}`)); assert(!tex.includes(String.raw`\write18{bad}`)); assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
});
