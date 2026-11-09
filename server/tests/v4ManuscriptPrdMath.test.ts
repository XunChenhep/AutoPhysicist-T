import assert from "node:assert/strict";
import test from "node:test";
import { manuscriptMathRows, renderManuscriptProse } from "../src/v4/manuscriptMathPresentation.js";
import { safeManuscriptMathPreview, renderSourceAuthorityReaderMath } from "../src/services/sourceAuthorityLatexRenderer.js";

const literal = (value: string) => `[literal:${value}]`;
test("PRD only admits inert square symbols without changing historical Source preview behavior", () => {
  const math = String.raw`\Delta P_{\square}=\oint_{\partial\square}(s\,dT+\rho\,d\mu)`;
  assert.equal(safeManuscriptMathPreview(math), math);
  assert.ok(renderSourceAuthorityReaderMath(`$${math}$`, literal).includes(`[literal:$${math}$]`));
  for (const attack of [String.raw`\input{secret}`, String.raw`\write18{run}`, String.raw`\csname input\endcsname`, String.raw`\square\def\x{run}`, String.raw`\frac{x}`, String.raw`x_`, String.raw`\left(x`])
    assert.equal(safeManuscriptMathPreview(attack), undefined, attack);
});
test("equation line breaking preserves every mathematical token and complete argument", () => {
  const examples = [
    String.raw`R(z_h)\equiv\frac{\mathcal{M}}{\max\bigl(|(\partial s/\partial\mu)_{T}|,|(\partial\rho/\partial T)_{\mu}|\bigr)}=\operatorname{sgn}(T_z)\frac{6B(A'-1/z_h)/I_3+J'/J^2}{\max\bigl(6B|A'-1/z_h|/I_3,J'/J^2\bigr)},\qquad \frac{\partial R}{\partial G_5}=0`,
    String.raw`g(z)=1-\frac{I_3(z)}{I_3(z_h)}+\frac{\mu^2[I_3(z_h)K(z)-K(z_h)I_3(z)]}{I_3(z_h)J(z_h)^2},\qquad A_t=\mu\left(1-\frac{J(z)}{J(z_h)}\right)`,
  ];
  for (const body of examples) {
    const rows = manuscriptMathRows(body);
    assert.ok(rows.length > 1);
    assert.equal(rows.join(""), body);
    for (const row of rows) assert.notEqual(safeManuscriptMathPreview(row), undefined, row);
  }
});
test("named accepted equations get display layout while ordinary inline math stays inline", () => {
  const text = String.raw`A result $x=1$. (E26) $\Delta P_{\square}=\oint s\,dT$ [Explanation.]`;
  const tex = renderManuscriptProse(text, literal);
  assert.ok(tex.includes(String.raw`\(x=1\)`));
  assert.ok(tex.includes(String.raw`\APManuscriptEquation{E26}{\Delta P_{\square}=\oint s\,dT}`));
  assert.ok(tex.includes("Explanation.")); assert.ok(!tex.includes("resizebox"));
  assert.ok(!renderManuscriptProse(text, literal, false).includes("\\APManuscriptEquation"));
});
test("unsafe or unmatched formulas stay literal; no accepted payload is executed", () => {
  for (const value of [String.raw`$\input{secret}$`, String.raw`$\write18{run}$`, String.raw`A lone $`, String.raw`\(\frac{x}\)`])
    assert.ok(renderManuscriptProse(value, literal).includes(value));
});
