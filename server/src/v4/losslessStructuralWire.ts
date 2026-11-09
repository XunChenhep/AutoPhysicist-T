import type { LosslessJsonValue } from "./losslessContextEncoding.js";

type ObjectValue = { [key: string]: LosslessJsonValue };
const object = (value: LosslessJsonValue): value is ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value);
const put = (target: ObjectValue, key: string, value: LosslessJsonValue) => Object.defineProperty(target, key,
  { value, enumerable: true, configurable: true, writable: true });
const forms: Record<string, readonly string[]> = {
  concat: ["~:c", "parts"], table: ["~:t", "columns", "rows"],
  "column-table": ["~:ct", "columns", "count", "cells"], object: ["~:o", "entries"],
  "json-string": ["~:j", "value"], "json-ascii-string": ["~:a", "value"],
  "json-line-string": ["~:l", "value"], "negative-zero": ["~:z"],
  record: ["~:r", "keys", "values"], matrix: ["~:m", "count", "cells"],
  "json-number-spelling": ["~:np", "value", "form", "patches"],
};
const reverse = new Map(Object.entries(forms).map(([tag, [alias, ...keys]]) => [alias, { tag, keys }]));
function reference(value: ObjectValue): value is ObjectValue & { id: number } {
  return value.$lossless === "ref" && Object.keys(value).length === 2 && Object.hasOwn(value, "id")
    && typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id >= 0 && !Object.is(value.id, -0);
}

/** Versioned structural wire. Original leading-tilde strings are always escaped, including
 * literal arrays that look like a marker. Object keys are never interpreted. */
export function compactStructuralWireValue(value: LosslessJsonValue): LosslessJsonValue {
  if (typeof value === "string") return value.startsWith("~") ? `~${value}` : value;
  if (Array.isArray(value)) return value.map(compactStructuralWireValue);
  if (!object(value)) return value;
  if (reference(value)) return `~${value.id.toString(36)}`;
  if (value.$lossless === "record" && Object.keys(value).length === 3
    && object(value.keys) && reference(value.keys) && Array.isArray(value.values))
    return [`~#${value.keys.id.toString(36)}`, ...value.values.map(compactStructuralWireValue)];
  if (value.$lossless === "number-prefix" && Object.keys(value).length === 4
    && typeof value.baseId === "number" && Number.isSafeInteger(value.baseId) && value.baseId >= 0 && !Object.is(value.baseId, -0)
    && typeof value.prefix === "number" && Number.isSafeInteger(value.prefix) && value.prefix > 0 && value.prefix < 36
    && typeof value.suffix === "string") return `~!${value.baseId.toString(36)}.${value.prefix.toString(36)}${value.suffix}`;
  const form = typeof value.$lossless === "string" ? forms[value.$lossless] : undefined;
  if (form && Object.keys(value).length === form.length && form.slice(1).every(key => Object.hasOwn(value, key)))
    return [form[0], ...form.slice(1).map(key => compactStructuralWireValue(value[key]))];
  const result: ObjectValue = {};
  for (const [key, child] of Object.entries(value)) put(result, key, compactStructuralWireValue(child));
  return result;
}

/** Expand exactly once. Strict aliases/arity and canonical safe base-36 indices
 * prevent permissive parsing from turning malformed data into another value. */
export function expandStructuralWireValue(value: LosslessJsonValue): LosslessJsonValue {
  if (typeof value === "string") {
    if (value.startsWith("~~")) return value.slice(1);
    if (value.startsWith("~!")) {
      const match = /^~!((?:0|[1-9a-z][0-9a-z]*))\.([1-9a-z])(.+)$/.exec(value);
      const baseId = match ? Number.parseInt(match[1], 36) : NaN;
      if (!match || !Number.isSafeInteger(baseId) || baseId.toString(36) !== match[1]) throw new TypeError("Invalid numeric prefix wire.");
      return { $lossless: "number-prefix", baseId, prefix: Number.parseInt(match[2], 36), suffix: match[3] };
    }
    if (!value.startsWith("~")) return value;
    const digits = value.slice(1), id = Number.parseInt(digits, 36);
    if (!/^(?:0|[1-9a-z][0-9a-z]*)$/.test(digits) || !Number.isSafeInteger(id) || id < 0 || id.toString(36) !== digits)
      throw new TypeError("Invalid lossless context v6 wire reference or escaped string.");
    return { $lossless: "ref", id };
  }
  if (Array.isArray(value)) {
    if (typeof value[0] === "string" && value[0].startsWith("~#")) {
      const digits = value[0].slice(2), id = Number.parseInt(digits, 36);
      if (!/^(?:0|[1-9a-z][0-9a-z]*)$/.test(digits) || !Number.isSafeInteger(id) || id.toString(36) !== digits)
        throw new TypeError("Invalid compact record key reference.");
      return { $lossless: "referenced-record-v7", keys: { $lossless: "ref", id }, values: value.slice(1).map(expandStructuralWireValue) };
    }
    if (typeof value[0] === "string" && value[0].startsWith("~:")) {
      const form = reverse.get(value[0]);
      if (!form || value.length !== form.keys.length + 1) throw new TypeError("Invalid lossless context v6 wire marker or arity.");
      const result: ObjectValue = { $lossless: form.tag };
      form.keys.forEach((key, index) => put(result, key, expandStructuralWireValue(value[index + 1])));
      return result;
    }
    return value.map(expandStructuralWireValue);
  }
  if (!object(value)) return value;
  const result: ObjectValue = {};
  for (const [key, child] of Object.entries(value)) put(result, key, expandStructuralWireValue(child));
  return result;
}

export function structuralWireSize(value: LosslessJsonValue): number {
  return Buffer.byteLength(JSON.stringify(compactStructuralWireValue(value)), "utf8");
}
