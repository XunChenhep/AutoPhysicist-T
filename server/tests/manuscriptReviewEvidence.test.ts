import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildEmbeddedJsonTransportHandoff,
  buildManuscriptCitationPlanCoverageFacts,
  buildManuscriptReviewEvidenceBundle,
  buildManuscriptJsonHandoff,
  collectBibtexKeys,
  collectManuscriptCitationKeys,
  collectManuscriptLatexLogFacts,
} from "../src/services/manuscriptReviewEvidence.js";

test("manuscript review handoff removes only the duplicate LaTeX transport copy", () => {
  const latex = [
    "\\documentclass{revtex4-2}",
    "\\begin{document}",
    "Scientific result.",
    "\\end{document}",
  ].join("\n");
  const handoff = JSON.parse(
    buildManuscriptJsonHandoff(
      JSON.stringify({
        status: "drafted",
        paper: {
          title: "A physics result",
          abstract: "The scientific abstract is preserved.",
          latex,
          sectionHeadings: ["Introduction", "Results"],
        },
        manuscriptClaimSet: [{ id: "C1", statement: "A preserved scientific claim." }],
        apiArtifact: { authority: "api", untouchedScientificPayload: true },
      }),
      latex,
      "autophysicist-output/session/manuscript-draft/manuscript-draft.tex",
    ),
  ) as {
    paper: {
      latex?: string;
      abstract: string;
      sectionHeadings: string[];
      latexTransport: {
        suppliedSeparately: boolean;
        sourcePath: string;
        characterCount: number;
        sha256: string;
        embeddedCopyMatchedSeparateArtifact: boolean;
      };
    };
    manuscriptClaimSet: Array<{ statement: string }>;
    apiArtifact: { untouchedScientificPayload: boolean };
  };

  assert.equal(handoff.paper.latex, undefined);
  assert.equal(handoff.paper.abstract, "The scientific abstract is preserved.");
  assert.deepEqual(handoff.paper.sectionHeadings, ["Introduction", "Results"]);
  assert.equal(handoff.manuscriptClaimSet[0]?.statement, "A preserved scientific claim.");
  assert.equal(handoff.apiArtifact.untouchedScientificPayload, true);
  assert.equal(handoff.paper.latexTransport.suppliedSeparately, true);
  assert.equal(handoff.paper.latexTransport.embeddedCopyMatchedSeparateArtifact, true);
  assert.equal(handoff.paper.latexTransport.characterCount, latex.length);
  assert.equal(handoff.paper.latexTransport.sha256.length, 64);
  assert.equal(
    handoff.paper.latexTransport.sourcePath,
    "autophysicist-output/session/manuscript-draft/manuscript-draft.tex",
  );
});

test("embedded JSON handoff removes only a fully duplicated object copy", () => {
  const exact = buildEmbeddedJsonTransportHandoff(
    JSON.stringify({
      status: "needs_revision",
      checks: [{ id: "C1", status: "pass" }],
      reviewText: JSON.stringify({
        status: "needs_revision",
        checks: [{ id: "C1", status: "pass" }],
      }),
    }),
    "derivation-review/derivation-review.json",
    ["reviewText"],
  );
  const exactParsed = JSON.parse(exact.content) as {
    reviewText?: string;
    status: string;
    checks: Array<{ id: string }>;
    transportDeduplication: {
      removedExactEmbeddedCopies: Array<{ field: string }>;
    };
  };
  assert.deepEqual(exact.removedFields, ["reviewText"]);
  assert.equal(exactParsed.reviewText, undefined);
  assert.equal(exactParsed.status, "needs_revision");
  assert.equal(exactParsed.checks[0]?.id, "C1");
  assert.equal(
    exactParsed.transportDeduplication.removedExactEmbeddedCopies[0]?.field,
    "reviewText",
  );

  const nonidentical = buildEmbeddedJsonTransportHandoff(
    JSON.stringify({
      status: "needs_revision",
      reviewText: JSON.stringify({ status: "passed_clean", uniqueFinding: "retain me" }),
    }),
    "review.json",
    ["reviewText"],
  );
  // A copy that differs is still removed, but every entry that is not byte-identical to the
  // record (a different status value, a field authored only inside the copy) is carried
  // verbatim under apiAuthoredReviewFieldsNotInRecord; the top-level verdict is unchanged.
  const nonidenticalParsed = JSON.parse(nonidentical.content) as {
    reviewText?: string;
    status: string;
    apiAuthoredReviewFieldsNotInRecord?: Record<string, unknown>;
    transportDeduplication: { sourceSha256: string; removedExactEmbeddedCopies: Array<{ carriedKeys: string[]; duplicateKeys: string[] }> };
  };
  assert.deepEqual(nonidentical.removedFields, ["reviewText"]);
  assert.deepEqual(nonidentical.carriedKeys, ["status", "uniqueFinding"]);
  assert.equal(nonidenticalParsed.reviewText, undefined);
  assert.equal(nonidenticalParsed.status, "needs_revision");
  assert.deepEqual(nonidenticalParsed.apiAuthoredReviewFieldsNotInRecord, { status: "passed_clean", uniqueFinding: "retain me" });
  assert.match(JSON.stringify(nonidenticalParsed.apiAuthoredReviewFieldsNotInRecord), /retain me/);
  assert.equal(nonidenticalParsed.transportDeduplication.sourceSha256.length, 64);
  assert.deepEqual(nonidenticalParsed.transportDeduplication.removedExactEmbeddedCopies[0]?.carriedKeys, ["status", "uniqueFinding"]);
  assert.deepEqual(nonidenticalParsed.transportDeduplication.removedExactEmbeddedCopies[0]?.duplicateKeys, []);

  // A reviewText that is not a JSON object stays exactly as written.
  const prose = buildEmbeddedJsonTransportHandoff(
    JSON.stringify({ status: "needs_revision", reviewText: "Prose review: retain me" }),
    "review.json",
    ["reviewText"],
  );
  assert.deepEqual(prose.removedFields, []);
  assert.match((JSON.parse(prose.content) as { reviewText?: string }).reviewText ?? "", /retain me/);
});

test("manuscript compile-log facts preserve concrete mechanical warnings", () => {
  const facts = collectManuscriptLatexLogFacts([
    "LaTeX Warning: Citation `missing-a' on page 2 undefined on input line 19.",
    "LaTeX Warning: Citation 'missing-b' on page 3 undefined on input line 27.",
    "LaTeX Warning: There were undefined references.",
    "Overfull \\hbox (12.5pt too wide) in paragraph at lines 20--21",
    "Overfull \\vbox (2.0pt too high) has occurred while \\output is active",
    "Underfull \\hbox (badness 10000) in paragraph at lines 3--4",
    "Underfull \\vbox (badness 10000) has occurred while \\output is active",
    "! Undefined control sequence.",
  ].join("\n"));

  assert.deepEqual(facts.undefinedCitationKeys, ["missing-a", "missing-b"]);
  assert.equal(facts.hasUndefinedReferences, true);
  assert.deepEqual(facts.overfullHBoxes, [
    { widthPt: 12.5, location: "in paragraph at lines 20--21" },
  ]);
  assert.deepEqual(facts.overfullVBoxes, [
    { heightPt: 2, location: "has occurred while \\output is active" },
  ]);
  assert.equal(facts.underfullHBoxCount, 1);
  assert.equal(facts.underfullVBoxCount, 1);
  assert.deepEqual(facts.latexErrors, ["! Undefined control sequence."]);
});

test("manuscript citation and compiled bibliography keys are extracted completely", () => {
  const citationKeys = collectManuscriptCitationKeys([
    "Earlier work~\\cite{alpha,beta}.",
    "A comparison~\\citep[see][Sec.~II]{gamma}.",
    "A repeated source~\\citet{alpha}.",
  ].join("\n"));
  const bibliographyKeys = collectBibtexKeys([
    "@article{alpha,",
    "  title = {Alpha}",
    "}",
    "@misc { beta,",
    "  title = {Beta}",
    "}",
    "@inproceedings{gamma,",
    "  title = {Gamma}",
    "}",
  ].join("\n"));

  assert.deepEqual(citationKeys, ["alpha", "beta", "gamma"]);
  assert.deepEqual(bibliographyKeys, ["alpha", "beta", "gamma"]);
});

test("citation-plan coverage audits each API-authored bucket independently", () => {
  const coverage = buildManuscriptCitationPlanCoverageFacts(
    [
      {
        bucket: "physics_background",
        label: "Physical background",
        rationale: "Establish the accepted physical setting.",
        targetSections: ["Introduction"],
        minimumCitationCount: 2,
        references: [
          { title: "Background A", url: "https://example.org/a", bibtexKey: "background-a" },
          { title: "Background B", url: "https://example.org/b", bibtexKey: "background-b" },
        ],
      },
      {
        bucket: "directly_related",
        label: "Direct comparisons",
        rationale: "Compare the result with nearby work.",
        targetSections: ["Results", "Discussion"],
        minimumCitationCount: 2,
        references: [
          { title: "Related A", url: "https://example.org/c", bibtexKey: "related-a" },
          { title: "Related B", url: "https://example.org/d", bibtexKey: "related-b" },
        ],
      },
    ],
    ["background-a", "background-b", "related-a"],
  );

  assert.equal(coverage.planPresent, true);
  assert.equal(coverage.requiredBucketCount, 2);
  assert.equal(coverage.satisfiedBucketCount, 1);
  assert.equal(coverage.allApiMinimumsMet, false);
  assert.equal(coverage.bucketFacts[0]?.minimumMet, true);
  assert.equal(coverage.bucketFacts[1]?.minimumMet, false);
  assert.deepEqual(coverage.bucketFacts[1]?.missingAssignedKeys, ["related-b"]);
});

test("citation-plan coverage rejects an impossible minimum or an unkeyed assigned reference", () => {
  const coverage = buildManuscriptCitationPlanCoverageFacts(
    [{
      bucket: "core_method",
      label: "Core method",
      rationale: "Document the method authority.",
      targetSections: ["Methods"],
      minimumCitationCount: 2,
      references: [
        { title: "Method A", url: "https://example.org/method", bibtexKey: "method-a" },
        { title: "Method without key", url: "https://example.org/unkeyed" },
      ],
    }],
    ["method-a"],
  );

  assert.equal(coverage.allApiMinimumsMet, false);
  assert.equal(coverage.bucketFacts[0]?.minimumMet, false);
  assert.equal(coverage.integrityIssues.length, 2);
  assert.deepEqual(
    coverage.bucketFacts[0]?.assignedReferencesWithoutCitationKeys,
    ["Method without key"],
  );
});

test("manuscript review records complete mechanical author, acknowledgment, and graphic facts", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-manuscript-preflight-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const manuscriptDirectory = path.join(workspacePath, "manuscript-draft");
  const outputDirectory = path.join(workspacePath, "manuscript-review");
  await fs.mkdir(path.join(manuscriptDirectory, "figures"), { recursive: true });
  const manuscriptTexPath = path.join(manuscriptDirectory, "manuscript.tex");
  const manuscriptJsonPath = path.join(manuscriptDirectory, "manuscript.json");
  const manuscriptPdfPath = path.join(manuscriptDirectory, "manuscript.pdf");
  await fs.writeFile(
    manuscriptTexPath,
    [
      "\\documentclass{article}",
      "\\usepackage{graphicx}",
      "\\usepackage{orcidlink}",
      "\\author{Configured Author\\,\\orcidlink{0000-0002-1825-0097}}",
      "\\email{}",
      "\\affiliation{Configured Institute}",
      "\\begin{document}",
      "\\maketitle",
      "A manuscript body with a TODO marker.",
      "\\includegraphics{figures/existing}",
      "\\includegraphics{figures/missing}",
      "\\section*{Acknowledgments}",
      "Supported work.",
      "\\end{document}",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    manuscriptJsonPath,
    `${JSON.stringify({ status: "drafted", paper: { title: "Fixture" } }, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    path.join(manuscriptDirectory, "figures", "existing.png"),
    Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  );

  const bundle = await buildManuscriptReviewEvidenceBundle({
    workspacePath,
    manuscriptTexPath,
    manuscriptJsonPath,
    manuscriptPdfPath,
    outputDirectory,
    authors: [
      {
        id: "author-1",
        name: "Configured Author",
        affiliation: "Configured Institute",
        address: "",
        email: "author@example.org",
        orcid: "https://orcid.org/0000-0002-1825-0097",
        fund: "Supported work.",
      },
    ],
  });
  const audit = JSON.parse(bundle.compileAuditJson) as {
    graphicsFacts: {
      includedGraphicsCount: number;
      missingIncludedGraphics: string[];
      includedGraphicFacts: Array<{ declaredPath: string; exists: boolean }>;
    };
    preSubmissionMechanicalFacts: {
      configuredAuthorCount: number;
      configuredAuthors: Array<{
        namePresent: boolean;
        emailPresent: boolean;
        affiliationPresent: boolean;
        acknowledgmentsPresent: boolean;
      }>;
      manuscriptAuthorMacroCount: number;
      manuscriptEmailMacroCount: number;
      emptyManuscriptEmailMacroCount: number;
      manuscriptAcknowledgmentsBlockPresent: boolean;
      configuredOrcidIdentifiers: string[];
      manuscriptOrcidLinkPackageLoaded: boolean;
      manuscriptOrcidLinkIdentifiers: string[];
      authorDeclarationOrcidLinkIdentifiers: string[];
      manuscriptBareOrcidUrlIdentifiers: string[];
      manuscriptEmailMacrosContainingOrcid: string[];
      manuscriptThanksMacrosContainingOrcid: string[];
      placeholderTokensFound: string[];
    };
    renderedPdfFacts: { previewTransport: string };
  };

  assert.equal(audit.graphicsFacts.includedGraphicsCount, 2);
  assert.deepEqual(audit.graphicsFacts.missingIncludedGraphics, ["figures/missing"]);
  assert.equal(
    audit.graphicsFacts.includedGraphicFacts.find((entry) => entry.declaredPath === "figures/existing")
      ?.exists,
    true,
  );
  assert.equal(audit.preSubmissionMechanicalFacts.configuredAuthorCount, 1);
  assert.equal(audit.preSubmissionMechanicalFacts.configuredAuthors[0]?.namePresent, true);
  assert.equal(audit.preSubmissionMechanicalFacts.configuredAuthors[0]?.emailPresent, true);
  assert.equal(audit.preSubmissionMechanicalFacts.configuredAuthors[0]?.affiliationPresent, true);
  assert.equal(audit.preSubmissionMechanicalFacts.configuredAuthors[0]?.acknowledgmentsPresent, true);
  assert.equal(audit.preSubmissionMechanicalFacts.manuscriptAuthorMacroCount, 1);
  assert.equal(audit.preSubmissionMechanicalFacts.manuscriptEmailMacroCount, 1);
  assert.equal(audit.preSubmissionMechanicalFacts.emptyManuscriptEmailMacroCount, 1);
  assert.equal(audit.preSubmissionMechanicalFacts.manuscriptAcknowledgmentsBlockPresent, true);
  assert.deepEqual(
    audit.preSubmissionMechanicalFacts.configuredOrcidIdentifiers,
    ["0000-0002-1825-0097"],
  );
  assert.equal(audit.preSubmissionMechanicalFacts.manuscriptOrcidLinkPackageLoaded, true);
  assert.deepEqual(
    audit.preSubmissionMechanicalFacts.manuscriptOrcidLinkIdentifiers,
    ["0000-0002-1825-0097"],
  );
  assert.deepEqual(
    audit.preSubmissionMechanicalFacts.authorDeclarationOrcidLinkIdentifiers,
    ["0000-0002-1825-0097"],
  );
  assert.deepEqual(audit.preSubmissionMechanicalFacts.manuscriptBareOrcidUrlIdentifiers, []);
  assert.deepEqual(audit.preSubmissionMechanicalFacts.manuscriptEmailMacrosContainingOrcid, []);
  assert.deepEqual(audit.preSubmissionMechanicalFacts.manuscriptThanksMacrosContainingOrcid, []);
  assert.deepEqual(audit.preSubmissionMechanicalFacts.placeholderTokensFound, ["TODO"]);
  assert.equal(
    audit.renderedPdfFacts.previewTransport,
    "local_preview_files_available_for_optional_api_attachment",
  );
});
