// Flow 1.5.0 (M287 part B, F6; owner-approved scope 2026-10-29): a level-three stage body the flow definition names alone
// (parts ["body"]) can go as its lead (provide "lead"): its lines from the start up to, not including, its second top-level
// "## " heading outside fenced code, at most LEAD_EXCERPT.maxLines lines, labelled like a declared line range, the rest listed
// by path with the reason. A body with no such heading within that many lines, and a request that offers no tool reading task
// files (a wrap-up), give the body complete, as "full" does. On the shrink ladder a lead goes by path exactly as a full body.
// Every level-three body the definition names alone goes as its lead except the Research Contract's body, which stays complete.
// The cut is structural (the Markdown headings and code fences of the body), never a keyword or a byte count.
// SYNTHETIC / NOT RESEARCH: in-memory composition and pure rendering; no provider, tool execution, interpreter or task writes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import * as materials from "../../src/lightweight/materials.js";
import { decideItem, decisionShrunk, fileTypeOf, parseStageMaterials, renderItem, sha256, stageMaterialSpec, stageTitle, type DecisionInput, type MaterialItem } from "../../src/lightweight/materials.js";
import { composeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import type { RequestShape, RunState } from "../../src/lightweight/types.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE = "SYNTHETIC LEAD FIXTURE - NOT RESEARCH";
const NOW = "2026-10-30T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-000000000f06";
// Read through the module, so that this file loads on the code before F6 and fails there on its assertions.
const LEAD_LINES = (materials as unknown as { LEAD_EXCERPT?: { maxLines: number } }).LEAD_EXCERPT?.maxLines ?? 80;
const BODY_PATH = `${stageDirectory("source_formula_ledger")}/body.md`;
const LABEL = `${stageTitle("source_formula_ledger")}, body`;

const doc = (...lines: string[]) => `${lines.join("\n")}\n`;
function leadItem(text: string | Buffer, provide: MaterialItem["provide"] = "lead" as MaterialItem["provide"]): MaterialItem {
  const bytes = Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8");
  return { key: BODY_PATH, level: 3, role: "other_material", label: LABEL, file: { path: BODY_PATH, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(BODY_PATH, bytes) },
    provide, shrinkTo: null, listed: false, stageBody: true };
}
const LEAD = "lead" as MaterialItem["provide"] & materials.Decision;
/** How many lines of the body its lead shows, or "complete" (then rendered exactly as the decision "full" renders it). */
function shown(text: string | Buffer): number | "complete" {
  const rendered = renderItem(leadItem(text), LEAD, null);
  if (rendered.delivery === "provided") {
    assert.deepEqual(rendered, renderItem(leadItem(text, "full"), "full", null), "a lead that does not apply is the body complete, as full gives it");
    return "complete";
  }
  assert.equal(rendered.delivery, "partial", rendered.text.slice(0, 300));
  const match = /^----- begin lines 1-(\d+) of /m.exec(rendered.text);
  assert.ok(match, rendered.text.slice(0, 300));
  return Number(match[1]);
}

test("F6: the lead is the body up to its second top-level \"## \" heading outside fenced code (structure only, never a keyword)", () => {
  assert.equal(shown(doc("# Title", "", "## Summary", "lead a", "", "## Details", "rest")), 5);
  assert.equal(shown(doc("## Summary", "a", "## Details", "b")), 2, "no title: the first heading is the first line");
  assert.equal(shown(doc("## A", "## B")), 1);
  assert.equal(shown(doc("# Title", "## Only", "a", "### Sub", "b")), "complete", "one top-level heading: nothing to cut at");
  assert.equal(shown(doc("# Title", "text without any second-level heading")), "complete");
  // Fenced code: backticks or tildes (three or more, at most three spaces of indentation); the fence closes only with the same
  // character, at least as long, and nothing else on the line. Headings inside never count.
  assert.equal(shown(doc("# T", "## A", "```text", "## inside backticks", "```", "~~~~", "## inside tildes", "~~~",
    "## still inside: a shorter closing fence does not close", "~~~~~", "## B")), 10);
  assert.equal(shown(doc("## A", "```", "## in", "~~~", "## in too", "``` not closing", "```", "## B")), 7);
  assert.equal(shown(doc("## A", "``` not `a` fence", "## B")), 2, "a backtick in the info string: not a fence (inline code)");
  assert.equal(shown(doc("## A", "   ```", "## in", "   ```", "## B")), 4, "a fence indented up to three spaces");
  assert.equal(shown(doc("## A", "    ```", "## B")), 2, "four spaces: indented code, not a fence");
  assert.equal(shown(doc("## A", "```", "```", "## B")), 3);
  assert.equal(shown(doc("## A", "```", "## in", "never closed", "## in as well")), "complete", "an unclosed fence runs to the end");
  // Only an ATX heading of level two at the top level counts.
  assert.equal(shown(doc("## A", "##Not", "### Sub", "#### Deeper", "> ## quoted", "- ## listed", "    ## four spaces", "## B")), 7);
  assert.equal(shown(doc("## A", "x", "   ## B")), 2, "up to three spaces of indentation");
  assert.equal(shown(doc("## A", "x", "##", "y")), 2, "an empty heading is a heading");
  assert.equal(shown(doc("## A", "x", "##\tB")), 2);
  // Line ends: CRLF bodies are cut at the same line, and the bytes shown end just before the heading.
  const crlf = Buffer.from("# T\r\n## A\r\nx\r\n## B\r\ny\r\n");
  assert.equal(shown(crlf), 3);
  assert.deepEqual(renderItem(leadItem(crlf), LEAD, null).ranges, [{ start: 0, end: crlf.indexOf("## B") }]);
});

test(`F6: the lead is capped at LEAD_EXCERPT.maxLines (${LEAD_LINES}) lines; a body whose second heading comes later goes complete`, () => {
  assert.equal(LEAD_LINES, 80, "the runtime-defaults.md value");
  const filler = (count: number) => Array.from({ length: count }, (_, index) => `${FIXTURE} line ${index + 2}`);
  assert.equal(shown(doc("## A", ...filler(LEAD_LINES - 1), "## B", "rest")), LEAD_LINES, "the second heading on line maxLines + 1");
  assert.equal(shown(doc("## A", ...filler(LEAD_LINES), "## B", "rest")), "complete", "the second heading on line maxLines + 2");
  assert.equal(shown(doc("## A", ...filler(LEAD_LINES + 50))), "complete");
  // A heading after the cap does not count even when a fence opened before it closes after the cap.
  assert.equal(shown(doc("## A", "```", ...filler(LEAD_LINES), "```", "## B")), "complete");
});

test("F6: the lead is labelled like a declared line range, says why and where the rest is; other types and the ladder are unchanged", () => {
  const text = doc("# Title", "", "## Summary", "lead a", "", "## Details", "rest of the body");
  const bytes = Buffer.from(text);
  const rendered = renderItem(leadItem(text), LEAD, null);
  const cut = Buffer.byteLength("# Title\n\n## Summary\nlead a\n\n");
  const facts = `text file, ${bytes.length} bytes, 7 lines`;
  assert.equal(rendered.delivery, "partial");
  assert.deepEqual(rendered.ranges, [{ start: 0, end: cut }]);
  assert.equal(rendered.text, `### ${LABEL}: ${BODY_PATH} (${facts}; the lead, lines 1-5 of 7)\n\n`
    + `----- begin lines 1-5 of ${BODY_PATH} (bytes 0-${cut}) -----\n# Title\n\n## Summary\nlead a\n\n----- end lines 1-5 of ${BODY_PATH} -----`);
  assert.equal(rendered.listing, `- ${BODY_PATH} (${LABEL}; level three; shown above: the lead, lines 1-5 of 7, because the flow definition gives the lead of this body `
    + `(its lines before its second "## " heading outside fenced code, at most ${LEAD_LINES} lines); the rest, lines 6-7, is in this file; ${facts})`);
  // A file that is not text (a body that came out binary) goes as full gives it.
  const binary = Buffer.concat([Buffer.from("## A\n## B\n"), Buffer.alloc(64, 1)]);
  assert.equal(fileTypeOf(BODY_PATH, binary), "binary");
  assert.deepEqual(renderItem(leadItem(binary), LEAD, null), renderItem(leadItem(binary, "full"), "full", null));
  // Decisions: the lead while nothing is shrunk and the request offers a reading tool; complete without one (a wrap-up keeps the
  // body whole, as before); by path on the ladder (the shape reduced or paths, or a step of the declared-limit walk).
  const input = (shape: RequestShape, readTool: boolean, extra: string[] = []): DecisionInput => ({ shape, readTool, extra: new Set(extra), revisionCount: 0 });
  const item = leadItem(text);
  assert.equal(decideItem(item, input("full", true)), "lead");
  assert.equal(decideItem(item, input("full", false)), "full");
  for (const readTool of [true, false]) {
    assert.equal(decideItem(item, input("reduced", readTool)), "path");
    assert.equal(decideItem(item, input("paths", readTool)), "path");
    assert.equal(decideItem(item, input("full", readTool, [`level3:${BODY_PATH}`])), "path");
  }
  assert.equal(decisionShrunk(item, "full"), false, "a lead given complete for want of a reading tool is not a shrink");
  assert.equal(decisionShrunk(item, LEAD), false);
  assert.equal(decisionShrunk(item, "path"), true);
  const byPath = renderItem(item, "path", "the synthetic reason");
  assert.deepEqual(byPath, { ...renderItem(leadItem(text, "full"), "path", "the synthetic reason") }, "by path as a full body goes by path");
  assert.match(byPath.listing!, /; level three, by path \(the synthetic reason\);/);
  assert.equal(renderItem(item, "full", "the synthetic reason").delivery, "provided");
});

test("F6: \"lead\" is accepted only for a level-three stage body named alone, never with shrinkTo; the engine and build-flow refuse the rest with the same words", async () => {
  const parsed = parseStageMaterials("literature_survey", { level3: [{ stage: "source_formula_ledger", parts: ["body"], provide: "lead" }, { stage: "previous", parts: ["body", "body"], provide: "lead" }] });
  assert.deepEqual(parsed.level3.map(source => [source.provide, source.shrinkTo]), [["lead", null], ["lead", null]]);
  const problems: string[] = [];
  parseStageMaterials("literature_survey", {
    level2: [{ stage: "previous", parts: ["body"], provide: "lead" }],
    level3: [{ stage: "reference_intake", provide: "lead" }, { stage: "reference_intake", parts: ["body", "files"], provide: "lead" }, { sources: "task", provide: "lead" },
      { manuscript: "current", provide: "lead" }, { stage: "reference_intake", parts: ["body"], provide: "lead", shrinkTo: { lines: [1, 2] } }, { stage: "reference_intake", parts: ["files"], provide: "lead" }],
  }, problems);
  const lead = (index: number) => `materials.literature_survey.level3[${index}] provide "lead" applies only to a stage body named alone (parts ["body"])`;
  assert.deepEqual(problems, [
    "materials.literature_survey.level2[0] is level two, which always goes complete (charter 5): provide and shrinkTo apply to level three only",
    lead(0), lead(1), lead(2), lead(3),
    "materials.literature_survey.level3[4] shrinkTo applies only when provide is \"full\"",
    lead(5),
  ]);
  // build-flow refuses the same sources with the same words (the parity test of flowDefinition.test.ts names them too).
  const source = await fs.readFile(path.join(REPOSITORY, "tools/lightweight/build-flow.mjs"), "utf8");
  assert.ok(source.includes("provide \"lead\" applies only to a stage body named alone (parts [\"body\"])"), "build-flow uses the engine's wording");
});

test("F6 (flow 1.5.0 definition): every level-three stage body named alone goes as its lead, except the Research Contract's body, which stays complete, and Source Digest's three shrinkTo [1, 80] bodies, kept as in 1.4.18", async () => {
  let leads = 0, contracts = 0, digests = 0;
  for (const stage of LIGHTWEIGHT_STAGES) {
    for (const source of stageMaterialSpec(stage.id).level3) {
      const bodyAlone = (source.origin.kind === "stage" || source.origin.kind === "previous") && source.parts.length === 1 && source.parts[0] === "body";
      if (source.provide === "lead") { assert.ok(bodyAlone, `${stage.id}: a lead only for a body named alone`); assert.equal(source.shrinkTo, null); leads++; }
      if (!bodyAlone || source.provide === "path") continue;
      const contract = source.origin.kind === "stage" && source.origin.stageId === "research_target_contract";
      if (contract) contracts++;
      // Coordinator adjustment (2026-10-30): the three Source Digest bodies that 1.4.18 gave whole with shrinkTo [1, 80]
      // (novelty_context_check, idea_confirmation, research_target_contract) keep that spec, so a shrunk request, the
      // wrap-up included, still carries their first 80 lines instead of a bare path.
      const digest = source.origin.kind === "stage" && source.origin.stageId === "source_resolution_digest" && source.shrinkTo !== null;
      if (digest) { digests++; assert.deepEqual([source.provide, source.shrinkTo], ["full", { lines: [1, 80] }], `${stage.id}: Source Digest as in 1.4.18`); continue; }
      assert.equal(source.provide, contract ? "full" : "lead", `${stage.id}: ${JSON.stringify(source.origin)}`);
    }
  }
  assert.equal(leads, 39, "the level-three bodies named alone in definition 1.5.0, the Research Contract's and Source Digest's shrinkTo bodies excepted");
  assert.equal(contracts, 6, "data_contract, derivation_execution, derivation_review, calculation_need_check, programming_plan, program_execution");
  assert.equal(digests, 3, "novelty_context_check, idea_confirmation, research_target_contract");
  // The prompt export says what a lead is, with the engine's cap.
  const prompts = await fs.readFile(path.join(REPOSITORY, "docs/lightweight/flow-prompts.txt"), "utf8");
  const cap = /second top-level "## " heading outside fenced code, at most (\d+) lines \(materials\.ts LEAD_EXCERPT\)/.exec(prompts);
  assert.ok(cap, "the composition text describes the lead");
  assert.equal(Number(cap[1]), LEAD_LINES);
  assert.match(prompts, /^ {3}level three: source_formula_ledger \(body\): lead; on the shrink ladder by path; reference_intake \(body\): lead; on the shrink ladder by path; other delivered files and registered task files by path$/m);
  assert.match(prompts, /^ {3}level three: research_target_contract \(body\): full; on the shrink ladder by path; source_formula_ledger \(body\): lead; on the shrink ladder by path; literature_survey \(body\): lead; on the shrink ladder by path; other delivered files and registered task files by path$/m);
  void LIGHTWEIGHT_FLOW;
});

// ---------------------------------------------------------------- composition with the generated definition

/** No filesystem implementation is used: every read, lookup and write route used by composition is intercepted. */
class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  writes = 0;
  constructor() { super("F:/synthetic-material-lead-memory-store-never-created"); }
  put(relative: string, value: string | object): void {
    this.contents.set(relative, Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`, "utf8"));
  }
  private absent(relative: string): StorageIoError {
    return new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    const bytes = this.contents.get(relative);
    if (bytes === undefined) throw this.absent(relative);
    return Buffer.from(bytes);
  }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async fileSize(relative: string): Promise<number> {
    const bytes = this.contents.get(relative);
    if (bytes === undefined) throw this.absent(relative);
    return bytes.length;
  }
  override async fileStat(relative: string): Promise<{ size: number; mtimeNs: string } | null> {
    const bytes = this.contents.get(relative);
    return bytes === undefined ? null : { size: bytes.length, mtimeNs: "0" };
  }
  override async pathKind(relative: string): Promise<"file" | "directory" | "missing"> {
    return this.contents.has(relative) ? "file" : [...this.contents.keys()].some(key => key.startsWith(`${relative}/`)) ? "directory" : "missing";
  }
  override async list(relative: string): Promise<string[]> {
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(`${relative}/`)).map(key => key.slice(relative.length + 1).split("/")[0]))].sort();
  }
  private cannotWrite(): never { this.writes++; throw new Error("Composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
}

/** A body of five lead lines (title, blank, first heading, one line, blank) and two more lines after its second heading. */
const bodyOf = (stageId: StageId) => doc(`# ${FIXTURE}: ${stageId}`, "", "## Summary", `Lead of ${stageId}.`, "", `## Details of ${stageId}`, `Rest of ${stageId}.`);
const LEAD_BYTES = (stageId: StageId) => Buffer.byteLength(`# ${FIXTURE}: ${stageId}\n\n## Summary\nLead of ${stageId}.\n\n`);
const bodyPath = (stageId: StageId) => `${stageDirectory(stageId)}/body.md`;

function fixture(stageId: StageId) {
  const store = new MemoryStore();
  const delivered = LIGHTWEIGHT_STAGES.slice(0, stageIndex(stageId)).map(stage => stage.id);
  for (const source of delivered) {
    store.put(bodyPath(source), bodyOf(source));
    store.put(`${stageDirectory(source)}/delivery.json`, { bodyPath: bodyPath(source), deliveredAt: NOW, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nCurrent note.\n`);
  const state: RunState = { ...initialRunState(NOW), position: { stageId, delivered } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1, answerSoFar: [], continuation: null, toolRounds: [] };
  const compose = async (shape: RequestShape = "full", overrides: Partial<RequestContext> = {}) => {
    const composed = await composeRequest(store, { ...state, requestShape: shape }, CALL, LIGHTWEIGHT_FLOW.version, { ...context, ...overrides });
    assert.equal(store.writes, 0, "composition writes nothing");
    return composed;
  };
  return { store, compose };
}
type Composed = Awaited<ReturnType<typeof composeRequest>>;
const entryOf = (composed: Composed, relative: string): InputEntry => {
  const entries = composed.inventory.entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, `${relative}: exactly one inventory entry`);
  return entries[0];
};
const listingOf = (text: string) => text.slice(text.indexOf("## Materials not provided complete in this request"));
/** The stage's generated spec with every lead given as full: the request a 1.4.18 definition composed for the same bodies. */
const withoutLeads = (stageId: StageId) => {
  const raw = (LIGHTWEIGHT_FLOW as unknown as { materials: Record<string, { level2?: unknown[]; level3?: Record<string, unknown>[] }> }).materials[stageId];
  return { [stageId]: { ...raw, level3: (raw.level3 ?? []).map(source => { const { provide, ...rest } = source; return provide === "lead" ? rest : source; }) } };
};
const WRAP_UP: Partial<RequestContext> = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" } };

test("F6 composition (Literature Survey, generated definition): the two level-three bodies go as their leads with read_file; complete in a wrap-up or without a reader", async () => {
  const f = fixture("literature_survey");
  const full = await f.compose();
  for (const source of ["source_formula_ledger", "reference_intake"] as const) {
    const entry = entryOf(full, bodyPath(source));
    assert.deepEqual([entry.level, entry.delivery, entry.ranges, entry.bytes, entry.sha256], [3, "partial", [{ start: 0, end: LEAD_BYTES(source) }],
      Buffer.byteLength(bodyOf(source)), sha256(bodyOf(source))]);
    assert.ok(full.text.includes(`----- begin lines 1-5 of ${bodyPath(source)} (bytes 0-${LEAD_BYTES(source)}) -----\n# ${FIXTURE}: ${source}\n\n## Summary\nLead of ${source}.\n\n----- end lines 1-5 of ${bodyPath(source)} -----`));
    assert.ok(!full.text.includes(`Rest of ${source}.`), `${source}: the rest is not in the request`);
    assert.ok(listingOf(full.text).includes(`- ${bodyPath(source)} (${stageTitle(source)}, body; level three; shown above: the lead, lines 1-5 of 7, because the flow definition gives the lead of this body`));
    assert.ok(listingOf(full.text).includes("the rest, lines 6-7, is in this file"));
  }
  assert.match(listingOf(full.text), /can be read with the read_file tool/);
  // Level two (the Source Digest's body) is untouched: complete.
  assert.deepEqual([entryOf(full, bodyPath("source_resolution_digest")).level, entryOf(full, bodyPath("source_resolution_digest")).delivery], [2, "provided"]);
  assert.ok(full.text.includes("Rest of source_resolution_digest."));
  // Without a reading tool the rest could not be read: the bodies go complete, exactly as the 1.4.18 definition gave them.
  for (const overrides of [WRAP_UP, { offeredTools: ["search"] as RequestContext["offeredTools"] }]) {
    const composed = await f.compose("full", overrides);
    const before = await f.compose("full", { ...overrides, materialOverrides: withoutLeads("literature_survey") });
    for (const source of ["source_formula_ledger", "reference_intake"] as const) {
      assert.equal(entryOf(composed, bodyPath(source)).delivery, "provided");
      assert.ok(composed.text.includes(bodyOf(source)));
    }
    assert.equal(composed.text, before.text, JSON.stringify(overrides));
    assert.deepEqual(composed.inventory, before.inventory);
  }
});

test("F6 composition: the reduced and paths shapes and the declared-limit walk give a lead by path exactly as they gave the full body", async () => {
  const f = fixture("literature_survey");
  for (const shape of ["reduced", "paths"] as const) for (const overrides of [{}, WRAP_UP]) {
    const lead = await f.compose(shape, overrides);
    const before = await f.compose(shape, { ...overrides, materialOverrides: withoutLeads("literature_survey") });
    assert.equal(lead.text, before.text, `${shape} ${JSON.stringify(overrides)}`);
    assert.deepEqual(lead.inventory, before.inventory);
    for (const source of ["source_formula_ledger", "reference_intake"] as const) assert.equal(entryOf(lead, bodyPath(source)).delivery, "path_only");
  }
  const declaredLimit = { modelId: "synthetic-lead-limit", inputTokens: 1 };
  const walked = await f.compose("full", { declaredLimit });
  for (const source of ["source_formula_ledger", "reference_intake"] as const) {
    assert.ok(walked.limitWalk?.steps.includes(`level3:${bodyPath(source)}`), "a lead is a level-three step of the walk");
    assert.equal(entryOf(walked, bodyPath(source)).delivery, "path_only");
  }
  const walkedBefore = await f.compose("full", { declaredLimit, materialOverrides: withoutLeads("literature_survey") });
  assert.deepEqual(walked.limitWalk?.steps, walkedBefore.limitWalk?.steps);
  assert.equal(walked.text, walkedBefore.text, "once the walk released them, nothing tells a lead from a full body");
});

test("F6 composition (Data Contract): the Research Contract's body stays complete at level three, the other two bodies go as their leads; a body without a second heading goes complete", async () => {
  const f = fixture("data_contract");
  f.store.put(bodyPath("literature_survey"), doc(`# ${FIXTURE}: one section`, "", "## Summary", "Only section of literature_survey.", "Rest of literature_survey."));
  const full = await f.compose();
  const contract = entryOf(full, bodyPath("research_target_contract"));
  assert.deepEqual([contract.level, contract.delivery, contract.ranges], [3, "provided", undefined]);
  assert.ok(full.text.includes(bodyOf("research_target_contract")), "the whole Contract body, its later sections included");
  const ledger = entryOf(full, bodyPath("source_formula_ledger"));
  assert.deepEqual([ledger.level, ledger.delivery, ledger.ranges], [3, "partial", [{ start: 0, end: LEAD_BYTES("source_formula_ledger") }]]);
  const survey = entryOf(full, bodyPath("literature_survey"));
  assert.deepEqual([survey.level, survey.delivery, survey.ranges], [3, "provided", undefined], "no second heading: complete");
  assert.ok(full.text.includes("Rest of literature_survey."));
});
