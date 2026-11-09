import assert from "node:assert/strict";
import test from "node:test";
import { renderDataReaderBody } from "../src/services/dataReaderPresentation.js";
import { dataAuthoringRemainders } from "../src/services/dataAuthoringRemainders.js";
import { dataPresentationContext } from "../src/v4/dataPresentationContext.js";
import { renderResearchArtifactJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";
import { dataReaderFixture, sha } from "./helpers/v4DataReaderFixture.js";

const common = { summary: "EXACT-SUMMARY", limitations: ["EXACT-UNRESOLVED-LIMITATION"], scopeChanges: [] };
const cases: Array<{ stage: string; science: Record<string, unknown>; headings: string[] }> = [
  { stage: "derivation_plan", science: { ...common, conventions: ["EXACT-CONVENTION"], steps: [{ id: "planned-step", objective: "EXACT-OBJECTIVE",
    method: "EXACT-METHOD", assumptionIds: ["dependency-original"], sourceEntryIds: ["source-original"], claimIds: ["claim-original"],
    successCriterion: "EXACT-SUCCESS-CRITERION", failureConsequence: "EXACT-FAILURE-CONSEQUENCE", unknown: { observation: "EXACT-UNKNOWN-STEP" } }],
    fatalPremiseChecks: ["EXACT-FATAL-CHECK"], numericalWorkNotYetExecuted: ["EXACT-NOT-EXECUTED"] },
  headings: ["Conventions and fixed assumptions", "Derivation steps and decision criteria", "Premise checks and failure boundaries", "Numerical work not yet executed"] },
  { stage: "derivation_execution", science: { ...common, analysis: { title: "EXACT-ANALYSIS-TITLE", summary: "EXACT-ANALYSIS-SUMMARY",
    stage: "derivation_execution", serializationStatus: "complete", derivation: "EXACT-FULL-PROOF with its adverse conclusion.", equations: ["x_h = y_mu"],
    symbolTable: ["EXACT-SYMBOL-DEFINITION"], equationConventionLock: ["EXACT-EQUATION-CONVENTION"], algebraAudit: ["EXACT-ALGEBRA-CHECK"],
    checks: ["EXACT-DERIVATION-CHECK"], coverageManifest: [{ planStepId: "planned-step", status: "unresolved", evidence: ["A1"], unresolvedReason: "EXACT-COVERAGE-GAP" }],
    sourceDependencyClosure: [{ sourceEntryId: "source-original", dependencyRole: "unresolved", reason: "EXACT-SOURCE-REASON", sourceLocator: "/equations/0", downstreamUses: ["planned-step"] }],
    sourceUseAssessments: [{ planStepId: "planned-step", sourceEntryIds: ["source-original"], use: "logical_dependency", reason: "EXACT-USE-REASON" }],
    sourceRegressionManifest: [{ targetId: "regression-one", quantityOrBehavior: "EXACT-BEHAVIOR", referenceType: "not_available", referenceValueOrBehavior: "EXACT-REFERENCE-GAP",
      sourceLocator: "/equations/0", acceptanceCriterion: "EXACT-REGRESSION-CRITERION", status: "unresolved" }], dataRequirements: ["EXACT-DATA-REQUIREMENT"],
    computationTargets: ["EXACT-COMPUTATION-TARGET"], revisionNote: "EXACT-REVISION", continuationItems: [], unknownAnalysis: { caution: "EXACT-UNKNOWN-ANALYSIS" } },
    stepResults: [{ planStepId: "planned-step", status: "conditional", fullArgument: "EXACT-CONDITIONAL-ARGUMENT", evidenceIds: ["external:descriptor"], claimIds: ["claim-original"],
      conditionalSources: [{ sourceEntryId: "source-original", assumption: "EXACT-UNVERIFIED-ASSUMPTION" }] }] },
  headings: ["Complete mathematical argument", "Plan coverage and unresolved obligations", "Source dependencies and their boundaries", "Declared source uses", "Step results and complete arguments", "Additional analysis fields"] },
  { stage: "derivation_review", science: { ...common, status: "inconclusive", checks: [{ id: "check-one", subjectId: "planned-step", status: "unresolved",
    method: "EXACT-REVIEW-METHOD", finding: "EXACT-ADVERSE-FINDING", evidenceIds: ["external:descriptor"] }],
    planStepAssessments: [{ planStepId: "planned-step", algebra: "correct", targetConsequence: "conditional", reason: "EXACT-CONDITIONAL-CONSEQUENCE", evidenceIds: ["external:descriptor"] }],
    blockingIssues: ["EXACT-BLOCKING-ISSUE"], reviewMode: "fresh_context_same_model", reviewerIdentity: "EXACT-REVIEWER", reviewedArtifactIds: ["external:descriptor"] },
  headings: ["Review checks and findings", "Review of each planned step", "Blocking Issues", "Reviewed Artifact Ids"] },
  { stage: "calculation_need_check", science: { ...common, status: "blocked", rationale: "EXACT-CALCULATION-RATIONALE", calculations: [{ id: "calculation-one", executionRole: "required",
    claimIds: ["claim-original"], objective: "EXACT-CALCULATION-OBJECTIVE", requiredDataNeedIds: ["NEED-EXACT"], acceptanceCriterion: "EXACT-CALCULATION-CRITERION" },
    { id: "diagnostic-one", executionRole: "diagnostic_only", claimIds: [], objective: "EXACT-DIAGNOSTIC-OBJECTIVE", requiredDataNeedIds: [], acceptanceCriterion: "EXACT-DIAGNOSTIC-CRITERION" }],
    nonNumericalEvidenceIds: ["external:descriptor"], unresolvedObligations: ["OBLIGATION-EXACT"] },
  headings: ["Calculation-need rationale", "Required calculations and diagnostic work", "Recorded non-numerical evidence", "Unresolved obligations"] },
];

function fixture(stage: string, science: Record<string, unknown>) {
  const f = dataReaderFixture(stage, structuredClone(science));
  Object.assign(f.directory.scientific, {
    sourceEntries: [{ ref: "F1", sourceEntryId: "source-original", artifactId: f.evidence.id }],
    planSteps: [{ ref: "P1", planStepId: "planned-step" }], claims: [{ ref: "C1", claimId: "claim-original" }],
    dependencies: [{ ref: "D1", dependencyId: "dependency-original" }],
  });
  const authored = JSON.parse(f.raw), convert = (row: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(row)) {
      const replacements: Record<string, string> = { "source-original": "F1", "planned-step": "P1", "claim-original": "C1", "dependency-original": "D1" };
      if (["sourceEntryIds", "sourceEntryId", "planStepId", "downstreamUses", "claimIds", "assumptionIds", "subjectId"].includes(key))
        row[key] = Array.isArray(value) ? value.map(item => replacements[String(item)] ?? item) : replacements[String(value)] ?? value;
      else if (Array.isArray(value)) value.forEach(item => { if (item && typeof item === "object") convert(item); });
      else if (value && typeof value === "object") convert(value as Record<string, unknown>);
    }
  };
  convert(authored);
  const raw = JSON.stringify(authored), audit = f.artifact.content.dataDerivationAssessment as Record<string, unknown>;
  audit.rawResponseSha256 = sha(raw); audit.directorySha256 = sha(JSON.stringify(f.directory));
  f.artifact.sha256 = f.hash(f.artifact.content);
  f.session.attempts[0].response = raw; f.session.attempts[0].responseSha256 = sha(raw);
  f.session.attempts[0].preparedInput!.responseTemplate.directorySha256 = audit.directorySha256;
  f.context = dataPresentationContext(f.session, f.artifact)!;
  return f;
}
const plainBody = (f: ReturnType<typeof fixture>) => renderDataReaderBody(f.artifact.content, f.context, { literal: value => value, prose: value => value }).join("\n");
function strings(value: unknown): string[] { return typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []; }

for (const { stage, science, headings } of cases) test(`${stage} reader preserves every scientific string with flowing stage sections and exact aliases`, () => {
  const f = fixture(stage, science), before = JSON.stringify(f.session), body = plainBody(f);
  for (const value of strings(science)) assert(body.includes(value), `${stage}: missing ${value}`);
  for (const title of headings) assert(body.includes(title), `${stage}: missing heading ${title}`);
  assert(!body.includes("\\begin{longtable}"), "long arguments must remain pageable paragraphs");
  assert.equal((body.match(/EXACT-UNRESOLVED-LIMITATION/g) ?? []).length, 1);
  assert.deepEqual(dataAuthoringRemainders(f.artifact.content, f.context), []);
  assert.equal(JSON.stringify(f.session), before);
  const tex = renderResearchArtifactJsonAsLatex(f.artifact.content, "Native stage reader", { dataContext: f.context });
  assert(tex.includes("Identity and authoring audit appendix"));
  assert(!tex.includes("Additional original author content"), "exact identity mapping must not repeat the author response");
});

test("an adverse native record prominently retains failed stage status independently of its completed argument", () => {
  const f = fixture(cases[1].stage, cases[1].science);
  f.context.adverseDecision = { stageStatus: "failed", kind: "evidence_insufficient", decisionAttemptId: "negative-attempt", diagnosticArtifactId: "negative-artifact", diagnosticSha256: "a".repeat(64) };
  const body = plainBody(f);
  assert.match(body, /Recorded adverse conclusion: evidence_insufficient\. This stage remains failed/);
  assert(body.indexOf("This stage remains failed") < body.indexOf("EXACT-SUMMARY"));
  assert(body.includes("EXACT-FULL-PROOF with its adverse conclusion."));
  assert(body.includes("EXACT-UNVERIFIED-ASSUMPTION"));
});

test("derivation identity deduplication retains changed strings, unknown alias-like fields, and ambiguous aliases", () => {
  const f = fixture(cases[0].stage, cases[0].science), author = JSON.parse(f.context.rawResponse);
  author.steps[0].method = "EXACT-UNMATCHED-SCIENTIFIC-PROSE";
  author.steps[0].sourceEntryIds = ["F999"];
  author.unknown = { sourceEntryIds: ["F1"], claimIds: ["C1"], text: "EXACT-UNKNOWN-AUTHOR-PROSE" };
  f.context.rawResponse = JSON.stringify(author);
  const remainder = dataAuthoringRemainders(f.artifact.content, f.context);
  assert(remainder.some(row => row.path === "steps[0].method" && row.authoredValue === "EXACT-UNMATCHED-SCIENTIFIC-PROSE"));
  assert(remainder.some(row => row.path === "steps[0].sourceEntryIds[0]" && row.authoredValue === "F999"));
  assert.deepEqual(remainder.find(row => row.path === "unknown")?.authoredValue, author.unknown);
  const body = plainBody(f);
  for (const text of ["EXACT-UNMATCHED-SCIENTIFIC-PROSE", "EXACT-UNKNOWN-AUTHOR-PROSE", "F999"]) assert(body.includes(text));
  const conflicting = fixture(cases[0].stage, cases[0].science);
  conflicting.context.identityAliases.push({ ref: "F1", field: "sourceEntryId", value: "different-source" });
  assert(dataAuthoringRemainders(conflicting.artifact.content, conflicting.context).some(row => row.path === "steps[0].sourceEntryIds[0]" && row.authoredValue === "F1"));
});

test("exact evidence spellings, scalar list shorthand and scope aliases are compared without hiding unmatched scientific changes", () => {
  const f = fixture(cases[3].stage, { ...cases[3].science, scopeChanges: [{ kind: "claim", id: "claim-original", status: "unresolved", reason: "SCOPE-REASON", evidenceIds: ["external:descriptor"] }] });
  const author = JSON.parse(f.context.rawResponse);
  author.calculations[0].claimIds = "C1";
  author.scopeChanges[0].id = "C1";
  author.nonNumericalEvidenceIds = ["A1:external:descriptor"];
  f.context.rawResponse = JSON.stringify(author);
  assert.deepEqual(dataAuthoringRemainders(f.artifact.content, f.context), []);
  author.scopeChanges[0].reason = "F1";
  f.context.rawResponse = JSON.stringify(author);
  assert(dataAuthoringRemainders(f.artifact.content, f.context).some(row => row.path === "scopeChanges[0].reason" && row.authoredValue === "F1"));
});

test("literal frozen identities take precedence over alias collisions, while unknown nested scientific values remain visible", () => {
  const f = fixture(cases[0].stage, { ...cases[0].science, unknownScience: { sourceEntryIds: ["source-original"], measured: 0.125, applicable: false, residual: null } });
  const author = JSON.parse(f.context.rawResponse);
  author.unknownScience.sourceEntryIds = ["F1"];
  f.context.rawResponse = JSON.stringify(author);
  f.context.identityAliases.push({ ref: "F2", field: "sourceEntryId", value: "F1" });
  const remainder = dataAuthoringRemainders(f.artifact.content, f.context);
  assert(remainder.some(row => row.path === "steps[0].sourceEntryIds[0]" && row.authoredValue === "F1"), "literal F1 cannot be reinterpreted as a different frozen identity");
  assert(remainder.some(row => row.path === "unknownScience.sourceEntryIds[0]" && row.authoredValue === "F1"), "unknown fields cannot inherit a native reference mapping");
  const body = plainBody(f);
  for (const value of ["0.125", "false", "null", "F1"]) assert(body.includes(value));
});

test("derivation math follows the existing safe notation grammar and preserves long prose without truncation", () => {
  const proof = `${"EXACT-LONG-PROOF-PARAGRAPH ".repeat(150)}END-OF-PROOF`;
  const f = fixture("derivation_execution", { ...common, analysis: { derivation: proof, equations: [String.raw`x_h = y_mu; \(x=\frac{1}{2}\); \(\input{secret}\)`] }, stepResults: [] });
  const body = plainBody(f); assert(body.includes(proof));
  const tex = renderResearchArtifactJsonAsLatex(f.artifact.content, "Native derivation", { dataContext: f.context }).replaceAll("\\allowbreak{}", "");
  assert(tex.includes(String.raw`x\_h = y\_mu`)); assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  assert(!tex.includes(String.raw`\input{secret}`)); assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
  assert.equal((body.match(/END-OF-PROOF/g) ?? []).length, 1);
});
