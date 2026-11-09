import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { buildWorkflowArtifactReadCandidates } from "../src/services/workflowArtifactResolver.js";
import {
  buildWorkflowArtifactPack,
  collectWorkflowArtifactAliasIdentityMap,
  collectWorkflowArtifactPackIds,
  estimateWorkflowTokens,
  isProviderContextLengthError,
  parseWorkflowArtifactReferenceMarkers,
  prepareWorkflowPromptCall,
  resolveWorkflowInputBudget,
  splitWorkflowTextLosslessly,
  splitWorkflowTextLosslesslyByTokenBudget,
} from "../src/services/workflowPromptInput.js";
import type { ModelConfig, NormalizedModelMessage } from "../src/types.js";

const model: ModelConfig = {
  id: "test-model",
  label: "Test Model",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "http://127.0.0.1:1/v1",
};

test("artifact packs include exact content once and reference exact duplicates by hash", () => {
  const pack = buildWorkflowArtifactPack([
    { id: "source", label: "Source JSON", content: "exact scientific content", required: true },
    { id: "source-copy", label: "Repeated Source JSON", content: "exact scientific content", required: true },
  ]);

  assert.equal(pack.artifacts.length, 2);
  assert.equal(pack.artifacts[0]?.included, true);
  assert.equal(pack.artifacts[1]?.included, false);
  assert.equal(pack.artifacts[1]?.duplicateOf, pack.artifacts[0]?.id);
  assert.equal(pack.text.match(/exact scientific content/g)?.length, 1);
  assert.match(pack.text, /AP_ARTIFACT_REFERENCE/);
});

test("coverage IDs use canonical artifact bodies and retain explicit missing obligations", () => {
  const pack = buildWorkflowArtifactPack([
    { id: "source", label: "Source JSON", content: "exact scientific content", required: true },
    { id: "source-copy", label: "Repeated Source JSON", content: "exact scientific content", required: true },
    { id: "missing-input", label: "Missing required input", content: "", required: true },
  ]);

  assert.deepEqual(
    collectWorkflowArtifactPackIds(pack.text),
    [pack.artifacts[0]?.id, pack.artifacts[2]?.id],
  );
  assert.match(pack.text, new RegExp(`AP_ARTIFACT_REFERENCE id=${pack.artifacts[1]?.id}`));
  assert.match(pack.text, new RegExp(`AP_ARTIFACT_MISSING id=${pack.artifacts[2]?.id}`));
});

test("artifact reference aliases resolve to one hash-matched canonical identity", () => {
  const pack = buildWorkflowArtifactPack([
    { id: "canonical", label: "Canonical JSON", content: "same immutable bytes", required: true },
    { id: "legacy-alias", label: "Legacy plan identity", content: "same immutable bytes", required: true },
  ]);
  const [reference] = parseWorkflowArtifactReferenceMarkers(pack.text);
  assert.ok(reference);
  assert.equal(reference.id, pack.artifacts[1]?.id);
  assert.equal(reference.duplicateOf, pack.artifacts[0]?.id);
  assert.equal(reference.sha256, pack.artifacts[0]?.sha256);
  assert.deepEqual(collectWorkflowArtifactAliasIdentityMap(pack.text), {
    [reference.id]: reference.duplicateOf,
  });

  const referenceWithoutLabel = pack.text.replace(
    ` label=${JSON.stringify(reference.label)}`,
    "",
  );
  const [labelLessReference] = parseWorkflowArtifactReferenceMarkers(referenceWithoutLabel);
  assert.ok(labelLessReference);
  assert.equal(labelLessReference.label, reference.id);
  assert.deepEqual(collectWorkflowArtifactAliasIdentityMap(referenceWithoutLabel), {
    [reference.id]: reference.duplicateOf,
  });

  const mismatchedReference = pack.text.replace(
    `sha256=${reference.sha256} label=${JSON.stringify(reference.label)}`,
    `sha256=${"b".repeat(64)} label=${JSON.stringify(reference.label)}`,
  );
  assert.throws(
    () => collectWorkflowArtifactAliasIdentityMap(mismatchedReference),
    /SHA-256 does not match canonical artifact/,
  );
});

test("presentation and history artifacts never enter the default scientific prompt", () => {
  const pack = buildWorkflowArtifactPack([
    {
      id: "canonical-json",
      label: "Canonical machine state",
      content: "CANONICAL_BODY",
      sourcePath: "autophysicist-output/session/stage/artifact.json",
      required: true,
    },
    {
      id: "presentation-pdf",
      label: "Human-readable PDF rendering",
      content: "PRESENTATION_BODY",
      sourcePath: "autophysicist-output/session/stage/artifact.pdf",
    },
    {
      id: "debug-log",
      label: "Compilation log",
      content: "DEBUG_BODY",
      sourcePath: "autophysicist-output/session/stage/artifact.log",
    },
  ]);
  const prepared = prepareWorkflowPromptCall(
    model,
    [{ role: "user", content: pack.text }],
    "classified-artifact-stage",
    "classified-artifact-call",
  );

  const prompt = prepared.messages.map((message) => message.content).join("\n");
  assert.match(prompt, /CANONICAL_BODY/);
  assert.doesNotMatch(prompt, /PRESENTATION_BODY|DEBUG_BODY/);
  assert.equal(prepared.manifest.artifacts.length, 1);
  assert.equal(prepared.manifest.artifacts[0]?.artifactClass, "canonical");
  assert.deepEqual(
    prepared.manifest.excludedArtifacts?.map((entry) => entry.artifactClass).sort(),
    ["history_debug", "presentation"],
  );
  assert.deepEqual(collectWorkflowArtifactPackIds(pack.text), [pack.artifacts[0]?.id]);
});

test("lossless splitting reconstructs every source character in order", () => {
  const source = `${"alpha beta gamma\n".repeat(2_000)}${"x".repeat(7_777)}`;
  const chunks = splitWorkflowTextLosslessly(source, 5_000);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((chunk) => chunk.content).join(""), source);
  assert.equal(chunks[0]?.charStart, 0);
  assert.equal(chunks.at(-1)?.charEnd, source.length);
});

test("token-aware splitting is lossless and keeps every handoff chunk within its output-aware budget", () => {
  const source = `${"mixed LaTeX $x^2$ and prose\n".repeat(3_000)}${"物理公式与证据\n".repeat(3_000)}`;
  const chunks = splitWorkflowTextLosslesslyByTokenBudget(source, 6_000);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((chunk) => chunk.content).join(""), source);
  assert.ok(chunks.every((chunk) => estimateWorkflowTokens(chunk.content) <= 6_000));
});

test("model-aware budget reserves output and safety space", () => {
  const budget = resolveWorkflowInputBudget(model);
  assert.equal(budget.contextWindowTokens, 1_000_000);
  assert.equal(budget.outputReserveTokens, 384_000);
  assert.equal(budget.safetyReserveTokens, 32_000);
  assert.equal(budget.inputBudgetTokens, 584_000);
});

test("stale provider declarations cannot change the fixed input, output or safety budget", () => {
  const budget = resolveWorkflowInputBudget({
    id: "smaller-provider",
    label: "Smaller Provider",
    provider: "openai-compatible",
    model: "provider-model",
    baseUrl: "https://provider.example/v1",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  });
  assert.deepEqual(budget, {
    contextWindowTokens: 1_000_000,
    outputReserveTokens: 384_000,
    safetyReserveTokens: 32_000,
    inputBudgetTokens: 584_000,
  });
});

test("missing provider token declarations no longer block prompt preparation", () => {
  const budget = resolveWorkflowInputBudget({
    id: "legacy-model",
    label: "Legacy Model",
    provider: "openai-compatible",
    model: "legacy-model",
    baseUrl: "https://provider.example/v1",
  });
  assert.deepEqual(budget, {
    contextWindowTokens: 1_000_000,
    outputReserveTokens: 384_000,
    safetyReserveTokens: 32_000,
    inputBudgetTokens: 584_000,
  });
});

test("over-budget calls expose complete mechanical chunk coverage without truncation", () => {
  const content = `${"A".repeat(1_500_000)}\n${"B".repeat(1_500_000)}`;
  const messages: NormalizedModelMessage[] = [{ role: "user", content }];
  const prepared = prepareWorkflowPromptCall(model, messages, "fixture-stage", "fixture-call");

  assert.equal(prepared.manifest.overBudget, true);
  assert.ok(prepared.chunks.length > 1);
  assert.equal(prepared.chunks.map((chunk) => chunk.content).join(""), content);
  assert.equal(prepared.manifest.chunkCoverage.length, prepared.chunks.length);
  assert.equal(prepared.manifest.originalMessageCount, 1);
  assert.equal(prepared.manifest.preparedMessageCount, 1);
  assert.ok(prepared.chunks.every((chunk) => estimateWorkflowTokens(chunk.content) <= 580_000));
});

test("missing required artifacts are explicit in the call manifest", () => {
  const pack = buildWorkflowArtifactPack([
    { id: "required-source", label: "Required Source", content: "", required: true },
  ]);
  const prepared = prepareWorkflowPromptCall(
    model,
    [{ role: "system", content: pack.text }],
    "missing-artifact-stage",
    "missing-artifact-call",
  );
  assert.equal(prepared.manifest.unrepresentedRequiredArtifacts.length, 1);
  assert.match(prepared.manifest.unrepresentedRequiredArtifacts[0] ?? "", /required-source/);
});

test("image evidence remains distinct, auditable, and absent from text chunk bodies", () => {
  const firstImage = {
    mediaType: "image/png" as const,
    dataUrl: "data:image/png;base64,Zmlyc3Q=",
    sourcePath: "review/page-1.png",
    sha256: "a".repeat(64),
  };
  const secondImage = {
    mediaType: "image/png" as const,
    dataUrl: "data:image/png;base64,c2Vjb25k",
    sourcePath: "review/page-2.png",
    sha256: "b".repeat(64),
  };
  const prepared = prepareWorkflowPromptCall(
    model,
    [
      { role: "user", content: "Inspect the page.", imageAttachments: [firstImage] },
      { role: "user", content: "Inspect the page.", imageAttachments: [secondImage] },
      { role: "user", content: "Inspect the page.", imageAttachments: [firstImage] },
    ],
    "visual-review-stage",
    "visual-review-call",
  );

  assert.equal(prepared.messages.length, 2);
  assert.equal(prepared.manifest.duplicateMessageCount, 1);
  assert.deepEqual(
    prepared.manifest.imageAttachments.map((entry) => entry.sha256),
    [firstImage.sha256, secondImage.sha256],
  );
  assert.ok(prepared.manifest.imageAttachments.every((entry) => entry.encodedByteCount > 0));
  assert.doesNotMatch(
    prepared.chunks.map((chunk) => chunk.content).join("\n"),
    /data:image\/png;base64/,
  );
});

test("calculation evidence larger than the configured input budget is preserved and losslessly chunked", () => {
  const evidence = `${"row,value,unit\n"}${"observable,1.234,GeV\n".repeat(150_000)}`;
  assert.ok(Buffer.byteLength(evidence, "utf8") > 1024 * 1024);
  const pack = buildWorkflowArtifactPack([
    {
      id: "large-calculation-evidence",
      label: "Large calculation evidence",
      content: evidence,
      required: true,
      mode: "full",
    },
  ]);
  assert.equal(pack.artifacts[0]?.included, true);
  assert.equal(pack.artifacts[0]?.charCount, evidence.length);

  const prepared = prepareWorkflowPromptCall(
    model,
    [{ role: "user", content: pack.text }],
    "large-evidence-stage",
    "large-evidence-call",
  );
  assert.equal(prepared.manifest.overBudget, true);
  assert.equal(prepared.chunks.map((chunk) => chunk.content).join(""), pack.text);
});

test("artifact resolution preserves the recorded path and re-roots output tails", () => {
  const oldRoot = path.resolve("old-workspace");
  const newRoot = path.resolve("new-workspace");
  const tail = path.join("autophysicist-output", "session-1", "stage", "artifact.json");
  const recordedPath = path.join(oldRoot, tail);
  const candidates = buildWorkflowArtifactReadCandidates(recordedPath, [newRoot]);

  assert.equal(candidates[0], recordedPath);
  assert.ok(candidates.includes(path.join(newRoot, tail)));
});

test("artifact resolution re-roots session-scoped paths beneath autophysicist-output", () => {
  const workspaceRoot = path.resolve("workspace");
  const sessionPath = path.join(
    "88310cb1-b87f-4d09-977f-ec0ba4fe0dee",
    "data-intake-validation",
    "materialization-probes",
    "probe.json",
  );
  const candidates = buildWorkflowArtifactReadCandidates(sessionPath, [workspaceRoot]);
  assert.ok(candidates.includes(path.join(workspaceRoot, "autophysicist-output", sessionPath)));
});

test("provider context-length rejections are recognised without matching output-length stops", () => {
  for (const message of [
    "This model's maximum context length is 131072 tokens. However, you requested 402113 tokens",
    "context_length_exceeded: the prompt is too long",
    "Request too large for model: input exceeds the context window",
    "prompt is too long: 250000 tokens > 200000 maximum",
    "HTTP 413 payload too large",
    "too many tokens in the input",
    "input length and `max_tokens` exceed context limit: 199999 + 8192 > 200000, decrease input length or `max_tokens` and try again",
    "The input token count (250000) exceeds the maximum number of tokens allowed (200000).",
  ]) {
    assert.equal(isProviderContextLengthError(new Error(message)), true, message);
  }
  for (const message of [
    "finish_reason=length: the output token limit was reached",
    "output length/token limit reached before the JSON closed",
    "max_tokens exceeded while streaming",
    "fetch failed",
    "insufficient balance",
    "Request too large for model on tokens per min (TPM): Limit 30000, Requested 40000",
    "rate limit reached, try again in 413 ms",
    "the response exceeds the maximum token limit",
    "Your request exceeds the spending limit for this key",
    "request exceeds the maximum allowed image size",
    "This prompt exceeds our usage policy",
    "context deadline exceeded (Client.Timeout exceeded while awaiting headers)",
    "request exceeds your monthly quota",
    "",
  ]) {
    assert.equal(isProviderContextLengthError(new Error(message)), false, message || "<empty>");
  }
  assert.equal(isProviderContextLengthError(undefined), false);
  assert.equal(isProviderContextLengthError("maximum context length is 8192 tokens"), true);
});
