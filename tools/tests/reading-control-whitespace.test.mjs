// Neutral reading typography regressions. No scientific files, Python or TeX execution.
import assert from 'node:assert/strict';
import test from 'node:test';
import { safeReadingMathPreview, readingControlWhitespaceSurrogate as rawSurrogate, READING_CONTROL_WHITESPACE_POLICY as policy, READING_MATH_MAX_CHARS as READING_CONTROL_WHITESPACE_MAX_CHARS } from "../../server/src/lightweight/render/readingMath.ts";
const surrogate = (body, { policy: selected = null } = {}) => {
  if (typeof body !== "string" || body.length > READING_CONTROL_WHITESPACE_MAX_CHARS || selected !== null && selected !== policy) return undefined;
  return selected === null ? body : rawSurrogate(body);
};
const preview = (body, { policy: selected = null, boldsymbol = false } = {}) => safeReadingMathPreview(body, { boldsymbol, ...(selected === null ? {} : { controlWhitespace: selected }) });

const explicit = body => preview(body, { policy });
const slash = '\\';

test('default remains byte-exact and uses the frozen preview behavior', () => {
  for (const body of ['x=1', 'x,' + slash + '\n' + 'y=2', slash + 'boldsymbol' + slash + 'theta']) {
    assert.equal(surrogate(body), body);
    assert.equal(preview(body), safeReadingMathPreview(body));
    assert.equal(preview(body, { boldsymbol: true }), safeReadingMathPreview(body, { boldsymbol: true }));
  }
});

test('only the explicit versioned policy is accepted', () => {
  for (const invalid of ['', 'reading-control-whitespace-v2', true, false, 1, {}]) {
    assert.equal(surrogate('x=1', { policy: invalid }), undefined);
    assert.equal(preview('x=1', { policy: invalid }), undefined);
  }
});

test('the original 20k character bound cannot be bypassed by a shorter CRLF surrogate', () => {
  assert.equal(READING_CONTROL_WHITESPACE_MAX_CHARS, 20_000);
  assert.equal(explicit(' '.repeat(19_999) + 'x'), 'x');
  assert.equal(explicit(' '.repeat(20_000) + 'x'), undefined);
  const long = (slash + '\r\n').repeat(6_667);
  assert.ok(long.length > 20_000);
  assert.equal(surrogate(long, { policy }), undefined);
  for (const body of [null, undefined, 1, {}, []]) assert.equal(explicit(body), undefined);
});

for (const [name, whitespace] of [['LF', '\n'], ['CRLF', '\r\n'], ['control-tab', '\t']]) {
  test(`single escaped ${name} is mapped only in the independent surrogate`, () => {
    const body = 'x=1,' + slash + whitespace + 'y=2';
    assert.equal(surrogate(body, { policy }), 'x=1,' + slash + ' y=2');
    assert.equal(preview(body), undefined);
    assert.equal(explicit(body), 'x=1,' + slash + ' y=2');
    assert.equal(body, 'x=1,' + slash + whitespace + 'y=2');
  });

  test(`escaped ${name} respects complete pair consumption and odd/even parity`, () => {
    for (let count = 1; count <= 8; count++) {
      const body = slash.repeat(count) + whitespace + 'x';
      const expected = count % 2 ? slash.repeat(count - 1) + slash + ' x' : body;
      assert.equal(surrogate(body, { policy }), expected);
      if (count > 1) assert.equal(explicit(body), undefined, 'row breaks outside alignment are not relaxed');
    }
  });
}

test('ordinary whitespace and lone CR are not newly interpreted', () => {
  for (const body of ['x=1\ny=2', 'x=1\r\ny=2', 'x=1\ty=2', 'x,' + slash + '\ry']) {
    assert.equal(surrogate(body, { policy }), body);
  }
  assert.equal(explicit('x,' + slash + '\ry'), undefined);
});

test('existing aligned row breaks stay byte-exact and valid', () => {
  const body = String.raw`\begin{aligned}x&=1` + slash.repeat(2) + '\n' + String.raw`y&=2\end{aligned}`;
  assert.equal(surrogate(body, { policy }), body);
  assert.equal(explicit(body), safeReadingMathPreview(body));
  assert.ok(explicit(body));
});

test('known font single-token arguments need no new font allow-list or inferred braces', () => {
  for (const font of ['mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathbb', 'mathfrak']) {
    for (const arg of [' x', '{x}', slash + 'theta']) {
      const body = slash + font + arg + ',' + slash + '\n' + 'y=2';
      assert.equal(explicit(body), safeReadingMathPreview(slash + font + arg + ',' + slash + ' y=2'));
      assert.ok(explicit(body));
    }
  }
});

test('the complete frozen grammar still checks every nested macro and operand', () => {
  for (const body of [String.raw`\mathcal\unknown`, String.raw`\mathcal\input{outside}`,
    String.raw`\mathcal{\input{outside}}`, String.raw`\hat`, String.raw`\mathcal\hat{x}`,
    String.raw`\frac\hat{x}{y}`, String.raw`\mathrm`, String.raw`\hat\,`,
    String.raw`\frac{x}`, String.raw`\sqrt`, String.raw`\operatorname`]) {
    assert.equal(explicit(body + slash + '\n' + 'y=2'), undefined, body);
  }
  assert.ok(explicit(String.raw`\frac{\hat{x}}{y}` + slash + '\n' + '+z'));
});

for (const command of ['input', 'include', 'write', 'openout', 'catcode', 'csname', 'def', 'directlua', 'unknown']) {
  test(`unknown or dangerous ${command} remains literal after control-space normalization`, () => {
    const body = slash + command + '{outside},' + slash + '\r\n' + 'x=1';
    assert.equal(preview(body), undefined);
    assert.equal(explicit(body), undefined);
  });
}

test('malformed groups, environment/delimiter mismatches and executable syntax remain literal', () => {
  for (const body of [String.raw`x{`, String.raw`\left(x`, String.raw`\right)x`,
    String.raw`\begin{aligned}x\end{gathered}`, 'x%hidden', 'x#1', 'x$y', 'x^^y']) {
    assert.equal(explicit(body + slash + '\n' + 'z=2'), undefined, body);
  }
});

test('boldsymbol remains separately opted in, with the frozen full argument grammar', () => {
  const body = String.raw`\boldsymbol\theta,` + slash + '\n' + 'x=1';
  assert.equal(explicit(body), undefined);
  assert.equal(preview(body, { policy, boldsymbol: true }), String.raw`\boldsymbol\theta,\ x=1`);
  assert.equal(preview(String.raw`\boldsymbol\input{outside}` + slash + '\n' + 'x', { policy, boldsymbol: true }), undefined);
});
