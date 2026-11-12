import type { LosslessJsonValue } from "./losslessContextEncoding.js";

const object = (value: unknown): value is Record<string, LosslessJsonValue> => value !== null && typeof value === "object" && !Array.isArray(value);
const reference = (value: unknown): value is { $lossless: "ref"; id: number } => object(value)
  && value.$lossless === "ref" && Object.keys(value).length === 2 && Object.hasOwn(value, "id")
  && typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id >= 0 && !Object.is(value.id, -0);

/** Internal nodes stay explicit throughout packing. Only the final v5 packed wire uses short references. */
export function compactLosslessWireValue(value: LosslessJsonValue): LosslessJsonValue {
  if (reference(value)) return `~${value.id}`;
  if (typeof value === "string") return value.startsWith("~") ? `~${value}` : value;
  if (Array.isArray(value)) return value.map(compactLosslessWireValue);
  if (!object(value)) return value;
  const result: Record<string, LosslessJsonValue> = {};
  for (const [key, child] of Object.entries(value)) Object.defineProperty(result, key, {
    value: compactLosslessWireValue(child), enumerable: true, configurable: true, writable: true,
  });
  return result;
}

/** Expand once before interpreting any marker, including literal column names and other metadata values. */
export function expandLosslessWireValue(value: LosslessJsonValue): LosslessJsonValue {
  if (typeof value === "string") {
    if (value.startsWith("~~")) return value.slice(1);
    if (!value.startsWith("~")) return value;
    if (!/^~(?:0|[1-9][0-9]*)$/.test(value)) throw new TypeError("Invalid lossless context wire reference or escaped string.");
    const id = Number(value.slice(1));
    if (!Number.isSafeInteger(id)) throw new TypeError("Invalid lossless context wire reference index.");
    return { $lossless: "ref", id };
  }
  if (Array.isArray(value)) return value.map(expandLosslessWireValue);
  if (!object(value)) return value;
  const result: Record<string, LosslessJsonValue> = {};
  for (const [key, child] of Object.entries(value)) Object.defineProperty(result, key, {
    value: expandLosslessWireValue(child), enumerable: true, configurable: true, writable: true,
  });
  return result;
}

/** Exact byte cost of the eventual v5 packed wire, including every literal-tilde escape. */
export function losslessWireSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value, (_key, child: unknown) => reference(child) ? `~${child.id}`
    : typeof child === "string" && child.startsWith("~") ? `~${child}` : child), "utf8");
}
