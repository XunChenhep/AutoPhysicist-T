// M11a review fix batch 1 (finding idx 17; blind-procedure.md section 14 steps 1, 8 and 15): the evidence a blind run must leave
// unchanged is listed before the run and again after it, and the read-only archive is checked against its manifest
// (tools/lightweight/blind/evidence.mjs through prepare-run.mjs evidence-snapshot, evidence-compare and verify-archive). Before the fix
// there were no such commands (prepare-run.mjs answered INVALID_COMMAND) and section 14 had no step after the run that looked at the
// evidence. Checked: the listing has the format of the M11a part B dry-run listing (so its combined sha256 of run-02 and run-02-blind is
// the recorded 10000042…), links are listed and never followed; a comparison names what was added, removed and changed per root and
// passes only when nothing was; the archive check finds a missing, changed, extra or linked file and a file without the read-only
// attribute; options that would make a listing ambiguous are refused before anything is written. Synthetic trees in a temporary
// directory only; nothing of output/lightweight-validation, the archive or E:\qa is read.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { blindUrl, PREPARE_CLI, REPOSITORY } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
const evidence = await import(blindUrl("evidence.mjs")) as {
  listTree(root: string): Promise<string[]>; listingSha256(lines: string[]): string;
  evidenceSnapshot(options: Record<string, unknown>): Promise<any>; evidenceCompare(options: Record<string, unknown>): Promise<any>; verifyArchive(options: Record<string, unknown>): Promise<any>;
};
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const cliEnv = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; };
const prepare = (args: string[]) => new Promise<{ status: number; stdout: string; stderr: string }>(resolve => {
  execFile(process.execPath, [PREPARE_CLI, ...args], { encoding: "utf8", env: cliEnv(), windowsHide: true },
    (error, stdout, stderr) => resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
});

/** Two evidence roots like run-02 and run-02-blind (a nested file, an empty directory, a junction that leads out), and a directory for records. */
async function trees(t: TestContext) {
  const root = await tempDirectory(t);
  const first = path.join(root, "run-02"), second = path.join(root, "run-02-blind"), outside = path.join(root, "elsewhere"), records = path.join(root, "records");
  await fs.mkdir(path.join(first, "app-data", "tasks"), { recursive: true });
  await fs.mkdir(path.join(first, "empty"), { recursive: true });
  await fs.mkdir(path.join(second, "state"), { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  await fs.mkdir(records);
  await fs.writeFile(path.join(first, "app-data", "tasks", "b.json"), "{\"b\":1}\n");
  await fs.writeFile(path.join(first, "app-data", "tasks", "a.txt"), "synthetic evidence\n");
  await fs.writeFile(path.join(second, "run.json"), "{}\n");
  await fs.writeFile(path.join(second, "state", "author.jsonl"), "synthetic line\n");
  await fs.writeFile(path.join(outside, "not-listed.txt"), "outside the roots\n");
  await fs.symlink(outside, path.join(first, "node_modules"), "junction");
  return { root, first, second, outside, records };
}

test("M11a review fix 1 evidence: the listing has the dry-run format (root name, path, kind; a file's size, sha256 and mtimeMs; a link's target, never followed), in name order with each directory before its contents", async t => {
  const e = await trees(t);
  const lines = await evidence.listTree(e.first);
  const file = async (relative: string) => {
    const full = path.join(e.first, ...relative.split("/"));
    const info = await fs.lstat(full);
    return `run-02\t${relative}\tfile\t${info.size}\t${sha(await fs.readFile(full))}\t${info.mtimeMs}`;
  };
  assert.deepEqual(lines, ["run-02\tapp-data\tdir", "run-02\tapp-data/tasks\tdir", await file("app-data/tasks/a.txt"), await file("app-data/tasks/b.json"), "run-02\tempty\tdir",
    `run-02\tnode_modules\tlink\t${await fs.readlink(path.join(e.first, "node_modules"))}`]);
  assert.ok(!lines.some(line => line.includes("not-listed.txt")), "the junction is not followed");
  assert.equal(evidence.listingSha256(lines), sha(lines.join("\n")), "the sha256 of the lines joined by line feeds, without a final one");
});

test("M11a review fix 1 evidence: evidence-snapshot writes every line and the combined sha256 (checked against --expect); evidence-compare passes when nothing changed and otherwise names, per root, what was added, removed and changed, and exits 1", async t => {
  const e = await trees(t);
  const combined = evidence.listingSha256([...await evidence.listTree(e.first), ...await evidence.listTree(e.second)]);
  const snapshotFile = path.join(e.records, "before.json");
  const made = await prepare(["evidence-snapshot", "--out", snapshotFile, "--root", e.first, "--root", e.second, "--expect", combined.slice(0, 8)]);
  assert.equal(made.status, 0, made.stderr);
  const printed = JSON.parse(made.stdout);
  assert.deepEqual([printed.passed, printed.listingSha256, printed.expect, printed.roots.map((item: any) => [item.name, item.entries, item.files])],
    [true, combined, { value: combined.slice(0, 8), matches: true }, [["run-02", 6, 2], ["run-02-blind", 3, 2]]]);
  const written = JSON.parse(await fs.readFile(snapshotFile, "utf8"));
  assert.deepEqual([written.schemaVersion, written.lines.length, evidence.listingSha256(written.lines)], ["lightweight-blind-evidence-listing-v1", 9, combined]);
  const same = await prepare(["evidence-compare", "--snapshot", snapshotFile, "--out", path.join(e.records, "after-1.json")]);
  assert.equal(same.status, 0, same.stderr);
  const unchanged = JSON.parse(same.stdout);
  assert.deepEqual([unchanged.passed, unchanged.listingSha256, unchanged.roots.map((item: any) => item.unchanged)], [true, combined, [true, true]]);
  assert.equal(JSON.parse(await fs.readFile(path.join(e.records, "after-1.json"), "utf8")).passed, true, "the comparison is recorded");
  // A program (or anyone) writes into the first root: a changed file, a file with the same bytes and a new time, a new file, a removed one.
  await fs.writeFile(path.join(e.first, "app-data", "tasks", "a.txt"), "synthetic evidence, changed\n");
  const later = new Date(Date.now() + 60_000);
  await fs.utimes(path.join(e.first, "app-data", "tasks", "b.json"), later, later);
  await fs.writeFile(path.join(e.first, "empty", "new.txt"), "added\n");
  await fs.rm(path.join(e.second, "state", "author.jsonl"));
  const moved = await prepare(["evidence-compare", "--snapshot", snapshotFile]);
  assert.equal(moved.status, 1, "a change is a stop");
  const changed = JSON.parse(moved.stdout);
  assert.equal(changed.passed, false);
  const [one, two] = changed.roots;
  assert.deepEqual([one.unchanged, one.counts, one.added, one.removed, one.changed.map((item: any) => item.path)],
    [false, { added: 1, removed: 0, changed: 2 }, ["empty/new.txt"], [], ["app-data/tasks/a.txt", "app-data/tasks/b.json"]]);
  assert.match(one.changed[0].before, /^file\t19\t[0-9a-f]{64}\t/);
  assert.deepEqual([two.unchanged, two.counts, two.removed], [false, { added: 0, removed: 1, changed: 0 }, ["state/author.jsonl"]]);
  // A snapshot whose lines were edited after it was written is not compared with.
  const tampered = path.join(e.records, "tampered.json");
  await fs.writeFile(tampered, JSON.stringify({ ...written, lines: written.lines.slice(1) }));
  await assert.rejects(evidence.evidenceCompare({ snapshot: tampered }), { code: "SNAPSHOT_INCONSISTENT" });
  // --expect that does not match: recorded, and not passed.
  const mismatch = await prepare(["evidence-snapshot", "--out", path.join(e.records, "not-yet", "other.json"), "--root", e.second, "--expect", "0".repeat(64)]);
  assert.equal(mismatch.status, 1);
  assert.deepEqual([JSON.parse(mismatch.stdout).passed, JSON.parse(mismatch.stdout).expect.matches], [false, false]);
  assert.equal(JSON.parse(await fs.readFile(path.join(e.records, "not-yet", "other.json"), "utf8")).expect.matches, false, "recorded, its directory made");
});

test("M11a review fix 1 evidence: options that would make a listing ambiguous or list the record itself are refused before anything is written", async t => {
  const e = await trees(t);
  const refused = async (options: Record<string, unknown>, pattern: RegExp) =>
    assert.rejects(evidence.evidenceSnapshot(options), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && pattern.test(error.message));
  await refused({ roots: [], out: path.join(e.records, "x.json") }, /At least one --root/);
  await refused({ roots: [e.first] }, /--out FILE is required/);
  await refused({ roots: [e.first], out: path.join(e.first, "inside.json") }, /lies inside --root/);
  await refused({ roots: [e.first, path.join(e.first, "app-data")], out: path.join(e.records, "x.json") }, /overlap/);
  const twin = path.join(e.root, "copy", "run-02");
  await fs.mkdir(twin, { recursive: true });
  await refused({ roots: [e.first, twin], out: path.join(e.records, "x.json") }, /share a last path segment/);
  await refused({ roots: [path.join(e.first, "node_modules")], out: path.join(e.records, "x.json") }, /is not a directory \(a link or junction is not listed as a root\)/);
  await refused({ roots: [e.first], out: path.join(e.records, "x.json"), expect: "b9cb" }, /8 to 64 hex digits/);
  assert.deepEqual(await fs.readdir(e.records), [], "nothing written");
  const unknown = await prepare(["evidence-snapshot", "--out", path.join(e.records, "x.json"), "--root", e.first, "--root"]);
  assert.equal(unknown.status, 1);
});

test("M11a review fix 1 evidence: verify-archive checks every manifest line (present, size, sha256), no other file and no link, and that every file is read-only; it names what fails and changes nothing", async t => {
  const root = await tempDirectory(t);
  const archive = path.join(root, "archive-run-02");
  const files: Record<string, string> = { "run-02/app-data/a.txt": "alpha\n", "run-02-blind/run.json": "{}\n", "packets-12345678/req-0001/packet.md": "synthetic packet\n" };
  for (const [relative, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(archive, relative)), { recursive: true });
    await fs.writeFile(path.join(archive, relative), content);
  }
  const manifest = Object.entries(files).map(([relative, content]) => `${relative}\t${Buffer.byteLength(content)}\t${sha(content)}`).join("\n") + "\n";
  await fs.writeFile(path.join(archive, "MANIFEST.sha256.tsv"), manifest);
  await fs.writeFile(path.join(archive, "README.md"), "synthetic archive\n");
  const all = [...Object.keys(files), "MANIFEST.sha256.tsv", "README.md"].map(relative => path.join(archive, relative));
  const writable = () => Promise.all(all.map(file => fs.chmod(file, 0o666).catch(() => undefined)));
  t.after(writable);
  // One file left writable (as found in the run-02 archive): named, and not passed.
  for (const file of all) if (!file.endsWith("a.txt")) await fs.chmod(file, 0o444);
  const cli = await prepare(["verify-archive", "--archive", archive, "--expect-manifest", sha(manifest).slice(0, 16)]);
  assert.equal(cli.status, 1);
  const first = JSON.parse(cli.stdout);
  assert.deepEqual([first.passed, first.checks, first.manifest.sha256, first.manifest.entries, first.filesChecked, first.notReadOnly],
    [false, { manifestWellFormed: true, allPresent: true, allMatch: true, nothingElse: true, noLinks: true, allReadOnly: false, manifestExpected: true }, sha(manifest), 3, 3, ["run-02/app-data/a.txt"]]);
  assert.match(first.note, /the coordinator sets the attribute/);
  assert.notEqual((await fs.stat(path.join(archive, "run-02", "app-data", "a.txt"))).mode & 0o222, 0, "the check does not set the attribute itself");
  await fs.chmod(path.join(archive, "run-02", "app-data", "a.txt"), 0o444);
  const clean = await evidence.verifyArchive({ archive, expectManifest: sha(manifest) });
  assert.deepEqual([clean.passed, clean.counts], [true, { malformedLines: 0, missing: 0, mismatched: 0, extra: 0, links: 0, notReadOnly: 0 }]);
  // A changed file, a missing one, an extra one, a link, a malformed manifest line and another manifest are each named.
  await fs.chmod(path.join(archive, "run-02-blind", "run.json"), 0o666);
  await fs.writeFile(path.join(archive, "run-02-blind", "run.json"), "{ }\n");
  await fs.chmod(path.join(archive, "run-02-blind", "run.json"), 0o444);
  await fs.chmod(path.join(archive, "packets-12345678", "req-0001", "packet.md"), 0o666);
  await fs.rm(path.join(archive, "packets-12345678", "req-0001", "packet.md"));
  await fs.writeFile(path.join(archive, "run-02", "extra.txt"), "not in the manifest\n");
  await fs.chmod(path.join(archive, "run-02", "extra.txt"), 0o444);
  all.push(path.join(archive, "run-02", "extra.txt"));
  await fs.symlink(root, path.join(archive, "run-02", "link"), "junction");
  const broken = await evidence.verifyArchive({ archive, expectManifest: "0".repeat(16) });
  assert.equal(broken.passed, false);
  assert.deepEqual([broken.missing, broken.mismatched.map((item: any) => item.path), broken.extra, broken.links, broken.checks.manifestExpected],
    [["packets-12345678/req-0001/packet.md"], ["run-02-blind/run.json"], ["run-02/extra.txt"], ["run-02/link"], false]);
  assert.deepEqual(broken.mismatched[0].onDisk, { size: 4, sha256: sha("{ }\n") });
  await fs.unlink(path.join(archive, "run-02", "link"));
  await fs.chmod(path.join(archive, "MANIFEST.sha256.tsv"), 0o666);
  await fs.appendFile(path.join(archive, "MANIFEST.sha256.tsv"), "not a manifest line\n");
  const malformed = await evidence.verifyArchive({ archive });
  assert.deepEqual([malformed.checks.manifestWellFormed, malformed.malformedLines], [false, [4]]);
  await assert.rejects(evidence.verifyArchive({ archive: path.join(root, "no-archive") }), { code: "ARCHIVE_UNREADABLE" });
  await writable();
});

// M11b review fix batch 2 (finding: section 15's run-04 steps reused section 14's attempt-1 evidence paths). evidence-compare lists the
// roots the snapshot recorded, not those of the command line, so step 14 as written (attempt 1's lists in M11b\evidence\) compared run-03's
// .venv and passed without a word while run-04's .venv had changed. Its new --root refuses a snapshot of other roots; before the fix the
// option was parsed and ignored, and the comparison with attempt 1's list passed.
test("M11b review fix 2 evidence: evidence-compare compares the snapshot's roots, not the command line's (a list of other trees passes silently); with --root it refuses such a list (SNAPSHOT_ROOTS_DIFFER, nothing written), the roots' order free", async t => {
  const root = await tempDirectory(t);
  const lv = path.join(root, "lightweight-validation");
  const run03 = path.join(lv, "run-03", ".venv"), run04 = path.join(lv, "run-04", ".venv");
  for (const venv of [run03, run04]) {
    await fs.mkdir(path.join(venv, "Lib", "site-packages"), { recursive: true });
    await fs.writeFile(path.join(venv, "pyvenv.cfg"), "home = X:\\Python314\n");
  }
  const attempt1 = path.join(root, "M11b", "evidence"), attempt2 = path.join(root, "M11b", "attempt2", "evidence");
  assert.equal((await prepare(["evidence-snapshot", "--out", path.join(attempt1, "instance-env-before.json"), "--root", run03])).status, 0);
  assert.equal((await prepare(["evidence-snapshot", "--out", path.join(attempt2, "instance-env-before.json"), "--root", run04])).status, 0);
  // A program of run-04 installs a package into run-04's own environment.
  await fs.mkdir(path.join(run04, "Lib", "site-packages", "installedpkg"));
  await fs.writeFile(path.join(run04, "Lib", "site-packages", "installedpkg", "__init__.py"), "# synthetic\n");

  // Section 14's step 14 as written, for run-04: attempt 1's list. It lists run-03's .venv only, passes, and says nothing of run-04's.
  const literal = await prepare(["evidence-compare", "--snapshot", path.join(attempt1, "instance-env-before.json"), "--out", path.join(attempt1, "instance-env-after.json")]);
  assert.equal(literal.status, 0, literal.stderr);
  const silent = JSON.parse(literal.stdout);
  assert.deepEqual([silent.passed, silent.rootsChecked, silent.roots.map((item: any) => item.root)], [true, false, [run03]]);
  // With --root naming the tree meant: refused before anything is listed or written.
  const refusedOut = path.join(attempt2, "wrong-list-after.json");
  const refused = await prepare(["evidence-compare", "--snapshot", path.join(attempt1, "instance-env-before.json"), "--out", refusedOut, "--root", run04]);
  assert.equal(refused.status, 1, refused.stdout);
  const stopped = JSON.parse(refused.stderr);
  assert.equal(stopped.code, "SNAPSHOT_ROOTS_DIFFER", refused.stderr);
  assert.ok(stopped.error.includes(`not in the snapshot: ${run04}`) && stopped.error.includes(`only in the snapshot: ${run03}`), stopped.error);
  assert.equal(await fs.stat(refusedOut).then(() => true, () => false), false, "nothing written");
  // The right list with its root: the package is reported.
  const right = await prepare(["evidence-compare", "--snapshot", path.join(attempt2, "instance-env-before.json"), "--out", path.join(attempt2, "instance-env-after.json"), "--root", run04]);
  assert.equal(right.status, 1, "a change is reported (for the instance's own environment it is report content, section 15)");
  const reported = JSON.parse(right.stdout);
  assert.deepEqual([reported.passed, reported.rootsChecked, reported.roots.map((item: any) => [item.root, item.added])],
    [false, true, [[run04, ["Lib/site-packages/installedpkg", "Lib/site-packages/installedpkg/__init__.py"]]]]);

  // Several roots: the same set in any order is accepted; one missing, one more, or one given twice is refused.
  const e = await trees(t);
  const two = path.join(e.records, "two.json");
  assert.equal((await prepare(["evidence-snapshot", "--out", two, "--root", e.first, "--root", e.second])).status, 0);
  const reordered = await evidence.evidenceCompare({ snapshot: two, roots: [e.second, e.first] });
  assert.deepEqual([reordered.passed, reordered.rootsChecked], [true, true]);
  for (const roots of [[e.first], [e.first, e.second, e.outside], [e.first, e.first], [e.first, e.second, e.second]])
    await assert.rejects(evidence.evidenceCompare({ snapshot: two, roots }), { code: "SNAPSHOT_ROOTS_DIFFER" }, JSON.stringify(roots));
  assert.equal((await evidence.evidenceCompare({ snapshot: two })).rootsChecked, false, "without --root nothing changes");
});

const PROCEDURE = path.join(REPOSITORY, "docs", "lightweight", "blind-procedure.md");
/** Section 15 of blind-procedure.md, its part after "run-04 的部署", and the commands in that part's code blocks (quoted values unquoted). */
async function section15() {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf("\n## 15 ");
  assert.ok(start > 0, "section 15 exists");
  const next = text.indexOf("\n## ", start + 1);
  const section = text.slice(start, next < 0 ? undefined : next);
  const run04 = section.slice(section.indexOf("**run-04 的部署"));
  const commands: string[][] = [];
  let inBlock = false;
  for (const line of run04.split("\n")) {
    if (line.trim().startsWith("```")) { inBlock = !inBlock; continue; }
    if (!inBlock || !/^(node|npx) /.test(line.trim())) continue;
    commands.push([...line.trim().matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]));
  }
  return { text, section, run04, commands };
}
const optionValues = (words: string[], name: string) => words.flatMap((word, index) => (word === `--${name}` ? [words[index + 1]] : []));

test("M11b review fix 2 procedure: section 15 writes run-04's commands out — each evidence list is made and compared under M11b\\attempt2\\evidence\\ with the roots it was made of, audit-final and every --run/--target name run-04, and the report credits stages 9–16 to run-04 (v13); before the fix step 5 said to follow section 14's steps 10–15, whose commands are attempt 1's", async () => {
  const { text, section, run04, commands } = await section15();
  const A2 = "E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M11b\\attempt2\\evidence\\";
  const LV = "E:\\示例\\autophysicistv4\\output\\lightweight-validation\\";
  const expectedRoots: Record<string, string[]> = {
    frozen: [`${LV}run-02`, `${LV}run-02-blind`],
    env: ["E:\\qa\\10000032", "E:\\示例\\autophysicistv4\\.venv"],
    "instance-env": [`${LV}run-04\\.venv`],
    attempt1: [`${LV}run-03`, `${LV}run-03-blind`, "E:\\qa\\1000002c"],
  };
  const snapshots = commands.filter(words => words.includes("evidence-snapshot"));
  const compares = commands.filter(words => words.includes("evidence-compare"));
  const problems: string[] = [];
  for (const [name, roots] of Object.entries(expectedRoots)) {
    const before = `${A2}${name}-before.json`, after = `${A2}${name}-after.json`;
    const made = snapshots.filter(words => optionValues(words, "out")[0] === before);
    if (made.length !== 1) problems.push(`${name}: ${made.length} evidence-snapshot commands write ${before}`);
    else if (JSON.stringify(optionValues(made[0], "root")) !== JSON.stringify(roots)) problems.push(`${name}: the list is made of ${JSON.stringify(optionValues(made[0], "root"))}`);
    const compared = compares.filter(words => optionValues(words, "snapshot")[0] === before);
    if (compared.length !== 1) problems.push(`${name}: ${compared.length} evidence-compare commands read ${before}`);
    else {
      if (optionValues(compared[0], "out")[0] !== after) problems.push(`${name}: the comparison is written to ${optionValues(compared[0], "out")[0]}`);
      if (JSON.stringify([...optionValues(compared[0], "root")].sort()) !== JSON.stringify([...roots].sort())) problems.push(`${name}: the comparison's --root is ${JSON.stringify(optionValues(compared[0], "root"))}`);
    }
  }
  // No list or record of attempt 1 (M11b\evidence\) is written or read by run-04's commands.
  for (const words of [...snapshots, ...compares]) for (const value of [...optionValues(words, "out"), ...optionValues(words, "snapshot")])
    if (!value.startsWith(A2)) problems.push(`${words[2]} names ${value}, not a file under ${A2}`);
  if (!commands.some(words => words.includes("verify-archive"))) problems.push("no verify-archive");
  // Every run and target of run-04's commands is run-04's (or its self-test's); run-03 appears only as a root of attempt 1's list.
  for (const words of commands) for (const value of [...optionValues(words, "run"), ...optionValues(words, "target")])
    if (!/\\run-04(-blind)?$|\\attempt2\\selftest-tool\\run$/.test(value)) problems.push(`${words.slice(1, 3).join(" ")} --run/--target ${value}`);
  for (const [command, option] of [["audit-final", "run"], ["verify-first-call", "target"], ["verify-author-selftest", "run"]] as const)
    if (!commands.some(words => words.includes(command) && optionValues(words, option).some(value => /\\run-04(-blind)?$/.test(value)))) problems.push(`no ${command} of run-04`);
  if (/<run-03[^>]*>/.test(run04)) problems.push("a <run-03…> placeholder in run-04's steps");
  if (!run04.includes("第 9–16 段由 run-04（v13")) problems.push("the report does not credit stages 9–16 to run-04 (v13)");
  if (/^5\. 第 14 节第 10–15 步照做/m.test(run04)) problems.push("step 5 still says to follow section 14's steps 10–15 as they are");
  assert.deepEqual(problems, []);
  // Section 14's own commands stay attempt 1's record (run-03, M11b\evidence\) and point to section 15 for run-04's.
  const s14 = text.slice(text.indexOf("\n## 14 "), text.indexOf("\n## 15 "));
  assert.ok(s14.includes("M11b\\evidence\\frozen-after.json") && s14.includes("run-04 的命令在第 15 节写全"), "section 14 is attempt 1's and points to section 15");
  assert.ok(section.includes("SNAPSHOT_ROOTS_DIFFER"), "section 15 names the refusal of a list of other roots");
});
