import type { LosslessContextEncoding, LosslessJsonValue } from "./losslessContextEncoding.js";
import { structuralWireSize } from "./losslessStructuralWire.js";

type JsonObject = Record<string, LosslessJsonValue>;
function numericValues(value: LosslessJsonValue, convert: (value: number) => LosslessJsonValue): LosslessJsonValue {
  if (typeof value === "number") return convert(value);
  if (Array.isArray(value)) return value.map(v => numericValues(v, convert));
  if (value === null || typeof value !== "object") return value;
  if (["ref", "negative-zero", "number-prefix"].includes(String(value.$lossless))) return value;
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) Object.defineProperty(result, key, {
    value: value.$lossless && ["count", "copy", "id", "baseId", "prefix"].includes(key) ? child : numericValues(child, convert),
    enumerable: true, configurable: true, writable: true,
  });
  return result;
}

/** Some refinement values are individually unique, but share long exact
 * decimal prefixes. A new literal base is admitted only if its complete cost
 * (including its own definition/reference) is earned by exact replacements. */
function addPrefixBases(envelope: LosslessContextEncoding): LosslessContextEncoding {
  if (!envelope.shared) return envelope;
  const counts = new Map<string, number>();
  const count = (value: number) => {
    if (!Object.is(value, -0) && Number.isFinite(value)) {
      const text = JSON.stringify(value);
      if (text.length >= 16 && counts.size < 30_000) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return value;
  };
  numericValues(envelope.data, count); envelope.shared.forEach(v => numericValues(v, count));
  let best = envelope;
  for (const width of [10, 12, 14, 16]) {
    const groups = new Map<string, string[]>();
    for (const text of counts.keys()) if (text.length > width) {
      const prefix = text.slice(0, width), group = groups.get(prefix) ?? [];
      group.push(text); groups.set(prefix, group);
    }
    const replacements = new Map<string, LosslessJsonValue>(), added: number[] = [];
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const base = group.reduce((a, b) => counts.get(a)! >= counts.get(b)! ? a : b);
      const baseId = envelope.shared.length + added.length;
      let gain = -(base.length + 1);
      const proposed = new Map<string, LosslessJsonValue>();
      for (const text of group) {
        let candidate: LosslessJsonValue;
        if (text === base) candidate = { $lossless: "ref", id: baseId };
        else {
          let prefix = 0;
          while (prefix < base.length - 1 && prefix < text.length - 1 && prefix < 35 && base[prefix] === text[prefix]) prefix++;
          candidate = { $lossless: "number-prefix", baseId, prefix, suffix: text.slice(prefix) };
        }
        const cost = structuralWireSize(candidate);
        if (cost < text.length) { proposed.set(text, candidate); gain += counts.get(text)! * (text.length - cost); }
      }
      if (gain <= 0 || !proposed.has(base)) continue;
      added.push(Number(base)); proposed.forEach((v, k) => replacements.set(k, v));
    }
    if (!added.length) continue;
    const convert = (value: number) => replacements.get(JSON.stringify(value)) ?? value;
    const candidate = { ...envelope, data: numericValues(envelope.data, convert),
      shared: [...envelope.shared.map(v => numericValues(v, convert)), ...added] };
    if (structuralWireSize(candidate as unknown as LosslessJsonValue) < structuralWireSize(best as unknown as LosslessJsonValue)) best = candidate;
  }
  return best;
}

/** Optional exact decimal-prefix references to earlier literal numeric shared
 * entries. No arithmetic differences, precision loss or evidence selection. */
export function shareNumericPrefixes(envelope: LosslessContextEncoding): LosslessContextEncoding {
  if (envelope.mode !== "packed" || !envelope.shared) return envelope;
  const prefixes = new Map<string, number>();
  envelope.shared.forEach((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value) || Object.is(value, -0)) return;
    const text = JSON.stringify(value);
    for (let length = 8; length < text.length && length < 36; length++) {
      const prefix = text.slice(0, length);
      if (!prefixes.has(prefix) && prefixes.size < 100_000) prefixes.set(prefix, index);
    }
  });
  if (!prefixes.size) return addPrefixBases(envelope);
  function visit(value: LosslessJsonValue, before: number): LosslessJsonValue {
    if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) {
      const text = JSON.stringify(value); let best: LosslessJsonValue = value, bytes = text.length;
      for (let length = 8; length < text.length && length < 36; length++) {
        const baseId = prefixes.get(text.slice(0, length));
        if (baseId === undefined || baseId >= before) continue;
        const candidate = { $lossless: "number-prefix", baseId, prefix: length, suffix: text.slice(length) };
        const cost = structuralWireSize(candidate);
        if (cost < bytes) { best = candidate; bytes = cost; }
      }
      return best;
    }
    if (Array.isArray(value)) return value.map(child => visit(child, before));
    if (value === null || typeof value !== "object") return value;
    // Wire indices/counts are syntax, not numeric scientific data. The prefix
    // candidate length gate alone is not relied upon to protect them.
    if (value.$lossless === "ref" || value.$lossless === "negative-zero") return value;
    const result: Record<string, LosslessJsonValue> = {};
    for (const [key, child] of Object.entries(value)) Object.defineProperty(result, key, {
      value: value.$lossless && ["count", "copy", "id", "baseId", "prefix"].includes(key) ? child : visit(child, before),
      enumerable: true, configurable: true, writable: true,
    });
    return result;
  }
  // Composite definitions can reference any original literal numeric entry:
  // numeric entries only acquire links to earlier literal numbers, never to
  // composite definitions. This remains acyclic without excluding late bases.
  const candidate = { ...envelope, data: visit(envelope.data, Infinity),
    shared: envelope.shared.map((value, index) => visit(value, typeof value === "number" ? index : Infinity)) };
  const prior = structuralWireSize(candidate as unknown as LosslessJsonValue) < structuralWireSize(envelope as unknown as LosslessJsonValue) ? candidate : envelope;
  return addPrefixBases(prior);
}
