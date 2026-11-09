import assert from "node:assert/strict";
import test from "node:test";
import { encodeLosslessContext, decodeLosslessContext, LOSSLESS_CONTEXT_FORMAT, LOSSLESS_CONTEXT_INSTRUCTIONS, type LosslessContextEncoding } from "../src/v4/losslessContextEncoding.js";
import { shareLiteralTextFragments, shareLiteralTextFragmentPasses } from "../src/v4/losslessTextFragments.js";
import { losslessWireSize } from "../src/v4/losslessWireReferences.js";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const packed = (data: unknown, shared: unknown[] = []) => ({ format: LOSSLESS_CONTEXT_FORMAT, mode: "packed", data, shared });
const ref = (id: number) => ({ $lossless: "ref", id });
const concat = (...parts: unknown[]) => ({ $lossless: "concat", parts });
const text = "  \\frac{\\partial p}{\\partial \\mu} = \\rho\r\n中文😀e\u0301\u00e9\ud800\udfff\t".repeat(15);

test("readable literal fragments preserve complete code, TeX, raw whitespace and exact UTF-16", () => {
  const value = { codeBefore: `deadline = 600\n${text}`, codeAfter: `deadline = 1800\n${text}`, sourceBefore: `${text}\nfirst`, sourceAfter: `${text}\nsecond` };
  const before = structuredClone(value), encoded = encodeLosslessContext(value), wire = JSON.stringify(encoded);
  assert(wire.includes('"~:c"'));
  assert(wire.includes("partial")); assert(wire.includes("中文"));
  assert.deepEqual(decodeLosslessContext(JSON.parse(wire)), value);
  assert.deepEqual(value, before);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), wire);
  assert(bytes(encoded) < bytes({ format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: value }));
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /literal readable text/);
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /no separator, trimming, Unicode normalization/);
});

test("interior derivation and code blocks share when both surrounding boundaries differ", () => {
  const interior = Array.from({ length: 20 }, (_, i) => `line ${i}: \\frac{a_${i}}{b} = exact scientific value; 中文 e\u0301 😀\ud800\r\n`).join("");
  const value = { derivation: `Unique derivation opening.\n${interior}\nUnique derivation closing.`,
    dedicatedCheck: `Different review opening.\n${interior}\nDifferent review closing.`,
    originalCode: `original\n${interior}\nend_original`, effectiveCode: `amended\n${interior}\nend_amended` };
  const before = structuredClone(value), encoded = encodeLosslessContext(value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.deepStrictEqual(value, before);
  assert(bytes(encoded) < bytes(value) * 0.65);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), JSON.stringify(encoded));
});

test("text fragments coexist with exact reserved objects, canonical JSON strings and prototype-sensitive keys", () => {
  const reserved = JSON.parse(`{"$lossless":"concat","parts":["literal",3],"__proto__":{"unchanged":true}}`);
  const value = { reserved, a: text + "1", b: text + "2", rawJson: JSON.stringify({ a: text + "3", reserved }), equivalentJson: JSON.stringify({ a: text + "4", reserved }) };
  const encoded = encodeLosslessContext(value), decoded = decodeLosslessContext(JSON.parse(JSON.stringify(encoded))) as typeof value;
  assert.deepEqual(decoded, value);
  assert.equal(Object.prototype.hasOwnProperty.call(decoded.reserved, "__proto__"), true);
  assert.equal(({} as Record<string, unknown>).unchanged, undefined);
});

test("concat decoder supports complete nested references but refuses malformed parts, cycles and old-format marker reinterpretation", () => {
  assert.equal(decodeLosslessContext(packed(concat("", ref(0), "\ud800", "\udfff"), [concat("exact", " ")])), "exact \ud800\udfff");
  assert.equal(decodeLosslessContext(packed(concat())), "");
  for (const data of [{ $lossless: "concat", parts: "not-array" }, concat(4), concat(null), concat({}), { ...concat("x"), extra: true }])
    assert.throws(() => decodeLosslessContext(packed(data)), /lossless context/i);
  assert.throws(() => decodeLosslessContext(packed(ref(0), [concat(ref(0))])), /Cyclic/);
  for (const version of [1, 2, 3]) assert.throws(() => decodeLosslessContext({ ...packed(concat("x")), format: `autophysicist.lossless-context.v${version}` }), /Unknown/);
  assert.equal(decodeLosslessContext({ ...packed({ $lossless: "json-string", value: { a: "exact" } }), format: "autophysicist.lossless-context.v3" }), '{"a":"exact"}');
  assert.deepEqual(decodeLosslessContext({ format: "autophysicist.lossless-context.v3", mode: "plain", data: { $lossless: "concat", parts: [3] } }), { $lossless: "concat", parts: [3] });
});

test("optimization bounds return the complete untouched envelope, never a first-window representation", () => {
  const value = { a: "a".repeat(600_000), b: "b".repeat(600_000) };
  const original = packed(value) as LosslessContextEncoding;
  assert.equal(shareLiteralTextFragments(original), original);
  assert.deepEqual(decodeLosslessContext(original), value);
  const many = packed(Array.from({ length: 4097 }, (_, i) => `${i}`.padEnd(256, "q"))) as LosslessContextEncoding;
  assert.equal(shareLiteralTextFragments(many), many);
});

test("table columns, escaped object keys, prefix cells and copied-column syntax stay literal while values share", () => {
  const original = packed({ table: { $lossless: "table", columns: [text], rows: [[text + "first"], [text + "second"]] },
    columns: { $lossless: "column-table", columns: ["first", "second", "prefix"], count: 2, cells: [{ values: [text + "A", text + "B"] }, { copy: 0 }, { prefix: text, suffixes: ["A", "B"] }] },
    object: { $lossless: "object", entries: [[text, text + "third"], ["$lossless", "concat"]] } }) as LosslessContextEncoding;
  const after = shareLiteralTextFragments(original);
  assert.deepEqual(decodeLosslessContext(JSON.parse(JSON.stringify(after))), decodeLosslessContext(original));
  assert(bytes(after) <= bytes(original));
});

test("bounded deterministic corpus never enlarges an existing complete packed or plain alternative", () => {
  let seed = 92731;
  const next = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0);
  for (let i = 0; i < 100; i++) {
    const common = Array.from({ length: 300 }, () => String.fromCharCode(next() % 1000)).join("");
    const value = Array.from({ length: 4 }, (_, row) => ({ code: `${row}\n${common}`, formula: `${common}\r\n${row}`, negativeZero: -0, exact: " \\mu  " }));
    const original = packed(value) as LosslessContextEncoding;
    const transformed = shareLiteralTextFragments(original);
    assert(bytes(transformed) <= bytes(original));
    // This standalone literal fixture contains -0 before wire encoding; compare without JSON serialization here.
    assert.deepEqual(decodeLosslessContext(transformed), value);
    const encoded = encodeLosslessContext(value);
    assert.deepEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  }
});

test("verified interior seeds share single-line scientific text across unrelated boundaries and preserve split Unicode code units", () => {
  const interior = "Exact science without a newline: " + "a".repeat(47) + "\ud800😀\udfff"
    + String.raw` \int_a^b f(x) dx = F(b)-F(a); no normalization; `.repeat(30);
  const value = { first: `FIRST UNIQUE OPEN ${interior} FIRST UNIQUE END`, second: `SECOND DISTINCT OPEN ${interior} SECOND DISTINCT END` };
  const encoded = encodeLosslessContext(value), wire = JSON.stringify(encoded);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(wire)), value);
  assert(bytes(encoded) < bytes(value) * 0.7);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), wire);
  // A long exact match exceeds the seed-extension bound; retained literal tails
  // and any additional verified fragments still restore every original code unit.
  const long = interior.repeat(25);
  const bounded = { first: `A${long}B`, second: `C${long}D` };
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encodeLosslessContext(bounded)))), bounded);
});

test("a concrete rolling-hash collision never equates different complete strings", () => {
  const hash = (value: string) => {
    let result = 0;
    for (let index = 0; index < value.length; index++) result = (Math.imul(result, 16_777_619) + value.charCodeAt(index)) >>> 0;
    return result;
  };
  // 41471*16777619 + 64403 is zero modulo 2^32. Both 48-unit
  // seeds collide, but the mandatory exact comparison must reject the match.
  const first = "q".repeat(46) + "\0\0", second = "q".repeat(46) + String.fromCharCode(41471, 64403);
  assert.notEqual(first, second); assert.equal(hash(first), hash(second));
  const value = { first: first + "A".repeat(120), second: second + "B".repeat(120), nested: JSON.stringify([first, second]), signed: -0 };
  const before = structuredClone(value), encoded = encodeLosslessContext(value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.deepStrictEqual(value, before);
});

test("short interior scientific repeats are shared without changing any character", () => {
  const fragment = String.raw`\\frac{\\alpha_i+\\gamma_k}{\\beta_j+\\rho}`;
  assert(fragment.length >= 24 && fragment.length < 48);
  const value = Array.from({ length: 70 }, (_, index) => ({
    text: `${String.fromCharCode(0x100 + index).repeat(31)}${fragment}${String.fromCharCode(0x200 + index).repeat(37)}`,
  }));
  const before = structuredClone(value), encoded = encodeLosslessContext(value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.deepStrictEqual(value, before);
  assert(bytes(encoded) < bytes(value) - 500);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), JSON.stringify(encoded));
});

test("dense complete packets share more than the old candidate prefix without omitting their tail", () => {
  let seed = 47281;
  const literal = (length: number) => Array.from({ length }, () => {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return String.fromCharCode(33 + (seed >>> 16) % 90);
  }).join("");
  // One thousand different exact 22-character repeats, not a few duplicated
  // paragraphs. Each is below the old 24-character seed; all complete original
  // records (including the final one) must remain exactly recoverable.
  const repeats = Array.from({ length: 1000 }, () => literal(22));
  const value = Array.from({ length: 3 }, () => repeats.map(fragment => `${literal(44)}${fragment}${literal(44)}`).join(""));
  value.push("UNREAD-TAIL-MUST-NOT-BE-DROPPED \r\n\\mu 😀\ud800");
  const before = structuredClone(value), original = packed(value) as LosslessContextEncoding;
  const encoded = shareLiteralTextFragments(original);
  assert(bytes(original) > 256_000);
  assert(losslessWireSize(encoded) < losslessWireSize(original) - 8_000);
  const oldPipeline = shareLiteralTextFragments(shareLiteralTextFragments(original, false, false), false, false);
  const newPipeline = shareLiteralTextFragmentPasses(original);
  assert(losslessWireSize(newPipeline) <= losslessWireSize(oldPipeline));
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(newPipeline))), value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.deepStrictEqual(value, before);
  assert.equal(JSON.stringify(shareLiteralTextFragments(original)), JSON.stringify(encoded));
});

test("hitting the internal discovery cap keeps verified repeats and all complete numerical/code tails", () => {
  let seed = 73129;
  const literal = (length: number) => Array.from({ length }, () => {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return String.fromCharCode(33 + (seed >>> 16) % 90);
  }).join("");
  const common = Array.from({ length: 160 }, () => literal(70)).join("\n");
  // Over 32,768 distinct interior line groups but below all original input
  // collection bounds. Repeats before that discovery boundary must survive.
  const unique = Array.from({ length: 8500 }, () => literal(48)).join("\n");
  const value = [`FIRST\n${common}\nEND-FIRST`, `SECOND\n${common}\nEND-SECOND`, unique,
    'FAILED-OUTPUT-TAIL {"negative":-0.0,"small":1e-06,"status":"failed"} \r\n\\mu 😀\ud800'];
  const before = structuredClone(value), original = packed(value) as LosslessContextEncoding;
  const prior = shareLiteralTextFragments(shareLiteralTextFragments(original, true, false), true, false);
  const retained = shareLiteralTextFragments(original, true, true);
  const encoded = shareLiteralTextFragmentPasses(original);
  assert(losslessWireSize(retained) < losslessWireSize(original) - 8000);
  assert(losslessWireSize(encoded) <= losslessWireSize(prior));
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(retained))), value);
  assert.deepStrictEqual(value, before);
  assert.equal(JSON.stringify(shareLiteralTextFragmentPasses(original)), JSON.stringify(encoded));
});
