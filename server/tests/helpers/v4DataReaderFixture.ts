/** Synthetic display-only authorities. No model, retrieval or scientific validation. */
import { createHash } from "node:crypto";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../../src/v4/dataDerivationAssessmentPolicy.js";
import { dataPresentationContentHash, dataPresentationContext } from "../../src/v4/dataPresentationContext.js";
import type { V4Session } from "../../src/v4/types.js";
import { researchFixtureArtifact } from "./v4ResearchFixture.js";

export const sha = (value: string) => createHash("sha256").update(value).digest("hex");
export function dataReaderFixture(stageId = "data_need_check", suppliedScience?: Record<string, unknown>, extraAuthor: Record<string, unknown> = {}) {
  const evidence = researchFixtureArtifact("external_evidence", { record: { title: "SYNTHETIC-DESCRIPTOR", accessLevel: "metadata", readingStatus: "available_not_read" } }, "literature_survey", "external:descriptor");
  const unread = researchFixtureArtifact("external_evidence", { record: { title: "SYNTHETIC-PRIMARY-TEXT", accessLevel: "full_text", text: "UNREAD-SOURCE-TEXT" } }, "literature_survey", "external:unread");
  const science = suppliedScience ?? { status: "data_required", summary: "SUMMARY-SCIENCE", limitations: ["SUPPLIED-BUT-UNREAD-LIMITATION"], scopeChanges: [],
    inputs: [{ id: "NEED-EXACT", obligationIds: ["OBLIGATION-EXACT"], purpose: "comparison", requirement: "central", availability: "supplied",
      description: "PRIMARY-IDENTITY-AND-READING-LIMITATION", evidenceIds: [evidence.id], unknownInput: { caution: "UNKNOWN-INPUT-CAUTION" } }],
    obligationCoverage: [{ obligationId: "OBLIGATION-EXACT", disposition: "input", inputIds: ["NEED-EXACT"], reason: "OBLIGATION-FULL-REASON", evidenceIds: [evidence.id] }],
    unknownScience: { conclusion: "UNKNOWN-SCIENCE-CONCLUSION" } };
  const authored = JSON.parse(JSON.stringify(science).replaceAll(evidence.id, "A1").replaceAll("OBLIGATION-EXACT", "O1").replaceAll("NEED-EXACT", "N1"));
  if (Array.isArray(science.inputs)) science.inputs.forEach((row, index) => { authored.inputs[index].id = row.id; });
  const raw = JSON.stringify({ action: "advance", read: ["A1"], reason: "EXACT-RECORDED-DECISION", issues: ["EXACT-RECORDED-ISSUE"], evidence: ["A1"], ...authored, ...extraAuthor });
  const directory = { artifacts: [evidence, unread].map((artifact, index) => ({ ref: `A${index + 1}`, artifactId: artifact.id, kind: artifact.kind, sha256: artifact.sha256 })),
    scientific: { obligations: [{ ref: "O1", obligationId: "OBLIGATION-EXACT" }], dataNeeds: [{ ref: "N1", dataNeedId: "NEED-EXACT" }] },
    data: { sourceRows: [{ ref: "S1", artifactId: evidence.id, sourceIdentity: "arXiv:2501.00001v1" }], selectorRows: [{ ref: "V1", artifactId: evidence.id, selector: "/text" }] } };
  const audit = { schemaVersion: "v4-data-derivation-assessment-v1", policy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, directorySha256: sha(JSON.stringify(directory)),
    rawResponseSha256: sha(raw), mappedContentSha256: sha(JSON.stringify(science)), quarantinedRows: [],
    boundary: "Mechanical identity mapping only. Complete original response remains in the immutable attempt journal; this record is not scientific certification." };
  const artifact = researchFixtureArtifact(stageId, { ...science, dataDerivationAssessment: audit }, stageId);
  const session = { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-data-reader-fixture", stageProtocolId: "manual-research-v1",
    dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, artifacts: [evidence, unread, artifact],
    stages: { [stageId]: { status: "accepted", acceptedArtifactIds: [artifact.id] } },
    attempts: [{ id: "synthetic-data-attempt", stageId, status: "accepted", response: raw, responseSha256: sha(raw), preparedInput: {
      readArtifactIds: [evidence.id, unread.id], responseTemplate: { templateKind: "data_derivation_assessment_slots_v1",
        dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, directorySha256: audit.directorySha256, directory } } }] } as unknown as V4Session;
  const context = dataPresentationContext(session, artifact)!;
  return { session, artifact, context, science, raw, directory, evidence, unread, hash: dataPresentationContentHash };
}
