import type { LosslessContextEncoding, LosslessJsonValue } from "./losslessContextEncoding.js";
import { structuralWireSize } from "./losslessStructuralWire.js";

type ObjectValue = { [key: string]: LosslessJsonValue };
const object = (value: LosslessJsonValue): value is ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value);
const put = (target: ObjectValue, key: string, value: LosslessJsonValue) => Object.defineProperty(target, key,
  { value, enumerable: true, configurable: true, writable: true });
const ref = (id: number): LosslessJsonValue => ({ $lossless: "ref", id });
const size = (value: unknown) => structuralWireSize(value as LosslessJsonValue);
// Unlike ordinary object equality, JSON-string restoration also depends on key
// order; Object.is additionally keeps negative zero distinct from positive zero.
function exactlyEqual(a: LosslessJsonValue, b: LosslessJsonValue): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every((key, index) => key === bk[index]
    && exactlyEqual((a as ObjectValue)[key], (b as ObjectValue)[key]));
}

/** Visit data values only. Marker metadata, row containers, object keys and
 * literal column/prefix syntax never acquire a different structural role. */
function map(node: LosslessJsonValue, transform: (value: LosslessJsonValue) => LosslessJsonValue): LosslessJsonValue {
  const visit = (value: LosslessJsonValue): LosslessJsonValue => map(value, transform);
  if (Array.isArray(node)) return transform(node.map(visit));
  if (!object(node)) return node;
  if (Object.hasOwn(node, "$lossless")) {
    if (["ref", "negative-zero"].includes(String(node.$lossless))) return node;
    if (["json-string", "json-ascii-string", "json-line-string"].includes(String(node.$lossless))) return { ...node, value: visit(node.value) };
    if (node.$lossless === "json-number-spelling") return { ...node, value: visit(node.value), patches: visit(node.patches) };
    if (node.$lossless === "concat") return { ...node, parts: (node.parts as LosslessJsonValue[]).map(visit) };
    if (node.$lossless === "table") return { ...node, rows: (node.rows as LosslessJsonValue[][]).map(row => row.map(visit)) };
    if (node.$lossless === "column-table") return { ...node, cells: (node.cells as ObjectValue[]).map(cell =>
      Object.hasOwn(cell, "values") ? { values: (cell.values as LosslessJsonValue[]).map(visit) }
        : Object.hasOwn(cell, "constant") ? { constant: visit(cell.constant) } : cell) };
    if (node.$lossless === "object") return { ...node, entries: (node.entries as LosslessJsonValue[][]).map(([key, value]) => [key, visit(value)]) };
    return node; // An optional optimization never interprets an unfamiliar marker.
  }
  const result: ObjectValue = {};
  for (const [key, value] of Object.entries(node)) put(result, key, visit(value));
  return transform(result);
}

/** Optional generic structural sharing. Exact key order, every scalar and every
 * row survive. Limits bound optimization work, never scientific input content. */
export function packLosslessStructures(envelope: LosslessContextEncoding): LosslessContextEncoding {
  if (envelope.mode !== "packed" || !envelope.shared) return envelope;
  const shapes = new Map<string, { keys: string[]; count: number }>();
  let visits = 0, exceeded = false;
  const collect = (value: LosslessJsonValue) => {
    if (++visits > 50_000) exceeded = true;
    if (!exceeded && object(value) && !Object.hasOwn(value, "$lossless")) {
      const keys = Object.keys(value), key = JSON.stringify(keys);
      if (keys.length >= 2 && keys.length <= 128) {
        const previous = shapes.get(key);
        if (previous) previous.count++;
        else if (shapes.size < 4096) shapes.set(key, { keys, count: 1 });
      }
    }
    return value;
  };
  map(envelope.data, collect); envelope.shared.forEach(value => map(value, collect));
  if (exceeded) return envelope;
  const selected = [...shapes.entries()].filter(([, value]) => value.count > 1)
    .sort(([a, x], [b, y]) => (size(y.keys) - 12) * y.count - (size(x.keys) - 12) * x.count || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, 512);
  const offset = envelope.shared.length;
  const ids = new Map(selected.map(([key], index) => [key, offset + index]));
  const used = new Set<number>();
  const transform = (value: LosslessJsonValue): LosslessJsonValue => {
    if (object(value) && !Object.hasOwn(value, "$lossless")) {
      const keys = Object.keys(value), id = ids.get(JSON.stringify(keys));
      if (id !== undefined) {
        const record = { $lossless: "record", keys: ref(id), values: keys.map(key => value[key]) };
        if (size(record) < size(value)) { used.add(id); return record; }
      }
    }
    if (Array.isArray(value) && value.length >= 4 && value.length <= 50_000
      && value.every(Array.isArray) && value[0].length > 0 && value[0].length <= 64
      && value.every(row => row.length === value[0].length)) {
      const columns: LosslessJsonValue[][] = [];
      const cells = value[0].map((_, index) => {
        const values = value.map(row => row[index]);
        const previous = columns.findIndex(column => exactlyEqual(column, values));
        columns.push(values);
        let best: ObjectValue = { values };
        const choose = (other: ObjectValue) => { if (size(other) < size(best)) best = other; };
        if (values.every(v => exactlyEqual(v, values[0]))) choose({ constant: values[0] });
        if (previous >= 0) choose({ copy: previous });
        return best;
      });
      const matrix = { $lossless: "matrix", count: value.length, cells };
      if (size(matrix) < size(value)) return matrix;
    }
    return value;
  };
  const data = map(envelope.data, transform), shared = envelope.shared.map(value => map(value, transform));
  // Unused key dictionaries are not emitted. Compact the new reference indices
  // without touching earlier shared values or constructing any reference cycle.
  const ordered = [...used].sort((a, b) => a - b), remapIds = new Map(ordered.map((id, i) => [id, offset + i]));
  function remap(value: LosslessJsonValue): LosslessJsonValue {
    if (Array.isArray(value)) return value.map(remap);
    if (!object(value)) return value;
    if (value.$lossless === "ref" && typeof value.id === "number" && value.id >= offset)
      return ref(remapIds.get(value.id)!);
    const result: ObjectValue = {};
    for (const [key, child] of Object.entries(value)) put(result, key, remap(child));
    return result;
  }
  const candidate: LosslessContextEncoding = { ...envelope, data: remap(data),
    shared: [...shared.map(remap), ...ordered.map(id => selected[id - offset][1].keys)] };
  return size(candidate) < size(envelope) ? candidate : envelope;
}

/** Fragment/shape packing happens after the first sharing pass. It can leave
 * single-use definitions and gives newly frequent fragments long reference IDs.
 * Normalize only the existing acyclic reference graph; do not select evidence,
 * rewrite literal data, or introduce a new wire/decoder rule. */
export function compactLosslessSharedReferences(envelope: LosslessContextEncoding): LosslessContextEncoding {
  if (envelope.mode !== "packed" || !envelope.shared?.length) return envelope;
  const definitions = envelope.shared, reachable = new Set<number>(), active = new Set<number>();
  const referenceId = (value: LosslessJsonValue): number | undefined =>
    object(value) && value.$lossless === "ref" && typeof value.id === "number" ? value.id : undefined;
  function visit(value: LosslessJsonValue, reference: (id: number) => void): void {
    const id = referenceId(value);
    if (id !== undefined) { reference(id); return; }
    if (Array.isArray(value)) value.forEach(child => visit(child, reference));
    else if (object(value)) Object.values(value).forEach(child => visit(child, reference));
  }
  function mark(id: number): void {
    if (!Number.isSafeInteger(id) || id < 0 || id >= definitions.length || Object.is(id, -0) || active.has(id))
      throw new TypeError("Invalid generated lossless shared-reference graph.");
    if (reachable.has(id)) return;
    active.add(id); visit(definitions[id], mark); active.delete(id); reachable.add(id);
  }
  visit(envelope.data, mark);
  const counts = new Map<number, number>();
  const count = (id: number) => counts.set(id, (counts.get(id) ?? 0) + 1);
  visit(envelope.data, count);
  for (const id of reachable) visit(definitions[id], count);
  // A definition used once can be substituted exactly, including when it is a
  // child of another single-use definition. Counts of its children stay equal.
  const retained = [...reachable].filter(id => counts.get(id)! > 1)
    .sort((a, b) => counts.get(b)! - counts.get(a)! || a - b);
  const ids = new Map(retained.map((id, index) => [id, index]));
  function rewrite(value: LosslessJsonValue): LosslessJsonValue {
    const id = referenceId(value);
    if (id !== undefined) {
      const next = ids.get(id);
      return next === undefined ? rewrite(definitions[id]) : ref(next);
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (!object(value)) return value;
    const result: ObjectValue = {};
    for (const [key, child] of Object.entries(value)) put(result, key, rewrite(child));
    return result;
  }
  const candidate = { ...envelope, data: rewrite(envelope.data), shared: retained.map(id => rewrite(definitions[id])) };
  return size(candidate) < size(envelope) ? candidate : envelope;
}
