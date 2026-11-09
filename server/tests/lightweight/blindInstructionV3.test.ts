// M11b attempt 3 (owner decision Q2 of 2026-09-30; implementation-log "M11b 第 3 次尝试准备 part A"): run-04's req-0009 author read packet
// files with a shell loop (for f in part-0*.txt; do ... head -c 200 ...), outside the read forms the audit accepts, and the request was judged
// contaminated (rule D7 stopped the attempt). The author instruction v3 is v2 byte for byte with one neutral channel sentence added at the end
// of its second paragraph: the author reads the files of the directory with the file-reading tools (Read with the full path of a file, Grep
// and Glob with the full path of the directory as their path), not with a shell, not even to list or show them (worded so on 2026-10-01,
// before any run used v3, so that a call made as the sentence says is clean under audit rules v13). New runs were made with v3 until M11b attempt 4
// (owner decision R1 of 2026-10-01: v4, blindInstructionV4.test.ts); a run keeps the version it was made with (its packets and audits), so run-05 and
// any other run made with v3 keep v3; a self-test verifies only a run of its own version (verify-author-selftest sameInstruction), so a run made with
// v3 needs a v3 self-test. Offline; no model is called.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { BLIND_DIR, cleanAuthor, loadBlind, oneClaimed, packetOf, PREPARE_CLI } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const blind = await loadBlind();
const { run: harness } = blind;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const V2 = "lightweight-blind-instruction-v2";
const V3 = "lightweight-blind-instruction-v3";
/** The one sentence v3 adds to v2 (with the space that joins it to the end of v2's second paragraph). */
const ADDED = " You read the files of this directory with the file-reading tools (Read with the full path of a file, Grep and Glob with the full path of this directory as their path), not with a shell, not even to list or show them.";

test("M11b attempt 3 (Q2): instruction v3 is pinned and is v2 byte for byte plus one neutral channel sentence at the end of the second paragraph; new runs used it until attempt 4 (now v4); a changed text is refused", async t => {
  const v2 = await fs.readFile(path.join(BLIND_DIR, "instruction-v2.txt"), "utf8");
  const v3 = await fs.readFile(path.join(BLIND_DIR, "instruction-v3.txt"), "utf8");
  const { INSTRUCTIONS, INSTRUCTION } = blind.common;
  assert.equal(INSTRUCTION.version, "lightweight-blind-instruction-v4", "new runs are made with v4 since M11b attempt 4 (owner decision R1); v3 stays pinned for the runs made with it");
  assert.equal(INSTRUCTIONS[V3].sha256, "304763991655a7d7a387ef098c2ecc6789578552568eff98b19838ebe65bd2f9");
  assert.equal(sha256(v3), INSTRUCTIONS[V3].sha256);
  assert.equal(INSTRUCTIONS[V2].sha256, "bc84fa3360dbbf4eb57414f3685d6cbff722baa5aad6bea1c0cd62403773ebeb", "v2 is unchanged");
  assert.equal(INSTRUCTIONS[V3].spawnSha256, INSTRUCTIONS[V2].spawnSha256, "the spawn prompt is unchanged (v1)");
  // v2 byte for byte: removing the added sentence gives v2 exactly; the sentence occurs once, where the second paragraph ends.
  assert.equal(v3.split(ADDED).length, 2, "the added sentence occurs once");
  assert.equal(v3.replace(ADDED, ""), v2, "v3 without the added sentence is v2, byte for byte");
  const [p1, p2, p3, p4, ...rest] = v3.trimEnd().split("\n\n");
  const [q1, q2, q3, q4] = v2.trimEnd().split("\n\n");
  assert.deepEqual([rest, p1, p3, p4], [[], q1, q3, q4], "the other three paragraphs are v2's");
  assert.equal(p2, `${q2}${ADDED}`, "the sentence ends the second paragraph (the one about the directory's files)");
  // One sentence, and neutral: it names the channel (the reading tools, no shell), no format, section, research or content guidance.
  const sentence = ADDED.trim();
  assert.equal(sentence.split(/[.!?](?:\s|$)/).filter(Boolean).length, 1, "one sentence");
  assert.match(sentence, /\(Read with the full path of a file, Grep and Glob with the full path of this directory as their path\)/);
  assert.match(sentence, /not with a shell, not even to list or show them\.$/);
  assert.doesNotMatch(sentence, /format|markdown|section|heading|research|physics|check|verify|careful|should|must|audit|contaminat/i);
  assert.ok(!v3.includes("\r") && v3.endsWith("\n") && !v3.endsWith("\n\n"), "LF, one final line break");
  assert.ok(v3.split("\n").every(line => line.length <= blind.common.READ_SAFE_WIDTH), "every line fits the reading width");

  const loaded = await blind.common.loadInstruction(V3);
  assert.deepEqual([loaded.version, loaded.text.toString("utf8"), loaded.sha256], [V3, v3, INSTRUCTIONS[V3].sha256]);
  // A v3 text changed without a new version is refused (a copy of the harness with one word of the added sentence changed); v2 still loads.
  const copy = path.join(await tempDirectory(t), "changed-v3");
  await fs.mkdir(copy);
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  await fs.writeFile(path.join(copy, "instruction-v3.txt"), v3.replace("not with a shell", "or with a shell"));
  const common = await import(pathToFileURL(path.join(copy, "common.mjs")).href) as typeof blind.common;
  await assert.rejects(common.loadInstruction(V3), { code: "INSTRUCTION_CHANGED" });
  assert.equal((await common.loadInstruction(V2)).version, V2);
});

test("M11b attempt 3 (Q2): a run made with v3 writes v3 into its packets and audits by it; a run made with v2 keeps v2; a v2 self-test does not verify a v3 run and a v3 self-test does (the v3 tool-offering self-test the owner required); prepare names no version (so it gives the default, v4 since attempt 4)", async t => {
  const v2 = await fs.readFile(path.join(BLIND_DIR, "instruction-v2.txt"));
  const v3 = await fs.readFile(path.join(BLIND_DIR, "instruction-v3.txt"));
  // Since M11b attempt 4 new runs are made with v4: the v3 runs here are made with v3 by name, as run-05 was then by default.
  const newer = await oneClaimed(t, "A small request.\nSecond line.\n", { instructionVersion: V3 });
  const older = await oneClaimed(t, "A small request.\nSecond line.\n", { instructionVersion: V2 });
  for (const [run, version, bytes] of [[newer.run, V3, v3], [older.run, V2, v2]] as const) {
    const config = JSON.parse(await fs.readFile(path.join(run.runDir, "run.json"), "utf8"));
    assert.deepEqual([config.instruction.version, config.instruction.sha256], [version, sha256(bytes)]);
    assert.ok((await fs.readFile(path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt"))).equals(bytes), `${version} in the packet`);
  }
  // The v3 run's author: its audit and audit-final judge the instruction the run was made with.
  await cleanAuthor(newer.run, "req-0001", newer.prompt, "The answer of the v3 run.\n");
  assert.equal((await harness.publish(newer.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(newer.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.verdict.contaminated, audited.verdict.instructionIntact], [false, true], JSON.stringify(audited.findings));
  const final = await harness.auditFinal(newer.run.runDir, { write: false });
  assert.deepEqual([final.instruction.runVersion, final.instruction.usedInPackets], [V3, [`${V3} ${sha256(v3)}`]]);
  // sameInstruction: a self-test made with v2 does not verify the v3 run; the v3 run (walked above, made after the older run) verifies the v2 run
  // neither; a v3 self-test made after the v3 run verifies it.
  await cleanAuthor(older.run, "req-0001", older.prompt, "The v2 self-test answer.\n");
  await harness.publish(older.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(older.run.runDir, { epoch: 1, req: "req-0001" });
  const v3Selftest = await oneClaimed(t, "A small request.\nSecond line.\n", { instructionVersion: V3 });
  await cleanAuthor(v3Selftest.run, "req-0001", v3Selftest.prompt, "The v3 self-test answer.\n");
  await harness.publish(v3Selftest.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(v3Selftest.run.runDir, { epoch: 1, req: "req-0001" });
  const byV2 = await harness.verifyAuthorSelftest(newer.run.runDir, { selftest: older.run.runDir });
  const byV3 = await harness.verifyAuthorSelftest(newer.run.runDir, { selftest: v3Selftest.run.runDir });
  assert.deepEqual([byV2.checks.sameInstruction, byV3.checks.sameInstruction], [false, true]);
  // prepare-run.mjs makes its blind run with the default instruction (v3 for attempt 3, v4 since attempt 4): its initRun call names no instruction version.
  const source = await fs.readFile(PREPARE_CLI, "utf8");
  const call = /const run = await initRun\(blindRun, \{[\s\S]*?\}\);/.exec(source)?.[0] ?? "";
  assert.ok(call.length > 0 && !/instructionVersion/.test(call), call);
});
