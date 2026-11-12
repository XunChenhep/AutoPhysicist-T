import assert from "node:assert/strict";
import test from "node:test";
import { encodeLosslessContext, decodeLosslessContext, LOSSLESS_CONTEXT_FORMAT, LOSSLESS_CONTEXT_INSTRUCTIONS, type LosslessJsonValue, type LosslessContextEncoding } from "../src/v4/losslessContextEncoding.js";
import { compactStructuralWireValue, expandStructuralWireValue, structuralWireSize } from "../src/v4/losslessStructuralWire.js";
import { packLosslessStructures } from "../src/v4/losslessStructuralPacking.js";
import { compactLosslessWireValue } from "../src/v4/losslessWireReferences.js";
const packed = (data: unknown, shared: unknown[] = []) => ({ format: LOSSLESS_CONTEXT_FORMAT, mode: "packed", data, shared });
const ref = (id: number) => ({ $lossless: "ref", id });
const roundTrip = (value: unknown) => {
  const before = structuredClone(value), encoded = encodeLosslessContext(value), text = JSON.stringify(encoded);
  assert.deepEqual(decodeLosslessContext(JSON.parse(text)), value);
  assert.equal(JSON.stringify(decodeLosslessContext(JSON.parse(text))), JSON.stringify(value));
  assert.deepEqual(value, before);
  assert.equal(JSON.stringify(encodeLosslessContext(value)), text);
  return encoded;
};

test("v6 aliases and canonical base36 indices expand once with exact literal escapes", () => {
  const shared = Array.from({ length: 1500 }, (_, i) => `value ${i}`);
  for (const id of [0, 9, 10, 35, 36, 1295, 1296, 1499]) {
    const wire = compactStructuralWireValue(ref(id));
    assert.equal(wire, `~${id.toString(36)}`);
    assert.deepEqual(expandStructuralWireValue(wire), ref(id));
    assert.equal(decodeLosslessContext(packed(wire, shared)), shared[id]);
  }
  for (const value of ["~", "~0", "~a", "~01", "~~", "~:c", ["~:c", ["~a", "x"]],
    { "~:r": ["~:m", 3, []], "~a": "~z" }, ["~:z"], ["~:unknown", true]]) {
    assert.deepEqual(expandStructuralWireValue(compactStructuralWireValue(value)), value);
    roundTrip({ a: value, b: value, text: "shared exact string ".repeat(30) });
  }
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /base-36/);
  assert.match(LOSSLESS_CONTEXT_INSTRUCTIONS, /Every row and value remains supplied/);
});

test("v6 wire rejects malformed markers, noncanonical indices and unintended cycles", () => {
  for (const value of ["~", "~00", "~01", "~A", "~-0", "~+1", "~1.0", "~ a", "~a\n", "~zzzzzzzzzzzzzzzz",
    ["~:c"], ["~:c", [], 1], ["~:unknown"], ["~:m", 2], ["~:z", 0]]) {
    assert.throws(() => expandStructuralWireValue(value), TypeError);
  }
  assert.throws(() => decodeLosslessContext(packed("~a", ["one"])), TypeError);
  assert.throws(() => decodeLosslessContext(packed("~0", [["~:c", ["~0"]]])), /Cyclic/);
  assert.throws(() => decodeLosslessContext(packed(["~:r", "~0", [1]], [["~:r", "~0", []]])), /Cyclic/);
});

test("record shape sharing preserves key order, reserved keys, exact strings and independent copies", () => {
  const keys = ["longScientificOutputIdentifier", "exactSourceTeXRepresentation", "unknownFutureEvidenceField", "__proto__", "constructor", "~:m"];
  const input = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [String(i), Object.fromEntries(keys.map((key, j) => [key, `${i}:${j} \\mu e\u0301 é 😀\ud800\udfff\r\n`]))]));
  const encoded = roundTrip(input), wire = JSON.stringify(encoded);
  assert.match(wire, /"(?:~:r|~#[0-9a-z]+)"/);
  assert(Buffer.byteLength(wire) < Buffer.byteLength(JSON.stringify(input)) * 0.8);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const original = JSON.parse('{"$lossless":"record","keys":["x"],"values":["~0"],"__proto__":{"safe":true}}');
  roundTrip({ a: original, b: original });
  const data = packed(["~:r", "~0", ["~1", "~1"]], [["a", "b"], { mutable: [1, 2] }]);
  const decoded = decodeLosslessContext(data) as { a: { mutable: number[] }; b: { mutable: number[] } };
  decoded.a.mutable.push(3);
  assert.deepEqual(decoded.b.mutable, [1, 2]);
});

test("matrix columns preserve every row, false result, unknown cell, constant and copied value", () => {
  const rows = Array.from({ length: 300 }, (_, i) => [String(i), "1.00000000000000000000000000000000001e-40", true,
    { exact: i, signed: -0 }, { exact: i, signed: -0 }]);
  rows[299][2] = false;
  const encoded = roundTrip({ rows, note: "All decisive results, including the final failure, remain present." });
  assert.match(JSON.stringify(encoded), /"~:m"/);
  const explicit = { $lossless: "matrix", count: 2, cells: [{ constant: { x: [1] } }, { copy: 0 }, { values: [true, false] }] };
  const decoded = decodeLosslessContext(packed(compactStructuralWireValue(explicit))) as Array<Array<{ x: number[] } | boolean>>;
  assert.deepEqual(decoded, [[{ x: [1] }, { x: [1] }, true], [{ x: [1] }, { x: [1] }, false]]);
  (decoded[0][0] as { x: number[] }).x.push(2);
  assert.deepEqual(decoded[0][1], { x: [1] });
  assert.deepEqual(decoded[1][0], { x: [1] });
});

test("malformed records and matrices never manufacture keys, values or rows", () => {
  const invalid = [
    { $lossless: "record", keys: ["a", "a"], values: [1, 2] },
    { $lossless: "record", keys: [1], values: [1] }, { $lossless: "record", keys: ["a"], values: [] },
    { $lossless: "record", keys: ["a"], values: {}, extra: true },
    { $lossless: "matrix", count: -0, cells: [] }, { $lossless: "matrix", count: -1, cells: [] },
    { $lossless: "matrix", count: 0.5, cells: [] }, { $lossless: "matrix", count: 0x1_0000_0000, cells: [] },
    { $lossless: "matrix", count: 2, cells: [{ values: [1] }] },
    { $lossless: "matrix", count: 1, cells: [{ copy: 0 }] },
    { $lossless: "matrix", count: 1, cells: [{ constant: 1 }, { copy: -0 }] },
    { $lossless: "matrix", count: 1, cells: [{ prefix: "x", suffixes: ["a"] }] },
    { $lossless: "matrix", count: 1, cells: [{ constant: 1, values: [1] }] },
  ];
  for (const value of invalid) assert.throws(() => decodeLosslessContext(packed(value)), TypeError);
  assert.deepEqual(decodeLosslessContext(packed(["~:m", 0, []])), []);
  assert.deepEqual(decodeLosslessContext(packed(["~:m", 2, []])), [[], []]);
});

test("matrix sharing distinguishes object key order, signed zeros and scalar types", () => {
  const left = { a: 1, b: 2 }, right = { b: 2, a: 1 };
  const rows = Array.from({ length: 40 }, (_, i) => [i % 2 ? left : right, i % 2 ? right : left,
    i % 2 ? -0 : 0, i % 2 ? "0" : 0, false]);
  const value = { rows, exactJsonString: JSON.stringify(rows) };
  const decoded = decodeLosslessContext(roundTrip(value)) as typeof value;
  assert.deepEqual(Object.keys(decoded.rows[0][0] as object), ["b", "a"]);
  assert.deepEqual(Object.keys(decoded.rows[1][0] as object), ["a", "b"]);
  assert.equal(decoded.exactJsonString, JSON.stringify(rows));
  assert(Object.is(decoded.rows[1][2], -0));
  assert(Object.is(decoded.rows[0][2], 0));
});

test("historical v5 stays decimal, preserves original aliases as literals and rejects v6-only markers", () => {
  const old = (data: unknown, shared: unknown[] = []) => ({ format: "autophysicist.lossless-context.v5", mode: "packed", data, shared });
  const shared = Array.from({ length: 37 }, (_, i) => `original ${i}`);
  assert.equal(decodeLosslessContext(old("~10", shared)), "original 10");
  assert.equal(decodeLosslessContext(packed("~10", shared)), "original 36");
  assert.throws(() => decodeLosslessContext(old("~a", shared)), TypeError);
  const literal: LosslessJsonValue = ["~:r", ["~a"], ["~:z"]];
  assert.deepEqual(decodeLosslessContext(old(compactLosslessWireValue(literal))), literal);
  for (const version of [1, 2, 3, 4, 5]) for (const tag of ["record", "matrix"])
    assert.throws(() => decodeLosslessContext({ format: `autophysicist.lossless-context.v${version}`, mode: "packed", data: { $lossless: tag, keys: [], values: [], count: 0, cells: [] }, shared: [] }), /Unknown/);
});

test("structure packing does not reinterpret metadata, embedded JSON strings or numeric spellings", () => {
  const raw = '{"a":-0.0,"a":1e-06,"precise":9007199254740993,"text":"\\u03B1"}\r\n';
  const value = { raw, other: raw, canonical: JSON.stringify({ a: "~:c", rows: Array.from({ length: 10 }, (_, i) => [i, false]) }),
    object: JSON.parse('{"$lossless":"matrix","count":3,"cells":[],"__proto__":{"safe":true}}') };
  roundTrip(value);
  const internal = packed({ $lossless: "column-table", columns: ["~:r", "constructor"], count: 4,
    cells: [{ prefix: "~literal", suffixes: ["a", "b", "c", "d"] }, { constant: { longOriginalKeyA: 1, longOriginalKeyB: 2 } }] }) as LosslessContextEncoding;
  const updated = packLosslessStructures(internal);
  const wire = { ...updated, data: compactStructuralWireValue(updated.data), shared: updated.shared!.map(compactStructuralWireValue) };
  assert.deepEqual(decodeLosslessContext(wire), [{ "~:r": "~literala", constructor: { longOriginalKeyA: 1, longOriginalKeyB: 2 } },
    { "~:r": "~literalb", constructor: { longOriginalKeyA: 1, longOriginalKeyB: 2 } },
    { "~:r": "~literalc", constructor: { longOriginalKeyA: 1, longOriginalKeyB: 2 } },
    { "~:r": "~literald", constructor: { longOriginalKeyA: 1, longOriginalKeyB: 2 } }]);
});

test("bounded optimization keeps a complete fallback and exact emitted byte accounting", () => {
  for (const value of [ref(1296), { $lossless: "concat", parts: ["~0", "e\u0301😀\ud800"] },
    { $lossless: "record", keys: ["__proto__"], values: [false] }])
    assert.equal(structuralWireSize(value), Buffer.byteLength(JSON.stringify(compactStructuralWireValue(value))));
  const large = packed(Array.from({ length: 50_001 }, (_, i) => ({ a: i, b: "do not truncate tail" }))) as LosslessContextEncoding;
  assert.equal(packLosslessStructures(large), large);
  assert.equal((large.data as Array<{ a: number }>).at(-1)!.a, 50_000);
  let seed = 761;
  for (let k = 0; k < 40; k++) {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    const rows = Array.from({ length: 4 + seed % 13 }, (_, i) => [i-k, false, null, "~"+seed, -0, { x: i, y: k }]);
    roundTrip({ rows, other: rows, unknown: "e\u0301 é 😀\udfff", raw: `1e-${k}` });
  }
});
