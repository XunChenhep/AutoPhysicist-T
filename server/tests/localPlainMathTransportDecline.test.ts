import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as workflow from "../src/services/orchestrator.js";

// Execute the current split-transport function, not a copied approximation. The
// real renderer, precheck, tripwire, JSON parser and sidecar writer are used. Only
// the model, compile probe and audit-directory boundary are isolated doubles:
// this test proves transport routing, not a full scientific Review or TeX build.
const sourcePath = path.resolve(import.meta.dirname, "../src/services/orchestrator.ts");
const sourceText = fs.readFileSync(sourcePath, "utf8");
const source = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
const extractedNames = [
  "completeSplitWorkflowDualArtifact",
  "workflowMessageEvidenceSha256",
  "appendWorkflowOutputPhaseInstruction",
  "extractWorkflowLatexPhase",
  "extractEmbeddedLatexDocument",
  "writeWorkflowLocalReportLatexRejectionSidecar",
  "notifyDualArtifactBindingSafely",
] as const;
const extracted = extractedNames.map((name) => {
  const matches = source.statements.filter((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(matches.length, 1, `one current production ${name}`);
  return matches[0]!.getText(source);
});
const transpiled = ts.transpileModule(extracted.join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  reportDiagnostics: true,
});
assert.deepEqual(transpiled.diagnostics?.filter((entry) => entry.category === ts.DiagnosticCategory.Error), []);

type Message = { role: string; content: string };
type AuditOptions = {
  stageLabel: string;
  dualArtifactPhase?: string;
  skipArtifactAccess?: boolean;
  [key: string]: unknown;
};
type Invocation = { messages: Message[]; options: AuditOptions };
type JsonRecord = Record<string, unknown>;

const acceptedScientificJson = {
  status: "needs_revision",
  repairRoute: "research_target_contract",
  blockingFailure: true,
  summary: "The raw identity (1+qt)(-c-2ht-3nt^2)=q must remain unchanged; this fixture does not certify the scientific conclusion.",
  unresolvedItems: ["The original nonpass decision and its data limitation remain authoritative."],
};
const faithfulApiLatex = String.raw`\documentclass{article}
\begin{document}
Status: needs revision. Repair route: research target contract. Blocking failure: true.
The raw identity \((1+qt)(-c-2ht-3nt^2)=q\) must remain unchanged; this fixture does not certify the scientific conclusion.
The original nonpass decision and its data limitation remain authoritative.
\end{document}`;

async function removeIsolatedDirectory(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 0 });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(code ?? "")) throw error;
      if (attempt === 2) process.emitWarning(`Locked isolated transport-test directory retained: ${directory}`);
    }
  }
}

for (const localSwitch of [undefined, "1"] as const) {
  test(`raw polynomial decline routes ${localSwitch === "1" ? "operator generic" : "default Derivation Review"} to one LaTeX-only call without scientific re-authoring`, async () => {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-plain-math-transport-"));
    const modelCalls: Invocation[] = [];
    const compileCalls: string[] = [];
    const notifications: JsonRecord[] = [];
    let validationCalls = 0;
    let clearRejectedCalls = 0;
    const before = JSON.stringify(acceptedScientificJson);
    const expectedSha = createHash("sha256").update(JSON.stringify(acceptedScientificJson, null, 2), "utf8").digest("hex");
    const readRecord = async (fileName: string): Promise<JsonRecord> =>
      JSON.parse(await fs.promises.readFile(path.join(directory, fileName), "utf8")) as JsonRecord;
    const forbidden = (): never => { throw new Error("No scientific repair, provider, terminal fallback or session mutation is allowed in this transport fixture"); };
    const context = {
      ...workflow,
      fs: fs.promises,
      path,
      createHash,
      // Never mutate the real process environment, even when tests run together.
      process: { env: localSwitch === undefined ? {} : { AP_LOCAL_REPORT_LATEX: localSwitch } },
      console: { info: () => undefined, warn: () => undefined },
      compactWhitespace: (value: string) => value.replace(/\s+/g, " ").trim(),
      resolveDefaultMaxOutputTokens: () => 8_000,
      findReusableAcceptedDualArtifactJson: async () => undefined,
      clearWorkflowRejectedArtifactJson: async () => { clearRejectedCalls += 1; },
      buildWorkflowCallId: () => "isolated-dual-artifact-binding",
      resolveWorkflowCallAuditDirectory: () => directory,
      verifyLocalWorkflowLatexRenderByCompile: async (pdfLatex: string) => {
        compileCalls.push(pdfLatex);
        // Deliberately succeeds: compilation alone must not excuse broken math.
        return { accepted: true, pdfLatex };
      },
      completeWithTimeout: async (_model: unknown, messages: Message[], _timeout: number, _signal: unknown, options: AuditOptions) => {
        modelCalls.push({ messages, options });
        if (options.dualArtifactPhase === "json") return JSON.stringify({ artifactJson: acceptedScientificJson });
        assert.equal(options.dualArtifactPhase, "latex", "decline cannot request any additional science or transport repair in the successful-serializer case");
        assert.equal(options.skipArtifactAccess, true, "LaTeX serialization cannot fetch a new scientific source");
        const acceptedOnDisk = await readRecord("accepted-artifact-json.json");
        assert.equal(JSON.stringify(acceptedOnDisk.artifactJson), before, "scientific JSON is already fixed before the serializer call");
        assert.equal(acceptedOnDisk.artifactJsonSha256, expectedSha);
        assert.ok(fs.existsSync(path.join(directory, "local-render-rejection.json")), "local rejection must precede the API serializer");
        return faithfulApiLatex;
      },
      finalizeTerminalLocalWorkflowLatexRender: forbidden,
      writeWorkflowRejectedArtifactJson: forbidden,
      workflowArtifactContractError: forbidden,
      isStopLikeWorkflowError: forbidden,
    };
    const run = vm.runInNewContext(`${transpiled.outputText}\ncompleteSplitWorkflowDualArtifact;`, context) as (
      model: JsonRecord, messages: Message[], timeout: number, signal: undefined, options: AuditOptions,
    ) => Promise<string>;
    try {
      assert.equal(workflow.isLocalFirstReportLatexStageDefault("Derivation Review"), true);
      const result = JSON.parse(await run(
        { id: "isolated-model", model: "isolated-model" },
        [{ role: "user", content: "Review-only transport fixture. Preserve every scientific decision." }],
        1_000,
        undefined,
        {
          stageLabel: "Derivation Review",
          sessionId: "isolated-session",
          workspacePath: directory,
          artifactJsonValidationId: "isolated-accepted-review",
          validateArtifactJson: (artifact: JsonRecord) => {
            validationCalls += 1;
            assert.equal(JSON.stringify(artifact), before);
            return [];
          },
          onDualArtifactBinding: (binding: JsonRecord) => { notifications.push(binding); },
        },
      )) as { artifactJson: JsonRecord; pdfLatex: string };
      assert.deepEqual(modelCalls.map((call) => call.options.dualArtifactPhase), ["json", "latex"]);
      assert.equal(validationCalls, 1, "local decline does not re-run the science validator");
      assert.equal(clearRejectedCalls, 1);
      assert.equal(JSON.stringify(result.artifactJson), before);
      assert.equal(JSON.stringify(acceptedScientificJson), before);
      assert.equal(result.pdfLatex, faithfulApiLatex);
      const latexMessages = modelCalls[1]!.messages;
      assert.match(latexMessages[0]!.content, /transport-only LaTeX serialization/);
      const marker = "Accepted API-authored artifactJson:\n";
      const latexPrompt = latexMessages[1]!.content;
      assert.ok(latexPrompt.includes(`artifactJson SHA-256: ${expectedSha}`));
      assert.equal(JSON.stringify(JSON.parse(latexPrompt.slice(latexPrompt.indexOf(marker) + marker.length))), before);
      const accepted = await readRecord("accepted-artifact-json.json");
      const binding = await readRecord("dual-artifact-binding.json");
      const rejection = await readRecord("local-render-rejection.json");
      assert.equal(accepted.artifactJsonSha256, expectedSha);
      assert.equal(binding.artifactJsonSha256, expectedSha);
      assert.equal(binding.transport, "separate_json_and_latex_api_calls");
      assert.equal(binding.latexLocalFirst, false);
      assert.equal(binding.latexRenderedByLocalFallback, false);
      assert.equal(binding.localFirstAttempted, true);
      assert.equal(binding.localFirstRoute, localSwitch === "1" ? "generic_renderer" : "stage_default_generic");
      assert.equal(rejection.schemaVersion, "autophysicist-local-render-rejection-v1");
      assert.equal(rejection.stage, "Derivation Review");
      assert.equal(rejection.route, binding.localFirstRoute);
      const boundRejection = binding.localRenderRejection as JsonRecord;
      assert.deepEqual(boundRejection.issues, rejection.issues);
      assert.equal(boundRejection.sidecar, "local-render-rejection.json");
      assert.match(JSON.stringify(rejection.issues), /mathematical|notation|mathematics/);
      assert.equal(notifications.length, 1);
      assert.equal(notifications[0]!.artifactJsonSha256, expectedSha);
      if (localSwitch === "1") {
        assert.equal(compileCalls.length, 1);
        assert.equal(rejection.renderer, "generic_renderer");
        const rejectedTex = await fs.promises.readFile(path.join(directory, "rejected-local-render.tex"), "utf8");
        assert.ok(rejectedTex.includes(workflow.LOCAL_PROSE_MATH_DECLINE_NOTICE));
        assert.equal(rejection.rejectedPdfLatexSha256, createHash("sha256").update(rejectedTex).digest("hex"));
      } else {
        assert.equal(compileCalls.length, 0, "default precheck declines before compiling");
        assert.equal(rejection.renderer, "none");
        assert.equal(boundRejection.rejectedPdfLatexSha256, null);
        assert.equal(fs.existsSync(path.join(directory, "rejected-local-render.tex")), false);
      }
    } finally {
      await removeIsolatedDirectory(directory);
    }
  });
}
