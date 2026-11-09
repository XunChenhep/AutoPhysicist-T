// Request materials (implementation plan M4 item 3; charter 5): the three levels, the material specs of
// the flow definition (and their fallback), and excerpts chosen by file type, never by a byte count.
// Engineering fixtures only: synthetic text, no scientific content, no model call.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { commonWiringProblems } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import { BEFORE_COPIES, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import {
  binaryExcerpt, decideItem, DEFAULT_LEVEL2, EXCERPT, fileTypeByName, fileTypeOf, lineExcerpt, materialDefinitionProblems, parseStageMaterials, programOutputLabel, programReceiptLabel,
  programRunText, programScriptCopyLabel, programScriptLabel, programUnregisteredLabel, renderItem, revisionSegments, stageMaterialSpec, stageProgramRuns, type DecisionInput, type MaterialItem,
} from "../../src/lightweight/materials.js";
import { registerFiles } from "../../src/lightweight/provenance.js";
import { lookupFailureText, NOT_ON_DISK_NOW } from "../../src/lightweight/request.js";
import { readRevisionIndex } from "../../src/lightweight/revisionRecord.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { FakePrograms, type FakeScript } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, isPause, markRegistrationUnused, newTask, readDelivery, readJson, readText } from "./helpers/taskFixture.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
/** The source tools of a CompositeTools as mount.ts joins them (no network here: every fetch fails). */
const refusingFetch = (async () => { throw new Error("materials fixture: no network"); }) as typeof fetch;
const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const FIXTURE = "SYNTHETIC MATERIALS FIXTURE - NOT RESEARCH";
// Historical program-part tests still exercise the strict shared spec explicitly.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };

test("the flow definition's materials and commonBlocks have no problems, in the generated module and in the definition source (so a spec is checked before it is compiled)", async () => {
  assert.deepEqual(materialDefinitionProblems(), [], "generated module: materials");
  assert.deepEqual(commonWiringProblems(), [], "generated module: commonBlocks");
  const source = JSON.parse(await fs.readFile(path.join(REPOSITORY, "shared/lightweight-flow/definition.json"), "utf8")) as { materials?: unknown; commonBlocks?: { stages?: Record<string, string[]>; wrapUpRequests?: string[] } };
  assert.deepEqual(materialDefinitionProblems(source.materials), [], "definition.json: materials");
  const texts = new Set((await fs.readdir(path.join(REPOSITORY, "shared/lightweight-flow/common"))).filter(name => name.endsWith(".md") && name !== "README.md").map(name => name.slice(0, -3)));
  for (const [key, names] of [...Object.entries(source.commonBlocks?.stages ?? {}), ["wrapUpRequests", source.commonBlocks?.wrapUpRequests ?? []] as const]) {
    if (key !== "wrapUpRequests") assert.ok(STAGES.includes(key as StageId), `commonBlocks.stages.${key} is a navigator stage`);
    for (const name of names) assert.ok(texts.has(name), `commonBlocks ${key} names ${name}, which must be a file common/${name}.md`);
  }
});

test("material specs: the fallback is the previous stage's body and files as level two; parsing reports every problem at once and never guesses a value", () => {
  // The definition names every stage, so the fallback is exercised with materials that leave a stage out
  // (M4 review: the fallback path had no test that could fail).
  assert.equal(stageMaterialSpec("literature_survey", {}).origin, "definition");
  const withoutStage = { ...(LIGHTWEIGHT_FLOW as unknown as { materials: Record<string, unknown> }).materials };
  delete withoutStage.literature_survey;
  for (const materials of [withoutStage, {}]) {
    const fallback = stageMaterialSpec("literature_survey", {}, materials);
    assert.equal(fallback.origin, "default");
    assert.deepEqual(fallback.level2, DEFAULT_LEVEL2);
    assert.deepEqual(fallback.level3, []);
  }
  assert.equal(stageMaterialSpec("idea_generation", {}, withoutStage).origin, "definition", "the other stages keep their spec");
  assert.deepEqual(DEFAULT_LEVEL2, [{ origin: { kind: "previous" }, parts: ["body", "files"], provide: "full", shrinkTo: null }]);
  const override = stageMaterialSpec("evidence_synthesis", { evidence_synthesis: { level2: [{ stage: "previous" }, { stage: "derivation_review", parts: ["body"] }], level3: [{ stage: "source_formula_ledger", provide: { lines: [1, 40] } }] } });
  assert.equal(override.origin, "override");
  assert.deepEqual(override.level2.map(source => source.origin), [{ kind: "previous" }, { kind: "stage", stageId: "derivation_review" }]);
  assert.deepEqual(override.level3[0].provide, { lines: [1, 40] });
  const problems: string[] = [];
  parseStageMaterials("derivation_review", {
    level2: [{ stage: "final_report" }, { stage: "previous", provide: "path" }, { manuscript: "draft" }, { stage: "previous", parts: [] }],
    level3: [{ stage: "reference_intake", provide: { lines: [5, 2] } }, { stage: "reference_intake", provide: "path", shrinkTo: { lines: [1, 2] } }, { stage: "nowhere" }, { stage: "reference_intake", extra: 1 }],
    level4: [],
  }, problems);
  for (const expected of [/level2\[0\] names final_report, which is not an earlier stage/, /level2\[1\] is level two, which always goes complete/, /level2\[2\] manuscript must be "current"/,
    /level2\[3\] parts must be a non-empty list/, /level3\[0\] provide must be \{"lines": \[first, last\]\}/, /level3\[1\] shrinkTo applies only when provide is "full"/,
    /level3\[2\] needs "stage"/, /level3\[3\] has an unknown key "extra"/, /unknown key "level4"/]) assert.ok(problems.some(problem => expected.test(problem)), `${expected}: ${problems.join(" | ")}`);
  assert.throws(() => stageMaterialSpec("derivation_review", { derivation_review: { level2: [{ stage: "final_report" }] } }), /cannot be used/);
  assert.deepEqual(materialDefinitionProblems({ not_a_stage: {} }), ["materials has a key \"not_a_stage\" that is not a navigator stage id"]);
  // M10a part B (0.5.0; M9 P5, P2): the user's files only, the bibliography files only; any other selection is refused by name.
  const selections = parseStageMaterials("literature_survey", { level2: [{ sources: "user" }, { sources: "bibliography" }, { sources: "task" }] });
  assert.deepEqual(selections.level2.map(source => source.origin), [{ kind: "taskSources", selection: "user" }, { kind: "taskSources", selection: "bibliography" }, { kind: "taskSources" }]);
  const refused: string[] = [];
  parseStageMaterials("literature_survey", { level2: [{ sources: "everything" }] }, refused);
  assert.deepEqual(refused, ['materials.literature_survey.level2[0] sources must be one of "task", "user", "bibliography", "data"']);
  assert.deepEqual(stageMaterialSpec("reference_intake").level2.map(source => source.origin), [{ kind: "taskSources", selection: "user" }], "0.5.0: Reference Intake gives the user's files at level two");
  assert.deepEqual(stageMaterialSpec("literature_survey").level2.map(source => source.origin), [{ kind: "stage", stageId: "source_resolution_digest" }, { kind: "taskSources", selection: "bibliography" }]);
  // Flow 1.5.0 (M287 part B, F6): the level-three bodies named alone go as their leads (materialLead.test.ts); 0.5.0 gave the
  // Formula Ledger in full instead of lines 1-60, and a lead still has no fixed line range (it ends before the body's second heading).
  assert.deepEqual(stageMaterialSpec("literature_survey").level3.map(source => source.provide), ["lead", "lead"], "1.5.0: the Formula Ledger and the Reference Intake as their leads");
  // M11a review fix, batch 2: the part "programs" (the program runs of the source stage); Derivation Review names it at level two.
  assert.deepEqual(parseStageMaterials("derivation_review", { level2: [{ stage: "previous", parts: ["body", "files", "programs"] }] }).level2[0].parts, ["body", "files", "programs"]);
  const partProblems: string[] = [];
  parseStageMaterials("derivation_review", { level2: [{ stage: "previous", parts: ["program"] }, { sources: "data", parts: ["programs"] }] }, partProblems);
  assert.deepEqual(partProblems, ["materials.derivation_review.level2[0] parts must be a non-empty list of body, files, programs, outputs",
    "materials.derivation_review.level2[1] parts does not apply to task sources (the registered files are given)"]);
  assert.deepEqual(stageMaterialSpec("derivation_review").level2.map(source => [source.origin, source.parts]), [[{ kind: "previous" }, ["body", "files", "programs"]]],
    "0.6.0: Derivation Review gives the body, the files and the program runs of Derivation Execution");
  // M282: lightweight20 defaults carry four direct bodies; bulk runs and derivations remain locatable by path.
  // The shared strict program-parts mechanism is exercised below through an explicit override.
  assert.deepEqual(stageMaterialSpec("computation_review").level2.map(source => [source.origin, source.parts]),
    [[{ kind: "previous" }, ["body"]], [{ kind: "stage", stageId: "programming_plan" }, ["body"]], [{ kind: "stage", stageId: "data_contract" }, ["body"]],
      [{ kind: "stage", stageId: "research_target_contract" }, ["body"]]],
    "M282: Computation Review defaults to delivery, plan and contract bodies");
  assert.deepEqual(stageMaterialSpec("computation_review").level3.map(source => [source.origin, source.parts, source.provide]),
    [[{ kind: "previous" }, ["files", "programs"], "path"], [{ kind: "stage", stageId: "program_data_preparation" }, ["body", "files", "programs"], "path"],
      ...["calculation_need_check", "derivation_review", "derivation_execution", "data_intake_validation"].map(stageId => [{ kind: "stage", stageId }, ["body"], "path"])],
    "M282: source runs and supporting derivations are path-only by default, not silently omitted");
  assert.deepEqual(stageMaterialSpec("computation_review", STRICT_REVIEW_MATERIALS).level2.map(source => [source.origin, source.parts]),
    [[{ kind: "previous" }, ["body", "files", "programs"]], [{ kind: "stage", stageId: "program_data_preparation" }, ["body", "files", "programs"]],
      ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stageId => [{ kind: "stage", stageId }, ["body"]])],
    "The original strict spec remains available through the existing material override seam");
  assert.deepEqual(stageMaterialSpec("evidence_synthesis").level2.map(source => [source.origin, source.parts]),
    [[{ kind: "stage", stageId: "computation_review" }, ["body", "files"]], [{ kind: "stage", stageId: "derivation_review" }, ["body"]], [{ kind: "stage", stageId: "novelty_context_check" }, ["body"]], [{ kind: "stage", stageId: "research_target_contract" }, ["body"]]],
    "1.4.8: Evidence Synthesis retains both reviews and the contract body, with the original contribution comparison as a direct working object");
  // M13a part F (definition 0.8.0, which flowDefinition.test.ts and promptBearingManuscript.test.ts pin; decision D28): the manuscript
  // stages' level two is as in 0.7.0: Manuscript Draft the Evidence Synthesis delivery; the three later stages the current manuscript,
  // the previous stage and the Evidence Synthesis body. The version is no longer pinned here (content only, as M12a part D's W2).
  assert.deepEqual(stageMaterialSpec("manuscript_draft").level2.map(source => [source.origin, source.parts]), [[{ kind: "stage", stageId: "evidence_synthesis" }, ["body", "files"]], [{ kind: "stage", stageId: "research_target_contract" }, ["body"]]]);
  for (const [stageId, previous] of [["manuscript_review", "manuscript_draft"], ["journal_fit_review", "manuscript_review"], ["final_report", "journal_fit_review"]] as const)
    assert.deepEqual(stageMaterialSpec(stageId).level2.map(source => source.origin), [{ kind: "manuscript" }, { kind: "stage", stageId: previous }, { kind: "stage", stageId: "evidence_synthesis" }, { kind: "stage", stageId: "research_target_contract" }], stageId);
  assert.deepEqual(DEFAULT_LEVEL2[0].parts, ["body", "files"], "a source without parts gives no program runs");
});

test("program runs of the part \"programs\" (M11a review fix, batch 2): only the model's runs of that stage's delivered calls that started a process, in registration order; the script's label says whether the file still has the bytes the runs started from", () => {
  const run = (execId: string, fields: Partial<ProgramRunRecord> = {}): ProgramRunRecord => ({
    schemaVersion: 1, execId, requestedBy: "model", operation: { opId: execId, callId: execId.replace(/-op-\d+$/, ""), stageId: "derivation_execution" }, entrypoint: "working/a.py", args: [],
    status: "completed", registeredAt: "2026-09-29T10:00:00.000Z", launchedAt: "2026-09-29T10:00:00.100Z", endedAt: "2026-09-29T10:00:01.600Z", exitCode: 0, exitSignal: null,
    stdout: { path: `run/executions/${execId}/stdout.txt`, bytes: 3 }, stderr: { path: `run/executions/${execId}/stderr.txt`, bytes: 0 }, entrypointSha256: "a".repeat(64), ...fields });
  const records = [
    run("call-b-op-02", { registeredAt: "2026-09-29T10:00:02.000Z" }),
    run("call-b-op-01", { registeredAt: "2026-09-29T10:00:01.000Z" }),
    run("call-b-op-03", { launchedAt: null, status: "not_started" }),
    run("call-old-op-01"),
    run("call-b-op-04", { operation: { opId: "call-b-op-04", callId: "call-b", stageId: "derivation_plan" } }),
    run("user-op-1", { requestedBy: "user", operation: { opId: "user-op-1" } }),
  ];
  assert.deepEqual(stageProgramRuns(records, "derivation_execution", ["call-a", "call-b"]).map(item => item.execId), ["call-b-op-01", "call-b-op-02"],
    "a run that never started, a call of another pass, another stage and a user's run are left out; registration order");
  assert.deepEqual(stageProgramRuns(records, "derivation_execution", []), []);
  assert.equal(programRunText(run("call-b-op-01", { args: ["x"] })), 'program run call-b-op-01 (working/a.py ["x"]; completed, exit code 0, 1.5 s; record run/executions/call-b-op-01/record.json)');
  assert.equal(programRunText(run("call-b-op-01", { exitCode: null, exitSignal: "SIGTERM", endedAt: null, status: "interrupted" })),
    "program run call-b-op-01 (working/a.py; interrupted, ended by signal SIGTERM, no end time; record run/executions/call-b-op-01/record.json)");
  const a = run("r1"), b = run("r2", { entrypointSha256: "b".repeat(64) }), old = run("r3", { entrypointSha256: undefined });
  assert.equal(programScriptLabel("T", [a], "a".repeat(64)), "T, program script run as r1 (the bytes this run started from)");
  assert.equal(programScriptLabel("T", [a, run("r4")], "a".repeat(64)), "T, program script run as r1, r4 (the bytes these runs started from)");
  // M12a part A (decision D7): a run recorded before copies were kept no longer "started from other bytes, which are not kept" (write_file
  // keeps the versions it replaced); a run that kept a copy of its script is given that copy (programScriptCopyLabel).
  const before = "recorded before copies were kept; write_file keeps the versions it replaced under history/working/";
  assert.equal(programScriptLabel("T", [a, b], "a".repeat(64)), `T, program script run as r1, r2 (the file as it is now; r1 started from these bytes; r2 started from other bytes (sha256 ${"b".repeat(16)}), ${before})`);
  assert.equal(programScriptLabel("T", [a, old], "a".repeat(64)), "T, program script run as r1, r3 (the file as it is now; r1 started from these bytes; the record of r3 does not say which bytes it started from)");
  assert.equal(programScriptLabel("T", [a, b], null), `T, program script run as r1, r2 (r1, r2 started from bytes with sha256 ${"a".repeat(16)}, ${"b".repeat(16)}, ${before})`);
  assert.equal(programScriptLabel("T", [old, run("r5", { entrypointSha256: undefined })], null), "T, program script run as r3, r5 (the records of r3, r5 do not say which bytes they started from)");
  const copied = run("r6", { entrypointSha256: "b".repeat(64), entrypointCopy: { path: "run/executions/r6/source/working/a.py", sha256: "b".repeat(64) } });
  assert.equal(programScriptLabel("T", [a, copied], "a".repeat(64)), `T, program script run as r1, r6 (the file as it is now; r1 started from these bytes; r6 started from other bytes (sha256 ${"b".repeat(16)}), given as the copy kept when it started)`);
  assert.equal(programScriptCopyLabel("T", [copied], "a".repeat(64)), `T, copy of the program script working/a.py kept when r6 started (the bytes this run started from, sha256 ${"b".repeat(16)}; working/a.py has other bytes now)`);
  assert.equal(programScriptCopyLabel("T", [copied, run("r7", { entrypointSha256: "b".repeat(64) })], null), `T, copy of the program script working/a.py kept when r6, r7 started (the bytes these runs started from, sha256 ${"b".repeat(16)}; working/a.py is not on disk now)`);
  // Part A review (finding 1): a script that could not be read is not said to be off the disk.
  assert.equal(programScriptCopyLabel("T", [copied], null, true), `T, copy of the program script working/a.py kept when r6 started (the bytes this run started from, sha256 ${"b".repeat(16)}; working/a.py could not be read now)`);
  assert.doesNotMatch([programScriptLabel("T", [a, b], null), programScriptLabel("T", [a, copied], null)].join(" "), /which are not kept/);
  // The other labels of the part (M12a part A, decisions D3, D4): each names its run. Part A review (finding 1): a copy's label says
  // only what is known of the file now; "does not hold them now" only when its bytes were read and differ.
  assert.equal(programOutputLabel("T", a, "working/x.txt", false), "T, file written by program run r1 (the bytes the run left in it)");
  assert.equal(programOutputLabel("T", a, "working/x.txt", false, ["unused"]), "T, file written by program run r1 (the bytes the run left in it; its registration by this run is no longer in use)");
  const copyOf = (states: Parameters<typeof programOutputLabel>[4]) => programOutputLabel("T", a, "working/x.txt", true, states);
  assert.equal(copyOf(["changed"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; working/x.txt does not hold them now)");
  assert.equal(copyOf(["absent"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; working/x.txt does not exist now)");
  assert.equal(copyOf(["unreadable"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; working/x.txt could not be read now)");
  assert.equal(copyOf(["unused"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; its registration by this run is no longer in use)");
  assert.equal(copyOf(["unused", "changed"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; its registration by this run is no longer in use; working/x.txt does not hold them now)");
  assert.equal(copyOf(["registry_unknown"]), "T, copy of working/x.txt kept by program run r1 (the bytes the run left in it; the file registry could not be read now, so whether its registration by this run is in use is not known)");
  assert.equal(programReceiptLabel("T", a, true, []), `T, receipt of ${programRunText(a)}: what the run produced, written by the application when it ended`);
  assert.equal(programReceiptLabel("T", a, false, [{ path: "working/x.csv", states: ["changed"] }, { path: "working/y.csv", states: ["unused"] }]),
    `T, execution record of ${programRunText(a)} (recorded before receipts were written; its facts are in the headings above; its record names no copy of the bytes it left in working/x.csv (the file does not hold them now), `
    + "working/y.csv (its registration by this run is no longer in use); write_file keeps the versions it replaced under history/working/)");
  // M12a review (finding 15): a record listed by path is said to be one written before receipts only when it is one (no copy of its
  // script); a run given from the final record the executor holds says that neither its end nor its receipt is written yet; a record
  // of this build without an end says that its final record is not written yet.
  const notEnded = { status: "running", endedAt: null, exitCode: null } as const;
  const started = run("r8", { ...notEnded, entrypointCopy: { path: "run/executions/r8/source/working/a.py", sha256: "a".repeat(64) } });
  assert.equal(programReceiptLabel("T", started, false, []), `T, execution record of ${programRunText(started)} (its final record is not written yet, so what the run produced is not known from it here)`);
  assert.equal(programReceiptLabel("T", copied, false, [{ path: "working/x.csv", states: ["absent"] }], true), `T, execution record of ${programRunText(copied)} (the end of the run could not be written to this `
    + "record yet, nor its receipt; what is given of this run here is from its final record as the application holds it, which is written to this record, with the receipt, once the record can be written; "
    + "its record names no copy of the bytes it left in working/x.csv (the file does not exist now); write_file keeps the versions it replaced under history/working/)");
  const olderRunning = run("r9", notEnded);
  assert.equal(programReceiptLabel("T", olderRunning, false, []), `T, execution record of ${programRunText(olderRunning)} (recorded before receipts were written; its facts are in the headings above)`);
  assert.equal(programUnregisteredLabel("T", a, { note: "a hard link" }), "T, file program run r1 created or changed, not registered as its output: a hard link");
});

test("M12a part A (decision D3): a text file a program wrote (role program_file) goes as head and tail like a log, complete when they cover it; the same text as another role goes complete; data and binary files are as before", () => {
  const long = Buffer.from(`${Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join("\n")}\n`);
  const item = (role: MaterialItem["role"], bytes: Buffer, relative = "working/result.txt"): MaterialItem => ({ key: relative, level: 2, role, label: "L", provide: "full", shrinkTo: null, listed: false,
    file: { path: relative, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(relative, bytes) } });
  const decision: DecisionInput = { shape: "full", readTool: false, extra: new Set(), revisionCount: 0 };
  const program = renderItem(item("program_file", long), decideItem(item("program_file", long), decision), null);
  assert.equal(program.delivery, "partial");
  assert.ok(program.text.includes("----- begin lines 1-40 of working/result.txt") && program.text.includes("----- begin lines 161-200 of working/result.txt") && !program.text.includes("line 100\n"));
  assert.match(program.listing ?? "", /because a text file a program wrote goes as head and tail/);
  const short = Buffer.from("one\ntwo\n");
  assert.equal(renderItem(item("program_file", short), "full", null).delivery, "provided", "complete when the head and tail cover it");
  assert.equal(renderItem(item("model_file", long), "full", null).delivery, "provided", "text of another role goes complete, whatever its length");
  assert.equal(renderItem(item("program_source", long, "working/main.py"), "full", null).delivery, "provided", "a script goes complete");
  assert.equal(renderItem(item("program_receipt", long, "run/executions/x/receipt.md"), "full", null).delivery, "provided", "a receipt goes complete");
});

test("file types come from the name and the bytes; excerpts depend on the type only: data and logs as labelled head and tail, binary as labelled hex, text never cut", () => {
  assert.equal(fileTypeByName("stages/04-x/files/table.csv"), "data");
  assert.equal(fileTypeByName("working/run.log"), "log");
  assert.equal(fileTypeByName("working/python-stdout.txt"), "log");
  assert.equal(fileTypeByName("figures/plot.png"), "binary");
  assert.equal(fileTypeByName("notes/derivation.tex"), "text");
  // M9 (F2): a NUL or a byte that is not UTF-8 makes a file binary whatever its name only above one in ten characters (tools.sourcesM9.test.ts).
  assert.equal(fileTypeOf("notes/odd.txt", Buffer.from([0x61, 0x00, 0x62])), "binary", "a NUL among three characters makes a file binary whatever its name");
  assert.equal(fileTypeOf("notes/latin1.txt", Buffer.from([0x61, 0xe9, 0x62])), "binary", "a byte that is not UTF-8 among three characters makes a file binary");
  const small = Buffer.from(Array.from({ length: 10 }, (_, index) => `${index},${index * index}`).join("\n"));
  assert.deepEqual(lineExcerpt("small.csv", small).complete, true, "a short data file is shown whole: its head and tail cover it");
  const lines = Array.from({ length: 5_000 }, (_, index) => `${index + 1},${(index + 1) * 2}`);
  const big = Buffer.from(`${lines.join("\n")}\n`);
  const excerpt = lineExcerpt("big.csv", big);
  assert.equal(excerpt.complete, false);
  assert.equal(excerpt.ranges.length, 2);
  assert.ok(excerpt.text.includes(`----- begin lines 1-${EXCERPT.headLines} of big.csv`) && excerpt.text.includes(`----- begin lines ${5_000 - EXCERPT.tailLines + 1}-5000 of big.csv`));
  assert.ok(excerpt.text.includes("\n40,80\n") && excerpt.text.includes("\n4961,9922\n") && !excerpt.text.includes("\n41,82\n"));
  for (const range of excerpt.ranges) assert.ok(excerpt.text.includes(big.subarray(range.start, range.end).toString("utf8")), "every range is shown byte for byte");
  const long = Buffer.from(`short\n${"x".repeat(EXCERPT.lineBytes * 3)}\nend\n`);
  const cut = lineExcerpt("run.log", long);
  assert.equal(cut.complete, false, "a line longer than the excerpt line length is cut, and that is not complete");
  assert.match(cut.text, /\[line 2 is cut here: \d+ more bytes of it are not shown\]/);
  const binary = Buffer.alloc(1_000, 7);
  const hex = binaryExcerpt("plot.png", binary);
  assert.deepEqual(hex.ranges, [{ start: 0, end: EXCERPT.binaryBytes }, { start: 1_000 - EXCERPT.binaryBytes, end: 1_000 }]);
  assert.match(hex.text, /bytes 0-64 of plot\.png \(hex\): 07 07/);
});

/** Delivers stages 1..n with a scripted author; stage k answers with body, research note, issues and the files given for it. */
async function deliverStages(t: TestContext, count: number, files: (stageId: StageId) => { name: string; content: string }[], options: EngineOptions = {}) {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request: ProviderRequest) => ({
    text: structuredAnswer({ body: `${FIXTURE}\n\n# Body of ${request.stageId}\n\nLine two of ${request.stageId}.\nLine three of ${request.stageId}.\n`,
      note: `${FIXTURE}\nResearch note after ${request.stageId}.\n`, issues: [`Issue of ${request.stageId}.\n`], files: files(request.stageId) }),
    finishReason: "stop",
  }));
  const engine = await LightweightEngine.open(root, { provider, ...options });
  for (let index = 0; index < count; index++) assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, index + 1));
  return { root, provider, engine };
}

test("level two as the fallback gives it: the previous stage's body and every file, text complete whatever its size, data and logs as head and tail, binary as hex; every other delivered file is listed by path (level three)", async t => {
  const bigText = `${"A long paragraph of a synthetic body. ".repeat(80_000)}\nlast line of the long text\n`; // about 3 MB: still complete (no byte threshold)
  const bigCsv = `${Array.from({ length: 3_000 }, (_, index) => `${index},${index % 7}`).join("\n")}\n`;
  // The spec of the fallback (DEFAULT_LEVEL2, nothing named at level three), independent of what the flow definition gives this stage.
  const fallback = { source_formula_ledger: { level2: [{ stage: "previous" }], level3: [] } };
  const { root, provider, engine } = await deliverStages(t, 2, stageId => (stageId === "source_resolution_digest" ? [
    { name: "long.md", content: bigText }, { name: "small.csv", content: "x,y\n1,2\n" }, { name: "big.csv", content: bigCsv }, { name: "solver.log", content: "step 1\nstep 2\n" },
  ] : [{ name: `${stageId}.tex`, content: `% ${FIXTURE}\n` }]), { materials: fallback });
  // A binary output among the previous stage's files (a constructed upstream state: registered in its delivery record).
  const previous = await readDelivery(root, "source_resolution_digest");
  const binaryPath = `${stageDirectory("source_resolution_digest")}/files/plot.png`;
  await fs.writeFile(path.join(root, binaryPath), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(500, 1)]));
  await fs.writeFile(path.join(root, stageDirectory("source_resolution_digest"), "delivery.json"), `${JSON.stringify({ ...previous, files: [...previous.files, binaryPath] }, null, 2)}\n`);
  assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, 3));
  const request = provider.requests[2].requestText;
  const inventory = await readJson<InputInventory>(root, callPaths(provider.requests[2].callId).inputs);
  const entry = (suffix: string) => inventory.entries.find(item => item.path.endsWith(suffix))!;
  assert.equal(entry("stages/02-source_resolution_digest/body.md").delivery, "provided");
  assert.equal(entry("stages/02-source_resolution_digest/body.md").role, "previous_stage_body");
  assert.deepEqual([entry("long.md").delivery, entry("long.md").level, entry("long.md").fileType], ["provided", 2, "text"], "about 3 MB of text goes complete");
  assert.ok(request.includes(bigText), "the long text is in the request whole");
  assert.deepEqual([entry("small.csv").delivery, entry("small.csv").fileType], ["provided", "data"], "a short data file is complete: its head and tail cover it");
  assert.deepEqual([entry("big.csv").delivery, entry("big.csv").fileType, entry("big.csv").ranges?.length], ["partial", "data", 2]);
  assert.ok(!request.includes("\n1500,") && request.includes("----- begin lines 1-40 of stages/02-source_resolution_digest/files/big.csv"));
  assert.deepEqual([entry("solver.log").delivery, entry("solver.log").fileType], ["provided", "log"]);
  assert.deepEqual([entry("plot.png").delivery, entry("plot.png").fileType], ["partial", "binary"]);
  assert.match(request, /bytes 0-64 of stages\/02-source_resolution_digest\/files\/plot\.png \(hex\): 89 50 4e 47/);
  assert.equal(entry("stages/01-reference_intake/body.md").level, 3);
  assert.deepEqual([entry("stages/01-reference_intake/body.md").delivery, entry("stages/01-reference_intake/body.md").sha256], ["path_only", null], "listed by path, never read");
  assert.equal(entry("reference_intake.tex").delivery, "path_only");
  assert.ok(!request.includes("Body of reference_intake"), "level three by path: the body itself is not sent");
  const listing = request.slice(request.indexOf("## Materials not provided complete in this request"));
  for (const listed of ["stages/01-reference_intake/body.md", "reference_intake.tex", "big.csv", "plot.png"]) assert.ok(listing.includes(listed), `${listed} is in the list with how to read it`);
  assert.ok(!listing.includes("long.md") && !listing.includes("small.csv"), "complete materials are not listed");
  assert.match(listing, /This request offers no tool that can read them/, "no tool executor here, so the list says the files cannot be read in this request");
  await assertRequestRecords(root, provider.requests);
});

test("level three from the spec: full text, a declared line range (labelled) or a path; the research note is sent once; the manuscript source names the current manuscript", async t => {
  const materials = {
    idea_generation: {
      level2: [{ stage: "previous", parts: ["body"] }],
      level3: [{ stage: "reference_intake", parts: ["body"] }, { stage: "source_resolution_digest", parts: ["body"], provide: { lines: [5, 6] } }, { stage: "source_formula_ledger", provide: "path" }],
    },
  };
  const { root, provider } = await deliverStages(t, 5, stageId => [{ name: `${stageId}.dat`, content: `${stageId} 1 2 3\n` }], { materials });
  const request = provider.requests[4].requestText;
  const inventory = await readJson<InputInventory>(root, callPaths(provider.requests[4].callId).inputs);
  const find = (relative: string) => inventory.entries.find(item => item.path === relative)!;
  assert.deepEqual([find("stages/04-literature_survey/body.md").level, find("stages/04-literature_survey/body.md").delivery], [2, "provided"]);
  assert.deepEqual([find("stages/04-literature_survey/files/literature_survey.dat").level, find("stages/04-literature_survey/files/literature_survey.dat").delivery], [3, "path_only"],
    "the spec gives level two the body only; the previous stage's file is listed");
  assert.deepEqual([find("stages/01-reference_intake/body.md").level, find("stages/01-reference_intake/body.md").delivery], [3, "provided"]);
  const ranged = find("stages/02-source_resolution_digest/body.md");
  assert.equal(ranged.delivery, "partial");
  assert.match(request, /----- begin lines 5-6 of stages\/02-source_resolution_digest\/body\.md \(bytes \d+-\d+\) -----\nLine two of source_resolution_digest\.\nLine three of source_resolution_digest\.\n----- end lines 5-6/);
  assert.equal(find("stages/03-source_formula_ledger/body.md").delivery, "path_only");
  assert.ok(!request.includes("Body of source_formula_ledger"));
  const note = await readText(root, (await readDelivery(root, "literature_survey")).researchNote.path);
  assert.equal(request.split(note).length, 2, "the research note in effect is in the request once");
  await assertRequestRecords(root, provider.requests);

  const manuscript = await newTask(t);
  const author = new ScriptedProvider((request: ProviderRequest) => ({ text: request.stageId === "manuscript_draft"
    ? structuredAnswer({ body: "Draft.\n", files: [{ name: "paper.tex", content: `% ${FIXTURE}\n\\documentclass{revtex4-2}\n`, manuscript: true }] }) : `${FIXTURE} ${request.stageId}\n`, finishReason: "stop" }));
  const engine = await LightweightEngine.open(manuscript.root, { provider: author, materials: { journal_fit_review: { level2: [{ manuscript: "current" }, { stage: "evidence_synthesis", parts: ["body"] }] } } });
  await engine.setStopBoundary("journal_fit_review");
  await engine.setAuto(true);
  await engine.runAuto();
  const fit = author.requests.find(item => item.stageId === "journal_fit_review")!;
  const fitInputs = await readJson<InputInventory>(manuscript.root, callPaths(fit.callId).inputs);
  assert.deepEqual(fitInputs.entries.filter(item => item.role === "manuscript_file").map(item => [item.path, item.level, item.delivery]),
    [[`${stageDirectory("manuscript_draft")}/files/paper.tex`, 2, "provided"]], "the current manuscript is the latest manuscript file registered");
  assert.ok(fit.requestText.includes("\\documentclass{revtex4-2}"));
  assert.ok(fitInputs.entries.some(item => item.path === `${stageDirectory("evidence_synthesis")}/body.md` && item.level === 2 && item.delivery === "provided"));
  await assertRequestRecords(manuscript.root, author.requests);
});

test("every delivered stage is accounted for: a delivery record that cannot be read is a storage pause before anything is sent, and after continue_with_limitation it is noted as missing while its body is listed at the usual path (M4 review: it used to drop out of the listing silently)", async t => {
  const { root, provider, engine } = await deliverStages(t, 4, () => []);
  // idea_generation names the second and third stages; the first is only in the listing of other delivered files.
  const recordPath = `${stageDirectory("reference_intake")}/delivery.json`;
  await fs.writeFile(path.join(root, recordPath), "{ not json");
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "storage_io"), JSON.stringify(paused.view.machine));
  assert.equal(provider.count, 4, "no request was sent with a delivered stage missing from it");
  const limited = await engine.executeExit("continue_with_limitation");
  assert.deepEqual(limited.view.position?.delivered, STAGES.slice(0, 5));
  const sent = provider.requests[4];
  const inventory = await readJson<InputInventory>(root, callPaths(sent.callId).inputs);
  const body = inventory.entries.find(item => item.path === `${stageDirectory("reference_intake")}/body.md`);
  assert.deepEqual([body?.level, body?.delivery], [3, "path_only"], "the body is listed at its usual path");
  assert.ok(sent.requestText.slice(sent.requestText.indexOf("## Materials not provided complete in this request")).includes(`${stageDirectory("reference_intake")}/body.md`));
  assert.ok((await readDelivery(root, "idea_generation")).localNotes.some(note => note.kind === "limitation" && note.text.includes(recordPath)), "the unreadable record is noted");
});

test("a level-three file named by path only that is not on disk is listed as not found (path_only), never as missing: missing appears only after continue_with_limitation (M4 review); neither it nor a registered file that is gone brings an absolute path of the machine into the request (M12a part A review, finding 2)", async t => {
  const materials = { idea_generation: { level3: [{ stage: "reference_intake", parts: ["body"], provide: "path" }] } };
  const { root, provider, engine } = await deliverStages(t, 4, () => [], { materials });
  const named = `${stageDirectory("reference_intake")}/body.md`;
  await fs.rm(path.join(root, named));
  // A registered task file that is gone (a program can remove files of working/): listed at level three like every registered file.
  const store = new FileRunStore(root);
  await store.writeText("working/table.csv", "a,b\n1,2\n");
  await registerFiles(store, [{ path: "working/table.csv", origin: "model_written", requestedBy: "model", bytes: Buffer.from("a,b\n1,2\n") }], "2026-10-02T09:00:00.000Z");
  await fs.rm(path.join(root, "working", "table.csv"));
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, STAGES.slice(0, 5), JSON.stringify(result.view.machine));
  const sent = provider.requests[4];
  const inventory = await readJson<InputInventory>(root, callPaths(sent.callId).inputs);
  assert.deepEqual(inventory.entries.filter(item => item.path === named).map(item => [item.level, item.delivery, item.bytes]), [[3, "path_only", null]]);
  assert.deepEqual(inventory.entries.filter(item => item.path === "working/table.csv").map(item => [item.level, item.delivery, item.bytes]), [[3, "path_only", null]]);
  assert.ok(inventory.entries.every(item => item.delivery !== "missing"), "nothing is missing without continue_with_limitation");
  for (const relative of [named, "working/table.csv"])
    assert.match(sent.requestText, new RegExp(`- ${relative.replace(/[./]/g, "\\$&")} \\([^\\n]*; not found on disk: the file does not exist now\\)\\n`), relative);
  // The listing gave the operating system's error text (ENOENT, lstat '<the absolute path>'); now no absolute path of the machine.
  for (const absolute of new Set([root, await fs.realpath(root), root.replaceAll("\\", "/")])) assert.ok(!sent.requestText.toLowerCase().includes(absolute.toLowerCase()), `no ${absolute} in the request`);
  assert.doesNotMatch(sent.requestText, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, "no drive-letter path in the request");
  // Any other failure of the lookup: its code, and its text with the absolute paths masked.
  const denied = new StorageIoError("read", "working/x.csv", Object.assign(new Error(`EACCES: permission denied, lstat '${path.join(root, "working", "x.csv")}' (beside ${path.join(path.parse(root).root, "elsewhere", "y.txt")})`), { code: "EACCES" }));
  assert.equal(lookupFailureText(denied, root), "the lookup failed (EACCES; Task file read failed for working/x.csv: EACCES: permission denied, lstat 'working/x.csv' (beside <a path outside the task>))");
  assert.equal(lookupFailureText(new StorageIoError("read", "working/d", new Error("Not a regular file.")), root), "the lookup failed (Task file read failed for working/d: Not a regular file)");
  assert.equal(lookupFailureText(new StorageIoError("read", "working/x.csv", Object.assign(new Error(`ENOENT: no such file or directory, lstat '${path.join(root, "working", "x.csv")}'`), { code: "ENOENT" })), root), NOT_ON_DISK_NOW);
  // Second review (finding 3): a quoted path with a blank in it (a user directory whose name holds one) is masked whole.
  const busy = new StorageIoError("read", "working/x", Object.assign(new Error("EBUSY: resource busy or locked, lstat 'C:\\Users\\John Smith\\other\\x'"), { code: "EBUSY" }));
  assert.equal(lookupFailureText(busy, "C:\\Users\\John Smith\\task"), "the lookup failed (EBUSY; Task file read failed for working/x: EBUSY: resource busy or locked, lstat '<a path outside the task>')");
  await assertRequestRecords(root, [sent]);
});

test("revision record segments tile the registered ranges in time order", async t => {
  const { root } = await deliverStages(t, 4, () => []);
  const index = await readRevisionIndex(new FileRunStore(root));
  const segments = revisionSegments(index);
  assert.deepEqual(segments.map(segment => segment.stageId), STAGES.slice(0, 4));
  for (let position = 1; position < segments.length; position++) assert.equal(segments[position].start, segments[position - 1].end, "contiguous");
  assert.equal(segments.at(-1)!.end, (await fs.readFile(path.join(root, "run/revision-record.md"))).length);
});

// M12a part A (implementation plan M12a scope 1: Computation Review's level two with the scripts, outputs and execution receipts of the
// runs; decisions D2, D3, D4, D5): the engine's support, first checked through the materialOverrides seam of the engine; since part D
// (definition 0.7.0) with the definition's own materials. The real program execution over fake processes (helpers/fakePrograms.ts).
test("M12a part A and part D (definition 0.7.0): Computation Review's level two with the part \"programs\" of Program Execution and Program Data Preparation gives each run's script (the copy it kept once the file changed or is gone), standard output and error, every file it registered (the copy it kept once the file holds other bytes, also after Computation Review's own rerun replaced it) and its receipt, each naming its run; a run never started and Computation Review's own run are not there", async t => {
  forgetProgramRuntime();
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  const working = (name: string) => path.join(root, "working", name);
  await fs.writeFile(working("prep.py"), "print('prep')\n");
  await fs.writeFile(working("main.py"), "print('main, first version')\n");
  await fs.writeFile(working("gone.py"), "print('gone')\n");
  const notes = `${Array.from({ length: 100 }, (_, index) => `note line ${index + 1}`).join("\n")}\n`;
  const programs = new FakePrograms();
  let mainRuns = 0;
  // Part A second review (finding 1): paths both stages' runs write. shared.csv: Program Execution's first run replaces the bytes
  // Program Data Preparation's run left; back.csv: its first run replaces them and its second writes them again; same.csv: its first
  // run writes the bytes Program Data Preparation's run left (kept as that run's registration, not registered again). Finding 5:
  // edited.csv changes outside the application before Computation Review, to another size.
  programs.script = (name): FakeScript => {
    if (name === "prep.py") return { stdout: "prepared\n", exit: 0, files: { "prep.csv": "k,v\n1,2\n", "prep-notes.txt": "prepared notes\n", "prep-draft.txt": "a draft marked unused later\n",
      "shared.csv": "k,v\nprep,1\n", "back.csv": "k,v\nback,1\n", "same.csv": "k,v\nsame,1\n", "edited.csv": "k,v\nedited,1\n" } };
    if (name === "main.py") {
      mainRuns++;
      return { stdout: `main run ${mainRuns}\n`, stderr: mainRuns === 1 ? "a warning\n" : "", exit: 0,
        files: { "result.csv": `run,${mainRuns}\n`, ...(mainRuns === 1 ? { "notes.txt": notes, "plot.png": `PNG${"\u0001".repeat(300)}`, "shared.csv": "k,v\nmain,2\n", "back.csv": "k,v\nback,2\n", "same.csv": "k,v\nsame,1\n" } : {}),
          ...(mainRuns === 2 ? { "back.csv": "k,v\nback,1\n" } : {}) } };
    }
    return { stdout: "gone\n", exit: 0 };
  };
  const rounds = (text: string) => (text.match(/^### Tool round \d+/gm) ?? []).length;
  let marked = false;
  // Second review (finding 5): the reads of task files from the change of edited.csv on (store.readBytes, any store of the task).
  const reads: string[] = [];
  let spying = false;
  const readBytes = FileRunStore.prototype.readBytes;
  FileRunStore.prototype.readBytes = function (this: FileRunStore, relative: string) { if (spying) reads.push(relative); return readBytes.call(this, relative); };
  t.after(() => { FileRunStore.prototype.readBytes = readBytes; });
  const provider = new ScriptedProvider(async request => {
    const done = rounds(request.requestText);
    const tools = (entries: unknown[]) => ({ text: toolBlock(entries), finishReason: "stop" as const });
    if (request.stageId === "program_data_preparation" && done === 0) return tools([{ tool: "python", entrypoint: "working/prep.py" }]);
    if (request.stageId === "program_execution" && done === 0) {
      // Part A review (finding 1): a file Program Data Preparation's run registered is marked unused by the user (its bytes stay).
      if (!marked) { marked = true; await markRegistrationUnused(root, "working/prep-draft.txt", "2026-10-02T09:30:00.000Z"); }
      return tools([{ tool: "python", entrypoint: "working/main.py" }, { tool: "python", entrypoint: "working/gone.py" }, { tool: "python", entrypoint: "working/never-written.py" }]);
    }
    if (request.stageId === "program_execution" && done === 1) {
      // Between the rounds the script is rewritten and another one removed (as write_file and a program may).
      await fs.writeFile(working("main.py"), "print('main, second version')\n");
      await fs.rm(working("gone.py"));
      return tools([{ tool: "python", entrypoint: "working/main.py" }]);
    }
    if (request.stageId === "computation_review" && done === 0) return tools([{ tool: "python", entrypoint: "working/main.py" }]);
    if (request.stageId === "program_execution" && done === 2) { await fs.writeFile(working("edited.csv"), "k,v\nedited outside the application\n"); spying = true; }
    return syntheticAnswer(request);
  });
  // Preserve the original program-parts contract explicitly, independent of lightweight20 defaults.
  const engine = await LightweightEngine.open(root, { provider, tools: programs.tools(), materials: STRICT_REVIEW_MATERIALS });
  await engine.setStopBoundary("computation_review");
  await engine.setAuto(true);
  const done = await engine.runAuto(200);
  spying = false;
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  const records = new Map<string, ExecutionRecord>();
  for (const name of await fs.readdir(path.join(root, "run", "executions"))) records.set(name, await readJson<ExecutionRecord>(root, executionPaths(name).record));
  const runs = (stageId: string, entrypoint: string) => [...records.values()].filter(record => record.operation.stageId === stageId && record.entrypoint === entrypoint).sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
  const [prep] = runs("program_data_preparation", "working/prep.py");
  const [main1, main2] = runs("program_execution", "working/main.py");
  const [gone] = runs("program_execution", "working/gone.py");
  const [never] = runs("program_execution", "working/never-written.py");
  const [review] = runs("computation_review", "working/main.py");
  assert.ok(prep && main1 && main2 && gone && never && review, "every run is recorded");
  assert.equal(never.launchedAt, null);
  const reviewRequests = provider.requests.filter(request => request.stageId === "computation_review");
  assert.equal(reviewRequests.length, 2, "a tool round and a delivery");
  const pe = "Stage 19 Program Execution (program_execution)", pdp = "Stage 18 Program Data Preparation (program_data_preparation)";
  for (const [index, request] of reviewRequests.entries()) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    const facts = (relative: string) => [at(relative)?.level, at(relative)?.role, at(relative)?.delivery, at(relative)?.execution];
    const text = request.requestText;
    // Program Data Preparation: its script, output, data and text files and receipt.
    assert.deepEqual(facts("working/prep.py"), [2, "program_source", "provided", prep.execId]);
    assert.ok(text.includes(`### ${pdp}, program script run as ${prep.execId} (the bytes this run started from): working/prep.py`));
    assert.deepEqual(facts(prep.stdout.path), [2, "program_log", "provided", prep.execId]);
    assert.deepEqual(facts("working/prep.csv"), [2, "program_file", "provided", prep.execId]);
    assert.deepEqual(facts("working/prep-notes.txt"), [2, "program_file", "provided", prep.execId], "a short text file a program wrote is complete (its head and tail cover it)");
    // Part A review (finding 1): a file whose registration by the run was marked unused (its bytes unchanged) is given as the copy the
    // run kept, saying that the registration is no longer in use and nothing of the file's bytes (they were not read).
    const draftCopy = prep.produced.find(file => file.path === "working/prep-draft.txt")!.keptAt!;
    assert.deepEqual(facts(draftCopy), [2, "program_file", "provided", prep.execId]);
    assert.ok(text.includes(`### ${pdp}, copy of working/prep-draft.txt kept by program run ${prep.execId} (the bytes the run left in it; its registration by this run is no longer in use): ${draftCopy}`));
    assert.ok(!text.includes("working/prep-draft.txt does not hold them now") && at("working/prep-draft.txt") === undefined, "no claim on the file's bytes; a file marked unused is not listed");
    assert.deepEqual(facts(prep.receipt!), [2, "program_receipt", "provided", prep.execId]);
    assert.ok(text.includes(await readText(root, prep.receipt!)), "the receipt goes complete");
    // Part A second review (finding 1): Program Execution's part comes first and gives working/shared.csv as its run left it; the bytes
    // Program Data Preparation's run left there are given as that run's copy (they were dropped silently: the path was taken).
    const [main1Of, prepOf] = [(name: string) => main1.produced.find(file => file.path === `working/${name}`)!, (name: string) => prep.produced.find(file => file.path === `working/${name}`)!];
    assert.deepEqual(facts("working/shared.csv"), [2, "program_file", "provided", main1.execId]);
    assert.deepEqual(facts(prepOf("shared.csv").keptAt!), [2, "program_file", "provided", prep.execId]);
    assert.ok(text.includes(`### ${pdp}, copy of working/shared.csv kept by program run ${prep.execId} (the bytes the run left in it; its registration by this run is no longer in use; working/shared.csv does not hold them now): ${prepOf("shared.csv").keptAt}`)
      && text.includes("k,v\nprep,1\n") && text.includes("k,v\nmain,2\n"), "both runs' bytes of working/shared.csv");
    // A path that holds the bytes an earlier run left again (the second run wrote them back) stands for them: no copy of them.
    assert.deepEqual(facts("working/back.csv"), [2, "program_file", "provided", main2.execId]);
    assert.equal(at(prepOf("back.csv").keptAt!), undefined, "the file given holds Program Data Preparation's bytes");
    assert.deepEqual(facts(main1Of("back.csv").keptAt!), [2, "program_file", "provided", main1.execId]);
    // A file Program Execution's run wrote with the bytes Program Data Preparation's run left (not registered again) is listed after
    // both parts: the registered file is given, not only its path.
    assert.equal(main1Of("same.csv").registered, false);
    assert.deepEqual(facts("working/same.csv"), [2, "program_file", "provided", prep.execId]);
    assert.ok(!text.includes(`- working/same.csv (${pe}, file program run`), "its listing gives way to the registered file");
    // Finding 5: a file of another size than the run left is changed without being read (its registration stays in use): the copy.
    assert.deepEqual(facts(prepOf("edited.csv").keptAt!), [2, "program_file", "provided", prep.execId]);
    assert.ok(text.includes(`### ${pdp}, copy of working/edited.csv kept by program run ${prep.execId} (the bytes the run left in it; working/edited.csv does not hold them now): ${prepOf("edited.csv").keptAt}`));
    assert.deepEqual([at("working/edited.csv")?.level, at("working/edited.csv")?.delivery], [3, "path_only"], "only the listing of registered files names it (by path)");
    // Program Execution: the rewritten script as it is now for the second run, the first run's copy of the bytes it started from.
    assert.deepEqual(facts("working/main.py"), [2, "program_source", "provided", main2.execId]);
    assert.ok(text.includes(`### ${pe}, program script run as ${main1.execId}, ${main2.execId} (the file as it is now; ${main2.execId} started from these bytes; ${main1.execId} started from other bytes (sha256 ${main1.entrypointSha256!.slice(0, 16)}), given as the copy kept when it started): working/main.py`), "the script's label");
    assert.deepEqual(facts(main1.entrypointCopy!.path), [2, "program_source", "provided", main1.execId]);
    assert.ok(text.includes(`### ${pe}, copy of the program script working/main.py kept when ${main1.execId} started (the bytes this run started from, sha256 ${main1.entrypointSha256!.slice(0, 16)}; working/main.py has other bytes now): ${main1.entrypointCopy!.path}`)
      && text.includes("print('main, first version')") && text.includes("print('main, second version')"), "both versions, each as the run started from it");
    // A script removed after its run: its copy; the working file still listed at level two as not found, naming no run (part A
    // review, findings 2 and 3: it had dropped out, and the listing of registered files then gave the system's error text).
    assert.deepEqual(facts(gone.entrypointCopy!.path), [2, "program_source", "provided", gone.execId]);
    assert.ok(text.includes(`copy of the program script working/gone.py kept when ${gone.execId} started (the bytes this run started from, sha256 ${gone.entrypointSha256!.slice(0, 16)}; working/gone.py is not on disk now)`));
    assert.deepEqual(facts("working/gone.py"), [2, "program_source", "path_only", undefined]);
    assert.ok(text.includes(`- working/gone.py (${pe}, program script run as ${gone.execId} (${gone.execId} started from bytes with sha256 ${gone.entrypointSha256!.slice(0, 16)}, given as the copy kept when it started); level two, listed by path; not found on disk: the file does not exist now)`));
    for (const absolute of new Set([root, await fs.realpath(root)])) assert.ok(!text.toLowerCase().includes(absolute.toLowerCase()), `no ${absolute} in the request`);
    assert.doesNotMatch(text, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, "no drive-letter path in the request");
    // Standard output and standard error (when not empty) of each run.
    assert.deepEqual(facts(main1.stderr.path), [2, "program_log", "provided", main1.execId]);
    assert.equal(at(main2.stderr.path), undefined, "an empty standard error is left out");
    // The files: the first run's result.csv from its copy (the second run replaced it), compact notes.txt in full, plot.png as hex.
    const firstCopy = main1.produced.find(file => file.path === "working/result.csv")!.keptAt!;
    assert.deepEqual(facts(firstCopy), [2, "program_file", "provided", main1.execId]);
    // Its registration was replaced by the second run's, and the file (read now) holds other bytes: both are said (finding 1).
    assert.ok(text.includes(`### ${pe}, copy of working/result.csv kept by program run ${main1.execId} (the bytes the run left in it; its registration by this run is no longer in use; working/result.csv does not hold them now): ${firstCopy}`) && text.includes("run,1\n"));
    assert.deepEqual(facts("working/notes.txt"), [2, "program_file", "provided", main1.execId], "a compact original program output keeps its middle lines within the shared presentation allowance");
    assert.ok(text.includes("note line 50\n") && !text.includes("----- begin lines 61-100 of working/notes.txt"));
    assert.deepEqual([...facts("working/plot.png"), at("working/plot.png")?.fileType], [2, "program_file", "partial", main1.execId, "binary"]);
    const secondResult = main2.produced.find(file => file.path === "working/result.csv")!;
    if (index === 0) {
      assert.deepEqual(facts("working/result.csv"), [2, "program_file", "provided", main2.execId], "the second run's file while it holds its bytes");
      assert.ok(text.includes(`### ${pe}, file written by program run ${main2.execId} (the bytes the run left in it): working/result.csv`));
    } else {
      // Computation Review's own run replaced it: the second run's bytes now come from its copy, never dropped silently.
      assert.equal(await readText(root, "working/result.csv"), "run,3\n");
      assert.deepEqual(facts(secondResult.keptAt!), [2, "program_file", "provided", main2.execId]);
      assert.ok(text.includes("run,2\n") && !text.includes(`file written by program run ${main2.execId} (the bytes the run left in it): working/result.csv`));
      assert.ok(text.includes(`copy of working/result.csv kept by program run ${main2.execId} (the bytes the run left in it; its registration by this run is no longer in use; working/result.csv does not hold them now)`));
      assert.equal(at(review.stdout.path), undefined, "Computation Review's own run is not its level two");
    }
    for (const run of [main1, main2, gone]) assert.deepEqual(facts(run.receipt!), [2, "program_receipt", "provided", run.execId]);
    assert.ok(!text.includes(`run as ${never.execId}`) && at(never.stdout.path) === undefined, "a run never started is not there");
  }
  // Finding 5: from its change on, working/edited.csv was never read (its size told), while the copy standing for it was.
  assert.ok(!reads.includes("working/edited.csv") && reads.includes(prep.produced.find(file => file.path === "working/edited.csv")!.keptAt!), JSON.stringify(reads));
  // The review mode records the receipts received (charter 8.1).
  const received = ((await readDelivery(root, "computation_review")).reviewMode as { calls: { received: { path: string; role: string }[] }[] }).calls.flatMap(call => call.received);
  assert.ok(received.some(item => item.path === main1.receipt && item.role === "program_receipt"));
  await assertInvariants(root);
  await assertExecutionCorrespondence(root);
  // The first Computation Review request carried working/result.csv as the second run left it; the review's own run rewrote it since.
  // Put back as it was then, so that that request's inventory can be checked against the file (working files are not immutable inputs).
  await fs.writeFile(working("result.csv"), "run,2\n");
  // working/edited.csv likewise: as changed for Computation Review's requests, as Program Data Preparation's run left it for the earlier ones.
  const firstReview = provider.requests.findIndex(request => request.stageId === "computation_review");
  await assertRequestRecords(root, provider.requests.slice(firstReview));
  await fs.writeFile(working("edited.csv"), "k,v\nedited,1\n");
  await assertRequestRecords(root, provider.requests.slice(0, firstReview));
});

// M12a review (finding 15): a run whose final record the executor could not write (held, tried again before each request) left its
// record on disk without an end, files produced or receipt: Computation Review's level two said its record was "recorded before
// receipts were written" and left out the files it registered. The engine now gives the material part the final records the executor
// holds (ToolExecutor.heldExecutionRecords).
test("M12a review (finding 15): a Program Execution run whose final record could not be written yet is given at Computation Review's level two from the record the executor holds — its standard output and the file it registered, its record by path saying that neither its end nor its receipt is written yet, never that it was recorded before receipts; once the record is written, its receipt", async t => {
  forgetProgramRuntime();
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "prep.py"), "print('prep')\n");
  await fs.writeFile(path.join(root, "working", "main.py"), "print('main')\n");
  const programs = new FakePrograms();
  programs.script = (name): FakeScript => (name === "prep.py" ? { stdout: "prepared\n", exit: 0, files: { "prep.csv": "k,v\nprep,1\n" } }
    : { stdout: "main ran\n", exit: 0, files: { "result.csv": "k,v\nmain,1\n" } });
  // While holding, a run's record takes its start registration and its launch, and every later write of it fails.
  let holding = false;
  const writes = new Map<string, number>();
  const executor = programs.tools({ store: { beforeWrite: relative => {
    if (!/^run\/executions\/[^/]+\/record\.json$/.test(relative)) return;
    writes.set(relative, (writes.get(relative) ?? 0) + 1);
    if (holding && writes.get(relative)! > 2) throw Object.assign(new Error("EIO: injected for the record"), { code: "EIO" });
  } } });
  const rounds = (text: string) => (text.match(/^### Tool round \d+/gm) ?? []).length;
  const python = (entrypoint: string) => ({ text: toolBlock([{ tool: "python", entrypoint }]), finishReason: "stop" as const });
  const executionsOf = async (stageId: string) => {
    const records: ExecutionRecord[] = [];
    for (const name of await fs.readdir(path.join(root, "run", "executions"))) records.push(await readJson<ExecutionRecord>(root, executionPaths(name).record));
    return records.filter(item => item.operation.stageId === stageId);
  };
  let onDiskThen: ExecutionRecord[] = [];
  const provider = new ScriptedProvider(async request => {
    const done = rounds(request.requestText);
    if (request.stageId === "program_data_preparation" && done === 0) return python("working/prep.py");
    if (request.stageId === "program_execution" && done === 0) { holding = true; return python("working/main.py"); }
    if (request.stageId === "computation_review" && done === 0) {
      // Composed while the run's final record was held: the record on disk had no end then. From here on it can be written (the
      // review's own run, writing the same bytes, writes it first).
      onDiskThen = await executionsOf("program_execution");
      holding = false;
      return python("working/main.py");
    }
    return syntheticAnswer(request);
  });
  // M12a review fix batch 10 (recheck of finding 15): the engine is given the executor as the service gives it (mount.ts: the source
  // tools and program execution joined in a CompositeTools), so the held records reach the request through CompositeTools.heldExecutionRecords.
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), executor]);
  const engine = await LightweightEngine.open(root, { provider, tools, materials: STRICT_REVIEW_MATERIALS });
  await engine.setStopBoundary("computation_review");
  await engine.setAuto(true);
  const done = await engine.runAuto(200);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual(onDiskThen.map(item => [item.status, item.produced.length, item.receipt]), [["running", 0, undefined]], "the record on disk had no end when the review's first request was composed");
  const [main] = await executionsOf("program_execution");
  assert.equal(main.status, "completed", "the final record was written since");
  const pe = "Stage 19 Program Execution (program_execution)";
  const reviewRequests = provider.requests.filter(request => request.stageId === "computation_review");
  assert.equal(reviewRequests.length, 2, "a tool round and a delivery");
  const result = main.produced.find(file => file.path === "working/result.csv")!;
  for (const [index, request] of reviewRequests.entries()) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    const facts = (relative: string) => [at(relative)?.level, at(relative)?.role, at(relative)?.delivery, at(relative)?.execution];
    const text = request.requestText;
    assert.deepEqual(facts(main.stdout.path), [2, "program_log", "provided", main.execId]);
    assert.ok(text.includes(`### ${pe}, standard output of ${programRunText(main)}`), "the run as its final record gives it (completed, exit code 0)");
    assert.deepEqual(facts("working/result.csv"), [2, "program_file", "provided", main.execId], "the file it registered");
    assert.equal(at("working/result.csv")?.sha256, result.sha256);
    assert.doesNotMatch(text, /recorded before receipts were written/);
    if (index === 0) {
      assert.deepEqual(facts(executionPaths(main.execId).record), [2, "program_receipt", "path_only", main.execId]);
      assert.ok(text.includes(`${pe}, execution record of ${programRunText(main)} (the end of the run could not be written to this record yet, nor its receipt; what is given of this run here is from its final record as the application holds it, which is written to this record, with the receipt, once the record can be written)`), text);
      assert.equal(at(main.receipt!), undefined, "no receipt yet");
    } else {
      assert.deepEqual(facts(main.receipt!), [2, "program_receipt", "provided", main.execId]);
      assert.ok(!text.includes("could not be written to this record yet"));
    }
  }
  await assertInvariants(root);
  await assertExecutionCorrespondence(root);
});

test("M12a review (finding 20): a script both Program Execution and Program Data Preparation ran is given once at Computation Review's level two, its label naming the runs of both stages (also that a Program Data Preparation run recorded before copies were kept started from other bytes); a script an earlier run wrote and registered is given as the script a later run ran, complete and naming that run", async t => {
  const long = `${Array.from({ length: 600 }, (_, index) => `x_${index} = ${index}  # line ${index}`).join("\n")}\n`;
  const pe = "Stage 19 Program Execution (program_execution)", pdp = "Stage 18 Program Data Preparation (program_data_preparation)";
  /** Program Data Preparation runs one script, Program Execution the ones given; the script is rewritten in between when asked, and Program Data Preparation's record made one written before copies were kept. */
  const scenario = async (options: { preparation: string; rewrite: boolean; legacy: boolean; execution: { entrypoint: string; args: string[] }[] }) => {
    forgetProgramRuntime();
    const { root } = await newTask(t);
    await fs.mkdir(path.join(root, "working"), { recursive: true });
    await fs.writeFile(path.join(root, "working", "main.py"), "print('version A')\n");
    await fs.writeFile(path.join(root, "working", "pdp.py"), "print('prepare')\n");
    await fs.writeFile(path.join(root, "working", "gen.py"), "print('writes long.py')\n");
    const programs = new FakePrograms();
    programs.script = (name, args): FakeScript => (name === "gen.py" ? { stdout: "generated\n", exit: 0, files: { "long.py": long } }
      : { stdout: `ran ${name} ${args.join(" ")}\n`, exit: 0, files: { [`${args[0]}.csv`]: `k,v\n${args[0]},1\n` } });
    const rounds = (text: string) => (text.match(/^### Tool round \d+/gm) ?? []).length;
    const provider = new ScriptedProvider(async request => {
      const done = rounds(request.requestText);
      const tools = (entries: unknown[]) => ({ text: toolBlock(entries), finishReason: "stop" as const });
      if (request.stageId === "program_data_preparation" && done === 0) return tools([{ tool: "python", entrypoint: options.preparation, args: ["prep"] }]);
      if (request.stageId === "program_execution" && done === 0) {
        if (options.rewrite) await fs.writeFile(path.join(root, "working", "main.py"), "print('version B')\n");
        // A record written before copies and receipts were kept (as one of a task carried from 0.6.0 between the two stages).
        if (options.legacy) for (const name of await fs.readdir(path.join(root, "run", "executions"))) {
          const record = await readJson<ExecutionRecord & Record<string, unknown>>(root, executionPaths(name).record);
          if (record.operation.stageId !== "program_data_preparation") continue;
          delete record.entrypointCopy; delete record.receipt;
          for (const file of record.produced) delete file.keptAt;
          await fs.writeFile(path.join(root, ...executionPaths(name).record.split("/")), JSON.stringify(record, null, 2));
          await fs.rm(path.join(root, "run", "executions", name, "receipt.md"));
          await fs.rm(path.join(root, "run", "executions", name, "source"), { recursive: true });
          await fs.rm(path.join(root, "run", "executions", name, "outputs"), { recursive: true });
        }
      }
      if (request.stageId === "program_execution" && done < options.execution.length) return tools([{ tool: "python", ...options.execution[done] }]);
      return syntheticAnswer(request);
    });
    const engine = await LightweightEngine.open(root, { provider, tools: programs.tools(), materials: STRICT_REVIEW_MATERIALS });
    await engine.setStopBoundary("computation_review");
    await engine.setAuto(true);
    assert.deepEqual((await engine.runAuto(200)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    const records: ExecutionRecord[] = [];
    for (const name of await fs.readdir(path.join(root, "run", "executions"))) records.push(await readJson<ExecutionRecord>(root, executionPaths(name).record));
    const ofStage = (stageId: StageId) => records.filter(record => record.operation.stageId === stageId).sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
    const review = provider.requests.filter(request => request.stageId === "computation_review");
    assert.equal(review.length, 1);
    const inventory = await readJson<InputInventory>(root, callPaths(review[0].callId).inputs);
    return { root, preparation: ofStage("program_data_preparation"), execution: ofStage("program_execution"), inventory, text: review[0].requestText };
  };
  const scripts = (inventory: InputInventory, relative: string) => inventory.entries.filter(entry => entry.path === relative).map(entry => [entry.level, entry.role, entry.delivery, entry.execution]);

  // (A) Both stages ran working/main.py with the same bytes: one item, Program Execution's run named, both runs in its label.
  const a = await scenario({ preparation: "working/main.py", rewrite: false, legacy: false, execution: [{ entrypoint: "working/main.py", args: ["run"] }] });
  const [aPrep] = a.preparation, [aMain] = a.execution;
  assert.deepEqual(scripts(a.inventory, "working/main.py"), [[2, "program_source", "provided", aMain.execId]]);
  assert.ok(a.text.includes(`### ${pe}, program script run as ${aMain.execId} (the bytes this run started from); ${pdp}, program script run as ${aPrep.execId} (the bytes this run started from): working/main.py (text file, `), a.text);
  await assertExecutionCorrespondence(a.root);

  // (B) Program Data Preparation's run was recorded before copies were kept and the script changed before Program Execution: the label
  // still says that run started from other bytes (BEFORE_COPIES), with their sha256.
  const b = await scenario({ preparation: "working/main.py", rewrite: true, legacy: true, execution: [{ entrypoint: "working/main.py", args: ["run"] }] });
  const [bPrep] = b.preparation, [bMain] = b.execution;
  assert.equal(bPrep.entrypointCopy, undefined, "a record from before copies were kept");
  assert.notEqual(bPrep.entrypointSha256, bMain.entrypointSha256);
  assert.deepEqual(scripts(b.inventory, "working/main.py"), [[2, "program_source", "provided", bMain.execId]]);
  assert.ok(b.text.includes(`### ${pe}, program script run as ${bMain.execId} (the bytes this run started from); ${pdp}, program script run as ${bPrep.execId} (the file as it is now; `
    + `${bPrep.execId} started from other bytes (sha256 ${bPrep.entrypointSha256!.slice(0, 16)}), ${BEFORE_COPIES}): working/main.py (text file, `), b.text);

  // (C) Program Execution's first run wrote and registered working/long.py, its second ran it: given as the script (complete), naming
  // the second run, its label naming both.
  const c = await scenario({ preparation: "working/pdp.py", rewrite: false, legacy: false,
    execution: [{ entrypoint: "working/gen.py", args: ["gen"] }, { entrypoint: "working/long.py", args: ["go"] }] });
  const [cGen, cLong] = c.execution;
  assert.equal(cLong.entrypoint, "working/long.py");
  assert.deepEqual(scripts(c.inventory, "working/long.py"), [[2, "program_source", "provided", cLong.execId]]);
  assert.ok(c.text.includes(`### ${pe}, file written by program run ${cGen.execId} (the bytes the run left in it); ${pe}, program script run as ${cLong.execId} (the bytes this run started from): working/long.py (text file, `), c.text);
  assert.ok(c.text.includes(`----- begin working/long.py -----\n${long}`) && !c.text.includes("----- begin lines 1-40 of working/long.py"), "complete, not head and tail");
  await assertExecutionCorrespondence(c.root);
});
