import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  assertLiteratureReferenceMapRendersWithoutOverfullBoxes,
  buildApiAuthoredLiteratureSurveyPrompt,
  buildSourceBibliographyReferenceFromBibtexEntry,
  collectLiteratureArtifactStructuralIssues,
  collectLiteratureCitationPlanIssues,
  collectLiteratureOpenQuestionLatexFidelityIssues,
  readLiteratureArtifactStructuralFacts,
  collectLiteratureReferenceMapLayoutIssues,
  buildLiteratureSurveyReportText,
  fetchArxivReferencesWithDiagnostics,
  fetchInspireReferencesWithDiagnostics,
  formatLiteratureDigestTextAsLatex,
  formatLiteratureReferenceAsLatex,
  getLiteraturePlanReferences,
  getLiteratureSurveyProjectTitle,
  materializeLiteratureSurveyInventoryArtifact,
  stripSourceBibliographyKeyNotePrefix,
  prepareLatexBibliography,
  prepareLiteratureBibliography,
  prepareLiteratureCandidateBibliography,
  projectLiteratureBibtexTitleToLiteratureTitle,
  renderWorkflowLatexLocalFallback,
  resolveLiteratureBibtexKey,
  resolveArxivHtmlPageSize,
} from "../src/services/orchestrator.js";
import { resolveSourceBibtexAuthority } from "../src/services/sourceBibliographyAuthority.js";
import type {
  ResearchCitationPlanEntry,
  ResearchReference,
  ResearchSession,
} from "../src/types.js";

function hasLocalLatexEngine(): boolean {
  return ["xelatex", "pdflatex"].some((engine) => {
    const result = spawnSync(engine, ["--version"], {
      stdio: "ignore",
      timeout: 10_000,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  });
}

test("arXiv metadata transport preserves structured identity fields and the full abstract", async () => {
  const originalFetch = globalThis.fetch;
  const longAbstract = `A complete abstract ${"with quantitative calibration evidence ".repeat(18)}`;
  globalThis.fetch = (async () => new Response(`
    <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
      <opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">1</opensearch:totalResults>
      <entry>
        <id>http://arxiv.org/abs/2601.00001v2</id>
        <published>2026-01-03T10:20:30Z</published>
        <title>Holographic QCD at finite density</title>
        <summary>${longAbstract}</summary>
        <author><name>Ada Example</name></author>
        <author><name>Ben Example</name></author>
        <arxiv:journal_ref>Phys. Rev. D 113, 012345 (2026)</arxiv:journal_ref>
        <arxiv:doi>10.1234/example.2026.1</arxiv:doi>
      </entry>
    </feed>
  `, { status: 200, headers: { "content-type": "application/atom+xml" } })) as typeof fetch;

  try {
    const result = await fetchArxivReferencesWithDiagnostics("holographic QCD finite density", 20);
    assert.equal(result.references.length, 1);
    assert.deepEqual(
      {
        authors: result.references[0]?.authors,
        year: result.references[0]?.year,
        journal: result.references[0]?.journal,
        doi: result.references[0]?.doi,
      },
      {
        authors: "Ada Example and Ben Example",
        year: "2026",
        journal: "Phys. Rev. D 113, 012345 (2026)",
        doi: "10.1234/example.2026.1",
      },
    );
    assert.ok((result.references[0]?.note?.length ?? 0) > 320);
    assert.match(result.references[0]?.note ?? "", /quantitative calibration evidence/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INSPIRE metadata transport preserves authors, venue, year, DOI, and full abstract", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  const longAbstract = `A complete INSPIRE abstract ${"with finite-density evidence ".repeat(18)}`;
  globalThis.fetch = (async (input) => {
    requestedUrls.push(String(input));
    return new Response(JSON.stringify({
      hits: {
        total: 1,
        hits: [{
          id: 987654,
          metadata: {
            titles: [{ title: "A calibrated Einstein-Maxwell-dilaton result" }],
            abstracts: [{ value: longAbstract }],
            arxiv_eprints: [{ value: "2602.00002" }],
            dois: [{ value: "10.5678/inspire.2026.2" }],
            publication_info: [{ journal_title: "JHEP", year: 2026 }],
            authors: [{ full_name: "Curie, Marie" }, { first_name: "Niels", last_name: "Bohr" }],
          },
        }],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await fetchInspireReferencesWithDiagnostics("holographic QCD finite density", 10);
    assert.equal(result.references.length, 1);
    assert.deepEqual(
      {
        authors: result.references[0]?.authors,
        year: result.references[0]?.year,
        journal: result.references[0]?.journal,
        doi: result.references[0]?.doi,
      },
      {
        authors: "Curie, Marie and Niels Bohr",
        year: "2026",
        journal: "JHEP",
        doi: "10.5678/inspire.2026.2",
      },
    );
    assert.ok((result.references[0]?.note?.length ?? 0) > 320);
    assert.match(requestedUrls[0] ?? "", /fields=.*authors/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("arXiv HTML fallback uses the nearest supported page size", () => {
  assert.equal(resolveArxivHtmlPageSize(1), 25);
  assert.equal(resolveArxivHtmlPageSize(20), 25);
  assert.equal(resolveArxivHtmlPageSize(25), 25);
  assert.equal(resolveArxivHtmlPageSize(26), 50);
  assert.equal(resolveArxivHtmlPageSize(101), 200);
  assert.equal(resolveArxivHtmlPageSize(500), 200);
});

test("selected bibliography preserves candidate keys and synchronizes remote BibTeX entry keys", async () => {
  const sourceReference: ResearchReference = {
    title: "A holographic critical point",
    url: "https://arxiv.org/abs/1012.1864",
    source: "Source bibliography",
    bibtexKey: "DeWolfe:2010he",
    authors: "Oliver DeWolfe and Steven Gubser and Christopher Rosen",
    year: "2011",
  };
  const sourceBundle = await prepareLiteratureBibliography([sourceReference]);
  assert.equal(sourceBundle.references[0]?.bibtexKey, "DeWolfe:2010he");
  assert.match(sourceBundle.bibEntries[0] ?? "", /^@misc\{DeWolfe:2010he,/);

  const originalFetch = globalThis.fetch;
  const remoteReference: ResearchReference = {
    title: "A remotely enriched holographic result",
    url: "https://arxiv.org/abs/2609.99991",
    source: "arXiv",
    bibtexKey: "Exact:CandidateKey",
  };
  globalThis.fetch = (async (input) => {
    const requestUrl = decodeURIComponent(String(input));
    if (requestUrl.includes("2602.21618")) {
      return new Response(`@article{provider_candidate_84,
        author = {Deng, Yutian and Huang, Mei and Zhang, Lin},
        title = {Holographic QCD equation of state constrained by lattice QCD: neural-ODE for probe-limit and a back-reaction test*},
        journal = {Chinese Physics C},
        year = {2026},
        eprint = {2602.21618v1},
        archivePrefix = {arXiv},
        primaryClass = {hep-ph},
        doi = {10.1088/1674-1137/ae62fc}
      }`, { status: 200 });
    }
    if (requestUrl.includes("2603.00001")) {
      return new Response(`@article{provider_scientific_variant,
        author = {Scientific, Remote},
        title = {A flattened provider title*},
        year = {2026},
        eprint = {2603.00001},
        archivePrefix = {arXiv}
      }`, { status: 200 });
    }
    return new Response(`@article{provider_owned_key,
      author = {Remote, Author},
      title = {A provider spelling variant*},
      journal = {Test Journal},
      year = {2026}
    }`, { status: 200 });
  }) as typeof fetch;
  try {
    const remoteBundle = await prepareLiteratureBibliography([remoteReference]);
    assert.equal(remoteBundle.references[0]?.bibtexKey, "Exact:CandidateKey");
    assert.equal(remoteBundle.references[0]?.title, remoteReference.title);
    assert.match(remoteBundle.bibEntries[0] ?? "", /^@\w+\{Exact:CandidateKey,/);
    assert.doesNotMatch(remoteBundle.bibEntries[0] ?? "", /provider_owned_key/);
    assert.match(remoteBundle.bibContent, /title = \{A remotely enriched holographic result\}/);
    assert.doesNotMatch(remoteBundle.bibContent, /provider spelling variant/);

    const candidate84: ResearchReference = {
      title: "Holographic QCD equation of state constrained by lattice QCD: neural-ODE for probe-limit and a back-reaction test",
      url: "https://arxiv.org/abs/2602.21618v1",
      source: "arXiv",
      bibtexKey: "arxiv_2602_21618v1",
    };
    const candidate84Screened = prepareLiteratureCandidateBibliography([candidate84]);
    const candidate84Selected = await prepareLiteratureBibliography(
      candidate84Screened.references,
    );
    assert.deepEqual(
      candidate84Selected.references.map((reference) => reference.title),
      candidate84Screened.references.map((reference) => reference.title),
    );
    for (const bibContent of [
      candidate84Screened.bibContent,
      candidate84Selected.bibContent,
    ]) {
      assert.match(
        bibContent,
        /title\s*=\s*\{\{?Holographic QCD equation of state constrained by lattice QCD: neural-ODE for probe-limit and a back-reaction test\}?\}/,
      );
      assert.doesNotMatch(bibContent, /back-reaction test\s*\*/);
    }
    assert.match(candidate84Selected.bibContent, /author = \{Deng, Yutian and Huang, Mei and Zhang, Lin\}/);
    assert.match(candidate84Selected.bibContent, /doi = \{10\.1088\/1674-1137\/ae62fc\}/);

    const scientificRemoteReference: ResearchReference = {
      title: "omega and rho corrections through O(mu_B^6)",
      url: "https://arxiv.org/abs/2603.00001",
      source: "arXiv",
      bibtexKey: "arxiv_2603_00001",
    };
    const allSelectedFixture = prepareLiteratureCandidateBibliography([
      remoteReference,
      candidate84,
      scientificRemoteReference,
    ]);
    const allSelectedBibliography = await prepareLiteratureBibliography(
      allSelectedFixture.references,
    );
    assert.deepEqual(
      allSelectedBibliography.references.map((reference) => reference.title),
      allSelectedFixture.references.map((reference) => reference.title),
      "remote enrichment must preserve every screened selected title",
    );
    assert.doesNotMatch(
      allSelectedBibliography.bibContent,
      /provider spelling variant|back-reaction test\s*\*/,
    );
    assert.match(allSelectedBibliography.bibContent, /\\\(\\omega\\\).*\\\(\\rho\\\)/s);
    assert.match(
      allSelectedBibliography.bibContent,
      /\\\(\\mathcal\{O\}\(\\mu_\{B\}\^\{6\}\)\\\)/,
    );
    assert.doesNotMatch(allSelectedBibliography.bibContent, /flattened provider title/);

    const manuscriptBundle = await prepareLatexBibliography(
      String.raw`\documentclass{article}\begin{document}\cite{Exact:CandidateKey}\end{document}`,
      "article",
      [remoteReference],
    );
    assert.deepEqual(manuscriptBundle.bibliographyKeys, ["Exact:CandidateKey"]);
    assert.match(manuscriptBundle.bibContent, /^@\w+\{Exact:CandidateKey,/);
    assert.match(manuscriptBundle.latex, /\\cite\{Exact:CandidateKey\}/);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    resolveLiteratureBibtexKey({ ...sourceReference, bibtexKey: "invalid key with spaces" }, 0),
    "arxiv_1012_1864",
  );

  await assert.rejects(
    () => prepareLiteratureBibliography([
      {
        title: "Distinct work A",
        url: "https://arxiv.org/abs/2401.00001",
        source: "Source bibliography",
        bibtexKey: "Same:Key",
      },
      {
        title: "Distinct work B",
        url: "https://arxiv.org/abs/2401.00002",
        source: "Source bibliography",
        bibtexKey: "Same:Key",
      },
    ]),
    /bibliography key collision: Same:Key identifies distinct references/i,
  );
  const duplicateSameWork = await prepareLiteratureBibliography([
    sourceReference,
    { ...sourceReference, title: "A duplicate metadata rendering of the same work" },
  ]);
  assert.equal(duplicateSameWork.references.length, 1);
  assert.equal(duplicateSameWork.bibEntries.length, 1);
});

test("real source BibTeX titles retain scientific notation through candidate, Phase 1, and display projection", async () => {
  const rawEntries = [
    String.raw`@article{Osman:2024xkm,
    author = "Osman, Mohammed and Hou, Defu and Wang, Wentao and Zhang, Hui",
    title = "{Functional renormalization group study of the quark-meson model with $\omega $ and $\rho $ vector mesons}",
    eprint = "2402.15474",
    doi = "10.1140/epjc/s10052-025-14493-3",
    journal = "Eur. Phys. J. C",
    year = "2025"
}`,
    String.raw`@article{Chen:2021gop,
    author = "Chen, Xun and Zhang, Lin and Hou, Defu",
    title = "{Running coupling constant at finite chemical potential and magnetic field from holography *}",
    eprint = "2108.03840",
    doi = "10.1088/1674-1137/ac5c2d",
    journal = "Chin. Phys. C",
    year = "2022"
}`,
    String.raw`@article{Bazavov:2017dus,
    author = "Bazavov, A. and others",
    title = "{The QCD Equation of State to $\mathcal{O}(\mu_B^6)$ from Lattice QCD}",
    eprint = "1701.04325",
    doi = "10.1103/PhysRevD.95.054504",
    journal = "Phys. Rev. D",
    year = "2017"
}`,
  ];
  const authority = resolveSourceBibtexAuthority(
    [{ sourceLabel: "source/ref.bib", text: rawEntries.join("\n\n") }],
    (key) => key,
  );
  assert.deepEqual(authority.map((entry) => entry.entry), rawEntries);

  const references = authority.map((entry) => {
    const reference = buildSourceBibliographyReferenceFromBibtexEntry(entry.entry, entry.key);
    assert.ok(reference);
    return reference;
  });
  const candidateBibliography = prepareLiteratureCandidateBibliography(references);
  const selectedBibliography = await prepareLiteratureBibliography(
    candidateBibliography.references,
  );
  const candidateProjection = selectedBibliography;
  assert.deepEqual(
    candidateProjection.references.map((reference) => reference.title),
    [
      "Functional renormalization group study of the quark-meson model with omega and rho vector mesons",
      "Running coupling constant at finite chemical potential and magnetic field from holography",
      "The QCD Equation of State to O(mu_B^6) from Lattice QCD",
    ],
  );

  // candidate_references.bib and the selected references.bib /
  // selected_references.bib payload must all preserve the projected title
  // mathematics. The selected files intentionally share one generated payload.
  for (const bibContent of [
    candidateBibliography.bibContent,
    selectedBibliography.bibContent,
  ]) {
    assert.match(bibContent, /\\\(\\omega\\\).*\\\(\\rho\\\)/s);
    assert.match(
      bibContent,
      /\\\(\\mathcal\{O\}\(\\mu_\{B\}\^\{6\}\)\\\)/,
    );
    assert.doesNotMatch(bibContent, /O\s*\(\s*(?:mu\s+)?B\s+6\s*\)/i);
    assert.doesNotMatch(bibContent, /\$\s*\$/);
  }

  const punctuationInjection = {
    title: "Safety at 100% A & B #1 through O(mu_B^6)",
    url: "uploaded://document/punctuation-safety",
    source: "Source bibliography",
    bibtexKey: "Safety:2026punctuation",
  } satisfies ResearchReference;
  const injectionCandidateBib = prepareLiteratureCandidateBibliography([
    punctuationInjection,
  ]).bibContent;
  const injectionSelectedBib = (
    await prepareLiteratureBibliography([punctuationInjection])
  ).bibContent;
  for (const bibContent of [injectionCandidateBib, injectionSelectedBib]) {
    assert.match(bibContent, /100\\% A \\& B \\#1/);
    assert.match(
      bibContent,
      /\\\(\\mathcal\{O\}\(\\mu_\{B\}\^\{6\}\)\\\)/,
    );
    assert.doesNotMatch(bibContent, /100%| A & B | #1/);
  }

  const session = {
    id: "source-title-projection",
    title: "Source title projection",
    documents: [],
    workflow: {
      topicSummary: "Source digest",
      topicPrompt: "Source prompt",
      literatureSurveyNotes: [],
    },
  } as ResearchSession;
  const phaseOnePrompt = buildApiAuthoredLiteratureSurveyPrompt(
    session,
    candidateProjection.references,
    1,
  );
  for (const reference of candidateProjection.references) {
    assert.ok(phaseOnePrompt.includes(`"title":"${reference.title}"`));
  }
  assert.doesNotMatch(phaseOnePrompt, /"title":"[^"]*\$|"title":"[^"]*\\(?:omega|rho|mathcal|mu)\b/);
  // The pool is printed one candidate object per line with every field intact, and the
  // engine-authored "Source bibliography key <key>." note prefix is not repeated beside the
  // bibtexKey field that already carries that key.
  const poolText = phaseOnePrompt.slice(phaseOnePrompt.indexOf("Complete candidate pool"));
  const poolLines = poolText.split("\n").filter((line) => line.startsWith("{"));
  assert.equal(poolLines.length, candidateProjection.references.length);
  assert.equal(
    JSON.parse(poolText.slice(poolText.indexOf("["))).length,
    candidateProjection.references.length,
    "the compact pool is still one parseable JSON array",
  );
  for (const line of poolLines) {
    const record = JSON.parse(line.replace(/,$/, "")) as Record<string, unknown>;
    assert.ok(typeof record.bibtexKey === "string" && record.bibtexKey.length > 0);
    assert.equal(record.sourceContext, true);
    assert.doesNotMatch(String(record.note ?? ""), /Source bibliography key/);
    assert.match(String(record.note ?? ""), /Authors\/editors:/);
  }
  assert.doesNotMatch(poolText, /Source bibliography key/);
  assert.match(phaseOnePrompt, /Phase 2 comparator provenance is mandatory/i);
  assert.match(phaseOnePrompt, /Non-carried comparator provenance/);
  assert.match(phaseOnePrompt, /not a formal citation/i);

  // The candidate-number grammar the parser actually enforces must be stated, including the
  // range forms it rejects and the fact that the whole entry is scanned, not just a lead-in.
  assert.match(phaseOnePrompt, /Candidate numbers inside defensibleOpenQuestions are machine-parsed/);
  assert.match(phaseOnePrompt, /Ranges are NOT accepted in any form/);
  assert.match(phaseOnePrompt, /do not write 3-7, 3 to 7, or 3 through 7/);
  assert.match(phaseOnePrompt, /The parser reads the entire entry, not only a leading list/);
  // The structured open-question form must be advertised in the schema and glossed.
  assert.match(phaseOnePrompt, /"candidateRefs"/);
  assert.match(phaseOnePrompt, /candidateRefs is the authoritative candidate-number set/);

  const omegaRhoDisplay = formatLiteratureReferenceAsLatex(candidateProjection.references[0]!);
  const footnoteDisplay = formatLiteratureReferenceAsLatex(candidateProjection.references[1]!);
  const orderDisplay = formatLiteratureReferenceAsLatex(candidateProjection.references[2]!);
  assert.match(omegaRhoDisplay, /\\\(\\omega\\\).*\\\(\\rho\\\)/);
  assert.doesNotMatch(footnoteDisplay, /holography\s+\*/);
  assert.match(orderDisplay, /\\\(\\mathcal\{O\}\(\\mu_\{B\}\^\{6\}\)\\\)/);

  const generic = buildSourceBibliographyReferenceFromBibtexEntry(
    String.raw`@article{Generic:2026math,
      title = {Scaling of $\alpha_s^2+\Delta_{ij}$ in $A * B$ and A ∗ B collisions},
      year = {2026}
    }`,
  );
  assert.equal(
    generic?.title,
    "Scaling of alpha_s^2+Delta_ij in A * B and A * B collisions",
  );

  assert.equal(
    projectLiteratureBibtexTitleToLiteratureTitle("A back-reaction test*"),
    "A back-reaction test",
  );
  assert.equal(
    projectLiteratureBibtexTitleToLiteratureTitle("A back-reaction test *"),
    "A back-reaction test",
  );
  assert.equal(
    projectLiteratureBibtexTitleToLiteratureTitle("Spectroscopy of D*"),
    "Spectroscopy of D*",
  );
  assert.equal(
    projectLiteratureBibtexTitleToLiteratureTitle("Production of K^*"),
    "Production of K^*",
  );
  assert.equal(
    projectLiteratureBibtexTitleToLiteratureTitle(String.raw`Tensor product $A \ast B$ and $\ast$`),
    "Tensor product A * B and *",
  );
});

test("all 63 real source-title authorities project without TeX residue or title drift", () => {
  // Exact title fields, keys, and ordering from the 63-entry source authority
  // used by the 2512.01836 workflow. Keep this title-only: unrelated existing
  // normalization of author #11 must not become part of this regression scope.
  const realSourceTitleAuthority: ReadonlyArray<readonly [string, string]> = [
    ["Aoki:2006we", "{The Order of the quantum chromodynamics transition predicted by the standard model of particle physics}"],
    ["Bazavov:2011nk", "{The chiral and deconfinement aspects of the QCD transition}"],
    ["Borsanyi:2010bp", "{Is there still any $T_c$ mystery in lattice QCD? Results with physical masses in the continuum limit III}"],
    ["Fukushima:2010bq", "{The phase diagram of dense QCD}"],
    ["Stephanov:2004wx", "{QCD Phase Diagram and the Critical Point}"],
    ["Stephanov:2024xkn", "{QCD critical point: Recent developments}"],
    ["Fu:2023lcm", "{Ripples of the QCD critical point}"],
    ["Osman:2024xkm", "{Functional renormalization group study of the quark-meson model with $\\omega $ and $\\rho $ vector mesons}"],
    ["Roth:2024rbi", "{Dynamic critical behavior of the chiral phase transition from the real-time functional renormalization group}"],
    ["Murgana:2023pyx", "{Functional renormalization group study of thermodynamic geometry around the phase transition of quantum chromodynamics}"],
    ["Isserstedt:2019pgx", "{Baryon number fluctuations in the QCD phase diagram from Dyson-Schwinger equations}"],
    ["Wan:2024xeu", "{Lee{\\textendash}Yang edge singularities in QCD via the Dyson{\\textendash}Schwinger equations}"],
    ["Lu:2023mkn", "{QCD equation of state and thermodynamic observables from computationally minimal Dyson-Schwinger equations}"],
    ["Li:2018ygx", "{The kurtosis of net baryon number fluctuations from a realistic Polyakov{\\textendash}Nambu{\\textendash}Jona-Lasinio model along the experimental freeze-out line}"],
    ["Liu:2023uxm", "{Three-dimensional QCD phase diagram in the pNJL model}"],
    ["Bratovic:2012qs", "{Role of Vector Interaction and Axial Anomaly in the PNJL Modeling of the QCD Phase Diagram}"],
    ["DeWolfe:2010he", "{A holographic critical point}"],
    ["Gursoy:2008bu", "{Deconfinement and Gluon Plasma Dynamics in Improved Holographic QCD}"],
    ["Ecker:2019xrw", "{Gravitational waves from holographic neutron star mergers}"],
    ["Critelli:2017oub", "{Critical point in the phase diagram of primordial quark-gluon matter from black hole physics}"],
    ["Zhang:2022uin", "{Holographic cold dense matter constrained by neutron stars}"],
    ["Gursoy:2017wzz", "{Holographic QCD in the Veneziano Limit at a Finite Magnetic Field and Chemical Potential}"],
    ["Yang:2017oer", "{Universal Behaviors of Speed of Sound from Holography}"],
    ["Li:2020hau", "{Analytic Study on Chiral Phase Transition in Holographic QCD}"],
    ["Borsanyi:2025dyp", "{Lattice QCD constraints on the critical point from an improved precision equation of state}"],
    ["Clarke:2024ugt", "{Searching for the QCD critical endpoint using multi-point Pad{\\'e} approximations}"],
    ["Ecker:2025vnb", "{Locating the QCD critical point with neutron-star observations}"],
    ["Fu:2024nmw", "{Revisiting holographic model for thermal and dense QCD with a critical point}"],
    ["Zhao:2022uxc", "{Phase diagram of holographic thermal dense QCD matter with rotation}"],
    ["Grefa:2021qvt", "{Hot and dense quark-gluon plasma thermodynamics from holographic black holes}"],
    ["Li:2024lrh", "{Holographic entanglement properties in the QCD phase diagram from Einstein-Maxwell-dilaton models}"],
    ["Zhu:2021nbl", "{Thermodynamics and energy loss in D dimensions from holographic QCD model}"],
    ["Borsanyi:2010cj", "{The QCD equation of state with dynamical quarks}"],
    ["Chen:2018vty", "{Criticality of QCD in a holographic QCD model with critical end point}"],
    ["Chen:2019rez", "{Quarkyonic phase from quenched dynamical holographic QCD model}"],
    ["Zhou:2020ssi", "{Thermodynamics of heavy quarkonium in a magnetic field background}"],
    ["Chen:2021gop", "{Running coupling constant at finite chemical potential and magnetic field from holography *}"],
    ["Chen:2024ckb", "{Machine learning holographic black hole from lattice QCD equation of state}"],
    ["Chen:2024epd", "{Exploring transport properties of quark-gluon plasma in flavor-dependent systems with a holographic model}"],
    ["Chen:2024mmd", "{Flavor dependent critical endpoint from holographic QCD through machine learning}"],
    ["Chen:2024jet", "{Deconfinement and chiral restoration phase transition under rotation from holography in an anisotropic gravitational background}"],
    ["Lin:2024mct", "{Holographic Schwinger effect in flavor-dependent systems}"],
    ["Zhu:2025gxo", "{Bayesian inference of the critical end point in a (2+1)-flavor system from holographic QCD}"],
    ["Chen:2025ydu", "{The influence of Wilson lines on heavy quark anti-quark potential and mass}"],
    ["Sun:2025uga", "{High-precise determination of critical exponents in holographic QCD}"],
    ["Zhang:2025wxi", "{Light quark energy loss in the flavor-dependent systems from holography}"],
    ["Chen:2025kqb", "{Data-Driven Einstein-Dilaton Model for Pure Yang-Mills Thermodynamics and Glueball Spectrum}"],
    ["Zhu:2025xiz", "{Thermodynamics of Heavy Quarkonium in a Bayesian Holographic QCD model}"],
    ["Chen:2025fpd", "{Transport Properties of QGP within a Bayesian Holographic QCD Model}"],
    ["Li:2025lmp", "{Phase transition of hot dense QCD Matter from a refined holographic EMD model}"],
    ["Li:2025ugv", "{Jet quenching and quark energy loss from holographic QCD}"],
    ["Cao:2024jgt", "{Impact of the phase transition on quark-gluon plasma with an extremely strong magnetic field in holographic QCD}"],
    ["Arefeva:2025uym", "{Jet Quenching in Holographic QCD as an Indicator of Phase Transitions in Anisotropic Regimes}"],
    ["Arefeva:2025xtz", "{Beta-functions and RG flows for holographic QCD with heavy and light quarks: Isotropic case}"],
    ["Chang:2024ksq", "{Heavy quarkonium spectral function in an anisotropic background}"],
    ["Hippert:2023bel", "{Bayesian location of the QCD critical point from a holographic perspective}"],
    ["HotQCD:2014kol", "{Equation of state in ( 2+1 )-flavor QCD}"],
    ["HotQCD:2012fhj", "{Fluctuations and Correlations of net baryon number, electric charge, and strangeness: A comparison of lattice QCD results with the hadron resonance gas model}"],
    ["Bazavov:2017dus", "{The QCD Equation of State to $\\mathcal{O}(\\mu_B^6)$ from Lattice QCD}"],
    ["Colangelo:2013ila", "{Temperature and chemical potential dependence of the gluon condensate: a holographic study}"],
    ["Bollweg:2022rps", "{Taylor expansions and Pad{\\'e} approximants for cumulants of conserved charge fluctuations at nonvanishing chemical potentials}"],
    ["Shen:2025yrn", "{Phase structure of 2+1-flavor QCD from an Einstein-dilaton-flavor holographic model}"],
    ["Jeong:2025omu", "{AdS/Deep-Learning made easy II: neural network-based approaches to holography and inverse problems}"],
  ];
  const rawEntries = realSourceTitleAuthority.map(([key, rawTitle]) => [
    `@article{${key},`,
    "  author = {Unchanged Authority Author},",
    `  title = "${rawTitle}",`,
    "  year = {2026}",
    "}",
  ].join("\n"));
  const authority = resolveSourceBibtexAuthority(
    [{ sourceLabel: "source/real-63-title-authority.bib", text: rawEntries.join("\n\n") }],
    (key) => key,
  );
  assert.equal(authority.length, 63);
  assert.deepEqual(authority.map((entry) => entry.entry), rawEntries);

  // Candidate number 1 is the source paper; the bibliography authority starts
  // at candidate 2. These are the only eight source-title projections that
  // should differ beyond harmless outer-brace/parenthesis whitespace removal.
  const expectedChangedTitles = new Map<number, string>([
    [4, "Is there still any T_c mystery in lattice QCD? Results with physical masses in the continuum limit III"],
    [9, "Functional renormalization group study of the quark-meson model with omega and rho vector mesons"],
    [13, "Lee-Yang edge singularities in QCD via the Dyson-Schwinger equations"],
    [15, "The kurtosis of net baryon number fluctuations from a realistic Polyakov-Nambu-Jona-Lasinio model along the experimental freeze-out line"],
    [27, "Searching for the QCD critical endpoint using multi-point Pade approximations"],
    [38, "Running coupling constant at finite chemical potential and magnetic field from holography"],
    [60, "The QCD Equation of State to O(mu_B^6) from Lattice QCD"],
    [62, "Taylor expansions and Pade approximants for cumulants of conserved charge fluctuations at nonvanishing chemical potentials"],
  ]);
  const changedCandidateNumbers: number[] = [];
  authority.forEach((entry, index) => {
    const reference = buildSourceBibliographyReferenceFromBibtexEntry(entry.entry, entry.key);
    assert.ok(reference, `source authority ${entry.key} must project to a reference`);
    const candidateNumber = index + 2;
    const rawTitle = realSourceTitleAuthority[index]![1];
    const presentationBaseline = rawTitle
      .slice(1, -1)
      .replace(/\s+/g, " ")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")")
      .trim();
    const expectedTitle = expectedChangedTitles.get(candidateNumber) ?? presentationBaseline;
    assert.equal(reference.title, expectedTitle, `candidate ${candidateNumber} (${entry.key})`);
    if (reference.title !== presentationBaseline) {
      changedCandidateNumbers.push(candidateNumber);
    }
    assert.doesNotMatch(reference.title, /\\[A-Za-z]+/, `${entry.key}: unknown TeX command`);
    assert.doesNotMatch(reference.title, /[{}]/, `${entry.key}: residual or unbalanced braces`);
    assert.doesNotMatch(reference.title, /\$\s*\$/, `${entry.key}: empty math span`);
    assert.doesNotMatch(reference.title, /\$/, `${entry.key}: raw math delimiter`);
    assert.doesNotMatch(reference.title, /text(?:en|em)dash/i, `${entry.key}: dash command residue`);
  });
  assert.deepEqual(changedCandidateNumbers, [4, 9, 13, 15, 27, 38, 60, 62]);
});

test("Literature Phase 2 fidelity preserves each open question candidate-number set", () => {
  const artifactJson = {
    defensibleOpenQuestions: [
      "G1: Compare candidates 68 and 78 under optimizer uncertainty.",
      "G7: Test candidates 67, 72, 85, 89, and 90 as metadata-grounded comparators.",
    ],
    carryForwardCandidateNumbers: [67, 68, 72, 78, 85, 89, 90],
  };
  const faithfulLatex = String.raw`
    \begin{enumerate}
    \item[\textbf{G1.}] Compare candidates 68 and 78 under optimizer uncertainty.
    \item[\textbf{G7.}] Test candidates 67, 72, 85, 89, and 90 as metadata-grounded comparators.
    \end{enumerate}
    \section*{Inventory} Excluded candidate 77 remains outside the G7 question.`;
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(artifactJson, faithfulLatex),
    [],
  );

  const missingMarginalCandidate = faithfulLatex.replace(", 89", "");
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      artifactJson,
      missingMarginalCandidate,
    ),
    ["defensibleOpenQuestions G7 is missing accepted candidate-number token(s): 89."],
  );

  const addedCandidate = faithfulLatex.replace("68 and 78", "68, 77, and 78");
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(artifactJson, addedCandidate),
    ["defensibleOpenQuestions G1 adds candidate-number token(s) absent from artifactJson: 77."],
  );

  const refsArtifactJson = {
    defensibleOpenQuestions: [
      "G7: Test refs 67, 72, 85, 89, and 90 as metadata-grounded comparators.",
    ],
    carryForwardCandidateNumbers: [67, 72, 85, 89, 90],
  };
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      refsArtifactJson,
      "G7: Test references 67, 72, 85, 89, & 90 as metadata-grounded comparators.",
    ),
    [],
  );
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      artifactJson,
      faithfulLatex.replace("and 90", "and 90 plus 91"),
    ),
    ["defensibleOpenQuestions G7 adds candidate-number token(s) absent from artifactJson: 91."],
  );
  // Batched reporting: a defective candidate-number syntax no longer short-circuits the rest
  // of the label's checks, so one fixture reports every defect it actually carries in a single
  // pass. The Phase 2 fidelity check gets exactly one API repair, so an issue withheld here is
  // an issue that repair can never be asked to fix. The offending text is quoted.
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      { defensibleOpenQuestions: ["G7: Compare candidates 67 through 90."] },
      "G7: Compare candidates 67 through 90.",
    ),
    [
      'defensibleOpenQuestions G7 contains numeric candidate/reference syntax that could not be parsed reliably near "candidates ... through 90"; use an explicit candidate(s) or ref(s) number list.',
      'defensibleOpenQuestions G7 LaTeX contains numeric candidate/reference syntax that could not be parsed reliably near "candidates ... through 90".',
      "defensibleOpenQuestions comparator provenance cannot be validated fail-closed because carryForwardCandidateNumbers is absent from artifactJson.",
    ],
  );
});

test("Literature Phase 2 fidelity reports every defective open question in one pass", () => {
  // Two independent defects in two different labels must both surface from a single call:
  // a defective candidate-number syntax in G1 and a dropped candidate token in G2.
  const issues = collectLiteratureOpenQuestionLatexFidelityIssues(
    {
      defensibleOpenQuestions: [
        "G1: Compare candidates 12 through 20 under stated assumptions.",
        "G2: Contrast candidates 31 and 32 on their reported observables.",
      ],
      carryForwardCandidateNumbers: [12, 20, 31, 32],
    },
    [
      "G1: Compare candidates 12 through 20 under stated assumptions.",
      "G2: Contrast candidate 31 on its reported observables.",
    ].join("\n"),
  );

  assert.ok(
    issues.some((issue) => /G1 contains numeric candidate\/reference syntax/.test(issue)),
    "the defective G1 syntax must still be reported",
  );
  assert.ok(
    issues.some((issue) => /G2 is missing accepted candidate-number token\(s\): 32\./.test(issue)),
    "a defect in a later label must not be hidden behind an earlier label's defect",
  );
  assert.ok(issues.length >= 2, "batched reporting must return more than one issue");
});

test("Literature Phase 2 fidelity accepts structured candidateRefs beside the legacy prose form", () => {
  // Structured entries used to be dropped silently by the string-only filter, so their
  // candidate sets were never checked at all. The structured set is now authoritative on the
  // expected side while the LaTeX side stays prose-parsed.
  const structuredArtifactJson = {
    defensibleOpenQuestions: [
      "G1: Compare candidates 68 and 78 under stated uncertainty.",
      { id: "G2", text: "Contrast the remaining comparators.", candidateRefs: [67, 90] },
    ],
    carryForwardCandidateNumbers: [67, 68, 78, 90],
  };
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      structuredArtifactJson,
      [
        "G1: Compare candidates 68 and 78 under stated uncertainty.",
        "G2: Contrast the remaining comparators, candidates 67 and 90.",
      ].join("\n"),
    ),
    [],
  );

  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      structuredArtifactJson,
      [
        "G1: Compare candidates 68 and 78 under stated uncertainty.",
        "G2: Contrast the remaining comparators, candidate 67.",
      ].join("\n"),
    ),
    ["defensibleOpenQuestions G2 is missing accepted candidate-number token(s): 90."],
  );

  // A structured entry with no usable G<n> id stays dropped exactly as the string-only
  // filter dropped it, so no artifact that passes today can start failing.
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      { defensibleOpenQuestions: [{ text: "no identifier", candidateRefs: [5] }] },
      "No labelled question appears here.",
    ),
    [],
  );
});

test("local LaTeX fallback prints structured open questions in the parseable candidate grammar", () => {
  // With AP_LOCAL_REPORT_LATEX the fidelity callback runs against the locally rendered
  // document. Generic rendering would print candidateRefs as a key/value row the candidate
  // parser cannot read, producing a spurious issue on a render faithful by construction.
  const artifactJson = {
    defensibleOpenQuestions: [
      { id: "G2", text: "Contrast the remaining comparators.", candidateRefs: [68, 78] },
    ],
    carryForwardCandidateNumbers: [68, 78],
  };
  const rendered = renderWorkflowLatexLocalFallback(artifactJson, "Literature Survey");

  assert.match(rendered, /G2: Contrast the remaining comparators\. \(candidates 68, 78\)/);
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(artifactJson, rendered),
    [],
  );
});

test("Literature Phase 2 fidelity binds non-carried G7 comparator provenance fail-closed", () => {
  const candidate89Title =
    "Volume effects on the QCD critical end point from thermal fluctuations within the super statistics framework";
  const candidate89Url = "https://arxiv.org/abs/2208.06747";
  const artifactJson = {
    defensibleOpenQuestions: [
      "G7: Test candidates 67, 72, 85, 89, and 90 as metadata-grounded comparators.",
    ],
    carryForwardCandidateNumbers: [67, 72, 85, 90],
    referenceInventory: [
      {
        candidateNumber: 89,
        title: candidate89Title,
        url: candidate89Url,
        bibtexKey: "arxiv_2208_06747",
        sourceContext: false,
        classification: "marginal",
      },
    ],
  };
  const faithfulLatex = String.raw`
    \begin{enumerate}
    \item[\textbf{G7.}] Test candidates 67, 72, 85, 89, and 90 as metadata-grounded comparators.
    \end{enumerate}
    \paragraph{Non-carried comparator provenance.}
    Candidate 89: \emph{${candidate89Title}}. Accepted classification: marginal.
    Source URL: \url{${candidate89Url}}. This candidate is non-carried and serves only
    as a comparator; it is not a formal citation and remains outside the selected inventory and BibTeX.`;
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(artifactJson, faithfulLatex),
    [],
  );

  const { carryForwardCandidateNumbers: _missingCarryAuthority, ...missingCarryAuthority } = artifactJson;
  void _missingCarryAuthority;
  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(missingCarryAuthority, faithfulLatex),
    [
      "defensibleOpenQuestions comparator provenance cannot be validated fail-closed because carryForwardCandidateNumbers is absent from artifactJson.",
    ],
  );

  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      artifactJson,
      faithfulLatex.replace(`\\url{${candidate89Url}}`, "[source URL omitted]"),
    ),
    [
      "defensibleOpenQuestions G7 non-carried candidate 89 lacks fail-closed comparator provenance in LaTeX: missing exact source URL.",
    ],
  );

  assert.deepEqual(
    collectLiteratureOpenQuestionLatexFidelityIssues(
      artifactJson,
      faithfulLatex.replace(
        "not a formal citation",
        String.raw`not a formal citation; \cite{arxiv_2208_06747}`,
      ),
    ),
    [
      "defensibleOpenQuestions G7 non-carried candidate 89 must remain comparator provenance, but LaTeX promotes its key arxiv_2208_06747 through a formal citation or bibliography entry.",
    ],
  );
});

test("Literature key-reference union keeps distinct durable keys even when titles match", () => {
  const first: ResearchReference = {
    title: "Shared display title",
    url: "https://example.test/first",
    bibtexKey: "Distinct:First",
  };
  const second: ResearchReference = {
    title: "Shared display title",
    url: "https://example.test/second",
    bibtexKey: "Distinct:Second",
  };
  const plan: ResearchCitationPlanEntry[] = [
    {
      bucket: "core_method",
      label: "First bucket",
      rationale: "First role.",
      targetSections: ["Methods"],
      minimumCitationCount: 1,
      references: [first],
    },
    {
      bucket: "directly_related",
      label: "Second bucket",
      rationale: "Second role.",
      targetSections: ["Introduction"],
      minimumCitationCount: 1,
      references: [second],
    },
  ];
  assert.deepEqual(
    getLiteraturePlanReferences(plan, [first, second]).map((reference) => reference.bibtexKey),
    ["Distinct:First", "Distinct:Second"],
  );
});

test("Literature reference map uses line-breakable URLs and genuine math relations", () => {
  const referenceLatex = formatLiteratureReferenceAsLatex({
    title: String.raw`omega and rho corrections through $\mathcal O(\mu_B^6)$ near $T_c$`,
    url: "https://example.test/a/very/long/reference/path?query=holographic_QCD",
    source: "arXiv",
  });
  assert.match(referenceLatex, /\\url\{https:\/\/example\.test\//);
  assert.doesNotMatch(referenceLatex, /\\texttt\{https?:\/\//);
  assert.match(referenceLatex, /\\\(\\omega\\\)/);
  assert.match(referenceLatex, /\\\(\\rho\\\)/);
  assert.match(referenceLatex, /\\\(\\mathcal\{O\}\(\\mu_\{B\}\^\{6\}\)\\\)/);
  assert.match(referenceLatex, /\\\(T_\{c\}\\\)/);

  const digestLatex = formatLiteratureDigestTextAsLatex(
    "The (2+1)-flavor model predicts (mu_B,T)=(0.678,0.110) GeV.",
  );
  assert.match(digestLatex, /\\\(\\left\(2\+1\\right\)\\\)-flavor/);
  assert.match(
    digestLatex,
    /\\\(\\mu_\{B\},T=\(0\.678,0\.110\)\\,\\mathrm\{GeV\}\\\)/,
  );
  assert.doesNotMatch(digestLatex, /mu\\_B/);
});

test("Literature reference map preserves the complete bucket union and stable candidate identity", async (t) => {
  const sourceTitle = "Data-Driven Refinement of an Analytical Holographic Model for the QCD Phase Transition";
  const references: ResearchReference[] = [
    {
      title: sourceTitle,
      url: "uploaded://document/source-paper",
      source: "Uploaded PDF",
      bibtexKey: "Source:2512_01836",
      year: "2025",
    },
    ...Array.from({ length: 19 }, (_entry, index) => {
      const candidateNumber = index + 2;
      const arxivYearMonth = candidateNumber === 20 ? "2601" : "2401";
      return {
        title: `Reference ${candidateNumber} with T_c and rho evidence`,
        url: `https://arxiv.org/abs/${arxivYearMonth}.${String(candidateNumber).padStart(5, "0")}`,
        source: "arXiv",
        bibtexKey: `Exact:Candidate${candidateNumber}`,
        year: candidateNumber === 20 ? "2026" : "2024",
      };
    }),
  ];
  const bucketNames: ResearchCitationPlanEntry["bucket"][] = [
    "core_method",
    "physics_background",
    "directly_related",
    "data_model_source",
  ];
  const citationPlan: ResearchCitationPlanEntry[] = bucketNames.map((bucket, bucketIndex) => ({
    bucket,
    label: `Bucket ${bucketIndex + 1}`,
    rationale: "Preserve the accepted evidence assignment.",
    targetSections: ["Introduction"],
    minimumCitationCount: 1,
    references: references.slice(bucketIndex * 5, bucketIndex * 5 + 5),
  }));
  const session = {
    title: "Project Name",
    workflow: {
      topicPrompt: "Source paper https://arxiv.org/abs/2512.01836",
      topicSummary: "The source reports a model-extrapolated critical endpoint at (mu_B,T)=(0.678,0.110) GeV.",
      documentSummary: "",
    },
  } as ResearchSession;

  assert.equal(getLiteraturePlanReferences(citationPlan, references).length, 20);
  assert.equal(getLiteratureSurveyProjectTitle(session, references), sourceTitle);
  assert.equal(
    getLiteratureSurveyProjectTitle({ ...session, title: "My Custom Physics Project" }, references),
    "My Custom Physics Project",
  );

  const report = buildLiteratureSurveyReportText(
    session,
    references,
    citationPlan,
    1,
    references,
  );
  const keyReferenceSection = report.match(
    /\\subsection\*\{Key References For Manuscript Drafting\}([\s\S]*?)\\subsection\*\{Quality Notes\}/,
  )?.[1] ?? "";
  assert.match(report, new RegExp(`Project:\\} ${sourceTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.doesNotMatch(report, /Project:\}\s+Project Name/);
  assert.match(keyReferenceSection, /Candidate number:\}\s+20\./);
  assert.match(keyReferenceSection, /Exact BibTeX key:\}\s+\\nolinkurl\{Exact:Candidate20\}/);
  assert.match(report, /follow-up to the source submission; not prior work/);
  assert.match(report, /source-reported and model-predicted by extrapolation/);
  assert.deepEqual(collectLiteratureReferenceMapLayoutIssues(report), []);
  assert.doesNotMatch(report, /\\begin\{enumerate\}/);
  if (hasLocalLatexEngine()) {
    await assertLiteratureReferenceMapRendersWithoutOverfullBoxes(report, references);
  } else {
    t.diagnostic("LaTeX engine unavailable; production zero-overfull render gate was covered statically only.");
  }
});

const NON_SOURCE_REFERENCE_CEILING = 100;

function structuralCandidatePool(count: number, sourceCount = 0): ResearchReference[] {
  return Array.from({ length: count }, (_entry, index) => ({
    title: `Candidate ${index + 1}`,
    url: `https://arxiv.org/abs/2401.${String(index + 1).padStart(5, "0")}`,
    source: index < sourceCount ? "Uploaded PDF" : "Literature Search",
    bibtexKey: `Candidate:${index + 1}`,
    year: "2024",
  }));
}

function completeSurveyArtifact(candidateCount: number, sourceCount = 0): Record<string, unknown> {
  return {
    // Shaped like a real accepted inventory: the mechanical fields agree with the pool and
    // each non-source label agrees with its assessment, so the fixture is already complete.
    referenceInventory: Array.from({ length: candidateCount }, (_entry, index) => ({
      candidateNumber: index + 1,
      title: `Candidate ${index + 1}`,
      sourceContext: index < sourceCount,
      classification: index < sourceCount ? "preserved_source_context" : "directly_related",
    })),
    referenceAssessments: Array.from({ length: candidateCount - sourceCount }, (_entry, index) => ({
      candidateNumber: sourceCount + index + 1,
      classification: "directly_related",
    })),
    // Carry-forward stays at or below the non-source ceiling so this fixture exercises only
    // the clause each test is about.
    carryForwardCandidateNumbers: Array.from(
      { length: Math.min(candidateCount - sourceCount, NON_SOURCE_REFERENCE_CEILING) },
      (_entry, index) => sourceCount + index + 1,
    ),
  };
}

test("a complete survey artifact still passes the structural gate with no defects reported", () => {
  // Behavioural-equivalence guard for the defect collector: an empty issue list is exactly the
  // old `structurallyComplete === true`, so the set of accepted artifacts is unchanged.
  const candidateReferences = structuralCandidatePool(20, 2);
  const facts = readLiteratureArtifactStructuralFacts(
    completeSurveyArtifact(20, 2),
    candidateReferences,
  );
  assert.deepEqual(
    collectLiteratureArtifactStructuralIssues({
      candidateCount: candidateReferences.length,
      inventoriedCandidateNumbers: facts.inventoriedCandidateNumbers,
      reviewRequiredCandidateNumbers: Array.from({ length: 18 }, (_entry, index) => index + 3),
      reviewedCandidateNumbers: facts.reviewedCandidateNumbers,
      carriedNonSourceCandidateCount: facts.carriedNonSourceCandidateCount,
      reportLatexLength: 4200,
    }),
    [],
  );
});

test("a rejected survey artifact names the failing sub-condition and the exact missing candidates", () => {
  // The live failure: the candidate pool grew from 137 to 138 between authoring and delivery,
  // so the artifact was complete for the pool it saw and one candidate short of the pool it was
  // judged against. The old fixed sentence named all four clauses at once and no numbers, so
  // neither the operator nor the model could see which clause failed or by how much.
  const candidateReferences = structuralCandidatePool(138);
  const artifact = completeSurveyArtifact(138);
  (artifact.referenceInventory as Array<Record<string, unknown>>).pop();
  const facts = readLiteratureArtifactStructuralFacts(artifact, candidateReferences);
  const issues = collectLiteratureArtifactStructuralIssues({
    candidateCount: candidateReferences.length,
    inventoriedCandidateNumbers: facts.inventoriedCandidateNumbers,
    reviewRequiredCandidateNumbers: Array.from({ length: 138 }, (_entry, index) => index + 1),
    reviewedCandidateNumbers: facts.reviewedCandidateNumbers,
    carriedNonSourceCandidateCount: facts.carriedNonSourceCandidateCount,
    reportLatexLength: 4200,
  });
  assert.equal(issues.length, 1, "only the clause that actually failed may be reported");
  assert.match(issues[0]!, /1 candidateNumber\(s\) are absent: 138\./);
  assert.match(issues[0]!, /every one of the 138 candidate\(s\)/);
  assert.match(issues[0]!, /Add one referenceInventory entry per missing candidateNumber\./);
  assert.doesNotMatch(issues[0]!, /LaTeX artifact/);
  assert.doesNotMatch(issues[0]!, /ceiling/);
});

test("each structural clause reports itself, and long candidate lists stay bounded", () => {
  const candidateReferences = structuralCandidatePool(40);
  const missingAssessmentIssues = collectLiteratureArtifactStructuralIssues({
    candidateCount: candidateReferences.length,
    inventoriedCandidateNumbers: new Set(Array.from({ length: 40 }, (_entry, index) => index + 1)),
    reviewRequiredCandidateNumbers: Array.from({ length: 40 }, (_entry, index) => index + 1),
    reviewedCandidateNumbers: new Set([1, 2, 3]),
    carriedNonSourceCandidateCount: NON_SOURCE_REFERENCE_CEILING + 3,
    reportLatexLength: 0,
  });
  assert.equal(missingAssessmentIssues.length, 3);
  assert.match(missingAssessmentIssues[0]!, /37 of 40 are unassessed/);
  // The message reaches generationRun.issues and the operator summary; an unbounded list of 37
  // numbers would swamp both, so the tail is counted instead of printed.
  assert.match(missingAssessmentIssues[0]!, /4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 and 25 more/);
  assert.match(
    missingAssessmentIssues[1]!,
    new RegExp(
      `selects ${NON_SOURCE_REFERENCE_CEILING + 3} non-source reference\\(s\\), above the ${NON_SOURCE_REFERENCE_CEILING}-reference ceiling; drop the weakest 3 selection\\(s\\)`,
    ),
  );
  assert.match(missingAssessmentIssues[2]!, /the LaTeX artifact \(pdfLatex\) was empty/);
});

test("the in-transport JSON phase never judges the LaTeX clause it cannot see", () => {
  // validateArtifactJson runs before the LaTeX presentation phase exists. Passing undefined
  // must keep that clause post-call only, so the transport can never reject an artifact the
  // post-call acceptance gate would have accepted.
  assert.deepEqual(
    collectLiteratureArtifactStructuralIssues({
      candidateCount: 3,
      inventoriedCandidateNumbers: new Set([1, 2, 3]),
      reviewRequiredCandidateNumbers: [1, 2, 3],
      reviewedCandidateNumbers: new Set([1, 2, 3]),
      carriedNonSourceCandidateCount: 3,
      reportLatexLength: undefined,
    }),
    [],
  );
});

test("the carry-forward limit stays a ceiling: selecting exactly the ceiling is accepted", () => {
  assert.deepEqual(
    collectLiteratureArtifactStructuralIssues({
      candidateCount: 1,
      inventoriedCandidateNumbers: new Set([1]),
      reviewRequiredCandidateNumbers: [],
      reviewedCandidateNumbers: new Set(),
      carriedNonSourceCandidateCount: NON_SOURCE_REFERENCE_CEILING,
      reportLatexLength: 10,
    }),
    [],
  );
});

// Citation-plan projection fixtures. The pool: candidates 1-2 are preserved source context,
// 3-6 are searched. The artifact carries 3 and 4 forward, so the staged set is {1, 2, 3, 4}.
function citationPlanSurveyArtifact(
  citationPlan: unknown,
  carryForwardCandidateNumbers: unknown = [3, 4],
): Record<string, unknown> {
  return {
    ...completeSurveyArtifact(6, 2),
    carryForwardCandidateNumbers,
    citationPlan,
  };
}

test("a citation-plan bucket naming an unstaged candidate is reported in transport with its exact numbers", () => {
  const candidateReferences = structuralCandidatePool(6, 2);
  const issues = collectLiteratureCitationPlanIssues(
    citationPlanSurveyArtifact([
      { candidateNumbers: [1, 3, 5, 6], minimumCitationCount: 2, targetSections: ["Introduction"] },
    ]),
    candidateReferences,
  );
  assert.equal(issues.length, 1, "only the staging clause failed; nothing else may be reported");
  assert.match(
    issues[0]!,
    /^Literature Survey citationPlan\[0\] assigns candidate\(s\) 5, 6 that were not selected into references\.bib\./,
  );
  // The repair hint names both admissible sources, never carry-forward alone.
  assert.match(issues[0]!, /preserved source-context candidates or numbers listed in carryForwardCandidateNumbers/);
});

test("a citation-plan minimum above its staged, citable bucket size is reported in transport", () => {
  const candidateReferences = structuralCandidatePool(6, 2);
  const issues = collectLiteratureCitationPlanIssues(
    citationPlanSurveyArtifact([
      { candidateNumbers: [1, 3], minimumCitationCount: 3, targetSections: ["Introduction"] },
    ]),
    candidateReferences,
  );
  assert.equal(issues.length, 1);
  assert.match(
    issues[0]!,
    /^Literature Survey citationPlan\[0\]\.minimumCitationCount \(3\) must be a non-negative integer no larger than the 2 selected, citable reference\(s\) in its bucket\./,
  );
});

test("a legal citation plan yields no in-transport citation-plan issue", () => {
  const candidateReferences = structuralCandidatePool(6, 2);
  assert.deepEqual(
    collectLiteratureCitationPlanIssues(
      citationPlanSurveyArtifact([
        { candidateNumbers: [1, 2], minimumCitationCount: 1, targetSections: ["Introduction"] },
        { candidateNumbers: [3, 4], minimumCitationCount: 2, targetSections: ["Methods"] },
        // An optional bucket needs no section and no staged entry is required of it.
        { candidateNumbers: [3], minimumCitationCount: 0 },
      ]),
      candidateReferences,
    ),
    [],
  );
});

test("every citation-plan bucket reports all of its defects; there is no per-bucket early return", () => {
  const candidateReferences = structuralCandidatePool(6, 2);
  const issues = collectLiteratureCitationPlanIssues(
    citationPlanSurveyArtifact([
      // Unstaged candidate 5 AND a minimum above the staged bucket size AND no section.
      { candidateNumbers: [3, 5], minimumCitationCount: 2 },
      { candidateNumbers: [1], minimumCitationCount: "one", targetSections: ["Introduction"] },
    ]),
    candidateReferences,
  );
  assert.deepEqual(
    issues.map((issue) => issue.split(".")[0]),
    [
      "Literature Survey citationPlan[0] assigns candidate(s) 5 that were not selected into references",
      "Literature Survey citationPlan[0]",
      "Literature Survey citationPlan[0] requires citations but does not name a target manuscript section; list at least one targetSections entry",
      "Literature Survey citationPlan[1]",
    ],
  );
  assert.match(issues[1]!, /minimumCitationCount \(2\) must be a non-negative integer no larger than the 1 selected/);
  assert.match(issues[3]!, /minimumCitationCount \(one\) must be a non-negative integer/);
});

test("the in-transport citation-plan projection is an upper bound; the post-call gate stays the authority", () => {
  // The post-call path in runWorkflowLiteratureSurvey rejects on exactly these clauses, in this
  // vocabulary: staging ("were not selected into references.bib"), the minimum bound ("no larger
  // than the N selected, citable reference(s)"), an empty plan ("at least one API-authored
  // citation-plan bucket"), and a citing bucket with no section ("does not name a target
  // manuscript section"). Every in-transport issue must open with one of those sentences, so a
  // transport rejection can never name a defect the acceptance gate would have let through.
  const postCallRejectionSentences = [
    /^Literature Survey citationPlan\[\d+\] assigns candidate\(s\) [\d, ]+ that were not selected into references\.bib\./,
    /^Literature Survey citationPlan\[\d+\]\.minimumCitationCount \(.*\) must be a non-negative integer no larger than the \d+ selected, citable reference\(s\) in its bucket\./,
    /^Literature Survey must include at least one API-authored citation-plan bucket/,
    /^Literature Survey citationPlan\[\d+\] requires citations but does not name a target manuscript section/,
  ];
  const candidateReferences = structuralCandidatePool(6, 2);
  // A landing-page search record with no identifier and no authors is a discovery lead, not a
  // citable work; the post-call gate drops it from every bucket before counting, so the
  // projection must count it the same way.
  candidateReferences.push({
    title: "Search landing record",
    url: "https://example.org/search?q=landing",
    source: "Literature Search",
  });
  const artifacts: Array<Record<string, unknown>> = [
    citationPlanSurveyArtifact([{ candidateNumbers: [5], minimumCitationCount: 1, targetSections: ["Introduction"] }]),
    citationPlanSurveyArtifact([{ candidateNumbers: [1, 3], minimumCitationCount: 3, targetSections: ["Introduction"] }]),
    citationPlanSurveyArtifact([]),
    citationPlanSurveyArtifact(undefined),
    citationPlanSurveyArtifact([{ candidateNumbers: [3], minimumCitationCount: 1 }]),
    // Placeholder-only bucket: staged (carried) but not citable, so its minimum of 1 is over bound.
    citationPlanSurveyArtifact(
      [{ candidateNumbers: [7], minimumCitationCount: 1, targetSections: ["Introduction"] }],
      [3, 4, 7],
    ),
    // Legal plan: no issue at all.
    citationPlanSurveyArtifact([{ candidateNumbers: [1, 3, 4], minimumCitationCount: 2, targetSections: ["Introduction"] }]),
  ];
  const issueCounts = artifacts.map((artifact) => {
    const issues = collectLiteratureCitationPlanIssues(artifact, candidateReferences);
    for (const issue of issues) {
      assert.ok(
        postCallRejectionSentences.some((sentence) => sentence.test(issue)),
        `in-transport issue is not one the post-call gate rejects on: ${issue}`,
      );
    }
    return issues.length;
  });
  // Unlike the post-call map, the projection has no per-bucket early return: an unstaged-only
  // bucket also reports its over-bound minimum and the resulting empty plan (3 issues), and a
  // placeholder-only bucket reports both its over-bound minimum and the empty plan (2 issues).
  assert.deepEqual(issueCounts, [3, 1, 1, 1, 1, 2, 0]);
  // Duplicate and out-of-range candidate numbers are dropped exactly as the post-call reader
  // drops them, so the bound counts distinct staged entries only.
  assert.deepEqual(
    collectLiteratureCitationPlanIssues(
      citationPlanSurveyArtifact([
        { candidateNumbers: [3, 3, 4, 0, 99, "4"], minimumCitationCount: 2, targetSections: ["Introduction"] },
      ]),
      candidateReferences,
    ),
    [],
  );
});

test("Literature inventory materialization is a byte no-op on a complete accepted artifact", () => {
  const candidateReferences = structuralCandidatePool(4, 2);
  const artifact: Record<string, unknown> = {
    status: "complete",
    summary: "Field synthesis.",
    referenceInventory: [
      { candidateNumber: 1, title: "Candidate 1", sourceContext: true, classification: "preserved_source_context", reason: "source context" },
      { candidateNumber: 2, title: "Candidate 2", sourceContext: true, classification: "preserved_source_context", reason: "source context" },
      { candidateNumber: 3, title: "Candidate 3", sourceContext: false, classification: "core", reason: "closest prior work" },
      { candidateNumber: 4, title: "Candidate 4", sourceContext: false, classification: "excluded", reason: "different question" },
    ],
    referenceAssessments: [
      { candidateNumber: 3, classification: "core", reason: "closest prior work" },
      { candidateNumber: 4, classification: "excluded", reason: "different question" },
    ],
    carryForwardCandidateNumbers: [3],
    citationPlan: [
      { candidateNumbers: [1, 3], bucket: "core_method", minimumCitationCount: 1, targetSections: ["Introduction"] },
    ],
  };
  const before = JSON.stringify(artifact);
  const result = materializeLiteratureSurveyInventoryArtifact(artifact, candidateReferences);
  assert.deepEqual(result.issues, []);
  assert.equal(JSON.stringify(result.artifactJson), before, "a complete artifact is returned byte-identical");
  assert.equal(JSON.stringify(artifact), before, "the API-authored input is never mutated");
  // The shared complete-artifact fixture that the structural-gate tests accept is a byte
  // no-op too, for a pool with and without preserved source context.
  for (const [candidateCount, sourceCount] of [[6, 2], [20, 0]] as const) {
    const full = completeSurveyArtifact(candidateCount, sourceCount);
    const fullBefore = JSON.stringify(full);
    assert.equal(
      JSON.stringify(
        materializeLiteratureSurveyInventoryArtifact(full, structuralCandidatePool(candidateCount, sourceCount)).artifactJson,
      ),
      fullBefore,
      `completeSurveyArtifact(${candidateCount}, ${sourceCount}) is returned byte-identical`,
    );
  }
  // No inventory at all: nothing to project, the same object comes back.
  const bare = { status: "complete" };
  assert.equal(materializeLiteratureSurveyInventoryArtifact(bare, candidateReferences).artifactJson, bare);
});

test("Literature inventory materialization projects pool facts and copies only the API's own classification", () => {
  const candidateReferences = structuralCandidatePool(4, 2);
  const artifact: Record<string, unknown> = {
    referenceInventory: [
      // A source entry mislabelled in transport: both mechanical fields are re-projected.
      { candidateNumber: 1, title: "Candidate 1", sourceContext: false, classification: "supporting" },
      // A source entry with the mechanical fields absent: they are added.
      { candidateNumber: 2, title: "Candidate 2" },
      // A non-source entry whose inventory label drifted from its assessment: the assessment
      // record is copied verbatim.
      { candidateNumber: 3, title: "Candidate 3", sourceContext: false, classification: "core" },
      // A non-source entry mislabelled as source context in transport, with an assessment but
      // no inventory label: the flag is re-projected to false from the pool, and the label is
      // copied verbatim, odd casing and whitespace included, because the engine judges nothing
      // about the value.
      { candidateNumber: 4, title: "Candidate 4", sourceContext: true },
      // Out-of-range or malformed entries are left exactly as written.
      { candidateNumber: 99, classification: "core" },
      "not a record",
    ],
    referenceAssessments: [
      { candidateNumber: 3, classification: "marginal" },
      // A duplicate assessment does not override the first record.
      { candidateNumber: 3, classification: "excluded" },
      { candidateNumber: 4, classification: " Supporting " },
      // An assessment written against a source entry cannot override the pool fact.
      { candidateNumber: 1, classification: "core" },
    ],
  };
  const snapshot = JSON.stringify(artifact);
  const { artifactJson, issues } = materializeLiteratureSurveyInventoryArtifact(artifact, candidateReferences);
  assert.deepEqual(issues, []);
  assert.equal(JSON.stringify(artifact), snapshot, "the API-authored input is never mutated");
  const inventory = artifactJson.referenceInventory as unknown[];
  assert.deepEqual(inventory[0], {
    candidateNumber: 1,
    title: "Candidate 1",
    sourceContext: true,
    classification: "preserved_source_context",
  });
  assert.deepEqual(inventory[1], {
    candidateNumber: 2,
    title: "Candidate 2",
    sourceContext: true,
    classification: "preserved_source_context",
  });
  assert.deepEqual(inventory[2], { candidateNumber: 3, title: "Candidate 3", sourceContext: false, classification: "marginal" });
  assert.deepEqual(inventory[3], { candidateNumber: 4, title: "Candidate 4", sourceContext: false, classification: " Supporting " });
  assert.deepEqual(inventory[4], { candidateNumber: 99, classification: "core" });
  assert.equal(inventory[5], "not a record");
  assert.deepEqual(artifactJson.referenceAssessments, artifact.referenceAssessments);
});

test("Literature inventory materialization never authors a missing non-source classification", () => {
  const candidateReferences = structuralCandidatePool(4, 2);
  const artifact: Record<string, unknown> = {
    referenceInventory: [
      { candidateNumber: 1, title: "Candidate 1" },
      { candidateNumber: 2, title: "Candidate 2" },
      { candidateNumber: 3, title: "Candidate 3" },
      { candidateNumber: 4, title: "Candidate 4", classification: "" },
    ],
    // Candidate 4's record carries no usable classification; candidate 3 has no record at all.
    referenceAssessments: [{ candidateNumber: 4, classification: "" }],
    carryForwardCandidateNumbers: [],
  };
  const { artifactJson } = materializeLiteratureSurveyInventoryArtifact(artifact, candidateReferences);
  const inventory = artifactJson.referenceInventory as Array<Record<string, unknown>>;
  assert.equal("classification" in inventory[2]!, false, "an unassessed candidate stays unclassified");
  // The pool fact is still projected (the flag is mechanical); nothing else is touched.
  assert.deepEqual(inventory[2], { candidateNumber: 3, title: "Candidate 3", sourceContext: false });
  assert.equal(inventory[3]!.classification, "", "an empty API value is left as written, not replaced");
  // ...and the existing completeness contract still routes the artifact back for an API repair.
  const facts = readLiteratureArtifactStructuralFacts(artifactJson, candidateReferences);
  const issues = collectLiteratureArtifactStructuralIssues({
    candidateCount: candidateReferences.length,
    inventoriedCandidateNumbers: facts.inventoriedCandidateNumbers,
    reviewRequiredCandidateNumbers: [3, 4],
    reviewedCandidateNumbers: facts.reviewedCandidateNumbers,
    carriedNonSourceCandidateCount: facts.carriedNonSourceCandidateCount,
    reportLatexLength: undefined,
  });
  assert.ok(
    issues.some((issue) =>
      /^referenceAssessments must cover every non-source candidate; 1 of 2 are unassessed: 3\./.test(issue),
    ),
    issues.join(" | "),
  );
});

test("the engine-authored source-key note prefix is stripped from the prompt pool, not from the record", () => {
  assert.equal(
    stripSourceBibliographyKeyNotePrefix("Source bibliography key Key:2026abc. Venue: Example Journal."),
    "Venue: Example Journal.",
  );
  assert.equal(stripSourceBibliographyKeyNotePrefix("Source bibliography key Key:2026abc."), "");
  assert.equal(
    stripSourceBibliographyKeyNotePrefix("Bibliographic metadata recovered from the source."),
    "Bibliographic metadata recovered from the source.",
  );
  // Only a leading prefix is stripped; a later mention is content, not the engine's prefix.
  assert.equal(
    stripSourceBibliographyKeyNotePrefix("Note mentioning Source bibliography key X. later"),
    "Note mentioning Source bibliography key X. later",
  );
  // The persisted candidate record keeps its prefix: legacy alias resolution reads it there.
  const reference = buildSourceBibliographyReferenceFromBibtexEntry(
    String.raw`@article{Key:2026abc,
      title = {A sufficiently long candidate title for the record},
      year = {2026}
    }`,
    "Key:2026abc",
  );
  assert.match(reference?.note ?? "", /^Source bibliography key Key:2026abc\./);
});
