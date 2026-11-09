import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { OrchestratorService } from "../src/services/orchestrator.js";
import {
  buildWorkflowArtifactPack,
  parseWorkflowArtifactMarkers,
  parseWorkflowArtifactReferenceMarkers,
  prepareWorkflowPromptCall,
  type WorkflowPromptArtifactInput,
} from "../src/services/workflowPromptInput.js";
import type { ModelConfig, ResearchSession } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const sourceFile = ts.createSourceFile(
  orchestratorPath,
  orchestratorText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

const model: ModelConfig = {
  id: "test-model",
  label: "Test Model",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "http://127.0.0.1:1/v1",
};

type BundleArtifactSpec = {
  id?: string;
  label: string;
  path?: string;
  content?: string;
  required?: boolean;
  mode?: "full" | "handoff" | "chunk" | "metadata";
  canonicalTwinPath?: string;
};

type BundleBuilder = {
  storage: {
    loadSettings(): Promise<{ workspacePath: string }>;
    listSessions(): Promise<Array<{ workspacePath?: string }>>;
  };
  buildCriticalWorkflowArtifactBundleForPrompt(
    artifacts: BundleArtifactSpec[],
    session?: ResearchSession,
  ): Promise<string>;
};

function makeBundleBuilder(workspacePath: string): BundleBuilder {
  const service = Object.create(OrchestratorService.prototype) as BundleBuilder;
  service.storage = {
    loadSettings: async () => ({ workspacePath }),
    listSessions: async () => [],
  };
  return service;
}

const PRESENTATION_REQUIRED_MISSING = /\[\[AP_ARTIFACT_MISSING[^\]]*\brequired=true\s+artifact_class=presentation\b/g;
const PRESENTATION_WAIVED_MISSING =
  /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=false\s+artifact_class=presentation\b[^\]]*\srequired_waived=missing_presentation_artifact\]\]/g;

test("bundle builder: a .tex render opts into its JSON twin once, a twin-less render is waived, a metadata PDF becomes a binary stub", async () => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-m12-bundle-"));
  try {
    const sessionId = "m12-bundle-session";
    const derivationDirectory = path.join(workspacePath, "autophysicist-output", sessionId, "derivation");
    const manuscriptDirectory = path.join(workspacePath, "autophysicist-output", sessionId, "manuscript-draft");
    await fs.promises.mkdir(derivationDirectory, { recursive: true });
    await fs.promises.mkdir(manuscriptDirectory, { recursive: true });
    const fooJson = path.join(derivationDirectory, "foo.json");
    const fooTex = path.join(derivationDirectory, "foo.tex");
    const barTex = path.join(derivationDirectory, "bar.tex");
    const bazPdf = path.join(manuscriptDirectory, "baz.pdf");
    const jsonBody = `${JSON.stringify({ title: "fixture twin record", steps: ["s1", "s2"] }, null, 2)}\n`;
    const pdfBytes = Buffer.from("%PDF-1.4\n%fixture compiled bytes\n", "utf8");
    await fs.promises.writeFile(fooJson, jsonBody, "utf8");
    await fs.promises.writeFile(fooTex, "\\section{render of the twin}\n", "utf8");
    await fs.promises.writeFile(barTex, "\\section{orphan render}\n", "utf8");
    await fs.promises.writeFile(bazPdf, pdfBytes);
    const session = { id: sessionId, workspacePath, workflow: {} } as unknown as ResearchSession;
    const builder = makeBundleBuilder(workspacePath);

    const text = await builder.buildCriticalWorkflowArtifactBundleForPrompt([
      { label: "Foo JSON", path: fooJson },
      { label: "Foo TeX", path: fooTex, canonicalTwinPath: fooJson },
      { label: "Bar TeX", path: barTex, required: true },
      { label: "Baz PDF", path: bazPdf, required: true, mode: "metadata" },
      { label: "Baz PDF twin guard", path: bazPdf, required: true, mode: "metadata", canonicalTwinPath: fooJson },
    ], session);

    const markers = parseWorkflowArtifactMarkers(text);
    const references = parseWorkflowArtifactReferenceMarkers(text);

    // foo.json + foo.tex(twin=foo.json) -> the JSON body appears exactly once; the render
    // entry collapses to a REFERENCE whose source path is the twin, so the same
    // canonical:sha256 identity is hit.
    const fooJsonEntries = markers.filter((marker) => marker.label === "Foo JSON");
    assert.equal(fooJsonEntries.length, 1);
    assert.equal(text.match(/fixture twin record/g)?.length, 1, "the twin body is embedded once");
    assert.match(fooJsonEntries[0]?.sourcePath ?? "", /derivation\/foo\.json$/);
    const fooTexReference = references.find((reference) => reference.label === "Foo TeX");
    assert.ok(fooTexReference, "the .tex render is represented by a reference to its twin");
    assert.equal(fooTexReference.duplicateOf, fooJsonEntries[0]?.id);
    assert.doesNotMatch(text, /render of the twin/, "the .tex render body never enters the pack");

    // bar.tex without a twin -> MISSING, required waived (presentation renders are never
    // an unrepresentable required input).
    const waived = [...text.matchAll(PRESENTATION_WAIVED_MISSING)];
    assert.equal(waived.length, 1);
    assert.match(waived[0]?.[0] ?? "", /label="Bar TeX" source_path="[^"]*derivation\/bar\.tex"/);
    assert.equal(text.match(PRESENTATION_REQUIRED_MISSING)?.length ?? 0, 0);
    assert.doesNotMatch(text, /orphan render/);

    // baz.pdf in metadata mode -> the binary stub (size + SHA-256), never raw bytes and
    // never the JSON twin even when one is offered.
    const bazEntries = markers.filter((marker) => marker.label === "Baz PDF");
    assert.equal(bazEntries.length, 1);
    const baz = bazEntries[0];
    assert.ok(baz);
    assert.equal(baz.mode, "metadata");
    assert.equal(baz.required, true);
    assert.equal(baz.artifactClass, "presentation");
    assert.match(baz.content, /BINARY ATTACHMENT METADATA ONLY/);
    assert.match(baz.content, new RegExp(`Byte size: ${pdfBytes.length}\\b`));
    assert.match(baz.content, new RegExp(`SHA-256: ${createHash("sha256").update(pdfBytes).digest("hex")}`));
    assert.doesNotMatch(baz.content, /%PDF/);
    const bazGuard = references.find((reference) => reference.label === "Baz PDF twin guard");
    assert.ok(bazGuard, "a second metadata request for the same PDF is a reference to the stub, not a JSON substitution");
    assert.equal(bazGuard.duplicateOf, baz.id);

    // Call manifest: nothing canonical is unrepresented; the waived render is listed
    // under the new optional field.
    const prepared = prepareWorkflowPromptCall(model, [{ role: "user", content: text }], "m12-stage", "m12-call");
    assert.deepEqual(prepared.manifest.unrepresentedRequiredArtifacts, []);
    assert.deepEqual(prepared.manifest.unrepresentedRequiredPresentationArtifacts, [waived[0]?.[1]]);
  } finally {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  }
});

test("pack builder fuse: only a missing required presentation-class entry is waived; canonical obligations and optional renders are untouched", () => {
  const pack = buildWorkflowArtifactPack([
    {
      id: "required-render",
      label: "Required render",
      sourcePath: "autophysicist-output/session/derivation/top-derivation.tex",
      content: "",
      required: true,
    },
    {
      id: "required-canonical",
      label: "Required canonical",
      sourcePath: "autophysicist-output/session/derivation/top-derivation.json",
      content: "",
      required: true,
    },
    {
      id: "optional-render",
      label: "Optional render",
      sourcePath: "autophysicist-output/session/derivation/other.tex",
      content: "",
      required: false,
    },
    {
      id: "present-render",
      label: "Present render",
      sourcePath: "autophysicist-output/session/derivation/present.tex",
      content: "render body",
      required: true,
    },
  ]);
  const [requiredRender, requiredCanonical, optionalRender, presentRender] = pack.artifacts;
  assert.equal(requiredRender?.artifactClass, "presentation");
  assert.equal(requiredRender?.required, false);
  assert.equal(requiredRender?.requiredWaivedReason, "missing_presentation_artifact");
  assert.equal(requiredCanonical?.required, true);
  assert.equal(requiredCanonical?.requiredWaivedReason, undefined);
  assert.equal(optionalRender?.required, false);
  assert.equal(optionalRender?.requiredWaivedReason, undefined);
  assert.equal(presentRender?.required, true);
  assert.equal(presentRender?.requiredWaivedReason, undefined);
  assert.equal([...pack.text.matchAll(PRESENTATION_WAIVED_MISSING)].length, 1);
  assert.match(pack.text, /AP_ARTIFACT_MISSING id=required-canonical-missing-2 required=true artifact_class=canonical label="Required canonical" source_path="[^"]*"\]\]/);
  assert.match(pack.text, /AP_ARTIFACT_MISSING id=optional-render-missing-3 required=false artifact_class=presentation label="Optional render" source_path="[^"]*"\]\]/);

  const prepared = prepareWorkflowPromptCall(model, [{ role: "user", content: pack.text }], "fuse-stage", "fuse-call");
  assert.deepEqual(prepared.manifest.unrepresentedRequiredArtifacts, ["required-canonical-missing-2"]);
  assert.deepEqual(prepared.manifest.unrepresentedRequiredPresentationArtifacts, ["required-render-missing-1"]);

  const untouched = prepareWorkflowPromptCall(
    model,
    [{ role: "user", content: buildWorkflowArtifactPack([{ id: "plain", label: "Plain", content: "body" }]).text }],
    "plain-stage",
    "plain-call",
  );
  assert.equal(
    "unrepresentedRequiredPresentationArtifacts" in untouched.manifest,
    false,
    "the manifest field is additive and absent when nothing was waived",
  );
});

test("Computation Review registers the Derivation Execution JSON as the only derivation authority", () => {
  const review = methodText("generateApiComputationReviewPayload");
  assert.doesNotMatch(review, /accepted-derivation-tex/);
  assert.doesNotMatch(review, /Accepted Derivation Execution TeX/);
  assert.doesNotMatch(review, /path:\s*topDerivation\.texPath/);
  const jsonSpec = review.match(/id:\s*"accepted-derivation-json",[\s\S]*?\},/)?.[0] ?? "";
  assert.match(jsonSpec, /label:\s*"Accepted Derivation Execution JSON"/);
  assert.match(jsonSpec, /path:\s*topDerivation\.jsonPath/);
  assert.match(jsonSpec, /required:\s*true/);
});

test("Manuscript Draft attaches the derivation and Addendum JSON twins and states their roles", () => {
  const draft = methodText("generateApiManuscriptDraftPayload");
  assert.match(
    draft,
    /readPreferredWorkflowArtifactForPrompt\(\[\s*\{\s*path:\s*topDerivation\?\.jsonPath,\s*mode:\s*"full"\s*\},\s*\{\s*path:\s*topDerivation\?\.texPath,\s*mode:\s*"full"\s*\},?\s*\]/,
  );
  assert.match(
    draft,
    /readPreferredWorkflowArtifactForPrompt\(\[\s*\{\s*path:\s*workflow\.derivationAddendumJsonPath,\s*mode:\s*"full"\s*\},\s*\{\s*path:\s*workflow\.derivationAddendumMarkdownPath,\s*mode:\s*"full"\s*\},?\s*\]/,
  );
  const derivationEntry = draft.match(/\{\s*label:\s*"Derivation Execution JSON",[\s\S]*?\},/)?.[0] ?? "";
  assert.match(derivationEntry, /content:\s*derivationExecutionAuthority\.content/);
  assert.match(derivationEntry, /path:\s*derivationExecutionAuthority\.path\s*\?\?\s*topDerivation\?\.jsonPath/);
  const addendumEntry = draft.match(/\{\s*label:\s*"Theory Derivation Addendum JSON",[\s\S]*?\},/)?.[0] ?? "";
  assert.match(addendumEntry, /content:\s*derivationAddendumAuthority\.content/);
  assert.match(addendumEntry, /workflow\.derivationAddendumJsonPath/);
  assert.doesNotMatch(draft, /label:\s*"Derivation Execution",/);
  assert.doesNotMatch(draft, /label:\s*"Theory Derivation Addendum",/);
  assert.match(
    draft,
    /Theory Derivation Addendum JSON is the manuscript-facing theory narrative and the Derivation Execution JSON is its exact algebraic support/,
  );
  assert.match(draft, /author-side self-checks, not review evidence; the Derivation Review JSON is the review authority/);
});

test("critical artifact reader serves binary or metadata-only non-canonical files through the stub before the presentation gate", () => {
  const reader = methodText("readWorkflowCriticalArtifactForPrompt");
  const stubGate = reader.indexOf("metadataStubRequested");
  const presentationGate = reader.indexOf('artifactClass !== "canonical" &&');
  assert.ok(stubGate > 0 && presentationGate > stubGate, "the stub decision precedes the canonical-class gate");
  assert.match(reader, /options\?\.mode === "metadata" && artifactClass !== "canonical"/);
  assert.match(reader, /if \(metadataStubRequested \|\| isBinaryAttachmentPath\(resolvedPath\)\)/);
  const builder = methodText("buildCriticalWorkflowArtifactBundleForPrompt");
  assert.match(builder, /\/\\\.tex\$\/i\.test\(artifact\.path \?\? ""\)/, "twin substitution is limited to .tex renders");
  assert.match(builder, /inferWorkflowArtifactClassFromPath\(artifact\.path\) === "presentation"/);
  assert.match(builder, /sourcePath = artifact\.canonicalTwinPath/);
});

test("replaying the recorded Manuscript Draft request through the pack builder leaves no required presentation MISSING marker", (t) => {
  const requestPath = path.join(
    repoRoot,
    "app-data",
    "live-api",
    "claude",
    "done",
    "req-1787774248054.json",
  );
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live request is not present in this checkout");
    return;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ role: string; content: string }> };
  };
  const prompt =
    typeof request.prompt === "string" && request.prompt
      ? request.prompt
      : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
  const bundleStart = prompt.indexOf("Complete accepted workflow artifact bundle:");
  const bundleEnd = prompt.indexOf("Program evidence manifest:", bundleStart);
  assert.ok(bundleStart > 0 && bundleEnd > bundleStart, "the recorded prompt carries the artifact bundle");
  const recordedBundle = prompt.slice(bundleStart, bundleEnd);

  // Before: the recorded call registered the two derivation .tex renders as required
  // MISSING presentation inputs (the engine-made gap this measure closes).
  const recordedRequiredPresentation = recordedBundle.match(PRESENTATION_REQUIRED_MISSING) ?? [];
  assert.equal(recordedRequiredPresentation.length, 2);
  assert.match(recordedBundle, /label="Derivation Execution" source_path="[^"]*\/derivation\/top-derivation\.tex"/);
  assert.match(recordedBundle, /label="Theory Derivation Addendum" source_path="[^"]*\.tex"/);

  // Replay: rebuild the same label table (labels, source paths, required flags, bodies)
  // through the current pack builder.
  const recordedMarkers = parseWorkflowArtifactMarkers(recordedBundle).map((marker) => ({
    start: marker.start,
    input: {
      id: marker.id,
      preserveId: true,
      label: marker.label,
      sourcePath: marker.sourcePath,
      content: marker.content,
      required: marker.required,
      mode: marker.mode as WorkflowPromptArtifactInput["mode"],
    } satisfies WorkflowPromptArtifactInput,
  }));
  const missingPattern =
    /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=(true|false)\s+artifact_class=(\w+)\s+label=("(?:[^"\\]|\\.)*")\s+source_path=("(?:[^"\\]|\\.)*")\]\]/g;
  const recordedMissing = [...recordedBundle.matchAll(missingPattern)].map((match) => ({
    start: match.index ?? 0,
    input: {
      id: match[1],
      preserveId: true,
      label: JSON.parse(match[4] ?? '""') as string,
      sourcePath: JSON.parse(match[5] ?? '""') as string,
      content: "",
      required: match[2] === "true",
    } satisfies WorkflowPromptArtifactInput,
  }));
  assert.equal(recordedMissing.length, 2);
  const inputs = [...recordedMarkers, ...recordedMissing]
    .sort((left, right) => left.start - right.start)
    .map((entry) => entry.input);
  assert.equal(inputs.length, 14, "12 embedded authorities plus the two render markers");

  const rebuilt = buildWorkflowArtifactPack(inputs);
  assert.equal(rebuilt.text.match(PRESENTATION_REQUIRED_MISSING)?.length ?? 0, 0);
  const waivedIds = [...rebuilt.text.matchAll(PRESENTATION_WAIVED_MISSING)].map((match) => match[1]);
  assert.deepEqual(waivedIds.sort(), recordedMissing.map((entry) => entry.input.id).sort());
  for (const entry of rebuilt.artifacts) {
    if (entry.missing) {
      assert.equal(entry.artifactClass, "presentation");
      assert.equal(entry.required, false);
      assert.equal(entry.requiredWaivedReason, "missing_presentation_artifact");
    } else {
      assert.equal(entry.included, true, `${entry.id} stays embedded exactly as recorded`);
    }
  }
  const prepared = prepareWorkflowPromptCall(model, [{ role: "user", content: rebuilt.text }], "manuscript-draft-replay", "req-1787774248054");
  assert.deepEqual(prepared.manifest.unrepresentedRequiredArtifacts, []);
  assert.deepEqual(
    [...(prepared.manifest.unrepresentedRequiredPresentationArtifacts ?? [])].sort(),
    waivedIds.sort(),
  );
});
