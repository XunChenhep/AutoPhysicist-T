import assert from "node:assert/strict";
import test from "node:test";
import { compactLosslessSharedReferences } from "../src/v4/losslessStructuralPacking.js";
import { compactStructuralWireValue, structuralWireSize } from "../src/v4/losslessStructuralWire.js";
import { decodeLosslessContext, LOSSLESS_CONTEXT_FORMAT, type LosslessContextEncoding, type LosslessJsonValue } from "../src/v4/losslessContextEncoding.js";
const ref = (id: number) => ({ $lossless: "ref", id });
const packed = (data: LosslessJsonValue, shared: LosslessJsonValue[]): LosslessContextEncoding =>
  ({ format: LOSSLESS_CONTEXT_FORMAT, mode: "packed", data, shared });
function decode(value: LosslessContextEncoding) {
  return decodeLosslessContext(JSON.parse(JSON.stringify({ ...value,
    data: compactStructuralWireValue(value.data), shared: value.shared!.map(compactStructuralWireValue) })));
}
function check(value: LosslessContextEncoding) {
  const before = structuredClone(value), result = compactLosslessSharedReferences(value);
  assert.deepEqual(value, before, "Never mutate the existing encoded input");
  assert.deepEqual(decode(result), decode(value));
  assert.ok(structuralWireSize(result as unknown as LosslessJsonValue) <= structuralWireSize(value as unknown as LosslessJsonValue));
  return result;
}
test("post-fragment single-use chains and unreachable definitions disappear without changing content", () => {
  const value = packed([ref(0), ref(2), ref(2)], [ref(1), { $lossless: "concat", parts: ["  exact\r\n", ref(2)] }, "\\mu_B ~:r exact", "unreachable"]);
  const result = check(value);
  assert.equal(result.shared!.length, 1);
  assert.deepEqual(decode(result), ["  exact\r\n\\mu_B ~:r exact", "\\mu_B ~:r exact", "\\mu_B ~:r exact"]);
});
test("late high-frequency fragments receive the shortest base36 reference IDs", () => {
  const shared = Array.from({ length: 1300 }, (_, i) => "full unchanged definition " + i);
  const data = shared.flatMap((_, i) => Array.from({ length: i === 1299 ? 500 : 2 }, () => ref(i)));
  const value = packed(data, shared), result = check(value);
  assert.equal(result.shared![0], shared[1299]);
  assert.ok(structuralWireSize(result as unknown as LosslessJsonValue) < structuralWireSize(value as unknown as LosslessJsonValue) - 400);
});
test("all existing marker roles, exact JSON strings, key order and negative zero survive graph normalization", () => {
  const value = packed({
    originalObject: { $lossless: "object", entries: [["$lossless", "ref"], ["id", 6], ["__proto__", "literal"]] },
    record: { $lossless: "record", keys: ref(0), values: [ref(1), ref(2)] },
    matrix: { $lossless: "matrix", count: 2, cells: [{ constant: ref(1) }, { copy: 0 }, { values: [ref(2), ref(2)] }] },
    column: { $lossless: "column-table", columns: ["x", "y"], count: 2, cells: [{ prefix: "~1", suffixes: ["a", "b"] }, { values: [ref(1), ref(1)] }] },
    json: { $lossless: "json-string", value: { z: ref(1), a: ref(1) } },
    ascii: { $lossless: "json-ascii-string", value: [ref(3), ref(3)] },
    line: { $lossless: "json-line-string", value: [ref(3)] },
  }, [["b", "a"], "~:c \ud800\r\n  exact", { $lossless: "negative-zero" }, "中文"]);
  const result = check(value), output = decode(result) as {
    record: Record<string, unknown>; column: Array<{ x: string }>; originalObject: { $lossless: string };
  };
  assert.deepEqual(Object.keys(output.record), ["b", "a"]);
  assert.ok(Object.is(output.record.a, -0));
  assert.equal(output.column[0].x, "~1a");
  assert.equal(output.originalObject.$lossless, "ref");
});
test("small/plain/no-improvement alternatives stay unchanged", () => {
  const plain: LosslessContextEncoding = { format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: "unchanged" };
  assert.equal(compactLosslessSharedReferences(plain), plain);
  const value = packed([ref(0), ref(0)], ["already shortest"]);
  assert.equal(check(value), value);
});
test("invalid generated graphs cannot introduce cycles, missing or noncanonical references", () => {
  for (const value of [packed(ref(0), [ref(0)]), packed(ref(0), [ref(1), ref(0)]), packed(ref(3), ["a"]), packed(ref(-0), ["a"])])
    assert.throws(() => compactLosslessSharedReferences(value), /Invalid generated/);
});
