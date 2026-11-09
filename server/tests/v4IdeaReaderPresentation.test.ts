import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { renderResearchArtifactJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import type { IdeaPresentationContext } from "../src/v4/ideaPresentationContext.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const context: IdeaPresentationContext = { bindingSha256: "a".repeat(64), artifactAliases: [
  { ref: "A7", artifactId: "external:one", sha256: "b".repeat(64), label: "Complete primary text" }],
  candidates: [{ id: "I1", title: "BOUND-CANDIDATE-TITLE" }], sourceEntries: [{ ref: "F1", sourceEntryId: "formula:one" }],
  references: [{ evidenceArtifactId: "external:one", aliases: ["L20"], title: "BOUND-PAPER-TITLE", authors: ["AUTHOR-NAME"],
    year: "2025", sourceUrl: "https://arxiv.org/abs/2501.00001v1", accessLevel: "full_text", status: "bound", issues: [] }], warning: "No reading upgrade." };
function native(content: Record<string, unknown>) {
  const raw = JSON.stringify({ action: "advance", read: ["A7"], reason: "AUTHOR-REASON", evidence: ["A7"], issues: [] });
  return { ...content, ideaAssessment: { schemaVersion: "v4-idea-assessment-v1", policy: IDEA_ASSESSMENT_BINDING,
    directorySha256: "c".repeat(64), rawResponse: raw, rawResponseSha256: hash(raw), mergedResponseJson: raw,
    quarantinedRows: [], boundary: "mechanical authoring/copy binding only; scientific acceptance and publication candidacy are not inferred" } };
}
const render = (value: unknown) => renderResearchArtifactJsonAsLatex(value, "Idea reader", { ideaContext: context }).replaceAll("\\allowbreak{}", "");

test("native Idea reader foregrounds title, status, limitations and bound evidence without upgrading actual access", () => {
  const value = native({ summary: "SUMMARY", searchCoverage: "supplied_material_only", assessments: [{ candidateId: "I1", status: "reserve",
    overlap: "KNOWN-OVERLAP", distinctDelta: "UNPROVEN-DELTA", decisiveRisks: ["UNREAD-THEOREM"],
    closestWorks: [{ evidenceArtifactId: "external:one", accessLevel: "abstract", locator: "/text", limitation: "ACTUAL-ABSTRACT-ONLY" }],
    evidenceIds: ["external:one"] }], additionalAdverseField: "EXTRA-ADVERSE-CONTENT" });
  const before = JSON.stringify(value), tex = render(value);
  assert.equal(JSON.stringify(value), before);
  for (const marker of ["BOUND-CANDIDATE-TITLE", "reserve", "KNOWN-OVERLAP", "UNPROVEN-DELTA", "UNREAD-THEOREM", "BOUND-PAPER-TITLE", "AUTHOR-NAME", "ACTUAL-ABSTRACT-ONLY", "EXTRA-ADVERSE-CONTENT", "L20", "external:one"]) assert(tex.includes(marker), marker);
  assert(tex.indexOf("reserve") < tex.indexOf("KNOWN-OVERLAP"));
  assert(tex.indexOf("ACTUAL-ABSTRACT-ONLY") < tex.indexOf("Supplied access: full"));
  assert(!tex.includes("Item 1"));
});

test("contract projects exact copies once but preserves a distinct assessed target and all unknown fields", () => {
  const target = { question: "UNIQUE-TARGET-QUESTION", model: "FIXED-MODEL", extra: "UNKNOWN-TARGET-CONTENT" };
  const value = native({ target, targetNovelty: { assessedTarget: structuredClone(target), status: "provisional", unresolvedIssues: ["DECISIVE-GAP"] },
    claimEvidenceContract: { targetQuestion: target.question, minimumContribution: { description: "MINIMUM-CONTRIBUTION" },
      dependencies: [{ id: "D1", kind: "novelty", status: "unresolved", description: "UNRESOLVED-DEPENDENCY", evidenceIds: [] }],
      claims: [{ id: "C1", statement: "CLAIM-STATEMENT", dependencyIds: ["D1"] }], obligations: [{ id: "O1", description: "OBLIGATION" }],
      stopConditions: ["STOP-CONDITION"], unknown: { nested: "UNKNOWN-CONTRACT-CONTENT" } } });
  const tex = render(value);
  assert.equal(tex.split(target.question).length - 1, 1);
  assert.equal(tex.split("FIXED-MODEL").length - 1, 1);
  for (const marker of ["provisional", "unresolved", "DECISIVE-GAP", "UNRESOLVED-DEPENDENCY", "UNKNOWN-TARGET-CONTENT", "UNKNOWN-CONTRACT-CONTENT", "STOP-CONDITION"]) assert(tex.includes(marker), marker);
  value.targetNovelty.assessedTarget.model = "DIFFERENT-MODEL";
  const changed = render(value);
  assert(changed.includes("DIFFERENT-MODEL"));
  assert.equal(changed.split(target.question).length - 1, 2);
});

test("Idea reader consistently keeps undelimited formulas literal and uses only allow-listed explicit math", () => {
  const value = native({ synthesisQuestion: String.raw`s_h T_mu - s_mu T_h + rho_h; \(x=\frac{1}{2}\); \(\input{secret}\)`,
    selectedCandidateIds: ["I1"], risks: [String.raw`\write18{bad} \end{document}`] });
  const tex = render(value);
  assert(tex.includes(String.raw`s\_h T\_mu - s\_mu T\_h + rho\_h`));
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{x=\frac{1}{2}}`));
  assert(!tex.includes(String.raw`\input{secret}`)); assert(!tex.includes(String.raw`\write18{bad}`));
  assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
});

test("unknown or tampered audit falls back to complete generic fields even when display context is supplied", () => {
  const value = native({ synthesisQuestion: "QUESTION", unknown: "ALWAYS-PRESERVED" });
  value.ideaAssessment.rawResponseSha256 = "0".repeat(64);
  const tex = render(value);
  assert(tex.includes("ALWAYS-PRESERVED")); assert(tex.includes("rawResponse"));
  assert(!tex.includes("Evidence directory and bibliography"));
});
