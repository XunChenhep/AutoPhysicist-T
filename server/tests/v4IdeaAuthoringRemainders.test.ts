import assert from "node:assert/strict";
import test from "node:test";
import { ideaAuthoringRemainders } from "../src/services/ideaAuthoringRemainders.js";
import type { IdeaPresentationContext } from "../src/v4/ideaPresentationContext.js";

const context: IdeaPresentationContext = { bindingSha256: "a".repeat(64), artifactAliases: [
  { ref: "A7", artifactId: "external:full-text", sha256: "b".repeat(64), label: "Original text" }],
  candidates: [{ id: "original-candidate", ref: "I1", title: "Original title" }],
  sourceEntries: [{ ref: "F1", sourceEntryId: "original-equation" }],
  references: [{ evidenceArtifactId: "external:full-text", aliases: ["L20", "A7"], title: "Original title", authors: null,
    year: null, sourceUrl: null, accessLevel: "full_text", status: "bound", issues: [] }], warning: "No new reading." };
const operation = { action: "advance", read: ["A7"], reason: "Original reason", issues: ["Unresolved original issue"] };
function audit(raw: unknown, merged: unknown = raw, quarantinedRows: unknown[] = []) {
  return { rawResponse: JSON.stringify(raw), mergedResponseJson: JSON.stringify(merged), quarantinedRows };
}

test("exact science and original A/F/I/L expansion leave no duplicate residual", () => {
  const source = { ...operation, summary: "Exact summary", selectedCandidateIds: ["I1"],
    candidates: [{ title: "Original title", sourceEntryIds: "F1", assumptions: ["Unchanged condition"] }],
    assessments: [{ candidateId: "I1", status: "reserve", evidenceIds: ["A7"],
      closestWorks: [{ ref: "L20", overlap: "Exact overlap", limitation: "Full text is not reviewed" }] }] };
  const accepted = { summary: source.summary, selectedCandidateIds: ["original-candidate"],
    candidates: [{ id: "I1", title: "Original title", sourceEntryIds: ["original-equation"], assumptions: ["Unchanged condition"], optional: [] }],
    assessments: [{ candidateId: "original-candidate", status: "reserve", evidenceIds: ["external:full-text"],
      closestWorks: [{ evidenceArtifactId: "external:full-text", locator: "/text", accessLevel: "full_text", overlap: "Exact overlap", limitation: "Full text is not reviewed" }] }] };
  assert.deepEqual(ideaAuthoringRemainders(accepted, audit(source), context), []);
});

test("unique unknown or changed adverse values survive and identical raw/merged residuals print only once", () => {
  const source = { ...operation, summary: "DIFFERENT-ADVERSE-SUMMARY", additionalFinding: "UNKNOWN-ADVERSE-FINDING" };
  const result = ideaAuthoringRemainders({ summary: "Accepted summary" }, audit(source), context);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(row => row.responses), [["raw", "merged"], ["raw", "merged"]]);
  assert.deepEqual(result.map(row => row.authoredValue), [source.summary, source.additionalFinding]);
});

test("raw-only unknown field and modified merged science are not hidden by the normal audit shape", () => {
  const original = { ...operation, synthesisQuestion: "Original question" };
  const result = ideaAuthoringRemainders({ synthesisQuestion: original.synthesisQuestion },
    audit({ ...original, extra: "RAW-ONLY-ADVERSE" }, { ...original, synthesisQuestion: "MERGED-ONLY-ADVERSE" }), context);
  assert.deepEqual(result.map(({ responses, path, authoredValue }) => ({ responses, path, authoredValue })), [
    { responses: ["raw"], path: "extra", authoredValue: "RAW-ONLY-ADVERSE" },
    { responses: ["merged"], path: "synthesisQuestion", authoredValue: "MERGED-ONLY-ADVERSE" },
  ]);
});

test("only an exact unique quarantine entry suppresses already printed unknown content", () => {
  const source = { ...operation, additional: { adverse: "KEEP-THIS" } };
  const quarantine = { path: "additional", rawJson: JSON.stringify(source.additional), reason: "Retained unknown diagnostic" };
  assert.deepEqual(ideaAuthoringRemainders({}, audit(source, source, [quarantine]), context), []);
  assert.equal(ideaAuthoringRemainders({}, audit(source, source, [{ ...quarantine, rawJson: '"different"' }]), context).length, 1);
  assert.equal(ideaAuthoringRemainders({}, audit(source, source, [quarantine, quarantine]), context).length, 1);
});

test("nested quarantine aliases are mechanical, but prose and status differences are exact", () => {
  const source = { ...operation, assessments: [{ candidateId: "I1", status: "reserve", overlap: "exact trailing space ", unknown: "Nested adverse" }] };
  const accepted = { assessments: [{ candidateId: "original-candidate", status: "eligible", overlap: "exact trailing space" }] };
  const result = ideaAuthoringRemainders(accepted, audit(source, source, [{ path: ".assessments[0].unknown", rawJson: '"Nested adverse"', reason: "Unknown" }]), context);
  assert.deepEqual(result.map(row => row.path), ["assessments[0].status", "assessments[0].overlap"]);
});

test("a format read-only patch leaves no duplicate science but operational changes remain visible", () => {
  const merged = { ...operation, read: "all", summary: "Exact summary" };
  assert.deepEqual(ideaAuthoringRemainders({ summary: merged.summary }, audit({ patch: { read: "all" } }, merged), context), []);
  const result = ideaAuthoringRemainders({ summary: merged.summary }, audit({ ...merged, issues: ["Earlier adverse issue"] }, merged), context);
  assert.deepEqual(result[0].authoredValue, ["Earlier adverse issue"]); assert.deepEqual(result[0].responses, ["raw"]);
});

test("ambiguous L aliases, changed access and changed array contents cannot be indexed as duplicates", () => {
  const source = { ...operation, targetNovelty: { workComparisons: [{ ref: "L20", accessLevel: "abstract", limitation: "Unreviewed" }] }, risks: ["A", "B"] };
  const accepted = { targetNovelty: { workComparisons: [{ evidenceArtifactId: "external:other", accessLevel: "full_text", limitation: "Unreviewed" }] }, risks: ["A"] };
  const result = ideaAuthoringRemainders(accepted, audit(source), context);
  assert.deepEqual(result.map(row => row.path), ["targetNovelty.workComparisons[0].ref", "targetNovelty.workComparisons[0].accessLevel", "risks"]);
});

test("raw parse failures and unrecognized candidateRef retain exact content without execution or mutation", () => {
  const raw = String.raw`unparseable \input{PRIVATE} raw answer`, merged = { ...operation, candidateRef: "I1" }, value = {};
  const meta = { rawResponse: raw, mergedResponseJson: JSON.stringify(merged), quarantinedRows: [] };
  const before = JSON.stringify({ value, meta, context }), result = ideaAuthoringRemainders(value, meta, context);
  assert.equal(result[0].authoredValue, raw); assert.equal(result[1].path, "candidateRef");
  result[0].responses.push("merged"); assert.equal(JSON.stringify({ value, meta, context }), before);
});

test("accepted object additions outside known native mechanics do not make the original object an exact copy", () => {
  const source = { ...operation, target: { question: "Original question" } };
  const result = ideaAuthoringRemainders({ target: { question: "Original question", adverseNewField: "Additional accepted condition" } }, audit(source), context);
  assert.equal(result.length, 1); assert.equal(result[0].path, "target");
  assert.deepEqual(result[0].authoredValue, source.target);
});
