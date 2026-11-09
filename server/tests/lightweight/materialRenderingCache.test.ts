// Neutral offline request-rendering fixtures. No files, scientific data or provider calls.
import assert from "node:assert/strict";
import test from "node:test";
import {
  createMaterialRenderCache, declaredRangeExcerpt, ladderActionsAfter, levelTwoLadderOrder, lineCount, lineExcerpt,
  renderItem, renderMaterialItems, sha256, shapeChangesMaterials, shownText, type Decision, type DecisionInput, type MaterialItem,
} from "../../src/lightweight/materials.js";

const input = (fields: Partial<DecisionInput> = {}): DecisionInput => ({ shape: "full", readTool: true, extra: new Set(), revisionCount: 0, ...fields });
const item = (relative: string, bytes: Buffer | null, fields: Partial<MaterialItem> = {}): MaterialItem => ({
  key: relative, level: 2, role: "stage_material", label: `SYNTHETIC ${relative}`,
  file: { path: relative, bytes, size: bytes?.length ?? 123, unavailable: null, fileType: "text" },
  provide: "full", shrinkTo: null, listed: false, ...fields,
});

test("request-local material byte facts preserve complete, partial, path, binary and replacement metadata", () => {
  const malformed = Buffer.concat([Buffer.from("plain line\n".repeat(100)), Buffer.from([0, 0xe2, 0x82]), Buffer.from("\nwritten �\nlast")]);
  const text = item("working/note.txt", malformed);
  const data = item("working/table.csv", Buffer.from("x," + "α".repeat(1200) + "\n" + "1,2\n".repeat(120)));
  data.file.fileType = "data";
  const binary = item("working/blob.bin", Buffer.from(Array.from({ length: 400 }, (_, index) => index % 256)));
  binary.file.fileType = "binary";
  const byPath = item("working/listed.txt", null); byPath.file.byPathOnly = true;
  const missing = item("working/missing.txt", null); missing.file.unavailable = "synthetic unavailable";
  const listedMissing = { ...missing, listed: true };
  const cache = createMaterialRenderCache();
  const decisions: Decision[] = ["full", "path", { lines: [2, 3] }, { lines: [999, 1000] }];
  for (const material of [text, data, binary]) {
    for (const decision of decisions) {
      assert.deepEqual(renderItem(material, decision, "synthetic limit", cache), renderItem(material, decision, "synthetic limit"));
    }
  }
  for (const material of [byPath, missing, listedMissing]) {
    assert.deepEqual(renderItem(material, "path", "synthetic limit", cache), renderItem(material, "path", "synthetic limit"));
  }
  const full = renderItem(text, "full", null, cache);
  assert.equal(full.delivery, "provided");
  assert.match(full.text, /1 NUL character shown as ␀ \(U\+2400\)/);
  assert.match(full.text, /1 sequence of bytes that is not UTF-8 shown as � \(U\+FFFD\)/);
  assert.ok(!full.text.includes("\u0000"));
  assert.equal(renderItem(data, "full", null, cache).delivery, "partial");
  assert.equal(renderItem(binary, "full", null, cache).delivery, "partial");
  assert.equal(renderItem(missing, "full", null, cache).delivery, "missing");
  assert.deepEqual(lineExcerpt(data.file.path, data.file.bytes!, cache), lineExcerpt(data.file.path, data.file.bytes!));
  assert.deepEqual(declaredRangeExcerpt(text.file.path, malformed, { lines: [100, 103] }, cache), declaredRangeExcerpt(text.file.path, malformed, { lines: [100, 103] }));
});

test("cached facts follow new Buffers, same-length mutations and changed metadata at the same path", () => {
  const bytes = Buffer.from("alpha\nbeta\ngamma");
  const material = item("working/same.txt", bytes);
  const cache = createMaterialRenderCache();
  const first = renderItem(material, "full", null, cache);
  bytes[5] = 0; // Same Buffer and size, but a line becomes a shown NUL.
  const mutated = renderItem(material, "full", null, cache);
  assert.notDeepEqual(mutated, first);
  assert.deepEqual(mutated, renderItem(material, "full", null));
  assert.match(mutated.text, /2 lines, 1 NUL character/);
  material.file.bytes = Buffer.from("new\ncontent\nnow");
  material.file.size = material.file.bytes.length;
  material.label = "changed label";
  const replaced = renderItem(material, { lines: [2, 2] }, "new reason", cache);
  assert.deepEqual(replaced, renderItem(material, { lines: [2, 2] }, "new reason"));
  assert.match(replaced.text, /changed label/);
  assert.match(replaced.listing!, /new reason/);
  const separate = item(material.file.path, Buffer.from("separate bytes"));
  assert.deepEqual(renderItem(separate, "path", null, cache), renderItem(separate, "path", null));
  assert.notEqual(renderItem(separate, "path", null, cache).listing, renderItem(material, "path", null, cache).listing);
});

test("cached alias SHA and ladder ranges keep original identities and invalidate edited payloads", () => {
  const payload = Buffer.from("# SYNTHETIC SOURCE\n" + "value = 1\n".repeat(300));
  const one = item("working/one.py", payload, { role: "program_source" });
  const two = item("working/two.py", Buffer.from(payload), { role: "program_source" });
  const malformed = item("working/bad.py", Buffer.concat([payload, Buffer.from([0xff])]), { role: "program_source" });
  const badCopy = item("working/bad-copy.py", Buffer.from(malformed.file.bytes!), { role: "program_source" });
  const items = [one, two, malformed, badCopy];
  const cache = createMaterialRenderCache();
  const reason = () => "synthetic limit";
  const original = renderMaterialItems(items, input(), reason, "ladder", cache);
  assert.deepEqual(original, renderMaterialItems(items, input(), reason, "ladder"));
  const alias = [...original.values()].find(rendered => rendered.note);
  assert.ok(alias);
  assert.match(alias.note!, new RegExp(sha256(payload)));
  assert.equal(alias.delivery, "path_only");
  const separateIdentities = [one,
    item("working/upstream.py", Buffer.from(payload), { level: 3, role: "program_source" }),
    item("working/body.py", Buffer.from(payload), { role: "program_source", stageBody: true }),
    item("working/records.py", Buffer.from(payload), { role: "records_summary" }),
  ];
  const separated = renderMaterialItems(separateIdentities, input(), reason, "ladder", cache);
  assert.deepEqual(separated, renderMaterialItems(separateIdentities, input(), reason, "ladder"));
  assert.ok(![...separated.values()].some(rendered => rendered.note), "matching bytes do not cross level, stage-body or role identity boundaries");
  assert.equal(original.get(malformed.key)!.delivery, "provided");
  assert.equal(original.get(badCopy.key)!.delivery, "provided");
  assert.ok([...renderMaterialItems(items, input({ readTool: false }), reason, "ladder", cache).values()].every(rendered => rendered.delivery === "provided"),
    "no-reader requests retain every complete original identity");
  for (const fields of [{ shape: "reduced" as const }, { extra: new Set([`level2:${two.key}`]) }, { shape: "paths" as const }, { readTool: false }]) {
    assert.deepEqual(renderMaterialItems(items, input(fields), reason, "ladder", cache), renderMaterialItems(items, input(fields), reason, "ladder"));
  }
  two.file.bytes![0] = 0x21;
  const changed = renderMaterialItems(items, input(), reason, "ladder", cache);
  assert.deepEqual(changed, renderMaterialItems(items, input(), reason, "ladder"));
  assert.ok(![...changed.values()].some(rendered => rendered.note), "edited bytes cannot retain an old identical-byte reference");
  malformed.file.bytes![malformed.file.bytes!.length - 1] = 0x78;
  badCopy.file.bytes![badCopy.file.bytes!.length - 1] = 0x78;
  const nowValid = renderMaterialItems(items, input(), reason, "ladder", cache);
  assert.deepEqual(nowValid, renderMaterialItems(items, input(), reason, "ladder"));
  assert.match([...nowValid.values()].find(rendered => rendered.note)!.note!, new RegExp(sha256(malformed.file.bytes!)),
    "a mutation from invalid to valid UTF-8 must recheck validity and the alias SHA");
  assert.deepEqual(levelTwoLadderOrder(items, "ladder", input(), cache), levelTwoLadderOrder(items, "ladder", input()));
  assert.deepEqual(ladderActionsAfter("full", ["full", "reduced", "paths"], items, 2, true, [], "ladder", cache),
    ladderActionsAfter("full", ["full", "reduced", "paths"], items, 2, true, [], "ladder"));
  assert.equal(shapeChangesMaterials(items, 0, input(), "paths", cache), shapeChangesMaterials(items, 0, input(), "paths"));
});

test("hundreds of request shrink renders perform one character walk and one line index per unchanged Buffer", () => {
  const bytes = Buffer.from("SYNTHETIC ordinary material row\n".repeat(12000));
  const material = item("working/large.txt", bytes);
  const cache = createMaterialRenderCache();
  const toString = bytes.toString.bind(bytes), indexOf = bytes.indexOf.bind(bytes);
  let decodes = 0, lineSearches = 0;
  bytes.toString = ((encoding?: BufferEncoding, start?: number, end?: number) => {
    if ((encoding === undefined || encoding === "utf8") && start === undefined && end === undefined) decodes++;
    return toString(encoding, start, end);
  }) as typeof bytes.toString;
  bytes.indexOf = ((value: string | number | Uint8Array, offset?: number, encoding?: BufferEncoding) => {
    if (value === 10) lineSearches++;
    return indexOf(value, offset, encoding);
  }) as typeof bytes.indexOf;
  const first = renderItem(material, "path", "synthetic limit", cache);
  const searchesAfterFirst = lineSearches;
  assert.equal(decodes, 1, "text facts use one full UTF-8 decode");
  assert.ok(searchesAfterFirst >= 12000, "the initial line index was built");
  for (let pass = 0; pass < 400; pass++) assert.deepEqual(renderItem(material, "path", "synthetic limit", cache), first);
  assert.equal(decodes, 1, "a path-only render must not repeat the full character walk");
  assert.equal(lineSearches, searchesAfterFirst, "a path-only render must not rebuild the line index");
  const full = renderItem(material, "full", null, cache);
  assert.equal(decodes, 2, "complete shown text is decoded once separately from text facts");
  for (let pass = 0; pass < 20; pass++) assert.deepEqual(renderItem(material, "full", null, cache), full);
  assert.equal(decodes, 2, "complete rendering also reuses shown text");
  const uncachedCopy = Buffer.from(bytes);
  const originalShown = shownText(uncachedCopy), originalDigest = sha256(uncachedCopy);
  assert.equal(lineCount(uncachedCopy), 12000);
  for (let pass = 0; pass < 400; pass++) {
    assert.equal(lineCount(bytes, cache), 12000);
    assert.equal(shownText(bytes, cache), originalShown);
    assert.equal(sha256(bytes, cache), originalDigest);
  }
  assert.equal(decodes, 2, "saved-output shown-text helpers share the same request cache");
  assert.equal(lineSearches, searchesAfterFirst, "saved-output line counts reuse the same line index");
  assert.equal(sha256("abc", cache), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    "the optional Buffer cache preserves string hashing");
  bytes[1] = 0;
  const changed = renderItem(material, "path", "synthetic limit", cache);
  assert.match(changed.listing!, /1 NUL character/);
  assert.equal(decodes, 3, "a real same-buffer mutation rebuilds facts");
  assert.ok(lineSearches > searchesAfterFirst, "a real same-buffer mutation rebuilds the line index");
  bytes[bytes.indexOf(10)] = 0; // Also invalidate the newline-rich helper results without replacing the Buffer.
  const mutatedCopy = Buffer.from(bytes);
  assert.equal(lineCount(bytes, cache), lineCount(mutatedCopy));
  assert.equal(lineCount(bytes, cache), 11999);
  assert.equal(shownText(bytes, cache), shownText(mutatedCopy));
  assert.equal(sha256(bytes, cache), sha256(mutatedCopy));
  assert.notEqual(sha256(bytes, cache), originalDigest);
  assert.match(shownText(bytes, cache), /␀/);
  const replacement = Buffer.from("changed\nnew Buffer\n");
  assert.equal(lineCount(replacement, cache), lineCount(replacement));
  assert.equal(shownText(replacement, cache), shownText(replacement));
  assert.equal(sha256(replacement, cache), sha256(replacement));
});
