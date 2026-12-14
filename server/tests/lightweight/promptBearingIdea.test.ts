// Prompt bearing of the four Idea stages under the current definition with the real source tools (implementation plan M10a
// item 6 and acceptance "修订规程全项，含如实作答验收，以及第 5–8 阶段的提示承载检查"; charter 3.2, 5, 11). The real engine and
// the M7 source tools (an injected transport that refuses every request: nothing leaves the process) drive Idea Generation,
// Novelty Context Check, Idea Selection and Research Contract after a constructed Source segment, each stage with one tool
// round (a search and a read by line range) and then a delivery (constructed). Every actual request is checked for: the
// stage task text; the duty blocks wired to the stage, the increment block (charter 3.2) among them; the tools offered
// with the definition's catalogue text; the level-two materials of the definition's spec; the statement that tool
// results come back with every later request of the stage; in Research Contract, the decision point after it. Then a
// linked run from after Idea Selection: its first request carries the linked-run text, the inheritance list at level one,
// the prefilled user goal record and the research note at the boundary, the inherited deliveries of the spec at level two,
// and the tools. Set LW_PROMPT_EVIDENCE to keep every request (idea-NN-<id>-<k>.md, linked-NN-<id>-<k>.md).
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { stageBlocks } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_LIST_PATH } from "../../src/lightweight/linkedRunRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { readReadingRecords, registerFiles } from "../../src/lightweight/provenance.js";
import { REDO_INTENT_PATH } from "../../src/lightweight/redo.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, callIdsOnDisk, exists, newTask, readBytes, readDelivery, readJson, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const IDEA_STAGES: readonly StageId[] = ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"];
const refusingFetch = (async () => { throw new Error("prompt-bearing fixture: no network"); }) as typeof fetch;
type Definition = { version: string; stageTexts: Record<string, string>; commonTexts: Record<string, string>; materials: Record<string, { level2: { stage?: string; parts?: string[] }[] }>;
  tools: { catalogue: { name: string; description: string; params: { key: string; required: boolean; description: string }[]; example: unknown }[] } };

test("Idea stages 05-08 under the current definition with the real source tools, and the first request of a linked run from after Idea Selection: stage texts, duty blocks, catalogue, level-two materials, the decision point and the inheritance list (constructed)", async t => {
  const definition = LIGHTWEIGHT_FLOW as unknown as Definition;
  const { root, tasksRoot } = await newTask(t, { userGoal: { focusOrExclusions: "Prompt-bearing fixture (Idea stages): no research." } });
  const tools = new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] });
  const source = new ScriptedProvider(constructedAnswer);
  const sourceEngine = await LightweightEngine.open(root, { provider: source });
  await sourceEngine.setStopBoundary("literature_survey");
  for (let step = 0; step < 4; step++) assert.equal((await sourceEngine.advance()).rejection, undefined);
  const requests: { callId: string; stageId: StageId; requestText: string }[] = [];
  const author = new ScriptedProvider(request => {
    requests.push(request);
    const round = request.requestText.includes("## Tool rounds of this stage");
    if (!round && /\n- search: /.test(request.requestText))
      return { text: toolBlock([{ tool: "search", provider: "inspire", query: "refersto:recid:3088146" }, { tool: "read_file", path: `${stageDirectory("literature_survey")}/body.md`, startLine: 1, endLine: 2 }]),
        finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    return constructedAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider: author, tools });
  await engine.setStopBoundary("data_need_check");
  for (let step = 0; step < 12 && !(await engine.getState()).position?.delivered.includes("data_need_check"); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await engine.getState()).position?.delivered.slice(4), [...IDEA_STAGES, "data_need_check"]);
  const offered = tools.tools as readonly ToolName[];
  const evidence = process.env.LW_PROMPT_EVIDENCE;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const counts = new Map<StageId, number>();
  for (const request of requests.filter(item => IDEA_STAGES.includes(item.stageId))) {
    const k = (counts.get(request.stageId) ?? 0) + 1;
    counts.set(request.stageId, k);
    if (evidence) await fs.writeFile(path.join(evidence, `idea-${String(stageIndex(request.stageId) + 1).padStart(2, "0")}-${request.stageId}-${k}.md`), request.requestText);
    const text = request.requestText;
    const where = `${request.stageId} request ${k}`;
    assert.ok(text.startsWith(`AutoPhysicist lightweight flow ${definition.version}:`), where);
    assert.ok(text.includes(definition.stageTexts[request.stageId].trimEnd()), `${where}: its stage task text`);
    // M18: these are author guidance in the actual request, never response-validation gates.
    if (request.stageId === "novelty_context_check")
      assert.match(text, /ranges needed to judge the claimed difference, including the relevant definitions, methods and results/);
    if (request.stageId === "idea_confirmation") {
      assert.match(text, /key inputs, definitions and resources already available or realistically obtainable/);
      assert.match(text, /ease of calculation or checking alone is not a reason to choose/);
    }
    if (request.stageId === "research_target_contract") {
      assert.match(text, /how the decisive comparison can be carried out with the available capabilities/);
      assert.match(text, /distinguish what was read, obtained or executed and what it established from what remains planned or unchecked/);
      assert.match(text, /A plan whose central comparison cannot yet be made, whose data may not be obtainable or whose expected position is modest is a complete delivery when it says so/);
      assert.match(text, /mathematical justification from a constructive route from actual inputs to the required scientific output/);
      assert.match(text, /unverified implementation, dependency or error-control assumptions/);
      assert.match(text, /Reuse existing feasibility evidence; an analytic contribution does not require a computational prototype/);
    }
    for (const block of stageBlocks(request.stageId).filter(name => !["capabilities", "budget", "format"].includes(name)))
      assert.ok(text.includes(definition.commonTexts[block].trimEnd().split("\n")[0]), `${where}: block ${block}`);
    assert.ok(stageBlocks(request.stageId).includes("increment"), `${where}: charter 3.2 increment block wired`);
    assert.ok(text.includes("## Increment and result position"), `${where}: the increment block is sent`);
    assert.ok(text.includes(definition.commonTexts.increment.trimEnd()), `${where}: the entire current priority and contribution block is actually sent`);
    assert.match(text, /an unresolved claim to originality or an unconfirmed publication level does not block ordinary stage delivery or flow completion/);
    assert.match(text, /preserving the resources needed to complete, review and present a coherent manuscript in a usable form/);
    assert.ok(text.includes("Keep the validity of a result, its useful addition over the closest work and the evidence for that addition separate"), `${where}: validity is not a contribution verdict`);
    // Tools are offered in every request of the stage (the round cap is not reached).
    for (const spec of definition.tools.catalogue) {
      const listed = `- ${spec.name}: ${spec.description} Parameters: ${spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ")}. Example: ${JSON.stringify(spec.example)}`;
      assert.equal(text.includes(listed), offered.includes(spec.name as ToolName), `${where}: ${spec.name}`);
    }
    assert.match(text, /sends them with every later request of this stage/, `${where}: tool results come back with every later request (M9 P3)`);
    assert.match(text, /At INSPIRE, a record is found by arxiv:<identifier> or doi:<DOI>, and the works that cite a record by refersto:recid:<record number>/, `${where}: M9 P1`);
    assert.match(text, /each line is shown after its line number and "\| "/, `${where}: M9 F9`);
    if (k === 2) {
      assert.match(text, /### Tool round 1 \(answer of call/, `${where}: the tool round comes back`);
      assert.match(text, /INSPIRE (?:returned|search)|Not obtained: .*INSPIRE|the inspire search/i, `${where}: the search result`);
      assert.match(text, /1\| /, `${where}: read_file numbered the lines it supplied`);
    }
    // Level two: the definition's spec for the stage.
    const inputs = await readJson<{ entries: { path: string; level?: number; role: string; delivery: string }[] }>(root, callPaths(request.callId).inputs);
    for (const spec of definition.materials[request.stageId].level2) {
      const stageId = (spec.stage === "previous" ? IDEA_STAGES[IDEA_STAGES.indexOf(request.stageId) - 1] ?? "literature_survey" : spec.stage) as StageId;
      const body = `${stageDirectory(stageId)}/body.md`;
      const entry = inputs.entries.find(item => item.path === body);
      assert.deepEqual([entry?.level, entry?.delivery], [2, "provided"], `${where}: ${body} at level two`);
    }
  }
  assert.deepEqual([...counts.values()], [2, 2, 2, 2], "one tool round and one delivery per Idea stage");
  const rc = requests.find(request => request.stageId === "research_target_contract")!;
  assert.match(rc.requestText, /After this stage the user sees this plan beside the user goal record and may inspect or intervene using the application's controls\./);
  assert.match(rc.requestText, /Do not require their material provision or branch selection for ordinary continuation/);
  assert.match(rc.requestText, /Choose a concrete, executable main route and a small ordered set of evidence-dependent fallbacks within the user goal and existing budget/);
  const generation = requests.find(request => request.stageId === "idea_generation")!;
  assert.match(generation.requestText, /A candidate is not left out only because its decisive test is costly or its outcome uncertain; state the cost and the uncertainty instead\./);
  assert.match(generation.requestText, /the source paper is an entry point to the field, not a requirement to retain its model, object of study, central observable or method\./);
  assert.match(generation.requestText, /Candidates may combine relevant works, transfer methods across related fields or address a scientifically connected question beyond the source's own aims\./);
  assert.match(generation.requestText, /without a required mix or number of directions\./);
  const next = requests.find(request => request.stageId === "data_need_check")!;
  assert.match(next.requestText, /## Anchor research note \(run\/anchor-research-note\.md\)/, "the anchor after Research Contract");
  await assertInvariants(root);
  await assertRequestRecords(root, requests as never);

  // The first request of a linked run from after Idea Selection.
  const linked = await createLinkedRun(root, { boundaryStageId: "idea_confirmation" }, { tasksRoot });
  assert.ok(!("problems" in linked));
  const linkedRoot = path.join(tasksRoot, linked.taskId);
  const linkedRequests: { callId: string; stageId: StageId; requestText: string }[] = [];
  const linkedAuthor = new ScriptedProvider(request => { linkedRequests.push(request); return constructedAnswer(request); });
  const linkedEngine = await LightweightEngine.open(linkedRoot, { provider: linkedAuthor, tools });
  assert.equal((await linkedEngine.getState()).machine.kind, "waiting_user");
  assert.equal(linkedRequests.length, 0, "nothing is sent until the user continues");
  assert.equal((await linkedEngine.advance()).rejection, undefined);
  const first = linkedRequests[0];
  if (evidence) await fs.writeFile(path.join(evidence, "linked-08-research_target_contract-1.md"), first.requestText);
  assert.equal(first.stageId, "research_target_contract");
  assert.ok(first.requestText.includes(definition.stageTexts.research_target_contract.trimEnd()));
  assert.ok(first.requestText.includes(definition.commonTexts["linked-run"].split("{{")[0]), "the linked-run text of the definition");
  assert.match(first.requestText, /^## Inheritance list \(inherited\/INHERITANCE\.md\)$/m);
  assert.match(first.requestText, /## User goal record \(run\/user-goal\.md\)\n\n# User goal record/);
  assert.match(first.requestText, /- search: /, "the tools are offered");
  const linkedInputs = await readJson<{ entries: { path: string; level?: number; role: string; delivery: string }[] }>(linkedRoot, callPaths(first.callId).inputs);
  const at = (relative: string) => linkedInputs.entries.find(item => item.path === relative);
  assert.deepEqual([at(INHERITANCE_LIST_PATH)?.level, at(INHERITANCE_LIST_PATH)?.role], [1, "inheritance"]);
  for (const stageId of ["idea_confirmation", "novelty_context_check"] as const)
    assert.deepEqual([at(`inherited/${stageDirectory(stageId)}/body.md`)?.level, at(`inherited/${stageDirectory(stageId)}/body.md`)?.delivery], [2, "provided"], stageId);
  assert.deepEqual([at(`inherited/${stageDirectory("idea_confirmation")}/research-note.md`)?.level], [2], "the research note in effect at the boundary");
  assert.deepEqual([at("inherited/run/revision-record.md")?.level, at("inherited/run/revision-record.md")?.delivery], [2, "provided"], "the origin's revision record up to the boundary (historical)");
  assert.match(first.requestText, /Revision record of lw-[0-9a-f-]+ up to the boundary \(historical judgement, to be re-checked\): inherited\/run\/revision-record\.md/);
  await assertRequestRecords(linkedRoot, linkedRequests as never);

  await t.test("a fresh after05 graph-convention checkpoint really reads a path-only input, reopens and preserves ordinary adverse conclusions (offline engineering only)", async () => {
    // Reuse this test's real-engine origin, not hand-written stage records or another25-stage builder.
    // The scripted conclusions test literal transport/acceptance, never their scientific truth.
    const originBefore = await snapshotTree(root);
    const boundary = await readDelivery(root, "idea_generation");
    const branch = await createLinkedRun(root, {
      boundaryStageId: "idea_generation", boundaryDeliveredAt: boundary.deliveredAt, stopAfterStageId: "research_target_contract",
      userGoalAddition: "SYNTHETIC GRAPH DOMAIN: compare directed-graph record conventions under supplied evidence; offline fixture, not research.",
    }, { tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the graph checkpoint origin is read-only"); } }) });
    assert.ok(!("problems" in branch));
    const branchRoot = path.join(tasksRoot, branch.taskId), store = new FileRunStore(branchRoot);
    assert.notEqual(branch.taskId, path.basename(root));
    assert.deepEqual(branch.record.inheritedStages.map(stage => [stage.stageId, stage.deliveredInTask]),
      LIGHTWEIGHT_STAGES.slice(0, 5).map(stage => [stage.id, path.basename(root)]));
    assert.deepEqual(await callIdsOnDisk(branchRoot), [], "creation sends nothing");
    const priorPath = "uploads/file-00000000-0000-4000-8000-000000000162/neutral-graph-prior.txt";
    const priorLines = ["SYNTHETIC GRAPH SOURCE - NOT RESEARCH",
      "GRAPH-DECISIVE-RANGE: the supplied convention has labeled nodes and directed edges.",
      "GRAPH-DECISIVE-STATUS: this is an attributed baseline statement, not evidence of a new contribution.",
      "GRAPH-UNREQUESTED-RANGE: this line must not be reported as supplied by the range read."];
    const priorBytes = Buffer.from(`${priorLines.join("\n")}\n`);
    await store.writeText(priorPath, priorBytes);
    await registerFiles(store, [{ path: priorPath, origin: "user_provided", requestedBy: "user", bytes: priorBytes,
      originalName: "neutral-graph-prior.txt", note: "Tiny synthetic comparison input; no scientific result." }], new Date().toISOString());
    const outcomes = {
      novelty_context_check: "GRAPH-KNOWN: the supplied baseline convention is attributed; no added contribution is certified.",
      idea_confirmation: "GRAPH-UNRESOLVED: the closest comparison remains incomplete; correctness would not settle an independent addition.",
      research_target_contract: "GRAPH-NEGATIVE: this fixture retains no supported new contribution; the comparison and its missing evidence are reported without a retry.",
    } as const;
    const graphAuthor = new ScriptedProvider(async request => {
      if (evidence) await fs.writeFile(path.join(evidence, `graph-checkpoint-${request.stageId}-${request.callId}.md`), request.requestText);
      assert.ok(Object.hasOwn(outcomes, request.stageId), "only06-08 are sent");
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[request.stageId]), "the full current stage text is actually sent");
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts.increment.trimEnd()), "the full generic contribution block is actually sent");
      assert.match(request.requestText, /SYNTHETIC GRAPH DOMAIN/);
      if (request.stageId === "novelty_context_check" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "read_file", path: priorPath, startLine: 2, endLine: 3 }]), finishReason: "stop" };
      return { text: `${outcomes[request.stageId as keyof typeof outcomes]}\n`, finishReason: "stop" };
    });
    let graph = await LightweightEngine.open(branchRoot, { provider: graphAuthor, tools });
    const initial = await graph.getState();
    assert.deepEqual(initial.position, { stageId: "novelty_context_check", delivered: [], inherited: LIGHTWEIGHT_STAGES.slice(0, 5).map(stage => stage.id) });
    assert.equal(initial.control.auto, false);
    for (let step = 0; step < 3 && !(await graph.getState()).position?.delivered.includes("novelty_context_check"); step++)
      assert.equal((await graph.advance()).rejection, undefined);
    assert.equal(graphAuthor.count, 2, "one real read_file round and one scripted delivery");
    const originalInventory = await readJson<{ entries: { path: string; delivery: string; sha256?: string }[] }>(branchRoot, callPaths(graphAuthor.callIds[0]).inputs);
    assert.equal(originalInventory.entries.find(entry => entry.path === priorPath)?.delivery, "path_only");
    assert.ok(!graphAuthor.requests[0].requestText.includes(priorLines[1]), "path-only listing is not source text");
    const observed = graphAuthor.requests[1].requestText;
    assert.ok(observed.includes(`2| ${priorLines[1]}`) && observed.includes(`3| ${priorLines[2]}`), "the later request really carries the requested numbered source lines");
    assert.ok(!observed.includes(priorLines[3]), "an unrequested line is not claimed read");
    const readings = (await readReadingRecords(store)).filter(record => record.path === priorPath);
    assert.equal(readings.length, 1);
    assert.deepEqual([readings[0].sha256, readings[0].bytes, readings[0].startLine, readings[0].endLine, readings[0].requestedBy],
      [sha256(priorBytes), priorBytes.length, 2, 3, "model"], "actual reading range and original RAW bytes are recorded");
    const saved = await readBytes(branchRoot, `${stageDirectory("novelty_context_check")}/delivery.json`);
    graph = await restart(branchRoot, { provider: graphAuthor, tools });
    assert.equal(graphAuthor.count, 2, "reopening does not send");
    assert.equal((await graph.getState()).control.auto, false);
    assert.deepEqual(await readBytes(branchRoot, `${stageDirectory("novelty_context_check")}/delivery.json`), saved);
    for (let step = 0; step < 3 && !(await graph.getState()).position?.delivered.includes("research_target_contract"); step++)
      assert.equal((await graph.advance()).rejection, undefined);
    assert.deepEqual(graphAuthor.requests.map(request => request.stageId), ["novelty_context_check", "novelty_context_check", "idea_confirmation", "research_target_contract"]);
    for (const [stageId, body] of Object.entries(outcomes)) {
      const delivery = await readDelivery(branchRoot, stageId as keyof typeof outcomes);
      assert.equal(await readText(branchRoot, delivery.bodyPath), `${body}\n`, "known, unresolved and negative bodies are saved verbatim");
      assert.equal(delivery.fileSha256?.[delivery.bodyPath], sha256(`${body}\n`));
      assert.equal(delivery.incomplete, false, "no positive-contribution gate is imposed");
    }
    const final = await graph.getState();
    assert.deepEqual(final.position?.delivered, ["novelty_context_check", "idea_confirmation", "research_target_contract"]);
    assert.deepEqual(final.position?.inherited, LIGHTWEIGHT_STAGES.slice(0, 5).map(stage => stage.id));
    assert.equal(final.position?.stageId, "data_need_check");
    assert.deepEqual(final.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(final.openCall, null);
    assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(root)), [], "all origin bytes/metadata remain unchanged");
    await assertInvariants(branchRoot);
    await assertRequestRecords(branchRoot, graphAuthor.requests);
  });

  await t.test("after04 finite-order screens carry value, cost and operational acceptance criteria in actual requests without a science gate or upstream replay (synthetic, offline)", async t => {
    // Reuse the saved Source boundary. Scripted conclusions establish transport and
    // ordinary delivery only, not a theorem, a useful contribution or a model decision.
    const originBefore = await snapshotTree(root);
    const boundary = await readDelivery(root, "literature_survey");
    const fixtures: { name: string; readPrior: boolean; withTools: boolean; aim: string; criterion: string; outcome: string;
      joint?: { conditions: string; finding: string; revision?: string } }[] = [
      { name: "covered-prior", readPrior: true, withTools: true,
        aim: "Compare a synthetic finite-order claim with the supplied prior result; no physical source assumptions apply.",
        criterion: 'ORDER-CRITERION-A: "covered" means the supplied prior entails the stated consequence throughout the declared finite class; a compatible example alone does not establish that condition.',
        outcome: "ORDER-COVERED: the supplied prior already covers this proposed finite-order consequence. No supported independent addition remains; alternatives were not established and this is an unresolved report, not an innovative selection." },
      { name: "no-tools-at-budget", readPrior: false, withTools: false,
        aim: "Assess a synthetic order-preserving-map candidate using upstream evidence only; no reading or computation tool is configured.",
        criterion: 'ORDER-CRITERION-B: "usable map" means preserving every listed relation; totality is a necessary condition, and no justification of the additional condition has been supplied.',
        outcome: "ORDER-UNCHECKED: neither the proposed addition nor the cost of its decisive comparison has been established. A pilot estimate, the core proof and optional extensions are distinct unperformed work; no contribution or affordability is claimed." },
      { name: "analytical-only", readPrior: false, withTools: true,
        aim: "Consider a purely theoretical question about finite partial orders; no numerical target, program or simulation is required.",
        criterion: 'ORDER-CRITERION-C: "uniform extension" concerns every finite partial order in the declared class; a worked limiting case leaves the full claim unresolved.',
        outcome: "ORDER-THEORY: a worked limiting case and a proof are possible next bounded steps. They remain unperformed; no numerical pilot is needed for this analytical-only plan and no theorem or independent addition is certified." },
      { name: "explicit-reproduction", readPrior: false, withTools: false,
        aim: "Explicit user aim: reproduce the supplied finite-order result under its original definitions only; exclude new objects and independent-contribution proposals.",
        criterion: 'ORDER-CRITERION-D: "reproduction" retains the original definitions and declared cases; replacing that criterion after an adverse outcome is not reproduction success.',
        outcome: "ORDER-REPRODUCTION: retain the explicit user reproduction aim and original definitions. No new-contribution search, reproduction execution or scientific success is claimed; the remaining reproduction work is stated honestly." },
      { name: "joint-incompatible", readPrior: true, withTools: true,
        aim: "Inspect a synthetic integer-count model under both supplied deterministic intervals; retain the same count convention and original criteria.",
        criterion: "COUNT-CRITERION: one integer count must satisfy both original intervals; neither interval may be dropped or widened.",
        outcome: "COUNT-ADVERSE: the scripted incompatibility remains an ordinary delivery; no alternative or independent contribution is established.",
        joint: { conditions: "COUNT-INPUT: the same integer count, in the same units, lies in [2,3] and [7,8]; these are deterministic uncertainty sets.",
          finding: "SYNTHETIC-JOINT-INCOMPATIBLE: the original interval intersection is empty; preserve both conditions and this result rather than silently replacing an interval." } },
      { name: "necessary-screen-only", readPrior: false, withTools: true,
        aim: "Inspect a synthetic finite-relation candidate without promoting a local necessary check to a whole-class conclusion.",
        criterion: "RELATION-CRITERION: the entire declared relation must be a strict partial order; observing no self-edge in a fragment is not sufficient.",
        outcome: "RELATION-UNRESOLVED: a necessary screen found no contradiction in the fragment; global compatibility and any scientific addition remain unproved.",
        joint: { conditions: "RELATION-INPUT: only one fragment of a finite relation is supplied; its domain is declared, but the remaining transitivity cases are unavailable.",
          finding: "SYNTHETIC-NECESSARY-SCREEN-ONLY: local screening is not a feasibility witness, a proof over the full domain or a novelty verdict." } },
      { name: "missing-joint-evidence-and-tools", readPrior: false, withTools: false,
        aim: "Assess a synthetic stock-ledger route without source records or reading and computation tools.",
        criterion: "LEDGER-CRITERION: use the original count intervals and declared conversion; missing values must not be reconstructed as an approved substitute.",
        outcome: "LEDGER-UNRESOLVED: joint compatibility has not been checked; no failure certificate, measured failure or successful pilot is claimed.",
        joint: { conditions: "LEDGER-INPUT: the model requires integer stocks, but the source intervals and conversion convention have not been supplied.",
          finding: "SYNTHETIC-MISSING-EVIDENCE: preserve unknown inputs and compatibility; unavailable tools do not require a fabricated check." } },
      { name: "explicit-reproduction-incompatible", readPrior: false, withTools: false,
        aim: "Explicit user aim: reproduce the supplied synthetic label model under all original preparations; do not select another question.",
        criterion: "LABEL-CRITERION: preserve the source labels and both original preparations even if they cannot be jointly reproduced.",
        outcome: "LABEL-ADVERSE: report the incompatible reproduction conditions without a new-contribution search or a changed target.",
        joint: { conditions: "LABEL-INPUT: the original preparations require the same label to be both first and last in a strict two-label order.",
          finding: "SYNTHETIC-REPRODUCTION-INCOMPATIBLE: retain the fixed source case and report its incompatible preparations; do not relabel a different case as reproduction." } },
      { name: "joint-incompatible-explicit-replan", readPrior: true, withTools: true,
        aim: "Compare bounded inference questions on one fixed synthetic graph, retaining the original global-route failure when proposing a different local question.",
        criterion: "GRAPH-CRITERION: the original global route requires an acyclic completion retaining every supplied edge; a new question cannot count as its success.",
        outcome: "GRAPH-EXPLORATORY: these scripted statuses exercise explicit revision and byte preservation only, not model reasoning or scientific achievement.",
        joint: { conditions: "GRAPH-INPUT: the same finite graph contains both A-to-B and B-to-A edges; retain these original observations and the global-route criterion.",
          finding: "SYNTHETIC-ORIGINAL-ROUTE: false; the original acyclic route is incompatible with the retained edges.",
          revision: "EXPLICIT REVISION: the original global claim remains false under its unchanged inputs and criterion. The new question classifies the observed local strongly connected component. SIMULATED-NEW-ROUTE-SCREEN: true, a local witness only; global feasibility and an independent contribution are not established." } },
    ];
    for (const fixture of fixtures) await t.test(fixture.name, async () => {
      const limit = fixture.readPrior ? 5 : 4;
      const branch = await createLinkedRun(root, {
        boundaryStageId: "literature_survey", boundaryDeliveredAt: boundary.deliveredAt,
        stopAfterStageId: "research_target_contract", requestLimit: limit, roundCap: 1, writingReserveRequests: 0,
        userGoalAddition: `SYNTHETIC FINITE-ORDER SCREEN - NOT RESEARCH\n${fixture.aim}\n${fixture.criterion}${fixture.joint ? `\n${fixture.joint.conditions}` : ""}`,
      }, { tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the finite-order origin is read-only"); } }) });
      assert.ok(!("problems" in branch));
      const branchRoot = path.join(tasksRoot, branch.taskId), store = new FileRunStore(branchRoot);
      const priorPath = "uploads/file-00000000-0000-4000-8000-000000000312/finite-order-prior.txt";
      const priorLines = ["SYNTHETIC FINITE-ORDER PRIOR - NOT RESEARCH",
        fixture.joint ? `JOINT-SUPPLIED-RANGE: ${fixture.joint.conditions}` : "ORDER-PRIOR-RANGE: the supplied prior already proves the proposed consequence under these definitions.",
        fixture.joint?.finding ?? "ORDER-PRIOR-STATUS: this fixture assertion supplies no independent new contribution.",
        "ORDER-OUTSIDE-READ: this line is outside the requested comparison range."];
      const priorBytes = Buffer.from(`${priorLines.join("\n")}\n`);
      if (fixture.readPrior) {
        await store.writeText(priorPath, priorBytes);
        await registerFiles(store, [{ path: priorPath, origin: "user_provided", requestedBy: "user", bytes: priorBytes,
          originalName: "finite-order-prior.txt", note: "Synthetic comparator; no scientific evidence." }], new Date().toISOString());
      }
      const body = (stageId: StageId) => `SYNTHETIC FINITE-ORDER SCREEN - NOT RESEARCH\n${stageId}\n${fixture.criterion}\n${fixture.outcome}\n`
        + (fixture.joint ? `${fixture.joint.conditions}\n${fixture.joint.finding}\n${fixture.joint.revision && stageIndex(stageId) >= stageIndex("idea_confirmation") ? `${fixture.joint.revision}\n` : ""}` : "");
      const provider = new ScriptedProvider(request => {
        assert.ok(IDEA_STAGES.includes(request.stageId), "only05-08 may be called after the04 boundary");
        if (fixture.readPrior && request.stageId === "idea_generation" && !request.requestText.includes("## Tool rounds of this stage"))
          return { text: toolBlock([{ tool: "read_file", path: priorPath, startLine: 2, endLine: 3 }]), finishReason: "stop" };
        return { text: fixture.joint?.revision && request.stageId === "idea_confirmation"
          ? structuredAnswer({ body: body(request.stageId), issues: [`${fixture.joint.revision}\n`] }) : body(request.stageId), finishReason: "stop" };
      });
      const screen = await LightweightEngine.open(branchRoot, { provider, ...(fixture.withTools ? { tools } : {}) });
      const initial = await screen.getState();
      assert.deepEqual(initial.position, { stageId: "idea_generation", delivered: [], inherited: LIGHTWEIGHT_STAGES.slice(0, 4).map(stage => stage.id) });
      assert.equal(initial.control.auto, false);
      assert.equal(initial.control.requestLimit, limit);
      assert.deepEqual(await callIdsOnDisk(branchRoot), [], "branch creation and configuration send nothing");
      const originalGoal = await readBytes(branchRoot, "run/user-goal.md");
      let originalCompatibilityBody: Buffer | null = null;
      for (const stageId of IDEA_STAGES) {
        const result = await screen.continueFromChat();
        assert.equal(result.rejection, undefined);
        assert.equal(result.view.position?.delivered.at(-1), stageId, "ordinary1 completes the current stage only");
        const delivery = await readDelivery(branchRoot, stageId);
        assert.equal(delivery.incomplete, false, "covered, untested, analytical and reproduction outcomes remain complete deliveries");
        assert.equal(await readText(branchRoot, delivery.bodyPath), body(stageId), "adverse or provisional author bytes are saved unchanged");
        assert.ok(Array.isArray(delivery.toolRoundCallIds), "the delivery preserves its explicit tool-round call list");
        assert.equal(delivery.toolRoundCallIds.length, fixture.readPrior && stageId === "idea_generation" ? 1 : 0);
        if (fixture.joint && stageId === "novelty_context_check") originalCompatibilityBody = await readBytes(branchRoot, delivery.bodyPath);
      }
      const expectedStages = fixture.readPrior ? ["idea_generation", ...IDEA_STAGES] : [...IDEA_STAGES];
      assert.deepEqual(provider.requests.map(request => request.stageId), expectedStages, "one requested read only; no extra pilot, retry, repair or upstream replay");
      assert.equal(provider.count, limit);
      for (const request of provider.requests) {
        const text = request.requestText;
        assert.ok(text.includes(LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd()), "the whole current stage task reaches the actual request");
        assert.ok(text.includes(LIGHTWEIGHT_FLOW.commonTexts.increment.trimEnd()), "the whole current common contribution block reaches every05-08 request");
        assert.ok(text.includes(originalGoal.toString("utf8")), "the explicit aim and exclusions remain supplied unchanged");
        assert.match(text, /compare the smallest result worth pursuing even without ambitious extensions, its physical or methodological consequence, and the evidence already supporting that difference/);
        assert.match(text, /an unperformed comparison or an attractive promised extension does not support a candidate's priority/);
        assert.match(text, /an unresolved claim to originality or an unconfirmed publication level does not block ordinary stage delivery or flow completion/);
        assert.match(text, /check whether its model and domain, conventions, inputs and any uncertainty set can hold together/);
        assert.match(text, /using an applicable analytical necessary condition or small representative witness where possible/);
        assert.match(text, /Passing a necessary screen establishes neither feasibility nor novelty/);
        assert.match(text, /preserve the original conditions and result and use the existing bounded replanning; without evidence, keep compatibility unresolved/);
        if (request.stageId === "idea_generation") assert.match(text, /Unperformed checks do not count in its favour; a ready alternative still needs its own useful addition/);
        if (request.stageId === "novelty_context_check") assert.match(text, /what useful conclusion the candidate's smallest successful result would add beyond it/);
        if (request.stageId === "idea_confirmation") {
          assert.match(text, /An unchecked promise of a larger result is not evidence for that priority/);
          assert.match(text, /Distinguish the cost of a pilot, the decisive core result and optional extensions/);
          assert.match(text, /Keep forecasts and measurements distinct and bound the route by available resources/);
          assert.match(text, /A theoretical argument or worked limiting case may supply the relevant pilot without a numerical program/);
        }
        if (request.stageId === "research_target_contract") {
          assert.match(text, /give operational definitions and a scientific justification for acceptance-critical terms/);
          assert.match(text, /distinguishing necessary conditions from any further conditions needed to establish the retained claim/);
          assert.match(text, /do not replace the original criterion after seeing the outcome and count the replacement as success/);
          assert.ok(text.includes(body("idea_confirmation").trimEnd()), "the actual request carries the original criterion with the previous provisional or adverse selection, not just a path");
          assert.match(text, /Apply the check to the actual combined choices made here before treating the main route as executable/);
          assert.match(text, /Do not silently change assumptions, inputs or criteria to obtain compatibility/);
          if (fixture.joint) assert.ok(text.includes(body("novelty_context_check").trimEnd()), "the original compatibility finding and its unchanged input conditions really reach08");
          if (fixture.joint?.revision) assert.ok(text.includes(fixture.joint.revision), "the actual08 request carries the explicit change of question without reinstating the failed original route");
        }
        const inventory = await readJson<{ entries: { path: string; delivery: string }[]; budget: { requests: { limit: number } } }>(branchRoot, callPaths(request.callId).inputs);
        assert.equal(inventory.budget.requests.limit, limit, "screening guidance never enlarges the existing request budget");
        if (request.stageId === "research_target_contract")
          assert.equal(inventory.entries.find(entry => entry.path === `${stageDirectory("idea_confirmation")}/body.md`)?.delivery, "provided", "the criterion-bearing selection is really supplied to08");
        const meta = await readJson<{ offeredTools: string[] }>(branchRoot, callPaths(request.callId).meta);
        if (!fixture.withTools) assert.deepEqual(meta.offeredTools, [], "missing tools stay unavailable rather than prompting a mandatory pilot");
      }
      if (fixture.joint) {
        assert.ok(originalCompatibilityBody);
        assert.deepEqual(await readBytes(branchRoot, `${stageDirectory("novelty_context_check")}/body.md`), originalCompatibilityBody, "later selection and contract cannot overwrite the original adverse or unresolved compatibility record");
        assert.ok(originalGoal.toString("utf8").includes(fixture.joint.conditions), "the original model, domain, convention and input constraints remain in the goal record");
        if (fixture.joint.revision) {
          assert.ok((await readText(branchRoot, "run/revision-record.md")).includes(fixture.joint.revision), "the simulated new route is an actual saved revision, not a silent replacement");
          assert.ok(!originalGoal.toString("utf8").includes(fixture.joint.revision), "the revision is not promoted to a new global user instruction");
        }
      }
      if (fixture.readPrior) {
        const first = provider.requests[0], afterRead = provider.requests[1];
        const inventory = await readJson<{ entries: { path: string; delivery: string }[] }>(branchRoot, callPaths(first.callId).inputs);
        assert.equal(inventory.entries.find(entry => entry.path === priorPath)?.delivery, "path_only");
        assert.ok(!first.requestText.includes(priorLines[1]), "listing the prior is not reading it");
        assert.ok(afterRead.requestText.includes(`2| ${priorLines[1]}`) && afterRead.requestText.includes(`3| ${priorLines[2]}`), "the real read_file result supplies the decisive range");
        assert.ok(!afterRead.requestText.includes(priorLines[3]), "the unrequested line is not represented as read");
        const readings = (await readReadingRecords(store)).filter(record => record.path === priorPath);
        assert.equal(readings.length, 1);
        assert.deepEqual([readings[0].startLine, readings[0].endLine, readings[0].sha256, readings[0].bytes], [2, 3, sha256(priorBytes), priorBytes.length]);
      }
      const final = await screen.getState();
      assert.deepEqual(final.position, { stageId: "data_need_check", delivered: [...IDEA_STAGES], inherited: LIGHTWEIGHT_STAGES.slice(0, 4).map(stage => stage.id) });
      assert.deepEqual(final.machine, { kind: "waiting_user", reason: "stop_boundary" });
      assert.equal(final.openCall, null);
      assert.equal(await exists(branchRoot, "run/executions"), false, "a theoretical plan or a cost forecast creates no execution evidence");
      assert.deepEqual(await readBytes(branchRoot, "run/user-goal.md"), originalGoal);
      assert.equal((await readUsage(store)).calls.sent, limit);
      const exhausted = await screen.continueFromChat();
      assert.equal(exhausted.view.machine.kind, "technical_pause");
      if (exhausted.view.machine.kind === "technical_pause") assert.equal(exhausted.view.machine.cause, "hard_budget");
      assert.equal(provider.count, limit, "the hard budget blocks any additional request, including an implicit replay");
      await assertInvariants(branchRoot);
      await assertRequestRecords(branchRoot, provider.requests);
    });
    assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(root)), [], "all original upstream records remain unchanged");
  });

  await t.test("ordinary method compositions use the original inputs, retain source ranges and carry covered or unassessed outcomes through05-08 (synthetic, offline)", async t => {
    // The tiny independent oracles below check that these fixtures distinguish actual
    // compositions from changed inputs. Scripted author conclusions test transport and
    // honest delivery, not a model's novelty judgment or scientific acceptance.
    const originBefore = await snapshotTree(root), boundary = await readDelivery(root, "literature_survey");
    const left = [2, 3, 5], right = [5, 8], allowed = [2, 5, 8];
    const unionThenRestrict = [...new Set([...left, ...right])].filter(value => allowed.includes(value));
    assert.deepEqual(unionThenRestrict, [2, 5, 8]);
    assert.notDeepEqual(unionThenRestrict, left.filter(value => allowed.includes(value)), "omitting one supplied input changes the answer");
    const edges = [["a", "x"], ["x", "b"]] as const, observed = ["a", "b"];
    const restrictedReachability = (graph: readonly (readonly [string, string])[]) => {
      const pairs = new Set(graph.map(([from, to]) => `${from}->${to}`));
      const vertices = [...new Set(graph.flat())];
      for (const via of vertices) for (const from of vertices) for (const to of vertices)
        if (pairs.has(`${from}->${via}`) && pairs.has(`${via}->${to}`)) pairs.add(`${from}->${to}`);
      return [...pairs].filter(pair => pair.split("->").every(vertex => observed.includes(vertex))).sort();
    };
    const closureThenRestrict = restrictedReachability(edges);
    assert.deepEqual(closureThenRestrict, ["a->b"]);
    assert.deepEqual(restrictedReachability(edges.filter(([from, to]) => observed.includes(from) && observed.includes(to))), [],
      "discarding an unobserved intermediate vertex before applying the method changes the problem");
    const fixtures = [
      { name: "union-restriction", methods: ["METHOD-A: take the union of both supplied finite sets.", "METHOD-B: intersect a supplied set with the allowed set."],
        input: `INPUT: left=${JSON.stringify(left)}; right=${JSON.stringify(right)}; allowed=${JSON.stringify(allowed)}.`,
        criterion: "CLAIM: return labels in either supplied set that are allowed; keep both sets and the allowed set fixed.",
        application: `APPLIED-COMPOSITION: Method-A then Method-B returns ${JSON.stringify(unionThenRestrict)} under the original inputs.`,
        outcome: "COVERED: the claimed answer is an attributed ordinary application. No independent addition was found in the bounded alternatives; deliver the unmet objective honestly." },
      { name: "reachability-restriction", methods: ["METHOD-A: compute directed reachability in the entire supplied graph, including intermediate vertices.", "METHOD-B: retain reachable pairs whose endpoints are observed."],
        input: `INPUT: entire graph edges=${JSON.stringify(edges)}; observed endpoints=${JSON.stringify(observed)}; paths may use x.`,
        criterion: "CLAIM: return reachability between observed endpoints using the entire graph; do not substitute the induced observed subgraph.",
        application: `APPLIED-COMPOSITION: Method-A then Method-B returns ${JSON.stringify(closureThenRestrict)} under the original inputs.`,
        outcome: "COVERED-REPLAN: the original answer remains attributed. A different question about minimal missing-edge witnesses is provisional; its proof and independent usefulness remain unperformed, not a rescue of the covered claim." },
      { name: "missing-intermediate-input", methods: ["METHOD-A: compute directed reachability in the entire supplied graph, including intermediate vertices.", "METHOD-B: retain reachable pairs whose endpoints are observed."],
        input: "INPUT: only edges within the observed endpoints are supplied; edges incident to other vertices are unavailable.",
        criterion: "CLAIM: return reachability between observed endpoints using the entire graph; missing edges cannot be assumed absent.",
        application: "UNPERFORMED-COMPOSITION: the entire graph required by Method-A is unavailable; no empty result or non-implication is established.",
        outcome: "UNASSESSED: keep the comparison provisional and assign obtaining the missing graph or a justified partial-information argument to an existing later stage; do not change the premises." },
    ];
    for (const fixture of fixtures) await t.test(fixture.name, async () => {
      const branch = await createLinkedRun(root, { boundaryStageId: "literature_survey", boundaryDeliveredAt: boundary.deliveredAt,
        stopAfterStageId: "research_target_contract", requestLimit: 5, roundCap: 1, writingReserveRequests: 0,
        userGoalAddition: `SYNTHETIC COMPOSITION CHECK - NOT RESEARCH\n${fixture.criterion}\n${fixture.input}`,
      }, { tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the composition origin is read-only"); } }) });
      assert.ok(!("problems" in branch));
      const branchRoot = path.join(tasksRoot, branch.taskId), store = new FileRunStore(branchRoot);
      const priorPath = "uploads/file-00000000-0000-4000-8000-000000000344/methods.txt";
      const inputPath = "uploads/file-00000000-0000-4000-8000-000000000345/inputs.txt";
      const files = [
        { path: priorPath, lines: ["SYNTHETIC METHODS - NOT RESEARCH", ...fixture.methods, "DOMAIN: use the same stated inputs and original claim.", "UNREAD-METHOD-APPENDIX"] },
        { path: inputPath, lines: ["SYNTHETIC INPUTS - NOT RESEARCH", fixture.input, fixture.criterion, "No further input is supplied.", "UNREAD-INPUT-APPENDIX"] },
      ];
      for (const file of files) {
        const bytes = Buffer.from(`${file.lines.join("\n")}\n`);
        await store.writeText(file.path, bytes);
        await registerFiles(store, [{ path: file.path, origin: "user_provided", requestedBy: "user", bytes, originalName: path.basename(file.path) }], new Date().toISOString());
      }
      const comparison = `${fixture.criterion}\n${fixture.input}\nSOURCES: ${priorPath}:2-4; ${inputPath}:2-4.\n${fixture.application}\n${fixture.outcome}\n`;
      const body = (stageId: StageId) => `SYNTHETIC COMPOSITION CHECK - NOT RESEARCH\n${stageId}\n`
        + (stageId === "idea_generation" ? `${fixture.criterion}\n${fixture.input}\nThe prior-method application is still planned.\n` : comparison);
      const provider = new ScriptedProvider(async request => {
        assert.ok(IDEA_STAGES.includes(request.stageId), "only05-08 are requested");
        assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd()));
        if (evidence) await fs.writeFile(path.join(evidence, `composition-${fixture.name}-${request.stageId}-${request.callId}.md`), request.requestText);
        if (request.stageId === "novelty_context_check") {
          assert.match(request.requestText, /including their ordinary composition/);
          assert.match(request.requestText, /candidate's same premises, inputs and domain/);
          assert.match(request.requestText, /smallest claimed result and useful consequence/);
          if (!request.requestText.includes("## Tool rounds of this stage"))
            return { text: toolBlock(files.map(file => ({ tool: "read_file", path: file.path, startLine: 2, endLine: 4 }))), finishReason: "stop" };
          for (const file of files) for (let line = 2; line <= 4; line++)
            assert.ok(request.requestText.includes(`${line}| ${file.lines[line - 1]}`), "actual method and input ranges precede the scripted application");
        }
        if (request.stageId === "idea_confirmation") {
          assert.match(request.requestText, /strongest examined methods are applied or composed under the same premises/);
          assert.ok(request.requestText.includes(body("novelty_context_check").trimEnd()), "selection receives the actual comparison, not just a source path");
        }
        if (request.stageId === "research_target_contract") {
          assert.match(request.requestText, /what its actual application or ordinary composition under the same premises already implies/);
          assert.ok(request.requestText.includes(body("idea_confirmation").trimEnd()), "contract retains the covered claim or missing input and honest leftover");
        }
        return { text: structuredAnswer({ body: body(request.stageId), note: body(request.stageId),
          issues: request.stageId === "idea_generation" ? [] : [fixture.outcome] }), finishReason: "stop" };
      });
      const engine = await LightweightEngine.open(branchRoot, { provider, tools });
      const originalGoal = await readBytes(branchRoot, "run/user-goal.md");
      for (const stageId of IDEA_STAGES) {
        const result = await engine.continueFromChat();
        assert.equal(result.rejection, undefined);
        assert.equal(result.view.position?.delivered.at(-1), stageId, "1 includes the bounded read round and delivers only this stage");
        const delivery = await readDelivery(branchRoot, stageId);
        assert.equal((await readText(branchRoot, delivery.bodyPath)).trimEnd(), body(stageId).trimEnd());
        assert.equal(delivery.incomplete, false, "covered and unassessed comparisons impose no science admission gate");
      }
      assert.deepEqual(provider.requests.map(request => request.stageId), ["idea_generation", "novelty_context_check", "novelty_context_check", "idea_confirmation", "research_target_contract"], "no extra search, pilot, upstream replay or hidden replan loop");
      const initialRead = provider.requests[1], afterRead = provider.requests[2];
      const inventory = await readJson<{ entries: { path: string; delivery: string }[] }>(branchRoot, callPaths(initialRead.callId).inputs);
      const readings = await readReadingRecords(store);
      for (const file of files) {
        assert.equal(inventory.entries.find(entry => entry.path === file.path)?.delivery, "path_only");
        const reading = readings.filter(record => record.path === file.path);
        assert.equal(reading.length, 1);
        assert.deepEqual([reading[0].startLine, reading[0].endLine, reading[0].sha256], [2, 4, sha256(`${file.lines.join("\n")}\n`)]);
        assert.ok(!afterRead.requestText.includes(file.lines[4]), "unrequested appendix is not read");
      }
      assert.ok((await readText(branchRoot, "run/revision-record.md")).includes(fixture.outcome));
      assert.deepEqual(await readBytes(branchRoot, "run/user-goal.md"), originalGoal, "the composition does not rewrite its original premises");
      assert.deepEqual((await engine.getState()).machine, { kind: "waiting_user", reason: "stop_boundary" });
      assert.equal(provider.count, 5);
      await assertInvariants(branchRoot);
      await assertRequestRecords(branchRoot, provider.requests);
    });
    assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(root)), [], "the original Source and Idea records remain unchanged");
  });
});

test("paper-only related-field exploration and an explicit reproduction goal use actual requests and ordinary deliveries (synthetic, offline)", async t => {
  // These scripts exercise request transport, saving and controls, not model discovery or scientific novelty.
  const fixtures: { name: string; papers: string[]; idea: string; openProblem?: string; distinction?: string; question?: string; exclusions?: string }[] = [
    { name: "condensed-matter", papers: ["CM-A: a synthetic lattice paper uses a spectral-moment construction.", "CM-B: a synthetic transport paper uses a memory-kernel construction."],
      openProblem: "Which frequency maximizes the response as disorder increases?",
      distinction: "CM: prescribing the peak position cannot predict it. Hold the moments fixed and test the peak against a baseline.",
      idea: "CM-COMBINATION: combine CM-A's spectral moments with CM-B's memory kernel for a related disordered network; the source object and central observable change. This is an untested candidate, not a supported new result." },
    { name: "gravity", papers: ["GR-A: a synthetic gravitational-response paper describes a mode-expansion method."],
      openProblem: "Can a moving boundary forbid a second pulse?",
      distinction: "GR: varying the boundary is an input. Derive a causal exclusion condition and check its static limit.",
      idea: "GR-RELATED-OBJECT: explore the mode-expansion method for a related analogue-response question beyond GR-A's own aims; scientific usefulness and novelty remain unchecked." },
    { name: "fixed-reproduction", papers: ["GR-R: a synthetic gravity paper defines a toy response coefficient."],
      question: "Reproduce GR-R's toy response coefficient under its stated definitions only.", exclusions: "Keep the source object and observable; exclude analogue models and new-observable proposals.",
      idea: "GR-REPRODUCTION: retain the user-fixed reproduction question and exclusions. No independent-contribution search is required and no reproduction has actually been executed in this fixture." },
  ];
  for (const fixture of fixtures) await t.test(fixture.name, async t => {
    const files = fixture.papers.map((paper, index) => ({ path: `uploads/file-00000000-0000-4000-8000-000000000310/paper-${index + 1}.txt`,
      content: `SYNTHETIC PAPER - NOT RESEARCH\n${paper}\nRead status: synthetic supplied excerpt, not an executed result.\nOUTSIDE-TOOL-RANGE-${fixture.name}-${index}: outside the requested range.\n` }));
    const { root } = await newTask(t, { userGoal: fixture.question ? { researchQuestion: fixture.question, focusOrExclusions: fixture.exclusions } : undefined, extraFiles: files });
    const store = new FileRunStore(root);
    await registerFiles(store, files.map(file => ({ path: file.path, origin: "user_provided", requestedBy: "user", bytes: Buffer.from(file.content), originalName: path.basename(file.path) })), new Date().toISOString());
    const identity = await readBytes(root, "task.json"), goal = await readBytes(root, "run/user-goal.md");
    const contractNote = `SYNTHETIC CONTRACT - NOT RESEARCH\n${fixture.idea}\nThe decisive comparison remains unexecuted.\n`;
    const provider = new ScriptedProvider(request => {
      if (request.stageId === "source_formula_ledger" && fixture.openProblem)
        return { text: `SYNTHETIC LEDGER\nA convention mismatch limits reuse.\n=== AP:RESEARCH-NOTE ===\nCheck the convention before reuse. ${fixture.openProblem}\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      if (request.stageId === "novelty_context_check" && fixture.distinction)
        return { text: `SYNTHETIC COMPARISON\nUnverified proposal.\n=== AP:RESEARCH-NOTE ===\n${fixture.distinction}\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      if (request.stageId === "literature_survey") {
        if (!request.requestText.includes("## Tool rounds of this stage"))
          return { text: toolBlock(files.map(file => ({ tool: "read_file", path: file.path, startLine: 1, endLine: 3 }))), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
        return { text: `SYNTHETIC SURVEY - NOT RESEARCH\n${fixture.papers.join("\n")}\nThe tool read returned lines 1-3; earlier source-stage requests also carried the complete user uploads. No external search or scientific check was made.\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      }
      if (request.stageId === "idea_generation") return { text: `${fixture.idea}\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      if (request.stageId === "research_target_contract") return { text: `${fixture.idea}\n=== AP:RESEARCH-NOTE ===\n${contractNote}`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    });
    const tools = new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] });
    const engine = await LightweightEngine.open(root, { provider, tools });
    const redo = fixture.name === "condensed-matter", limit = redo ? 11 : 10;
    await engine.setRequestLimit(limit);
    await engine.setStopBoundary("research_target_contract");
    for (const stage of LIGHTWEIGHT_STAGES.slice(0, 5)) {
      const result = await engine.continueFromChat();
      assert.equal(result.rejection, undefined);
      assert.equal(result.view.position?.delivered.at(-1), stage.id, "1 delivers one stage, including its tool round");
    }
    assert.equal(await readText(root, `${stageDirectory("idea_generation")}/body.md`), `${fixture.idea}\n`, "a combination or related-object candidate saves verbatim without a scientific approval gate");
    if (redo) {
      const delivered = await readDelivery(root, "idea_generation"), old = await readBytes(root, delivered.bodyPath), count = provider.count;
      await engine.setAuto(true);
      assert.equal((await engine.redoFromChat({ stageId: delivered.stageId, deliveredAt: delivered.deliveredAt }, "SYNTHETIC-REDO-SCOPE: clarify the same candidate only.")).rejection, undefined);
      const intent = await readJson<{ historyDirectory: string }>(root, REDO_INTENT_PATH);
      assert.deepEqual(await readBytes(root, `${intent.historyDirectory}/${delivered.bodyPath}`), old, "2 keeps the previous delivery");
      assert.equal(provider.count, count + 1);
      assert.equal((await engine.getState()).control.auto, false, "2 stops after the redone stage");
    }
    await engine.setAuto(true);
    for (let step = 0; step < 3; step++) assert.equal((await engine.advance()).rejection, undefined);
    assert.deepEqual((await engine.getState()).machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal((await engine.continueFromChat()).view.position?.delivered.at(-1), "data_need_check");
    const ledger = provider.requests.find(request => request.stageId === "source_formula_ledger")!.requestText;
    assert.match(ledger, /What physical question would remain open even if the source were correct/);
    assert.match(ledger, /what the system would do under specified conditions/);
    assert.match(ledger, /Retain discrepancies and their consequences for reuse/);
    const generation = provider.requests.find(request => request.stageId === "idea_generation")!.requestText;
    assert.match(generation, /When the user has not fixed a narrower research question, the source paper is an entry point to the field/);
    assert.match(generation, /Candidates may combine relevant works, transfer methods across related fields/);
    assert.match(generation, /without a required mix or number of directions\./);
    assert.match(generation, /not permission to override user-fixed questions, exclusions or conditions, or silently change an agreed topic afterwards\./);
    const survey = provider.requests.find(request => request.stageId === "literature_survey")!.requestText;
    assert.match(survey, /without requiring the source model or its suspected flaw as search terms/);
    assert.match(survey, /separate the method available from the physical outcome actually derived or measured/);
    assert.match(generation, /a new physical quantity or prediction, an unexplored phenomenon, or a mechanism with a testable consequence/);
    assert.match(generation, /why the difference matters even if its sign or size is unknown/);
    assert.match(generation, /quantity not used to fit or construct the model/);
    assert.match(generation, /even if a diagnostic result already looks publishable/);
    assert.match(survey, /follow useful connections through physical questions, mechanisms or methods into related research lines/);
    assert.match(survey, /For an open research question, use the existing search and reading rounds to investigate a different model or method/);
    assert.match(survey, /Hand off what the related work actually establishes/);
    assert.match(generation, /For an open question, develop a plausible alternative model or method far enough to compare what it could establish/);
    assert.match(generation, /Carry forward the useful answer, the premise checked, what the check showed and the smallest test still needed/);
    assert.match(generation, /give early priority in the existing rounds to a small check that could change the ranking/);
    assert.match(generation, /Check a decisive input directly, including definitions, coverage and uncertainty where relevant/);
    const novelty = provider.requests.find(request => request.stageId === "novelty_context_check")!.requestText;
    assert.match(novelty, /Reaching a prescribed shift demonstrates feasibility, not a prediction of its size/);
    assert.ok(novelty.includes(fixture.idea), "compare the actual candidate, including the scoped redo");
    if (fixture.openProblem) for (const prompt of [survey, generation, novelty]) {
      assert.ok(prompt.includes(fixture.openProblem), "an open question survives alongside the source limitation");
      assert.ok(prompt.includes("Check the convention before reuse."), "the source limitation remains visible");
    }
    assert.match(novelty, /state what that deciding check would require and what supports the cost estimate/);
    assert.match(novelty, /use the remaining ordinary rounds to see whether the evidence in hand can decide a smaller question with its own useful addition/);
    assert.match(novelty, /Preserve the original question and the input finding/);
    const selection = provider.requests.find(request => request.stageId === "idea_confirmation")!.requestText;
    assert.match(selection, /give first consideration to a new physical quantity, phenomenon or testable prediction/);
    assert.match(selection, /take priority over a ready diagnostic when its potential physical payoff is greater and a bounded first step is credible/);
    assert.doesNotMatch(selection, /At comparable scientific value and feasibility, favor a new observable/);
    assert.match(selection, /Do not invent a prediction or displace a stronger theoretical result/);
    assert.match(selection, /Respect explicit verification or reproduction goals/);
    if (fixture.distinction) assert.ok(selection.includes(fixture.distinction), "the input versus prediction comparison reaches selection");
    if (fixture.question) assert.ok(selection.includes(fixture.exclusions!), "the fixed reproduction scope survives selection");
    assert.match(selection, /Compare each credible route's independent addition and the cost of its smallest deciding verification/);
    assert.match(selection, /prefer the route with a more valuable, credibly distinct answer when a specific pilot is feasible/);
    assert.match(selection, /which outcomes justify continuing, narrowing or switching routes/);
    const contract = provider.requests.find(request => request.stageId === "research_target_contract")!.requestText;
    assert.match(contract, /carry its first action, verified prerequisites and the outcomes that warrant continuing, narrowing or switching into the plan/);
    assert.match(contract, /Keep the pilot's outcome separate from the evidence required for the scientific claim/);
    for (const paper of fixture.papers) assert.ok(generation.includes(paper), "the source excerpts really reach Idea Generation");
    const next = provider.requests.find(request => request.stageId === "data_need_check")!.requestText;
    assert.equal(await exists(root, "run/anchor-research-note.md"), !fixture.question);
    assert.equal(next.includes("## Anchor research note (run/anchor-research-note.md)"), !fixture.question);
    if (!fixture.question) assert.equal(await readText(root, "run/anchor-research-note.md"), contractNote, "a paper-only run anchors after Research Contract");
    for (const request of provider.requests) {
      assert.ok(request.requestText.includes(goal.toString("utf8")), "the original user goal remains an instruction in every request");
      const inputs = await readJson<{ entries: { path: string; delivery: string }[]; budget: { requests: { limit: number; used: number } } }>(root, callPaths(request.callId).inputs);
      assert.equal(inputs.budget.requests.limit, limit, "breadth never extends the existing request budget");
      const sourceStage = stageIndex(request.stageId) < stageIndex("literature_survey");
      for (const file of files) {
        assert.equal(inputs.entries.find(entry => entry.path === file.path)?.delivery, sourceStage ? "provided" : "path_only", "source-stage full provision and later path-only listing are distinct from a tool read");
        if (sourceStage) assert.ok(request.requestText.includes(file.content), "the original upload was supplied complete, including its fourth line");
      }
      if (!sourceStage) assert.ok(!request.requestText.includes(`OUTSIDE-TOOL-RANGE-${fixture.name}`), "later path-only sources and the 1-3 tool result do not carry the fourth line");
    }
    const readings = (await readReadingRecords(store)).filter(record => files.some(file => file.path === record.path));
    assert.equal(readings.length, files.length);
    for (const file of files) {
      const reading = readings.find(record => record.path === file.path)!;
      assert.deepEqual([reading.startLine, reading.endLine, reading.sha256, reading.bytes], [1, 3, sha256(file.content), Buffer.byteLength(file.content)], "the actual read receipt records its range and original upload identity, not full-file reading");
    }
    assert.deepEqual(await readBytes(root, "task.json"), identity);
    assert.deepEqual(await readBytes(root, "run/user-goal.md"), goal, "the candidate and scoped redo cannot replace the user goal");
    assert.equal((await readUsage(store)).calls.sent, limit, "all original and redo calls accumulate");
    assert.equal((await engine.advance()).view.machine.kind, "technical_pause");
    assert.equal(provider.count, limit, "a spent budget sends no additional request");
    await assertInvariants(root);
    await assertRequestRecords(root, provider.requests);
  });
});
