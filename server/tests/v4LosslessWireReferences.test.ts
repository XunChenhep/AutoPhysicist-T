import assert from "node:assert/strict";
import test from "node:test";
import { decodeLosslessContext, encodeLosslessContext, LOSSLESS_CONTEXT_FORMAT, LOSSLESS_CONTEXT_INSTRUCTIONS, type LosslessJsonValue } from "../src/v4/losslessContextEncoding.js";
import { compactLosslessWireValue, expandLosslessWireValue, losslessWireSize } from "../src/v4/losslessWireReferences.js";

// These fixtures deliberately keep the exact historical v5 wire semantics.
const packed = (data: unknown, shared: unknown[] = []) => ({ format: "autophysicist.lossless-context.v5", mode: "packed", data, shared });
const roundTrip = (value: unknown) => {
  const encoded = encodeLosslessContext(value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), JSON.stringify(encoded));
  return encoded;
};
const asciiJson = (value: unknown) => JSON.stringify(value).replace(/[\u007f-\uffff]/g,
  char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

test("v5 packed references are readable decimal strings and literal tildes are escaped exactly once", () => {
  const literal = "~0 exact original scientific text ".repeat(100);
  const value = { one: literal, two: literal, three: ["~", "~0", "~00", "~12", "~-0", "~~0", "~~~", "~text", "x~0"] };
  const encoded = roundTrip(value), wire = JSON.stringify(encoded);
  assert.equal(encoded.mode, "packed");
  assert.match(wire, /"~0"/);
  assert.ok(encoded.shared?.includes("~" + literal));
  assert.equal(decodeLosslessContext(packed("~0", ["~~0"])), "~0");
  assert.equal(decodeLosslessContext(packed({ $lossless: "concat", parts: ["~~", "0"] })), "~0");
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /EVERY string VALUE/);
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /never object KEYS/);
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /never again after reference resolution or concatenation/);
});

test("plain mode never interprets sentinel-looking strings or reserved marker objects", () => {
  for (const value of ["~0", "~~0", "~bad", "~-1", { "~0": ["~999", { $lossless: "ref", id: 0 }] }]) {
    const envelope = { format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: value };
    assert.deepStrictEqual(decodeLosslessContext(envelope), value);
    assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(roundTrip(value)))), value);
  }
});

test("wire escaping includes column names, prefixes, suffixes and escaped-object entry keys without changing JSON object keys", () => {
  const internal = {
    "~0": { $lossless: "table", columns: ["~key", "~~key"], rows: [["~0", "~~0"], ["~1", "~~~0"]] },
    columns: { $lossless: "column-table", columns: ["~column"], count: 2, cells: [{ prefix: "~prefix", suffixes: ["~0", "~~0"] }] },
    escaped: { $lossless: "object", entries: [["$lossless", "~0"], ["~key", "~~value"], ["__proto__", "~safe"]] },
  } as LosslessJsonValue;
  const wire = compactLosslessWireValue(internal);
  assert.deepStrictEqual(expandLosslessWireValue(JSON.parse(JSON.stringify(wire))), internal);
  assert.deepStrictEqual(Object.keys(wire), ["~0", "columns", "escaped"]);
  const decoded = decodeLosslessContext(packed(wire)) as Record<string, unknown>;
  assert.deepStrictEqual(decoded["~0"], [{ "~key": "~0", "~~key": "~~0" }, { "~key": "~1", "~~key": "~~~0" }]);
  assert.deepStrictEqual(decoded.columns, [{ "~column": "~prefix~0" }, { "~column": "~prefix~~0" }]);
  assert.deepStrictEqual(decoded.escaped, JSON.parse('{"$lossless":"~0","~key":"~~value","__proto__":"~safe"}'));
  assert.equal(({} as Record<string, unknown>).safe, undefined);
});

test("sentinel references reject noncanonical, unsafe, out-of-range and cyclic indices", () => {
  for (const text of ["~", "~-0", "~-1", "~00", "~01", "~+1", "~1.0", "~1e1", "~ 0", "~0\n", "~x", "~9007199254740992", "~1"]) {
    assert.throws(() => decodeLosslessContext(packed(text, ["only"])), TypeError);
  }
  assert.throws(() => decodeLosslessContext(packed("~0")), TypeError);
  assert.throws(() => decodeLosslessContext(packed("~0", ["~0"])), /Cyclic/);
  assert.throws(() => decodeLosslessContext(packed("~0", ["~1", "~0"])), /Cyclic/);
  assert.throws(() => decodeLosslessContext(packed({ $lossless: "ref", id: -0 }, ["x"])), TypeError);
  assert.throws(() => decodeLosslessContext(packed({ $lossless: "table", columns: ["~0"], rows: [[1]] }, ["key"])), TypeError);
});

test("v1 through v4 retain literal tilde interpretation and their original supported markers", () => {
  for (const version of [1, 2, 3, 4]) {
    const format = `autophysicist.lossless-context.v${version}`;
    const old = { format, mode: "packed", data: { $lossless: "ref", id: 0 }, shared: ["~0"] };
    assert.equal(decodeLosslessContext(old), "~0");
    assert.deepStrictEqual(decodeLosslessContext({ format, mode: "plain", data: ["~0", "~~0"] }), ["~0", "~~0"]);
    for (const tag of ["json-ascii-string", "json-line-string"]) {
      assert.throws(() => decodeLosslessContext({ ...old, data: { $lossless: tag, value: "x" } }), /Unknown/);
    }
  }
  const format = "autophysicist.lossless-context.v4";
  assert.equal(decodeLosslessContext({ format, mode: "packed", data: { $lossless: "concat", parts: ["~", { $lossless: "ref", id: 0 }] }, shared: ["0"] }), "~0");
  assert.equal(decodeLosslessContext({ format, mode: "packed", data: { $lossless: "json-string", value: { text: "~0" } }, shared: [] }), '{"text":"~0"}');
});

test("ASCII JSON and one final LF expose shared contents only when they reproduce every original character", () => {
  const payload = JSON.parse('{"z":"中文😀\\ud800 é ~0","$lossless":"literal","__proto__":{"safe":true},"a":1}');
  const repeated = "exact embedded observation ".repeat(200);
  const data = { second: payload, first: repeated };
  const original = { ascii: asciiJson(data), line: JSON.stringify(data) + "\n", data, repeated };
  const encoded = roundTrip(original), wire = JSON.stringify(encoded);
  assert.match(wire, /"~:a"/);
  assert.match(wire, /"~:l"/);
  assert.ok(Buffer.byteLength(wire) < Buffer.byteLength(JSON.stringify(original)) * 0.6);
  assert.deepStrictEqual(Object.keys(JSON.parse(original.ascii)), ["second", "first"]);
  assert.equal(({} as Record<string, unknown>).safe, undefined);
  for (const value of [null, 0, true, "中文😀\ud800\u007f\u2028", { "~0": "~1" }]) {
    assert.equal(decodeLosslessContext(packed({ $lossless: "json-ascii-string", value: compactLosslessWireValue(value) })), asciiJson(value));
    assert.equal(decodeLosslessContext(packed({ $lossless: "json-line-string", value: compactLosslessWireValue(value) })), JSON.stringify(value) + "\n");
  }
});

test("unsupported number, duplicate-key, escape, object-order and whitespace variants stay exact literal strings", () => {
  const variants = ['{"n":-0}\n', '{"a":1,"a":2}\n', '{"a":1.0}\n', '{"a":1e2}\n', '{"n":9007199254740993}\n',
    '{"2":"b","1":"a"}\n', '{"t":"\\u4E2D"}', '{"t":"\\u0061"}', '{"t":"\\/"}', '{"a":1}\r\n', '{"a":1}\n\n', ' {"a":1}\n', '{\n  "a": 1\n}\n'];
  for (const text of variants) roundTrip({ one: text, two: text, signed: -0, unsigned: 0 });
  for (const tag of ["json-ascii-string", "json-line-string"]) {
    assert.throws(() => decodeLosslessContext(packed({ $lossless: tag })), TypeError);
    assert.throws(() => decodeLosslessContext(packed({ $lossless: tag, value: null, extra: true })), TypeError);
    assert.throws(() => decodeLosslessContext(packed("~0", [{ $lossless: tag, value: "~0" }])), /Cyclic/);
  }
});

test("wire byte estimates equal actual compact bytes and original tilde-heavy data never loses a cheaper plain alternative", () => {
  const nodes = [{ $lossless: "ref", id: 0 }, { $lossless: "ref", id: 1234 }, { "~key": ["~0", "~~value", "中文\ud800", { $lossless: "ref", id: 5 }] }];
  for (const value of nodes) assert.equal(losslessWireSize(value), Buffer.byteLength(JSON.stringify(compactLosslessWireValue(value))));
  for (const length of [1, 10, 100]) {
    const input = Array.from({ length }, (_, index) => `~${index}`);
    const encoded = roundTrip(input), plain = { format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: input };
    assert.ok(Buffer.byteLength(JSON.stringify(encoded)) <= Buffer.byteLength(JSON.stringify(plain)));
  }
});

test("packed tildes coexist with nested canonical JSON, reserved original refs, exact Unicode and independent decoded copies", () => {
  const literal = JSON.parse('{"$lossless":"ref","id":0,"__proto__":{"safe":["~0","~~0"]},"~0":"literal"}');
  const repeated = ("~0 \\mu exact e\u0301 é 😀\ud800\udfff\r\n\t".repeat(100));
  const input = { literal, repeated, nested: JSON.stringify({ literal, repeated }), one: { repeated, literal }, two: { repeated, literal } };
  const encoded = roundTrip(input), decoded = decodeLosslessContext(encoded) as typeof input;
  decoded.one.literal.__proto__.safe.push("changed");
  assert.deepStrictEqual(decoded.two.literal.__proto__.safe, ["~0", "~~0"]);
  assert.deepStrictEqual(input.literal.__proto__.safe, ["~0", "~~0"]);
});
