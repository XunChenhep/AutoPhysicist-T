import { createHash } from "node:crypto";
import { contextEconomyVersion } from "./contextEconomyPolicy.js";
import type { V4Artifact } from "./types.js";

/** Complete text plus explicit raw-byte identities; never a scientific summary.
 * Ordinary research source stages use their own Source package projection.
 * Limited Final Report may additionally retain the complete source-seed text.
 * Creation-bound: only from context economy v4 does a record's own sourcePackage.files[*].text stop repeating that same
 * record's /record/text projection; the copies are then supplied once, in /record/text, with a per-file marker. Sessions
 * bound to v1..v3, or to no context economy policy at all, keep their exact earlier projection bytes; there is no implicit
 * migration. Nothing readable disappears from the request: the projection never drops a text that the request does not
 * otherwise carry, because it cannot know which other artifacts a stage supplies.
 * The policy carrier is a weak type on purpose. A stray `.map(evidenceTextRepresentation)` passes (element, index, array);
 * none of those carries a binding, so it resolves to version 0 and deduplication stays off. Misuse cannot delete bytes.
 */
export function evidenceTextRepresentation(artifact: V4Artifact, includeSourceSeed = false,
  economy: { contextEconomyPolicy?: unknown } = {}): V4Artifact {
  if (artifact.kind !== "external_evidence" && !(includeSourceSeed && artifact.kind === "source_seed")) return artifact;
  const packageTextSuppliedOnce = contextEconomyVersion(economy) >= 4;
  const copy = structuredClone(artifact);
  const project = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(project); return; }
    const item = node as Record<string, unknown>;
    const sourcePackage = item.sourcePackage as Record<string, unknown> | undefined;
    if (packageTextSuppliedOnce && sourcePackage && typeof sourcePackage === "object" && Array.isArray(sourcePackage.files) && typeof item.text === "string") {
      for (const entry of sourcePackage.files) {
        const file = entry as Record<string, unknown>;
        if (!file || typeof file !== "object" || typeof file.text !== "string") continue;
        delete file.text;
        file.textSuppliedIn = file.role === "source" ? "/record/text (complete projection of the primary files)" : "not_supplied_supporting_member_inventory_only";
      }
    }
    if (typeof item.contentBase64 === "string") {
      const bytes = Buffer.from(item.contentBase64, "base64");
      const losslessText = typeof item.text === "string" && Buffer.from(item.text, "utf8").equals(bytes);
      // No scientific fields or extracted text are abridged. Binary access never implies visual reading.
      delete item.contentBase64;
      item.rawRepresentation = { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length,
        suppliedAs: losslessText ? "complete_byte_equivalent_utf8_text" : "raw_binary_omitted_not_read",
        notice: "Original bytes remain downloadable from the immutable accepted artifact. Extracted PDF text is not visual inspection." };
    }
    Object.values(item).forEach(project);
  };
  project(copy.content);
  return copy;
}
