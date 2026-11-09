import assert from "node:assert/strict";
import test from "node:test";
import { collectProseMathLatexPresentationIssues, renderArtifactValueAsLatex, renderWorkflowLatexLocalFallback, sciEscapeLatexProse } from "../src/services/orchestrator.js";

test("leading bracketed provenance remains complete array-item body text", () => {
  const text = "[provider-truncation:36d12602-cb9f-41db-99d0-a1f358caed60] 4 provider execution(s) stopped before provider exhaustion; their unscreened tails remain outside the novelty evidence set.";
  const output = renderArtifactValueAsLatex([text], 1);
  assert.equal(output, `\\begin{itemize}\n\\item{} ${renderArtifactValueAsLatex(text, 2)}\n\\end{itemize}`);
  // The generic locator rule may add a line-breakable literal wrapper. Use an
  // independent golden, not another renderer call, to require every character.
  const expectedBody = String.raw`[\nolinkurl{provider-truncation:36d12602-cb9f-41db-99d0-a1f358caed60}] 4 provider execution(s) stopped before provider exhaustion; their unscreened tails remain outside the novelty evidence set.`;
  assert.equal(output, `\\begin{itemize}\n\\item{} ${expectedBody}\n\\end{itemize}`);
  const actualBody = /^\\begin\{itemize\}\n\\item\{\} ([\s\S]*)\n\\end\{itemize\}$/.exec(output)?.[1];
  assert.ok(actualBody, "literal leading brackets must remain after the non-optional item barrier");
  assert.equal(actualBody.replace(/\\nolinkurl\{([^{}\\]*)\}/g, "$1"), text,
    "undoing only the presentation wrapper recovers the complete original provenance and prose byte-for-byte");
  assert.ok(!output.includes("\\item ["));
});

test("only leading bracketed body gets an item-label barrier", () => {
  for (const text of ["[ordinary prose] retains its square brackets.", "  [note] Preserve leading whitespace."]) {
    assert.equal(renderArtifactValueAsLatex([text], 0), `\\begin{itemize}\n\\item{} ${renderArtifactValueAsLatex(text, 1)}\n\\end{itemize}`);
  }
  for (const text of ["ordinary prose [with brackets]", "mu=mu_B=3mu_q.", String.raw`\(\partial_x^n P\) remains authored math.`]) {
    assert.equal(renderArtifactValueAsLatex([text], 0), `\\begin{itemize}\n\\item ${renderArtifactValueAsLatex(text, 1)}\n\\end{itemize}`);
  }
});

test("nested provenance item barrier preserves scientific values and safe literal commands", () => {
  const artifact = { authority: { gaps: ["[provider-truncation:sample-id] No provider exhaustion claim."] }, formulas: ["mu=mu_B=3mu_q.", "chi_n^B(T,x)=partial_x^n P"] };
  const original = JSON.stringify(artifact);
  const tex = renderWorkflowLatexLocalFallback(artifact, "Claim-Evidence Contract", "local_first");
  assert.equal(JSON.stringify(artifact), original);
  assert.ok(tex.includes("\\item{} [provider-truncation:sample-id]"));
  assert.ok(tex.includes(String.raw`\mu=\mu_{B}=3\mu_{q}`));
  assert.ok(tex.includes(String.raw`\chi_{n}^{B}(T,x)=\partial_{x}^{n} P`));
  const escaped = sciEscapeLatexProse(String.raw`[note] \input{private.tex} must remain inert.`);
  assert.ok(!escaped.includes(String.raw`\input{`));
  assert.ok(escaped.includes("private.tex"));
  assert.deepEqual(collectProseMathLatexPresentationIssues(renderWorkflowLatexLocalFallback({ gaps: artifact.authority.gaps, formulas: artifact.formulas }, "Claim-Evidence Contract", "local_first")), []);
  assert.equal(renderArtifactValueAsLatex(["[deep] literal"], 2), "[deep] literal");
});
