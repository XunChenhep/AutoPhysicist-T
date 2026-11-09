import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildApiAuthoredLiteratureSurveyPrompt,
  buildLiteratureSurveyQueryPrompt,
  readPersistedLiteratureCandidatePool,
} from "../src/services/orchestrator.js";
import type { ResearchSession } from "../src/types.js";

test("query history preserves every older round plus current-plan strings with legacy compatibility", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-literature-history-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = path.join(root, "candidate_references.json");
  const references = [{ title: "Historical candidate", url: "https://example.invalid/record", source: "arXiv" }];
  await fs.writeFile(file, JSON.stringify({
    schemaVersion: "autophysicist-literature-candidates-v1",
    queryHistory: ["first round query", "second round query", "first round query"],
    queryPlan: [{ query: "third round query", origin: "api_authored" }],
    surveyRound: 3,
    references,
  }));
  const read = await readPersistedLiteratureCandidatePool(file);
  assert.deepEqual(read.executedQueries, ["first round query", "second round query", "third round query"]);
  assert.deepEqual(read.references, references);
  assert.equal(read.surveyRound, 3);
  await fs.writeFile(file, JSON.stringify({
    schemaVersion: "autophysicist-literature-candidates-v1",
    queryPlan: [{ query: "legacy attempted query" }],
    surveyRound: 1,
    references,
  }));
  assert.deepEqual((await readPersistedLiteratureCandidatePool(file)).executedQueries, ["legacy attempted query"]);
});

test("retrieval errors are not described as zero-result scientific evidence", () => {
  const prompt = buildLiteratureSurveyQueryPrompt("Synopsis", "Source", [], "article", [], "background", undefined, 3, ["failed provider query"]);
  assert.match(prompt, /this is round 4/);
  assert.match(prompt, /history of attempted query strings, not proof of successful retrieval or scientific coverage/);
  assert.match(prompt, /failed provider request.*targeted retry/);
  assert.match(prompt, /PREVIOUSLY ATTEMPTED QUERIES/);
  assert.doesNotMatch(prompt, /DO NOT REPEAT|returns the pool already in hand|spends this round for nothing/);
  assert.doesNotMatch(prompt, /that silence is already on the record/);
});

test("the model receives actual query strings and provider outcomes rather than a lexical coverage verdict", () => {
  const receipt = JSON.stringify({ queries: [
    { query: "query A", providers: [{ provider: "arxiv", status: "http_error", httpStatus: 429, resultCount: 0 }] },
    { query: "query B", providers: [{ provider: "inspire", status: "zero_results", resultCount: 0 }] },
  ] });
  const session = { documents: [], workflow: { topicSummary: "Synopsis" } } as unknown as ResearchSession;
  const prompt = buildApiAuthoredLiteratureSurveyPrompt(session, [], 1, ["query A", "query B"], {
    retrieval: receipt,
    queryHistory: ["older query", "query A", "query B"],
  });
  assert.ok(prompt.includes(receipt));
  assert.ok(prompt.includes('["older query","query A","query B"]'));
  assert.match(prompt, /lexical groups/);
  assert.doesNotMatch(prompt, /Every executed query in this round is a distinct axis/);
  assert.match(buildApiAuthoredLiteratureSurveyPrompt(session, [], 1), /do not equate failed, unrecorded or incomplete retrieval with a verified zero-result search/);
});
