// Satisfiability of the file rules (implementation plan M7 acceptance "可满足性"; charter 7.2: a retained
// check must be satisfiable with the actual materials): every path that list_files lists, that
// run/files.jsonl registers, or that a request names in its inventory or its list of materials not
// provided complete, passes the path checks of a tool request and is read by read_file (a binary file as
// hex). What the checks refuse (outside the task, the service records, engine lock and temporary files; M13a: final/ and the
// manuscript PDF attempts) is exactly what no listing, registry or request ever names. Offline: deny-network shim, injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { checkToolEntries, checkToolPath } from "../../src/lightweight/toolRequests.js";
import { readFileRegistry, registrationLine, uploadFileName } from "../../src/lightweight/userFiles.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { atomFeed, FIXTURE, sourceArchive, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

test("every path listed by list_files, registered in run/files.jsonl or named by a request passes the path checks and is read by read_file; the refused paths are never named", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  // User uploads (text and binary; M7 review: one whose name begins with .engine-lock, which is a task file
  // below the task root, one named like a temporary file of the store, which is kept under another name, and
  // names with spaces, parentheses and letters outside ASCII), stored under the names the service gives them,
  // and the service records that must stay out of every listing.
  const uploads = [["notes.txt", Buffer.from(`${FIXTURE}\nnotes\n`)], ["scan.bin", Buffer.from([0, 1, 2, 255])],
    [".engine-lock-notes.txt", Buffer.from("notes of the user\n")], [".notes.00000000-0000-4000-8000-000000000000.tmp", Buffer.from("a user file\n")],
    ["data notes (v2).txt", Buffer.from("x y\n1 2\n")], ["Überblick – 摘要 (draft).md", Buffer.from("# Überblick\n")]] as const;
  const uploaded: string[] = [];
  for (const [index, [name, bytes]] of uploads.entries()) {
    const fileId = `file-00000000-0000-4000-8000-00000000000${index + 1}`;
    const stored = `uploads/${fileId}/${uploadFileName(name)}`;
    uploaded.push(stored);
    await store.writeText(stored, bytes);
    await store.appendLine("run/files.jsonl", JSON.stringify(registrationLine({ fileId, path: stored, originalName: name, mediaType: "application/octet-stream", bytes, at: "2026-09-26T00:00:00.000Z" })));
  }
  assert.deepEqual(uploaded.slice(2).map(file => file.split("/").at(-1)), [".engine-lock-notes.txt", "_.notes.00000000-0000-4000-8000-000000000000.tmp", "data notes (v2).txt", "Überblick – 摘要 (draft).md"]);
  await store.writeText("service/authors/authors-0001.json", "{\"email\":\"author@example.invalid\"}");
  // M13a (rulings on N21 and D26): the local part of the Final Report and a manuscript PDF attempt stay out of every listing as well;
  // a reading version beside the attempts is a task file.
  for (const file of ["final/local-conclusion-1.md", "final/local-conclusions.jsonl", "presentations/23-manuscript_review/manuscript/status.json",
    "presentations/23-manuscript_review/manuscript/attempt-x/compile.log", "presentations/23-manuscript_review/attempt-r/reading.tex"]) await store.writeText(file, "local\n");
  // A stage with a tool round of the real source tools, then a delivery with a file block.
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { body: atomFeed([{ id: "2401.00001", title: "Synthetic", summary: "abstract" }]) } : { body: sourceArchive() }));
  const provider = new ScriptedProvider(request => ({ finishReason: "stop", text: request.requestText.includes("## Tool rounds of this stage")
    ? structuredAnswer({ body: `${FIXTURE}\nBody.\n`, note: "Note.\n", files: [{ name: "table.csv", content: "a,b\n1,2\n" }] })
    : toolBlock([{ tool: "acquire", url: "2512.01836" }, { tool: "search", query: "all:synthetic" }, { tool: "write_file", path: "working/w.txt", content: "x\n" },
      { tool: "write_file", path: "working/w.txt", content: "y\n" }, { tool: "read_file", path: "working/w.txt" }, { tool: "write_file", path: "working/run notes (v1) – Ω.txt", content: "z\n" }]) }));
  const engine = await LightweightEngine.open(root, { provider, tools: f.tools });
  assert.deepEqual((await engine.advance()).view.position?.delivered, ["reference_intake"]);
  await engine.advance(); // the request of stage 02 is prepared (and answered) as well
  const readable = async (relative: string) => {
    const checked = checkToolEntries([{ tool: "read_file", path: relative }], ["read_file"])[0];
    assert.ok(checked.executable, `${relative}: the path checks accept it (${JSON.stringify(checked.problems)})`);
    const result = await f.run(root, "read_file", { path: checked.params.path });
    assert.equal(result.outcome, "completed", `${relative}: ${result.summary}`);
  };
  // 1. Everything list_files lists, walking from the task directory.
  const listed: string[] = [];
  const walk = async (directory: string) => {
    const result = await f.run(root, "list_files", directory ? { path: directory } : {});
    assert.equal(result.outcome, "completed", `${directory}: ${result.summary}`);
    for (const line of result.output!.split("\n").filter(item => item.startsWith("- "))) {
      // The path ends where the listing's own note begins (a name may itself hold spaces and parentheses).
      const entry = /^- (.+?)(\/)? \((?:directory|file(?:, [\d,]+ bytes)?(?:; .*)?|not a regular file; not read by the tools)\)$/.exec(line);
      assert.ok(entry, `a listing line names its path: ${line}`);
      if (entry[2]) await walk(entry[1]); else listed.push(entry[1]);
    }
  };
  await walk("");
  assert.ok(listed.length > 30, `${listed.length} files listed`);
  assert.ok(!listed.some(file => /^service\/|^\.engine-lock|(?:^|\/)\.[^/]+\.[0-9a-f-]{36}\.tmp$/i.test(file)), "no service record, lock or temporary file is listed");
  assert.ok(!listed.some(file => /^final\/|^presentations\/[^/]+\/manuscript\//i.test(file)), "nothing of final/ or of a manuscript PDF attempt is listed");
  assert.ok(listed.includes("presentations/23-manuscript_review/attempt-r/reading.tex"), "a reading version is listed");
  for (const file of uploaded) assert.ok(listed.includes(file), `${file} is listed`);
  for (const file of listed) await readable(file);
  // 2. Everything the registry names.
  const registered = (await readFileRegistry(store)).map(file => file.path);
  assert.ok(registered.length >= 6);
  for (const file of registered) await readable(file);
  // 3. Everything a request names: its inventory and its list of materials not provided complete.
  for (const callId of (await fs.readdir(path.join(root, "calls"))).filter(name => name.startsWith("call-"))) {
    const inventory = JSON.parse(await fs.readFile(path.join(root, callPaths(callId).inputs), "utf8")) as InputInventory;
    for (const entry of inventory.entries) await readable(entry.path);
    for (const file of uploaded) assert.ok(inventory.entries.some(entry => entry.path === file), `${callId}: the request names ${file} among the task's files`);
    const request = await fs.readFile(path.join(root, callPaths(callId).request), "utf8");
    const listing = request.split("## Materials not provided complete in this request")[1] ?? "";
    // Each line begins with a path of the task (the longest that fits: a name may hold spaces and parentheses).
    const known = [...new Set([...inventory.entries.map(entry => entry.path), ...registered, ...listed])].sort((a, b) => b.length - a.length);
    for (const line of listing.split("\n").filter(item => item.startsWith("- "))) {
      const named = known.find(file => line.startsWith(`- ${file} `));
      assert.ok(named, `the line names a path of the task: ${line}`);
      await readable(named);
    }
  }
  // 4. The refused paths: never named above, and refused by the checks with the accepted form.
  for (const refused of ["service/authors/authors-0001.json", "Service/authors", "../other-task/task.json", "C:/Windows/win.ini", "/etc/passwd", ".engine-lock", ".ENGINE-LOCK-recover-x", ".engine-lock/x.txt",
    "run/.x.00000000-0000-4000-8000-000000000000.tmp", "uploads/f/.notes.00000000-0000-4000-8000-000000000000.TMP", "final/local-conclusion-1.md", "Final",
    "presentations/23-manuscript_review/manuscript/attempt-x/compile.log", "presentations/23-manuscript_review/MANUSCRIPT"]) {
    const checked = checkToolPath(refused, "file");
    assert.equal(checked.ok, false, refused);
    assert.ok(!checked.ok && checked.acceptable.length > 0);
  }
  assert.equal(checkToolPath("uploads/f/.engine-lock-notes.txt", "file").ok, true, "a name beginning with .engine-lock below the task root is a task file");
  assert.equal(checkToolPath("working/elsewhere.txt", "working").ok, true);
  assert.equal(checkToolPath("sources/x.txt", "working").ok, false, "write_file writes beneath working/ only");
});
