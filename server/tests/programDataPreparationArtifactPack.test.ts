import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import {
  isWorkflowAttachmentHeadWindowLabel,
  parseWorkflowAttachmentHeadWindowLine,
  WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS,
} from "../src/services/workflow/attachmentPolicy.js";
import { readWorkflowArtifactCatalog } from "../src/services/workflowArtifactStore.js";
import {
  parseWorkflowArtifactMarkers,
  parseWorkflowArtifactReferenceMarkers,
  prepareWorkflowPromptCall,
} from "../src/services/workflowPromptInput.js";
import type { ModelConfig, ResearchDataArtifact, ResearchSession } from "../src/types.js";

type PreparedDataPackBuilder = {
  resolveWorkflowWorkspacePath(session: ResearchSession): Promise<string>;
  readWorkflowCriticalArtifactForPrompt(filePath?: string, session?: ResearchSession): Promise<string>;
  buildCompletePreparedDataArtifactPack(
    session: ResearchSession,
    dataArtifact: ResearchDataArtifact,
    excludedWorkflowArtifactPaths?: Array<string | undefined>,
    requiredMaterializationPaths?: Array<string | undefined>,
    missingRequiredMaterializationEvidenceDataNeedIds?: string[],
  ): Promise<string>;
};

const model: ModelConfig = {
  id: "test-model",
  label: "Test Model",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "http://127.0.0.1:1/v1",
};

function makePackBuilder(
  workspacePath: string,
  contents: Record<string, string>,
): PreparedDataPackBuilder {
  const service = Object.create(OrchestratorService.prototype) as PreparedDataPackBuilder;
  service.resolveWorkflowWorkspacePath = async () => workspacePath;
  service.readWorkflowCriticalArtifactForPrompt = async (filePath) =>
    filePath ? contents[path.resolve(filePath).toLowerCase()] ?? "" : "";
  return service;
}

function makeSession(workspacePath: string): ResearchSession {
  return {
    id: "pdp-pack-session",
    workspacePath,
    workflow: { dataIntakeValidation: { inputFiles: [], validationRecords: [] } },
  } as unknown as ResearchSession;
}

function makeDataArtifact(generatedDataFiles: string[] = []): ResearchDataArtifact {
  return {
    id: "data-1",
    title: "Prepared data",
    generatedDataFiles,
    generatedDataEntries: [],
    datasetContracts: [],
  } as unknown as ResearchDataArtifact;
}

test("a missing required materialization probe remains an explicit blocking artifact", async () => {
  const workspacePath = path.resolve("pdp-pack-test-workspace");
  const requiredProbe = path.join(workspacePath, "probes", "required-probe.json");
  const service = makePackBuilder(workspacePath, {});
  const pack = await service.buildCompletePreparedDataArtifactPack(
    makeSession(workspacePath),
    makeDataArtifact(),
    [requiredProbe],
    [requiredProbe],
  );

  assert.match(pack, /AP_ARTIFACT_MISSING[^\n]*required=true[^\n]*artifact_class=canonical/);
  const prepared = prepareWorkflowPromptCall(
    model,
    [{ role: "system", content: pack }],
    "Program Data Preparation",
    "pdp-required-probe",
  );
  assert.equal(prepared.manifest.unrepresentedRequiredArtifacts.length, 1);
  assert.match(prepared.manifest.unrepresentedRequiredArtifacts[0] ?? "", /^prepared-data-/);
});

test("a required materialization record without an evidence path becomes a blocking missing artifact", async () => {
  const workspacePath = path.resolve("pdp-pack-test-workspace");
  const service = makePackBuilder(workspacePath, {});
  const pack = await service.buildCompletePreparedDataArtifactPack(
    makeSession(workspacePath),
    makeDataArtifact(),
    [],
    [],
    ["D3"],
  );

  assert.match(
    pack,
    /AP_ARTIFACT_MISSING id=program-data-preparation-required-materialization-evidence-d3 required=true artifact_class=canonical/,
  );
  const prepared = prepareWorkflowPromptCall(
    model,
    [{ role: "system", content: pack }],
    "Program Data Preparation",
    "pdp-required-probe-without-path",
  );
  assert.deepEqual(prepared.manifest.unrepresentedRequiredArtifacts, [
    "program-data-preparation-required-materialization-evidence-d3",
  ]);
});

test("a required probe stays canonical when an optional file has identical bytes", async () => {
  const workspacePath = path.resolve("pdp-pack-test-workspace");
  const requiredProbe = path.join(workspacePath, "probes", "required-probe.json");
  const optionalCopy = path.join(workspacePath, "other", "optional-copy.json");
  const sameBytes = "{\"value\":1}";
  const service = makePackBuilder(workspacePath, {
    [path.resolve(requiredProbe).toLowerCase()]: sameBytes,
    [path.resolve(optionalCopy).toLowerCase()]: sameBytes,
  });
  const pack = await service.buildCompletePreparedDataArtifactPack(
    makeSession(workspacePath),
    makeDataArtifact([optionalCopy]),
    [],
    [requiredProbe],
  );

  const [canonical] = parseWorkflowArtifactMarkers(pack);
  const [reference] = parseWorkflowArtifactReferenceMarkers(pack);
  assert.ok(canonical);
  assert.ok(reference);
  assert.equal(canonical.required, true);
  assert.match(canonical.sourcePath ?? "", /probes\/required-probe\.json$/i);
  assert.equal(reference.duplicateOf, canonical.id);
});

test("an optional oversized text input travels as a head window whose complete body is registered in the Artifact Store", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-head-window-"));
  try {
    const textPath = path.join(workspacePath, "raw", "text_representations", "source_bundle.txt");
    const requiredProbe = path.join(workspacePath, "probes", "required-probe.json");
    const longText = "source paragraph line\n".repeat(3_000);
    assert.ok(longText.length > WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
    const service = makePackBuilder(workspacePath, {
      [path.resolve(textPath).toLowerCase()]: longText,
      [path.resolve(requiredProbe).toLowerCase()]: "{\"value\":1}",
    });
    const session = makeSession(workspacePath);
    (session.workflow as { attachmentPolicyVersion?: "v1" }).attachmentPolicyVersion = "v1";
    // Only decoded acquisition text representations are windowable, and only when the pack
    // exceeds its inline budget (30K chars here via the operator override).
    (session.workflow as { dataAutoAcquisitionFetchManifest?: unknown }).dataAutoAcquisitionFetchManifest = {
      files: [{ status: "saved", filePath: path.join(workspacePath, "raw", "source_bundle.tar.gz"), textRepresentationPath: textPath }],
    };
    const previousBudget = process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS;
    process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS = "30000";
    const restoreBudget = (): void => {
      if (previousBudget === undefined) delete process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS;
      else process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS = previousBudget;
    };
    // A text file the fetch manifest does not list as a text representation is a binding
    // target and stays complete even above the budget.
    const tablePath = path.join(workspacePath, "data", "table.dat");
    (service as unknown as { readWorkflowCriticalArtifactForPrompt: (filePath?: string) => Promise<string> }).readWorkflowCriticalArtifactForPrompt = async (filePath) =>
      filePath && path.resolve(filePath).toLowerCase() === path.resolve(tablePath).toLowerCase()
        ? "1 2 3\n".repeat(12_000)
        : filePath
          ? ({
              [path.resolve(textPath).toLowerCase()]: longText,
              [path.resolve(requiredProbe).toLowerCase()]: "{\"value\":1}",
            } as Record<string, string>)[path.resolve(filePath).toLowerCase()] ?? ""
          : "";
    let pack: string;
    try {
      pack = await service.buildCompletePreparedDataArtifactPack(
        session,
        makeDataArtifact([textPath, tablePath]),
        [],
        [requiredProbe],
      );
    } finally {
      restoreBudget();
    }
    const tableMarker = parseWorkflowArtifactMarkers(pack).find((marker) => /table\.dat$/i.test(marker.sourcePath ?? ""));
    assert.ok(tableMarker, "the numeric text table stays a complete attachment");
    assert.equal(isWorkflowAttachmentHeadWindowLabel(tableMarker.label), false);
    const markers = parseWorkflowArtifactMarkers(pack);
    const windowed = markers.find((marker) => isWorkflowAttachmentHeadWindowLabel(marker.label));
    assert.ok(windowed, "the oversized optional text is inlined as a head window");
    assert.equal(windowed.required, false);
    assert.equal(windowed.sourcePath, undefined);
    assert.ok(windowed.content.length < longText.length);
    const header = parseWorkflowAttachmentHeadWindowLine(windowed.content);
    assert.ok(header);
    assert.equal(header.charCount, longText.length);
    assert.equal(header.inlinedCharCount, WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
    assert.match(header.sourceArtifactPath, /source_bundle\.txt$/);
    const catalog = await readWorkflowArtifactCatalog(workspacePath, session.id);
    const stored = catalog?.artifacts.find((artifact) => artifact.id === header.artifactStoreId);
    assert.ok(stored, "the complete body is registered under the id the header names");
    assert.equal(stored.sha256, header.sourceArtifactSha256);
    assert.equal(stored.charCount, longText.length);
    // The required probe stays complete.
    const probeMarker = markers.find((marker) => /required-probe\.json$/i.test(marker.sourcePath ?? ""));
    assert.ok(probeMarker);
    assert.equal(probeMarker.required, true);
    // A second build of the same pack reuses the registered object (no duplicate catalog entry);
    // under the default (project) budget the same text travels complete (direct-first).
    process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS = "30000";
    try {
      await service.buildCompletePreparedDataArtifactPack(session, makeDataArtifact([textPath]), [], [requiredProbe]);
    } finally {
      restoreBudget();
    }
    const again = await readWorkflowArtifactCatalog(workspacePath, session.id);
    assert.equal(again?.artifacts.filter((artifact) => artifact.sha256 === header.sourceArtifactSha256).length, 1);
    const directFirst = await service.buildCompletePreparedDataArtifactPack(session, makeDataArtifact([textPath]), [], [requiredProbe]);
    assert.ok(parseWorkflowArtifactMarkers(directFirst).some((marker) => marker.content === longText), "a pack within its inline budget windows nothing");
    // A legacy session (no pinned attachment policy) attaches the complete text.
    const legacyPack = await service.buildCompletePreparedDataArtifactPack(
      makeSession(workspacePath),
      makeDataArtifact([textPath]),
      [],
      [requiredProbe],
    );
    assert.ok(parseWorkflowArtifactMarkers(legacyPack).some((marker) => marker.content === longText));
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
