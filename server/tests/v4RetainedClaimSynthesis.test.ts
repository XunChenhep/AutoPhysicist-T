/** Fix pack 7: retained claims must be supported by the accepted Evidence Synthesis.
 * (a) Evidence Synthesis with contributionStatus supported rejects a retained claim it does not assess supported, unless this
 *     same response withdraws or blocks it in scopeChanges (projected scope), while central/minimum-contribution rules stay;
 * (b) Manuscript Draft reports one dedicated issue when the accepted synthesis left a retained claim unsupported, and keeps
 *     the older exact-cover/subset checks when every retained claim is supported;
 * (c) the prepared evidence_synthesis prompt carries exactly one RETAINED CLAIMS paragraph and no other stage's prompt does.
 * In-memory accepted stage chain only (same shape as v4EvidenceIntegrity.test.ts / v4ContextEconomyV2.test.ts): synthetic
 * toy algebra, a real fixture execution receipt, no provider, network, filesystem or session store. No science is certified. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, validateResearchStageDisposition, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { projectResearchScope, researchRecord as rec, researchRows as rows, researchStrings as strings } from "../src/v4/scientificScope.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { CONTEXT_ECONOMY_BINDING } from "../src/v4/contextEconomyPolicy.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest,
  researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const RESEARCH_STAGES = Object.keys(RESEARCH_STAGE_SCHEMAS);
const OPTIONAL = "C3", OPTIONAL_DEPENDENCY = "X3", OPTIONAL_OBLIGATION = "R6";
/** Exact engine wording (scientificValidation.ts, evidence_synthesis / manuscript_draft cases). */
const synthesisIssue = (ids: string[]) => `Retained claims [${ids}] are not assessed supported but stay retained; withdraw or block them in scopeChanges (an optional claim may be withdrawn with its reason) or assess them supported, because Manuscript Draft and Final Report list exactly the retained claims and require every one of them supported.`;
const manuscriptIssue = (ids: string[]) => `Retained claims [${ids}] are not supported by the accepted Evidence Synthesis and were not withdrawn or blocked there, so no manuscript can either list or omit them; this is repaired at Evidence Synthesis, not here.`;
const SYNTHESIS_PREFIX = "Retained claims [C3] are not assessed supported but stay retained; withdraw or block them in scopeChanges";
const MANUSCRIPT_PREFIX = "Retained claims [C3] are not supported by the accepted Evidence Synthesis and were not withdrawn or blocked there";
const OLDER_COVER = /^Manuscript retained claims must cover exact accepted IDs/;
/** subset()/sameIds() print the IDs a correction must NOT delete on their own trailing line, which
 *  rejectedReferenceIds drops before tokenizing. These mirror the exact emitted bytes, newlines included,
 *  so the marker itself is pinned and cannot drift silently from the extractor that reads it. */
const REFERENCE = (label: string, ids: string[]) =>
  `\nreference only, no ID on this line is licensed for deletion: ${label} ${JSON.stringify(ids)}\n`;
const OLDER_SUBSET = (unknown: string[], accepted: string[]) => `Manuscript supported claims must be distinct accepted IDs; unknown ${JSON.stringify(unknown)}.${REFERENCE("accepted", accepted)}`;
const REPEATED_SUBSET = (repeated: string[]) => `Manuscript supported claims must be distinct IDs.${REFERENCE("repeated", repeated)}`;
const COVER = (extra: string[], missing: string[]) => `Manuscript retained claims must cover exact accepted IDs${extra.length ? `; unexpected ${JSON.stringify(extra)}` : ""}${missing.length ? "; add the missing IDs shown on the reference line below" : ""}.${missing.length ? REFERENCE("missing", missing) : ""}`;
const ANY_SUBSET = /^Manuscript supported claims must be distinct/;
const MINIMUM_CONTRIBUTION = "Supported contribution must retain every frozen minimum-contribution claim and dependency.";
const CLOSURE_REQUIRED = "Loss of the frozen central target or minimum contribution requires explicit scientific closure, not silent downgrade.";
const RETAINED_PARAGRAPH = "RETAINED CLAIMS: Manuscript Draft and Final Report list exactly the retained claims and require every retained claim to be supported by this synthesis. That requirement holds only while you keep contributionStatus=supported: there, a retained claim you cannot assess supported must be withdrawn or blocked here in scopeChanges (an optional claim may be withdrawn or blocked with its reason; withdrawing or blocking a central or minimum-contribution claim is a closure, not advance), otherwise no manuscript can be accepted. A claim event is also owed, under either contributionStatus, when an invalid dependency reaches a still-active claim, which the engine reports as its own scope issue. Otherwise, under contributionStatus=insufficient, which cannot advance, a still-retained claim assessed insufficient is an accepted honest record: an unfulfilled obligation or a permanently unavailable prerequisite is not by itself a reason to emit an event, and inventing one permanently drops that claim from the projected retained set, so the engine's recorded status then reports a withdrawal or block you never decided. When an event is owed, block a claim whose prerequisite failed or is permanently unavailable and withdraw a claim you are retracting; neither restores the claim, a withdrawn claim can never be relabelled, and a claim that any accepted event blocks or withdraws, here or earlier, must carry that same status value in its claimAssessments[] row.";
const RETAINED_PREFIX = "RETAINED CLAIMS: Manuscript Draft and Final Report list exactly the retained claims";

/** How the accepted Evidence Synthesis of the chain treats the optional claim C3 (none = the contract has no C3 at all). */
type Variant = "none" | "retain_unsupported" | "withdraw" | "block";
interface StageCase { request: V4ProviderRequest; result: V4StageResult; context: ResearchValidationContext }
const content = (item: StageCase) => item.result.artifacts[0].content;
const validate = (stageId: string, item: StageCase) => validateResearchStageContent(stageId, content(item), item.context);
const disposition = (item: StageCase) => validateResearchStageDisposition(item.result, item.context);
const upstream = (item: StageCase, kind: string) => item.context.artifacts.find(a => a.kind === kind)!;
const claimEvent = (status: "withdrawn" | "blocked") => ({ kind: "claim", id: OPTIONAL, status, reason: `Optional comparison ${status}: its computation was never executed.`, evidenceIds: [] });
function assessOptional(c: Record<string, unknown>, status: string) {
  c.claimAssessments = [...rows(c.claimAssessments).filter(row => row.claimId !== OPTIONAL),
    { claimId: OPTIONAL, status, reason: "The optional comparison computation was never executed in this synthetic fixture.", evidenceIds: [] }];
}
/** Complete accepted chain idea_generation..final_report; `context.artifacts` of each case is the closure that stage received. */
function chain(variant: Variant): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(), cases = new Map<string, StageCase>();
  for (const stageId of RESEARCH_STAGES) {
    // Engine-observed receipts are local_mechanical (as in v4ContextEconomyV2.test.ts); Program Execution prepares only with one admitted.
    if (stageId === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
    const request = researchFixtureRequest(stageId, structuredClone(artifacts)), result = providedResearchTestResult(request), c = result.artifacts[0].content;
    if (variant !== "none") {
      if (stageId === "research_target_contract") {
        // An optional claim on an unexecuted optional computation; never withdrawn upstream, so it stays retained into Evidence Synthesis.
        const contract = rec(c.claimEvidenceContract);
        contract.claims = [...rows(contract.claims), { id: OPTIONAL, role: "optional", statement: "Optional comparison.", dependencyIds: [OPTIONAL_DEPENDENCY],
          successCriterion: "Declared optional comparison", evidenceRequirementIds: [OPTIONAL_OBLIGATION] }];
        contract.dependencies = [...rows(contract.dependencies), { id: OPTIONAL_DEPENDENCY, kind: "computation", description: "Optional computation.", dependsOn: ["A1"], status: "unresolved", evidenceIds: [] }];
        contract.obligations = [...rows(contract.obligations), { id: OPTIONAL_OBLIGATION, type: "computation", claimIds: [OPTIONAL], description: "Optional comparison.", acceptanceCriterion: "Declared independent comparison." }];
      }
      if (stageId === "calculation_need_check") c.unresolvedObligations = [...strings(c.unresolvedObligations), OPTIONAL_OBLIGATION];
      if (stageId === "evidence_synthesis") {
        assessOptional(c, variant === "retain_unsupported" ? "insufficient" : variant === "withdraw" ? "withdrawn" : "blocked");
        const obligation = rows(c.obligationAssessments).find(row => row.obligationId === OPTIONAL_OBLIGATION)!;
        obligation.status = "unresolved"; obligation.evidenceIds = [];
        if (variant !== "retain_unsupported") c.scopeChanges = [claimEvent(variant === "withdraw" ? "withdrawn" : "blocked")];
      }
    }
    // Same additions as v4EvidenceIntegrity.test.ts so the chain answers the integrity-aware validator.
    if (stageId === "programming_plan") {
      const source = request.artifacts.find(a => a.kind === "source_formula_ledger")!;
      for (const algorithm of rows(c.algorithms)) algorithm.sourceBindings = [{ artifactId: source.id, sha256: source.sha256, locator: "/equations/0" }];
    }
    if (stageId === "computation_review") {
      c.reviewedArtifactIds = [...c.reviewedArtifactIds as string[], "programming_plan:programming_plan", "calculation_need_check:calculation_need_check"];
      for (const assessment of rows(c.outputAssessments)) Object.assign(assessment, { evidenceUse: "eligible_for_claims", evidenceUseReason: "Exact toy result with valid source and controls." });
    }
    cases.set(stageId, { request, result, context: { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(a => a.id),
      verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts), allowSupplementaryOutputs: true, allowEvidenceIntegrity: true } });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stageId));
  }
  return cases;
}
const chains = { none: chain("none"), retain_unsupported: chain("retain_unsupported"), withdraw: chain("withdraw"), block: chain("block") };
const copy = (variant: Variant, stageId: string): StageCase => structuredClone(chains[variant].get(stageId)!);
/** The scope this response projects: accepted closure plus the pending response, exactly as the validator computes it. */
const projectedRetained = (stageId: string, item: StageCase) => projectResearchScope([...item.context.artifacts,
  { id: `${stageId}:pending`, stageId, kind: item.result.artifacts[0].kind, content: content(item), sha256: "pending", author: "externally_supplied" }]).retainedClaimIds;

test("fixture sanity: C3 is an optional claim retained into Evidence Synthesis; every chain passes the validator at its unchanged stages", () => {
  for (const variant of ["retain_unsupported", "withdraw", "block"] as const) {
    const item = copy(variant, "evidence_synthesis"), scope = projectResearchScope(item.context.artifacts);
    assert.deepEqual(scope.retainedClaimIds, ["C1", OPTIONAL], variant);
    assert.equal(scope.claims.find(claim => claim.id === OPTIONAL)?.role, "optional");
    assert.equal(scope.dependencyStatuses[OPTIONAL_DEPENDENCY], "unresolved");
    assert.deepEqual(scope.minimumContributionClaimIds, ["C1"]);
    assert.equal(content(item).contributionStatus, "supported");
    assert.equal(upstream(item, "computation_review").content.status, "passed");
  }
  assert.deepEqual(projectResearchScope(copy("none", "evidence_synthesis").context.artifacts).retainedClaimIds, ["C1"]);
  for (const variant of ["none", "withdraw", "block"] as const) for (const stageId of ["computation_review", "evidence_synthesis", "manuscript_draft"]) {
    const item = copy(variant, stageId);
    assert.deepEqual(validate(stageId, item), [], `${variant} ${stageId}`); assert.deepEqual(disposition(item), [], `${variant} ${stageId}`);
  }
});

test("(a) a supported synthesis that leaves the optional claim retained but not assessed supported is rejected with exactly the retained-claims issue", () => {
  const item = copy("retain_unsupported", "evidence_synthesis");
  assert.deepEqual(rows(content(item).scopeChanges), []);
  assert.deepEqual(projectedRetained("evidence_synthesis", item), ["C1", OPTIONAL]);
  const issues = validate("evidence_synthesis", item);
  assert.deepEqual(issues, [synthesisIssue([OPTIONAL])]);
  assert.ok(issues[0].startsWith(SYNTHESIS_PREFIX));
  // An assessment status alone (blocked/withdrawn) is not a scope event: the claim stays retained and the same issue fires.
  for (const status of ["blocked", "withdrawn"]) {
    const labelled = copy("retain_unsupported", "evidence_synthesis"); assessOptional(content(labelled), status);
    assert.deepEqual(validate("evidence_synthesis", labelled), [synthesisIssue([OPTIONAL])], status);
  }
  // The unchanged accepted chain is not affected: the issue names only the optional claim, never the supported central one.
  assert.doesNotMatch(issues.join("\n"), /\[C1/);
});

test("(a) withdrawing or blocking the optional claim in this response's scopeChanges removes it from the projected retained set and clears the issue", () => {
  for (const status of ["withdrawn", "blocked"] as const) {
    const item = copy("retain_unsupported", "evidence_synthesis");
    content(item).scopeChanges = [claimEvent(status)]; assessOptional(content(item), status);
    assert.deepEqual(projectedRetained("evidence_synthesis", item), ["C1"], status);
    assert.deepEqual(validate("evidence_synthesis", item), [], status);
    assert.deepEqual(disposition(item), [], status);
    // The projection follows scopeChanges, not the assessment label: with the event alone, only the older status-preservation rule remains.
    const eventOnly = copy("retain_unsupported", "evidence_synthesis"); content(eventOnly).scopeChanges = [claimEvent(status)];
    assert.deepEqual(projectedRetained("evidence_synthesis", eventOnly), ["C1"], status);
    assert.deepEqual(validate("evidence_synthesis", eventOnly), [`Claim ${OPTIONAL} assessment must preserve its withdrawn/blocked scope status.`], status);
  }
});

test("(a) the retained-claims rule fires only for a supported contribution; an insufficient synthesis keeps the gap without that issue", () => {
  const item = copy("retain_unsupported", "evidence_synthesis"), c = content(item);
  c.contributionStatus = "insufficient"; c.contributionReason = "The optional comparison was never executed; the central toy result stands.";
  item.result.disposition = "close_evidence_insufficient"; item.result.decision.reviewStatus = "complete";
  assert.deepEqual(projectedRetained("evidence_synthesis", item), ["C1", OPTIONAL]);
  assert.deepEqual(validate("evidence_synthesis", item), []);
  assert.deepEqual(disposition(item), []);
});

test("(a) the central / minimum-contribution claim cannot be withdrawn to satisfy the rule: the existing closure rules stay", () => {
  const retained = copy("none", "evidence_synthesis"), c = content(retained);
  c.claimAssessments = [{ claimId: "C1", status: "insufficient", reason: "Synthetic: central claim not assessed supported.", evidenceIds: [] }];
  const issues = validate("evidence_synthesis", retained);
  assert.ok(issues.includes(synthesisIssue(["C1"])), issues.join("\n"));
  assert.ok(issues.includes(MINIMUM_CONTRIBUTION), issues.join("\n"));
  const withdrawn = copy("none", "evidence_synthesis"), w = content(withdrawn);
  w.scopeChanges = [{ kind: "claim", id: "C1", status: "withdrawn", reason: "Synthetic: illicit withdrawal of the central claim.", evidenceIds: [] }];
  w.claimAssessments = [{ claimId: "C1", status: "withdrawn", reason: "Synthetic withdrawn central claim.", evidenceIds: [] }];
  assert.deepEqual(projectedRetained("evidence_synthesis", withdrawn), []);
  const afterWithdrawal = validate("evidence_synthesis", withdrawn);
  assert.equal(afterWithdrawal.some(issue => issue.startsWith("Retained claims [")), false, "no retained claim is left to report");
  assert.deepEqual(afterWithdrawal, [MINIMUM_CONTRIBUTION]);
  assert.deepEqual(disposition(withdrawn), [CLOSURE_REQUIRED]);
});

test("(b) an accepted synthesis that left C3 retained and unsupported yields the single dedicated manuscript issue, whether the draft lists or omits C3", () => {
  const accepted = upstream(copy("retain_unsupported", "manuscript_draft"), "evidence_synthesis").content;
  assert.equal(accepted.contributionStatus, "supported");
  assert.deepEqual(rows(accepted.claimAssessments).map(row => [row.claimId, row.status]), [["C1", "supported"], [OPTIONAL, "insufficient"]]);
  assert.deepEqual(rows(accepted.scopeChanges), []);
  for (const retainedClaimIds of [["C1"], ["C1", OPTIONAL], [OPTIONAL]]) {
    const item = copy("retain_unsupported", "manuscript_draft"); content(item).retainedClaimIds = retainedClaimIds;
    assert.deepEqual(projectResearchScope(item.context.artifacts).retainedClaimIds, ["C1", OPTIONAL]);
    const issues = validate("manuscript_draft", item);
    assert.deepEqual(issues, [manuscriptIssue([OPTIONAL])], JSON.stringify(retainedClaimIds));
    assert.ok(issues[0].startsWith(MANUSCRIPT_PREFIX));
    assert.equal(issues.some(issue => OLDER_COVER.test(issue)), false, "older exact-cover message must not accompany the dedicated issue");
    assert.equal(issues.some(issue => ANY_SUBSET.test(issue)), false, "older subset message must not accompany the dedicated issue");
  }
});

test("(b) when every retained claim is supported the older exact-cover and subset checks apply unchanged", () => {
  const cases: Array<[Variant, string[], string[]]> = [
    ["none", ["C1"], []],
    ["none", ["C1", "C9"], [COVER(["C9"], []), OLDER_SUBSET(["C9"], ["C1"])]],
    ["none", ["C1", "C1"], [`Manuscript retained claims contains duplicate IDs.${REFERENCE("repeated", ["C1"])}`, REPEATED_SUBSET(["C1"])]],
    ["withdraw", ["C1"], []],
    ["withdraw", ["C1", OPTIONAL], [COVER([OPTIONAL], []), OLDER_SUBSET([OPTIONAL], ["C1"])]],
    ["withdraw", [OPTIONAL], [COVER([OPTIONAL], ["C1"]), OLDER_SUBSET([OPTIONAL], ["C1"])]],
    ["block", ["C1"], []],
    ["block", ["C1", OPTIONAL], [COVER([OPTIONAL], []), OLDER_SUBSET([OPTIONAL], ["C1"])]],
  ];
  for (const [variant, retainedClaimIds, expected] of cases) {
    const item = copy(variant, "manuscript_draft"); content(item).retainedClaimIds = retainedClaimIds;
    assert.deepEqual(projectResearchScope(item.context.artifacts).retainedClaimIds, ["C1"], variant);
    const issues = validate("manuscript_draft", item);
    assert.deepEqual(issues, expected, `${variant} ${JSON.stringify(retainedClaimIds)}`);
    assert.equal(issues.some(issue => issue.startsWith("Retained claims [")), false, `${variant}: no dedicated issue when every retained claim is supported`);
    if (!expected.length) assert.deepEqual(disposition(item), []);
  }
});

const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, flowHardeningPolicy: { ...FLOW_HARDENING_BINDING },
  contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
  contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING }, evidenceIntegrityPolicy: { ...EVIDENCE_INTEGRITY_BINDING } };
function requestAt(variant: Variant, stageId: string, bound: boolean): V4ProviderRequest {
  const base = chains[variant].get(stageId)!.request;
  return { ...structuredClone(base), ...(bound ? bindings : {}), manualProvider: fixedManualProvider(base.modelId) };
}
/** Literature Survey has no research value schema; the same request shape as v4ContextEconomyV2.test.ts requestAt. */
function literatureRequest(): V4ProviderRequest {
  const artifacts = [...chains.none.get("idea_generation")!.request.artifacts, researchFixtureArtifact("reference_intake", { summary: "Synthetic reference intake; no scientific content." })];
  const base = researchFixtureRequest("idea_generation", artifacts);
  return { ...base, stageId: "literature_survey", attemptId: "attempt:literature_survey", requiredArtifactKinds: ["literature_survey"],
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, manualProvider: fixedManualProvider(base.modelId) };
}
const retainedParagraphs = (prompt: string) => prompt.split("\n\n").filter(paragraph => paragraph.startsWith(RETAINED_PREFIX));

test("(c) the prepared evidence_synthesis prompt contains exactly one RETAINED CLAIMS paragraph, bound or unbound, in every chain", () => {
  for (const variant of ["none", "retain_unsupported", "withdraw"] as const) for (const bound of [false, true]) {
    const request = requestAt(variant, "evidence_synthesis", bound), before = JSON.stringify(request);
    const prepared = manualResearchProtocol.prepare(request);
    assert.deepEqual(retainedParagraphs(prepared.prompt), [RETAINED_PARAGRAPH], `${variant} bound=${bound}`);
    assert.equal(prepared.prompt.split("RETAINED CLAIMS:").length, 2, `${variant} bound=${bound}: exactly one occurrence`);
    assert.equal(JSON.stringify(request), before, "the request is not mutated");
    // The paragraph is prompt text, not a template field the author could echo back.
    assert.equal(JSON.stringify(prepared.responseTemplate).includes("RETAINED CLAIMS:"), false);
  }
});

test("(c) no other stage's prepared prompt contains the RETAINED CLAIMS paragraph", () => {
  const sourceStages = ["reference_intake", "source_resolution_digest", "source_formula_ledger"];
  const others = RESEARCH_STAGES.filter(stageId => stageId !== "evidence_synthesis");
  assert.deepEqual([...sourceStages, "literature_survey", ...RESEARCH_STAGES], [...V4_STAGE_IDS], "the loop below covers every non-source workflow stage");
  const prepared: string[] = [];
  for (const stageId of others) for (const bound of [false, true]) {
    const prompt = manualResearchProtocol.prepare(requestAt("retain_unsupported", stageId, bound)).prompt;
    assert.deepEqual(retainedParagraphs(prompt), [], `${stageId} bound=${bound}`);
    assert.equal(prompt.includes(RETAINED_PREFIX), false, `${stageId} bound=${bound}`);
    prepared.push(stageId);
  }
  const literature = manualResearchProtocol.prepare(literatureRequest()).prompt;
  assert.equal(literature.includes(RETAINED_PREFIX), false, "literature_survey");
  assert.deepEqual([...new Set(prepared)], others);
});
