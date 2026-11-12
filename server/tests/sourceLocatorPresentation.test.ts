import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  collectProseMathLatexPresentationIssues,
  renderArtifactValueAsLatex,
  renderWorkflowLatexLocalFallback,
  sciEscapeLatexProse,
} from "../src/services/orchestrator.js";

test("source locators retain their literal payload before prose math conversion", () => {
  const cases: Array<[string, string]> = [
    ["See eq:mu, fig:rho_2; tab:parameters and sec:model.alpha.",
      String.raw`See \nolinkurl{eq:mu}, \nolinkurl{fig:rho_2}; \nolinkurl{tab:parameters} and \nolinkurl{sec:model.alpha}.`],
    ["(Eq:chi_2) [FIG:Delta-v2] TAB:calibration/part_1 SEC:方案_二.",
      String.raw`(\nolinkurl{Eq:chi_2}) [\nolinkurl{FIG:Delta-v2}] \nolinkurl{TAB:calibration/part_1} \nolinkurl{SEC:方案_二}.`],
    ["eq:mu", String.raw`\nolinkurl{eq:mu}`],
  ];
  for (const [input, expected] of cases) {
    assert.equal(sciEscapeLatexProse(input), expected, input);
    assert.equal(renderArtifactValueAsLatex(input, 0), expected, input);
    assert.deepEqual(collectProseMathLatexPresentationIssues(expected), []);
  }
});

test("literal source locators do not consume ordinary mathematical prose", () => {
  assert.equal(
    sciEscapeLatexProse("Use eq:mu. Preserve mu = mu_B = 3 mu_q."),
    String.raw`Use \nolinkurl{eq:mu}. Preserve \(\mu = \mu_{B} = 3 \mu_{q}\).`,
  );
  assert.equal(sciEscapeLatexProse("mu -> 0"), String.raw`\(\mu \to 0\)`);
  assert.equal(sciEscapeLatexProse("eq: mu"), String.raw`eq: \(\mu\)`);
  assert.equal(
    sciEscapeLatexProse(String.raw`Use eq:mu with \(\mu_B=3\mu_q\).`),
    String.raw`Use \nolinkurl{eq:mu} with \(\mu_B=3\mu_q\).`,
  );
});

test("existing filename and locator value protection remains intact", () => {
  assert.equal(
    sciEscapeLatexProse("source_formula_ledger.json and eq:mu"),
    String.raw`\texttt{source\_formula\_ledger.json} and \nolinkurl{eq:mu}`,
  );
  for (const locator of ["https://example.org/eq:mu", "source/equations/file.tex"]) {
    assert.equal(renderArtifactValueAsLatex(locator, 0), `\\nolinkurl{${locator}}`);
  }
  for (const locator of ["https://example.org/eq:mu", "source/eq:mu/file.tex"]) {
    assert.ok(!sciEscapeLatexProse(`See ${locator}`).includes(String.raw`\nolinkurl{eq:mu}`),
      "an embedded path component is not mistaken for a standalone source label");
  }
});

test("locator protection does not execute or swallow adjacent raw TeX commands", () => {
  const input = String.raw`See eq:mu\input{private.tex} and tab:values\write18{touch ignored}.`;
  const output = sciEscapeLatexProse(input);
  assert.ok(output.includes(String.raw`\nolinkurl{eq:mu}`));
  assert.ok(output.includes(String.raw`\nolinkurl{tab:values}`));
  assert.ok(!output.includes(String.raw`\input{`));
  assert.ok(!output.includes(String.raw`\write18{`));
  assert.ok(output.includes("private.tex"));
  assert.ok(output.includes("touch ignored"));
});

test("generic nested report keeps every candidate and locator without mutating the artifact", () => {
  const artifact = {
    rankedIdeas: Array.from({ length: 5 }, (_, index) => ({
      ideaId: `candidate-${index + 1}`,
      loadBearingFeasibility: "Use eq:mu, fig:rho_2, tab:parameters and sec:methods. Preserve mu = mu_B = 3 mu_q.",
    })),
    summary: "The source specifies A_s(z)=A(z)+sqrt(1/6) phi(z).",
  };
  const before = JSON.stringify(artifact);
  const output = renderWorkflowLatexLocalFallback(artifact, "Idea Report", "local_first");
  assert.equal(JSON.stringify(artifact), before);
  for (const locator of ["eq:mu", "fig:rho_2", "tab:parameters", "sec:methods"]) {
    assert.equal(output.split(`\\nolinkurl{${locator}}`).length - 1, 5, locator);
  }
  assert.equal(output.split(String.raw`\mu = \mu_{B} = 3 \mu_{q}`).length - 1, 5);
  assert.ok(output.includes(String.raw`A_{s}(z)=A(z)+\sqrt{1/6} \phi(z)`));
  assert.deepEqual(collectProseMathLatexPresentationIssues(output), []);
});

test("versioned Idea Report fixture renders all five source locators independently of live workflow state", () => {
  const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "ideaReportSourceLocators.json");
  const source = fs.readFileSync(fixturePath, "utf8");
  const artifact = JSON.parse(source);
  const before = JSON.stringify(artifact);
  const output = renderWorkflowLatexLocalFallback(artifact, "Idea Report", "local_first");
  assert.equal(artifact.rankedIdeas.length, 5);
  assert.equal(output.split(String.raw`\nolinkurl{eq:mu}`).length - 1, 5);
  assert.equal(output.split(String.raw`\nolinkurl{tab:parameters}`).length - 1, 5);
  assert.equal(output.split(String.raw`\mu = \mu_{B} = 3 \mu_{q}`).length - 1, 5);
  assert.ok(output.includes(String.raw`A_{s}(z)=A(z)+\sqrt{1/6} \phi(z)`));
  assert.ok(!output.includes(String.raw`eq:\(\mu\)`));
  for (const idea of artifact.rankedIdeas) assert.ok(output.includes(idea.ideaId));
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(fs.readFileSync(fixturePath, "utf8"), source);
  assert.deepEqual(collectProseMathLatexPresentationIssues(output), []);
});
