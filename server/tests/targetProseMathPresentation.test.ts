import assert from "node:assert/strict";
import test from "node:test";
import { collectProseMathLatexPresentationIssues, renderWorkflowLatexLocalFallback, sciEscapeLatexProse } from "../src/services/orchestrator.js";

test("adjacent indexed symbolic coefficients remain inside complete relations", () => {
  assert.equal(sciEscapeLatexProse("mu=mu_B=3mu_q."), String.raw`\(\mu=\mu_{B}=3\mu_{q}\).`);
  assert.equal(sciEscapeLatexProse("x=2x_h+0.5rho_b."), String.raw`\(x=2x_{h}+0.5\rho_{b}\).`);
});

test("partial operators applied to short mathematical operands are not snake_case code", () => {
  assert.equal(sciEscapeLatexProse("chi_n^B(T,x)=partial_x^n P"), String.raw`\(\chi_{n}^{B}(T,x)=\partial_{x}^{n} P\)`);
  assert.equal(sciEscapeLatexProse("rho/T^3=partial_x P"), String.raw`\(\rho/T^{3}=\partial_{x} P\)`);
  assert.equal(sciEscapeLatexProse("partial_{mu_B}^{2} P"), String.raw`\(\partial_{\mu_{B}}^{2} P\)`);
  assert.equal(sciEscapeLatexProse("Use n=2,4,6. rho/T^3=partial_x P."),
    String.raw`Use n=2,4,6. \(\rho/T^{3}=\partial_{x} P\).`);
});

test("English possessives are not absorbed into a following formula", () => {
  for (const word of ["source", "model", "Newton"]) {
    assert.equal(sciEscapeLatexProse(`Keep the ${word}'s A(z)=d ln(1+a z^2)+d ln(1+b z^4).`),
      `Keep the ${word}'s ` + String.raw`\(A(z)=d \ln(1+a z^{2})+d \ln(1+b z^{4})\).`);
  }
  assert.equal(sciEscapeLatexProse("f(T; mu) = f_0(mu) - int_{T_0}^{T} s(T'; mu) dT'"),
    String.raw`\(f(T; \mu) = f_{0}(\mu) - \int_{T_{0}}^{T} s(T'; \mu) dT'\)`);
});

test("partial and coefficient fixes retain code/filename/unknown-command protection", () => {
  for (const input of ["partial_x stays literal", "partial_results and partial_data", "version_3mu_q", "partial_x.py and 3mu_q.json"]) {
    const output = sciEscapeLatexProse(input);
    assert.ok(!output.includes(String.raw`\partial`), input);
    assert.ok(!output.includes(String.raw`\mu`), input);
  }
  const unsafe = sciEscapeLatexProse(String.raw`partial_x\input{private.tex} and 3mu_q\write18{ignored}`);
  assert.ok(!unsafe.includes(String.raw`\input{`));
  assert.ok(!unsafe.includes(String.raw`\write18{`));
  const authored = String.raw`Keep \(\mu=\mu_B=3\mu_q\) and \(\partial_x^n P\).`;
  assert.equal(sciEscapeLatexProse(authored), authored);
});

test("Target observable fixture preserves all eight baseline parameters and literal locators", () => {
  const artifact = { physicalSystemAndObservables: [
    "Use natural units with T and mu_B in GeV and z in GeV^{-1}; x=mu_B/T is dimensionless and mu=mu_B=3mu_q. The source uses L=1; G_5 retains its reported convention.",
    "Define P(T,x)=p(T,mu_B)/T^4 and chi_n^B(T,x)=partial_x^n P at fixed T for n=2,4,6. rho/T^3=partial_x P is a thermodynamic relation to derive/check, not an already executed calculation. Even/odd parity at mu_B=0 and the charge ensemble must be explicit.",
    "Source baseline: a=0.2219 GeV^2, b=0.0330 GeV^4, c=-0.0358 GeV^2, d=-0.1212, k=0.02243 GeV^2, h=0.0039 GeV^4, n=-0.0010 GeV^6, G_5=0.4113. These are all eight fitted coefficients; no parameter standard errors/covariance are supplied.",
    "Keep the source's A(z)=d ln(1+a z^2)+d ln(1+b z^4), gauge coupling fff, chemical-potential relation eq:mu and entropy SSS as documentary authority with their original provenance.",
  ] };
  const before = JSON.stringify(artifact);
  const tex = renderWorkflowLatexLocalFallback(artifact, "Research Contract Target Definition", "local_first");
  assert.equal(JSON.stringify(artifact), before);
  assert.ok(tex.includes(String.raw`\mu=\mu_{B}=3\mu_{q}`));
  assert.ok(tex.includes(String.raw`\chi_{n}^{B}(T,x)=\partial_{x}^{n} P`));
  assert.ok(tex.includes(String.raw`\rho/T^{3}=\partial_{x} P`));
  assert.ok(tex.includes(String.raw`n=2,4,6. \(\rho/T^{3}=\partial_{x} P\)`));
  assert.ok(tex.includes(String.raw`source's \(A(z)=`));
  assert.ok(tex.includes(String.raw`\nolinkurl{eq:mu}`));
  for (const value of ["0.2219", "0.0330", "-0.0358", "-0.1212", "0.02243", "0.0039", "-0.0010", "0.4113"]) assert.ok(tex.includes(value));
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
});
