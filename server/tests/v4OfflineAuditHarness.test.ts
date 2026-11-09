import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type { Request, Response, NextFunction } from "express";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { createManualResearchRouter } from "../src/v4/manualResearchRoutes.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { CURRENT_AUDIT_POLICY_BINDINGS, currentPolicyRequest } from "./helpers/v4CurrentPolicyRequest.js";
import { OFFLINE_SOURCE_AUTHOR_STAGES, OFFLINE_SOURCE_TEXT, offlineSourceFixtureAnswer } from "./helpers/v4OfflineSourceFixture.js";
import { OFFLINE_AUDIT_STAGES, prepareOfflineAudit, inspectOfflineAudit, offlineAuditStructureIssues,
  runOfflineAudit, offlineAuditExitCode, type OfflineAuditReport } from "./helpers/v4OfflineAuditHarness.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const cli = path.join(root, "server/tests/offline-audit/cli.mts");
const tsx = path.join(root, "server/node_modules/tsx/dist/cli.mjs");
const denied = new URL("./offline-audit/deny-network.mjs", import.meta.url).href;
const rec = (value: unknown) => value as Record<string, unknown>;

async function temp(t: TestContext): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "ap-offline-audit-test-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()));
    assert.match(path.basename(folder), /^ap-offline-audit-test-/);
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return folder;
}
function runCli(args: string[]) {
  const result = spawnSync(process.execPath, [tsx, cli, ...args], { cwd: root, encoding: "utf8", timeout: 30_000, maxBuffer: 2_000_000 });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  return { status: result.status, stderr: result.stderr, report: JSON.parse(result.stdout) as OfflineAuditReport };
}
function ideaAnswer(nonpass = false) {
  const packet = prepareOfflineAudit("idea_generation");
  if (nonpass) {
    const artifacts = rec(packet.prepared.responseTemplate.directory).artifacts as Array<{ ref: string }>;
    return { action: "close_evidence_insufficient", read: "all", boundaryComplete: true,
      reason: "Synthetic negative-boundary protocol fixture; no real scientific assessment.",
      evidence: [artifacts[0].ref], issues: ["Synthetic evidence does not establish a defensible research contribution."] };
  }
  return { action: "advance", read: "all", reason: "Synthetic five-candidate protocol test only.",
    ...providedResearchTestResult(packet.request).artifacts[0].content };
}

test("23 author stages are explicit; local Reference Intake and Program Execution are not API author coverage", () => {
  assert.equal(OFFLINE_AUDIT_STAGES.length, 23);
  for (const stage of ["reference_intake", "program_execution", "unknown"])
    assert.throws(() => prepareOfflineAudit(stage), /Unsupported audit author stage/);
});
for (const stage of OFFLINE_AUDIT_STAGES) test(`${stage}: complete synthetic initial prompt is parsed, not an answer replay`, t => {
  const fetchMock = t.mock.method(globalThis, "fetch", () => { throw new Error("No network allowed in offline fixture tests."); });
  const report = inspectOfflineAudit(prepareOfflineAudit(stage));
  assert.equal(report.preparation, "passed", report.errors.join("\n"));
  assert.equal(report.structure, "passed", report.errors.join("\n"));
  assert.equal(report.gatePassed, true, report.errors.join("\n"));
  assert.equal(report.replay, "not_requested");
  assert.equal(report.scientificDisposition, null);
  assert.equal(Object.keys(report.policyBindings).length, 18);
  assert.equal(report.synthetic, true);
  assert.equal(fetchMock.mock.calls.length, 0);
});

for (const stage of OFFLINE_SOURCE_AUTHOR_STAGES) {
  test(`${stage}: current native decoder/validator accepts a sparse first answer without inventing scientific support`, () => {
    const packet = prepareOfflineAudit(stage), raw = JSON.stringify(offlineSourceFixtureAnswer());
    const report = inspectOfflineAudit(packet, raw), result = decodeManualResearchResponse(raw, packet.request);
    assert.equal(report.replay, "protocol_accepted", report.errors.join("\n"));
    assert.equal(report.gatePassed, true);
    assert.equal(report.controllerAcceptance, "not_tested");
    assert.equal(report.protocolFamily, stage === "literature_survey" ? "native_literature_assessment" : "native_source_assessment");
    assert.equal(result.decision.remainingClaims, "unassessed");
    assert.equal(result.decision.remainingContribution, "unassessed");
    assert.equal(result.decision.reviewStatus, "not_required");
    if (stage === "literature_survey") {
      assert.deepEqual(result.artifacts[0].content.references, []);
      assert.deepEqual(result.artifacts[0].content.searchRecords, []);
      assert.match(JSON.stringify(result.artifacts[0].content.limitationsAndUnknowns), /not a zero-hit/);
    } else {
      assert.equal(result.artifacts[0].content.scope, "catalogued_not_scientifically_certified");
      assert.equal(rec(result.artifacts[0].content.coverage).scientificAssessmentStatus, "unassessed");
    }
  });
  test(`${stage}: missing required slots and ambiguous JSON fail instead of counting as a successful replay`, () => {
    for (const raw of ["{}", '{"summary":"synthetic without reading"}', '{"read":"all"}',
      '{"summary":"synthetic","read":false,"read":"all"}', "not JSON"]) {
      const report = inspectOfflineAudit(prepareOfflineAudit(stage), raw);
      assert.equal(report.replay, "decode_rejected", `${raw}: ${report.errors.join("\n")}`);
      assert.equal(offlineAuditExitCode(report), 1);
    }
  });
  test(`${stage}: honest unresolved or negative observations remain protocol-acceptable, not a passed scientific review`, () => {
    const answer = { ...offlineSourceFixtureAnswer(), ...(stage === "literature_survey"
      ? { gaps: ["No external novelty evidence exists in this synthetic packet."] }
      : { annotations: [{ ref: "F1", role: "Synthetic displayed relation has not been scientifically verified.",
        assessment: "unreadable", missing: ["The author cannot justify this synthetic relation's scientific use."] }] }) };
    const packet = prepareOfflineAudit(stage), raw = JSON.stringify(answer), report = inspectOfflineAudit(packet, raw);
    assert.equal(report.replay, "protocol_accepted", report.errors.join("\n"));
    assert.equal(report.scientificDisposition, "advance", "native records may advance while science remains unassessed");
    assert.equal(report.controllerAcceptance, "not_tested");
    const result = decodeManualResearchResponse(raw, packet.request);
    assert.equal(result.decision.remainingContribution, "unassessed");
    if (stage !== "literature_survey") {
      const row = (result.artifacts[0].content.equations as Array<Record<string, unknown>>)[0];
      assert.equal(row.executableStatus, "unreadable");
      assert.equal(row.scientificReview, "not_performed");
    }
  });
}

test("Source structure checks require exact complete-source sections, not a nonexistent research-author envelope", () => {
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const packet = prepareOfflineAudit(stage), { prompt } = packet.prepared;
    const chunks = readResearchPromptSection(prompt, "COMPLETE_SOURCE_CHUNKS") as Array<{ text: string }>;
    const sourceContext = manualSourceContext(packet.request);
    assert.deepEqual(chunks.map(item => item.text), sourceContext.chunks.map(item => item.text));
    assert.equal(sourceContext.chunks.flatMap(item => item.parts).map(item => item.content).join(""), OFFLINE_SOURCE_TEXT);
    assert.deepEqual(offlineAuditStructureIssues(prompt, "native_source_assessment"), []);
    assert(!prompt.split("\n").some(line => line.startsWith("AUTHORITIES ")));
    for (const label of ["READ_MANIFEST", "SOURCE_RECEIPT", "COMPLETE_SOURCE_CHUNKS", "ACCEPTED_UPSTREAM_JSON", "SOURCE_REFERENCE_DIRECTORY", "RESPONSE_STRUCTURE"]) {
      const missing = prompt.split("\n").filter(line => !line.startsWith(`${label} `)).join("\n");
      assert(offlineAuditStructureIssues(missing, "native_source_assessment").some(issue => issue.startsWith(`${label}:`)), label);
    }
    const badManifest = prompt.split("\n").map(line => line.startsWith("READ_MANIFEST ") ? "READ_MANIFEST {}" : line).join("\n");
    assert(offlineAuditStructureIssues(badManifest, "native_source_assessment").some(issue => /READ_MANIFEST.*array/.test(issue)));
  }
});
test("Source synthetic upstream uses current native records but never claims durable controller admission", () => {
  const packet = prepareOfflineAudit("literature_survey"), report = inspectOfflineAudit(packet);
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const upstream = packet.request.artifacts.find(item => item.kind === stage)!;
    assert.equal(upstream.content.schemaVersion, "v4-source-assessment-v1");
    assert.equal(upstream.author, "simulated_api");
    assert.equal(upstream.content.status, "recorded");
  }
  const intake = packet.request.artifacts.find(item => item.kind === "reference_intake")!;
  assert.equal(intake.author, "local_mechanical");
  assert.equal(intake.content.providerCalls, 0);
  assert.equal(intake.content.scientificInterpretation, "not_performed");
  assert.equal(report.synthetic, true);
  assert.equal(report.controllerAcceptance, "not_tested");
  assert(report.limitations.some(text => /constructed, not accepted through controller/.test(text)));
});

test("a label in prose cannot satisfy a missing or corrupt structured section", () => {
  const packet = prepareOfflineAudit("idea_generation");
  const withoutManifest = packet.prepared.prompt.split("\n").filter(line => !line.startsWith("READ_MANIFEST ")).join("\n");
  assert(offlineAuditStructureIssues(withoutManifest).some(issue => issue.startsWith("READ_MANIFEST:")));
  const modified = { ...packet, prepared: { ...packet.prepared, prompt: withoutManifest } };
  const report = inspectOfflineAudit(modified, JSON.stringify(ideaAnswer()));
  assert.equal(report.gatePassed, false);
  assert.equal(report.structure, "failed");
  assert.equal(report.replay, "not_run");
  assert.equal(offlineAuditExitCode(report), 1);
  assert(offlineAuditStructureIssues("READ_MANIFEST and RESPONSE_STRUCTURE are described in this prose.").length >= 3);
});
test("real decoder/validator accepts advance and honest scientific nonpass separately", () => {
  for (const nonpass of [false, true]) {
    const report = inspectOfflineAudit(prepareOfflineAudit("idea_generation"), JSON.stringify(ideaAnswer(nonpass)));
    assert.equal(report.gatePassed, true, report.errors.join("\n"));
    assert.equal(report.replay, "protocol_accepted");
    assert.equal(report.controllerAcceptance, "not_tested");
    assert.equal(report.gateScope, "prepare_decode_protocol_validate_only");
    assert.equal(report.scientificDisposition, nonpass ? "close_evidence_insufficient" : "advance");
  }
});
test("invalid JSON is a decode rejection, not a completed successful replay", () => {
  const report = inspectOfflineAudit(prepareOfflineAudit("idea_generation"), "not a JSON answer");
  assert.equal(report.replay, "decode_rejected"); assert.equal(report.gatePassed, false); assert(report.errors.length);
});
test("well-formed legacy-compatible Data answer failing real scientific validator remains a failure", () => {
  const packet = prepareOfflineAudit("data_contract");
  const answer = providedResearchTestResult(packet.request);
  answer.artifacts[0].content.requirements = "not an array";
  const report = inspectOfflineAudit(packet, JSON.stringify(answer));
  assert.equal(report.replay, "validation_rejected", report.errors.join("\n"));
  assert.equal(report.gatePassed, false); assert(report.errors.length);
});
test("known counterexample: protocol-only Final Report success is explicitly NOT controller acceptance", () => {
  const packet = prepareOfflineAudit("final_report"), answer = providedResearchTestResult(packet.request);
  answer.disposition = "close_evidence_insufficient"; answer.artifacts = [];
  answer.decision.reviewStatus = "complete";
  answer.decision.remainingClaims = "insufficient"; answer.decision.remainingContribution = "insufficient";
  const report = inspectOfflineAudit(packet, JSON.stringify(answer));
  // The protocol alone permits this closure. The real controller rejects its
  // missing report body. Keep this divergence visible; do not copy that rule here.
  assert.equal(report.gatePassed, true, report.errors.join("\n"));
  assert.equal(report.replay, "protocol_accepted");
  assert.equal(report.controllerAcceptance, "not_tested");
  assert.equal(report.gateScope, "prepare_decode_protocol_validate_only");
  assert(report.limitations.some(text => text.includes("final-report body")));
});
test("report binds the exact answer tested without storing its scientific contents", () => {
  const packet = prepareOfflineAudit("idea_generation"), body = ideaAnswer();
  const first = JSON.stringify(body), second = JSON.stringify(body, null, 2);
  const a = inspectOfflineAudit(packet, first), b = inspectOfflineAudit(packet, second);
  assert.equal(a.replay, "protocol_accepted"); assert.equal(b.replay, "protocol_accepted");
  assert.notEqual(a.answerSha256, b.answerSha256); assert.notEqual(a.answerBytes, b.answerBytes);
  assert.equal(a.answerBytes, Buffer.byteLength(first, "utf8"));
  assert.equal(inspectOfflineAudit(packet).answerSha256, null);
  assert.equal(inspectOfflineAudit(packet).answerBytes, null);
  assert(!JSON.stringify(a).includes(String(body.reason)));
});
test("an explicitly requested missing answer is not silently treated as generation-only", async t => {
  const folder = await temp(t);
  const { report } = await runOfflineAudit("idea_generation", path.join(folder, "missing.json"));
  assert.equal(report.gatePassed, false); assert.equal(report.replay, "not_run");
  assert.match(report.errors.join("\n"), /Requested answer could not be read/);
});

test("CLI returns actual nonzero failures and zero only for the mechanical gate it measured", async t => {
  const folder = await temp(t), good = path.join(folder, "good.json"), bad = path.join(folder, "bad.json"), nonpass = path.join(folder, "nonpass.json"), invalidScience = path.join(folder, "invalid-science.json");
  await fs.writeFile(good, JSON.stringify(ideaAnswer()));
  await fs.writeFile(bad, "not JSON");
  await fs.writeFile(nonpass, JSON.stringify(ideaAnswer(true)));
  const badScience = providedResearchTestResult(prepareOfflineAudit("data_contract").request);
  badScience.artifacts[0].content.requirements = "not an array";
  await fs.writeFile(invalidScience, JSON.stringify(badScience));
  for (const row of [
    { args: ["idea_generation"], status: 0, replay: "not_requested" },
    { args: ["idea_generation", "--answer", good], status: 0, replay: "protocol_accepted" },
    { args: ["idea_generation", "--answer", nonpass], status: 0, replay: "protocol_accepted" },
    { args: ["idea_generation", "--answer", bad], status: 1, replay: "decode_rejected" },
    { args: ["data_contract", "--answer", invalidScience], status: 1, replay: "validation_rejected" },
    { args: ["idea_generation", "--answer", path.join(folder, "missing.json")], status: 1, replay: "not_run" },
    { args: ["program_execution"], status: 1, replay: "not_requested" },
  ]) {
    const result = runCli(row.args);
    assert.equal(result.status, row.status, result.report.errors.join("\n") + result.stderr);
    assert.equal(result.report.replay, row.replay);
    assert.equal(result.report.gatePassed, row.status === 0);
    assert.match(result.report.codeFingerprint?.sha256 ?? "", /^[0-9a-f]{64}$/);
  }
});
test("Source and Literature CLI author gates return nonzero for rejected answers and missing files", async t => {
  const folder = await temp(t), good = path.join(folder, "source-good.json"), bad = path.join(folder, "source-bad.json");
  await fs.writeFile(good, JSON.stringify(offlineSourceFixtureAnswer()));
  await fs.writeFile(bad, '{"summary":"No reading was declared."}');
  for (const stage of OFFLINE_SOURCE_AUTHOR_STAGES) {
    for (const [answer, expected, replay] of [[good, 0, "protocol_accepted"], [bad, 1, "decode_rejected"],
      [path.join(folder, "missing.json"), 1, "not_run"]] as const) {
      const { status, report } = runCli([stage, "--answer", answer]);
      assert.equal(status, expected, report.errors.join("\n"));
      assert.equal(report.replay, replay);
      assert.equal(report.controllerAcceptance, "not_tested");
      assert.equal(report.synthetic, true);
    }
  }
  const local = runCli(["reference_intake"]);
  assert.equal(local.status, 1);
  assert.equal(local.report.protocolFamily, "unsupported");
  assert.match(local.report.errors.join("\n"), /local steps, not API author stages/);
});
test("CLI refuses overwrite and duplicate destinations, retaining existing files", async t => {
  const folder = await temp(t), output = path.join(folder, "kept.txt");
  await fs.writeFile(output, "preserve this original");
  const result = runCli(["idea_generation", "--prompt-out", output]);
  assert.equal(result.status, 1); assert.equal(result.report.gatePassed, false);
  assert.equal(await fs.readFile(output, "utf8"), "preserve this original");
  assert.equal(runCli(["idea_generation", "--prompt-out", output, "--report-out", output]).status, 1);
});
test("CLI writes only requested new destinations without copying a runner into the server", async t => {
  const folder = await temp(t), prompt = path.join(folder, "prompt.txt"), report = path.join(folder, "report.json");
  const before = await fs.readdir(path.join(root, "server"));
  const result = runCli(["idea_generation", "--prompt-out", prompt, "--report-out", report]);
  assert.equal(result.status, 0, result.report.errors.join("\n"));
  assert.deepEqual(JSON.parse(await fs.readFile(report, "utf8")), result.report);
  assert.equal(Buffer.byteLength(await fs.readFile(prompt, "utf8")), result.report.promptBytes);
  assert.deepEqual(await fs.readdir(path.join(root, "server")), before);
});
test("CLI network guard blocks fetch, HTTP and sockets before any dispatch", () => {
  const code = `import net from 'node:net'; import http from 'node:http';
    for (const action of [() => fetch('https://example.invalid'), () => http.get('http://example.invalid'), () => net.connect(9, '127.0.0.1')]) {
      let blocked = false; try { action(); } catch (e) { blocked = /Network access is disabled/.test(e.message); }
      if (!blocked) throw new Error('Expected network guard');
    }`;
  const result = spawnSync(process.execPath, ["--import", denied, "--input-type=module", "--eval", code], { encoding: "utf8", timeout: 10_000 });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.error, undefined);
});

test("all current policy names and values match an actual offline public-creation controller request", async t => {
  const folder = await temp(t), store = new V4SessionStore(path.join(folder, "sessions"));
  const captured: V4ProviderRequest[] = [];
  let calls = 0;
  const protocol = { ...manualResearchProtocol, prepare(request: V4ProviderRequest) {
    captured.push(request); return manualResearchProtocol.prepare(request);
  } };
  const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation",
    complete: async () => { calls++; throw new Error("No model dispatch allowed in offline policy parity."); } } });
  t.after(() => { controller.dispose(); assert.equal(calls, 0); });
  const router = createManualResearchRouter(controller);
  const route = router.stack.find(item => item.route?.path === "/manual-research/sessions")?.route;
  assert(route);
  const handler = route.stack[0].handle as (req: Request, res: Response, next: NextFunction) => void;
  const provider = currentPolicyRequest(prepareOfflineAudit("idea_generation").request).manualProvider;
  let state = await new Promise<V4Session>((resolve, reject) => handler({ body: { mode: "simulation", manualProvider: provider,
    sourcePackage: { files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic test only. \[q=2r\]\end{document}`).toString("base64") }] } } } as Request,
  { status() { return this; }, json(value: V4Session) { resolve(value); } } as unknown as Response, reject));
  state = await controller.command(state.id, { requestId: "local-intake", action: "continue" });
  state = await controller.command(state.id, { requestId: "prepare-digest", action: "continue" });
  assert.equal(state.stageId, "source_resolution_digest"); assert(state.activeAttemptId);
  const request = captured.at(-1); assert(request);
  const actualPolicies = Object.fromEntries(Object.entries(request).filter(([key]) => key.endsWith("Policy")));
  assert.deepEqual(actualPolicies, CURRENT_AUDIT_POLICY_BINDINGS);
  assert.deepEqual(request.manualProvider, provider);
  assert.equal(typeof request.remainingReadingBudget?.scientificRepairs, "number");
  assert.equal(calls, 0);
});
