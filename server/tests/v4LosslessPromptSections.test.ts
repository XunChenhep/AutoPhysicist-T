import assert from "node:assert/strict";
import test from "node:test";
import { encodeLosslessContext } from "../src/v4/losslessContextEncoding.js";
import { encodeResearchPromptSections, readResearchPromptSection } from "../src/v4/losslessPromptSections.js";

test("joint sections keep complete authorities, manifests, schema and scope distinct and exact", () => {
  const ids = Array.from({ length: 60 }, (_, index) => `external:${index}:` + "a".repeat(64));
  const authorities = ids.map(id => ({ id, sha256: "b".repeat(64), kind: "external_evidence", content: { exact: "\r\n\\mu 中文😀\ud800  ", evidenceIds: ids } }));
  const sections = {
    AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: authorities,
    READ_MANIFEST: authorities.map(({ id, sha256, kind }) => ({ id, sha256, kind, representation: "complete_json" })),
    OMITTED_IDENTITIES_NOT_READ: [{ id: "unread", notice: "Not part of the read manifest." }],
    MECHANICAL_SCOPE_PROJECTION_NOT_NEW_SCIENCE: { dependencies: authorities.map(item => item.content), evidenceIds: ids },
    RESPONSE_STRUCTURE: { required: ["report"], additionalProperties: false, readArtifactIds: ids },
  };
  const before = structuredClone(sections), prompt = encodeResearchPromptSections(sections);
  for (const [label, value] of Object.entries(sections)) assert.deepStrictEqual(readResearchPromptSection(prompt, label), value);
  assert.deepStrictEqual(sections, before);
  const separate = Object.entries(sections).map(([label, value]) => `${label} ${JSON.stringify(label.startsWith("AUTHORITY_") ? encodeLosslessContext(value) : value)}`).join("\n");
  assert(Buffer.byteLength(prompt) < Buffer.byteLength(separate));
  assert.deepEqual(readResearchPromptSection(`SOURCE_RECEIPT {"extra":"complete"}\n${prompt}`, "SOURCE_RECEIPT"), { extra: "complete" });
});

test("old packets retain their original section semantics and ambiguous/missing sections fail", () => {
  const authorities = [{ id: "existing", exact: " [-0,1.0,1e2] " }];
  const old = `READ_MANIFEST [{"id":"existing"}]\nAUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS ${JSON.stringify(encodeLosslessContext(authorities))}`;
  assert.deepEqual(readResearchPromptSection(old, "READ_MANIFEST"), [{ id: "existing" }]);
  assert.deepEqual(readResearchPromptSection(old, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS"), authorities);
  const joint = encodeResearchPromptSections({ READ_MANIFEST: [{ id: "existing" }] });
  for (const prompt of ["", `${joint}\n${joint}`, `${old}\n${joint}`, "LOSSLESS_RESEARCH_CONTEXT {}", "READ_MANIFEST []\nREAD_MANIFEST []"])
    assert.throws(() => readResearchPromptSection(prompt, "READ_MANIFEST"));
  assert.throws(() => readResearchPromptSection(joint, "missing"));
});
