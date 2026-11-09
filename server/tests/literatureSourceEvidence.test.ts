import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import {
  buildApiAuthoredLiteratureSurveyPrompt,
  buildLiteratureSurveyQueryPrompt,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import { parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import type { ResearchSession } from "../src/types.js";

function makeSession(workspacePath = ""): ResearchSession {
  return {
    id: "literature-source-evidence-fixture",
    title: "Generic source evidence fixture",
    workspacePath,
    autoResearchEnabled: false,
    documents: [],
    workflow: normalizeWorkflow({
      stage: "topic_confirmation",
      topicSummary: "A short navigation synopsis that omits the late limitations.",
    } as never),
  } as ResearchSession;
}

function queryPrompt(session: ResearchSession, digest = "", publication = ""): string {
  return buildLiteratureSurveyQueryPrompt(
    session.workflow.topicSummary,
    "fixed-source:fixture-v1",
    [],
    "article",
    [],
    "background",
    undefined,
    0,
    [],
    digest,
    publication,
  );
}

interface SourceInput {
  id: string;
  label: string;
  path: string;
  required: boolean;
  mode: "full";
}

async function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-literature-source-evidence-"));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()), "cleanup stays in the exact temporary fixture");
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const digest = {
    status: "complete",
    sourceVersion: "fixture-v1",
    reviewedScope: "Only the supplied fixed-version main text; no publication appendix.",
    unresolvedIssues: Array.from({ length: 84 }, (_, i) => ({
      id: `ISSUE-${i + 1}`,
      statement: `Unresolved item ${i + 1}: scientific judgment remains model-authored.`,
      disposition: "unresolved",
    })),
    finalCalibrationLimit: "TAIL_DIGEST_LIMIT: covariance, fitted inputs and calibration objective are not supplied.",
    unknownLateExtension: { verbatim: "  Preserve double spaces, 中文 and \\mu_{x}.\nDo not invent closure.  " },
  };
  const ledger = {
    status: "complete",
    sourceVersion: "fixture-v1",
    equations: Array.from({ length: 83 }, (_, i) => ({
      id: `EQ-${i + 1}`,
      sourceExactTex: `\\mathcal{F}_{${i + 1}}=\\int_0^1 x^{${i + 1}}\\,dx`,
    })),
    consistencyFindings: [{ id: "LATE-CONSISTENCY-1", statement: "TAIL_LEDGER_LIMIT: the stated equality is unverified.", closed: false }],
    baselineReproducibility: "partial",
    downstreamUseRules: ["Do not infer reproduction or claim support from mechanically complete coverage."],
  };
  const digestText = JSON.stringify(digest, null, 2);
  const ledgerText = JSON.stringify(ledger, null, 2);
  const digestPath = path.join(root, "source_digest.json");
  const ledgerPath = path.join(root, "source_formula_ledger.json");
  fs.writeFileSync(digestPath, digestText, "utf8");
  fs.writeFileSync(ledgerPath, ledgerText, "utf8");
  const session = makeSession(root);
  session.workflow.sourceDigestJsonPath = digestPath;
  session.workflow.sourceFormulaLedgerJsonPath = ledgerPath;
  const storage = {
    async loadSettings() { return { workspacePath: root }; },
    async listSessions() { return []; },
    async loadModelsForRuntime() { return []; },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const build = (service as unknown as {
    buildCriticalWorkflowArtifactBundleForPrompt(inputs: SourceInput[], session: ResearchSession): Promise<string>;
  }).buildCriticalWorkflowArtifactBundleForPrompt.bind(service);
  const inputs: SourceInput[] = [
    { id: "source-digest-json", label: "Accepted Source Digest JSON (fixed source version; complete artifact)", path: digestPath, required: true, mode: "full" },
    { id: "source-formula-ledger-json", label: "Accepted Source Formula Ledger JSON (fixed source version; complete artifact)", path: ledgerPath, required: true, mode: "full" },
  ];
  return { session, digest, ledger, digestText, ledgerText, digestPath, ledgerPath, inputs, build };
}

test("literature prompts label a navigation synopsis honestly when exact source authority is unavailable", () => {
  const session = makeSession();
  for (const prompt of [queryPrompt(session), buildApiAuthoredLiteratureSurveyPrompt(session, [], 1)]) {
    assert.match(prompt, /Source synopsis \(navigation only; not the complete Source Digest/);
    assert.ok(prompt.includes(session.workflow.topicSummary));
    assert.doesNotMatch(prompt, /Complete Source Digest:/);
    assert.match(prompt, /not supplied;.*(?:published|latest)/);
  }
});

test("query planning receives the actual full Digest with intact tail issues and hash identity", async (t) => {
  const data = await fixture(t);
  const before = JSON.stringify(data.session);
  const evidence = await data.build([data.inputs[0]], data.session);
  const prompt = queryPrompt(data.session, evidence);
  const markers = parseWorkflowArtifactMarkers(prompt);
  assert.equal(markers.length, 1);
  assert.equal(markers[0].content, data.digestText, "source JSON bytes are not summarized or reformatted");
  assert.equal(markers[0].sha256, createHash("sha256").update(data.digestText).digest("hex"));
  assert.equal(markers[0].mode, "full");
  assert.equal(markers[0].required, true);
  assert.equal(markers[0].artifactClass, "canonical");
  const payload = JSON.parse(markers[0].content);
  assert.equal(payload.unresolvedIssues.length, 84);
  assert.deepEqual(payload.unknownLateExtension, data.digest.unknownLateExtension);
  assert.ok(prompt.includes("TAIL_DIGEST_LIMIT"));
  assert.doesNotMatch(prompt, /TAIL_LEDGER_LIMIT/, "query planning does not duplicate the synthesis-only Ledger");
  assert.doesNotMatch(prompt, /Source synopsis \(navigation only/);
  assert.equal(JSON.stringify(data.session), before, "evidence transport does not mutate workflow state");
});

test("survey synthesis carries Digest and Ledger once each with all equations and unresolved limits intact", async (t) => {
  const data = await fixture(t);
  const before = JSON.stringify(data.session);
  const evidence = await data.build(data.inputs, data.session);
  const prompt = buildApiAuthoredLiteratureSurveyPrompt(data.session, [], 1, [], { authority: evidence });
  const markers = parseWorkflowArtifactMarkers(prompt);
  assert.equal(markers.length, 2);
  assert.deepEqual(markers.map((entry) => entry.content), [data.digestText, data.ledgerText]);
  assert.equal(prompt.split(data.digestText).length - 1, 1, "Digest appears exactly once");
  assert.equal(prompt.split(data.ledgerText).length - 1, 1, "Ledger appears exactly once");
  const ledger = JSON.parse(markers[1].content);
  assert.equal(ledger.equations.length, 83);
  assert.deepEqual(ledger.equations.at(-1), data.ledger.equations.at(-1));
  assert.equal(ledger.consistencyFindings[0].closed, false);
  assert.equal(ledger.baselineReproducibility, "partial");
  assert.match(prompt, /do not silently close them/);
  assert.match(prompt, /Complete source coverage is not a scientific pass/);
  assert.equal(JSON.stringify(data.session), before);
  assert.equal(fs.readFileSync(data.digestPath, "utf8"), data.digestText);
  assert.equal(fs.readFileSync(data.ledgerPath, "utf8"), data.ledgerText);
});

test("publication discovery is independent evidence, not replacement authority or proof of full-text reading", async (t) => {
  const data = await fixture(t);
  const publication = JSON.stringify({
    sourceIdentifier: "fixed-source:fixture-v1",
    discoveredPublication: { version: "fixture-v3", doi: "10.0000/fixture", appendixFullTextRead: false },
    status: "metadata_only",
  });
  const digestEvidence = await data.build([data.inputs[0]], data.session);
  const sourceEvidence = await data.build(data.inputs, data.session);
  const prompts = [
    queryPrompt(data.session, digestEvidence, publication),
    buildApiAuthoredLiteratureSurveyPrompt(data.session, [], 1, [], { authority: sourceEvidence, publication }),
  ];
  for (const prompt of prompts) {
    assert.ok(prompt.includes(publication), "independent publication evidence reaches the model exactly");
    assert.match(prompt, /Source publication\/version discovery \(metadata only/);
    const digest = parseWorkflowArtifactMarkers(prompt)[0];
    assert.equal(JSON.parse(digest.content).sourceVersion, "fixture-v1", "new metadata does not relabel the inspected source");
    assert.equal(digest.content, data.digestText);
  }
  assert.match(prompts[0], /does not establish that a current full text or appendix has been read/);
  assert.match(prompts[1], /Do not transfer statements or equation numbers between versions/);
  assert.match(prompts[1], /defer novelty claims rather than inventing closure/);
});

test("missing required source files remain explicit missing authorities instead of becoming a complete synopsis", async (t) => {
  const data = await fixture(t);
  const missingInputs = [{ ...data.inputs[0], path: path.join(path.dirname(data.digestPath), "not-present.json") }];
  const evidence = await data.build(missingInputs, data.session);
  assert.match(evidence, /AP_ARTIFACT_MISSING[^\n]+required=true[^\n]+artifact_class=canonical/);
  const prompt = queryPrompt(data.session, evidence);
  assert.match(prompt, /AP_ARTIFACT_MISSING/);
  assert.ok(!prompt.includes(data.session.workflow.topicSummary), "an unreadable fixed authority is not silently replaced with the synopsis");
});

test("the actual Literature Survey stage wires exact source bundles into both model prompts", () => {
  const sourcePath = path.resolve("src/services/orchestrator.ts");
  const source = ts.createSourceFile(sourcePath, fs.readFileSync(sourcePath, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let method: ts.MethodDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && node.name.getText(source) === "runWorkflowLiteratureSurvey") method = node;
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(method, "production Literature stage exists");
  const calls: ts.CallExpression[] = [];
  const collectCalls = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, collectCalls);
  };
  collectCalls(method);
  const query = calls.find((call) => call.expression.getText(source) === "buildLiteratureSurveyQueryPrompt");
  const synthesis = calls.find((call) => call.expression.getText(source) === "buildApiAuthoredLiteratureSurveyPrompt");
  assert.ok(query);
  assert.ok(synthesis);
  assert.equal(query.arguments[9]?.getText(source), "sourceDigestEvidence");
  assert.equal(query.arguments[10]?.getText(source), "sourcePublicationEvidence");
  assert.match(synthesis.arguments[4]?.getText(source) ?? "", /authority:\s*sourceAuthorityEvidence/);
  assert.match(synthesis.arguments[4]?.getText(source) ?? "", /publication:\s*sourcePublicationEvidence/);
  assert.match(synthesis.arguments[4]?.getText(source) ?? "", /retrieval:\s*JSON.stringify\(retrievalReceipt\)/);
  assert.match(synthesis.arguments[4]?.getText(source) ?? "", /queryHistory:\s*cumulativeQueryHistory/);
  const bundleCalls = calls.filter((call) => call.expression.getText(source) === "this.buildCriticalWorkflowArtifactBundleForPrompt");
  assert.ok(bundleCalls.some((call) => call.arguments[0]?.getText(source) === "[sourceDigestInput]"));
  assert.ok(bundleCalls.some((call) => call.arguments[0]?.getText(source) === "sourceAuthorityInputs"));
});
