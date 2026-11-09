/** Offline product-pipeline QA, not a scientific task or live API run. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { V4Controller } from "../server/src/v4/controller.js";
import { V4SessionStore } from "../server/src/v4/sessionStore.js";
import { sourceLabProtocol, createSourceLabSeed } from "../server/src/v4/sourceLabProtocol.js";
import { V4SourceLabProvider } from "../server/src/v4/sourceLabProvider.js";
import { V4PresentationService } from "../server/src/v4/presentation.js";

const outputRoot = path.resolve(import.meta.dirname, "../output/pdf/v4-source-lab-qa");
await fs.mkdir(outputRoot, { recursive: true });
const runRoot = await fs.mkdtemp(path.join(outputRoot, "run-"));
assert.equal(path.dirname(runRoot), outputRoot);
const store = new V4SessionStore(path.join(runRoot, "sessions"));
const controller = new V4Controller({ store, provider: new V4SourceLabProvider(), stageProtocols: [sourceLabProtocol] });
const presentation = new V4PresentationService({ rootPath: path.join(runRoot, "presentations"), readSession: id => controller.read(id) });
const reports = [];
try {
  const initial = await controller.create({ seed: createSourceLabSeed(), stageProtocolId: sourceLabProtocol.id });
  const completed = await controller.command(initial.id, { action: "auto", requestId: "offline-source-qa" });
  assert.equal(completed.totalRequests, 3);
  assert.equal(completed.status, "paused");
  assert.equal(completed.stageId, "idea_generation");
  const scienceBefore = JSON.stringify(completed);
  for (const [stageId, name] of [["source_resolution_digest", "source-digest"], ["source_formula_ledger", "source-formula-ledger"]]) {
    const receipt = await presentation.render(initial.id, stageId, { requestId: `qa-${name}` });
    console.log(JSON.stringify({ stageId, status: receipt.status, error: receipt.error, warnings: receipt.warnings }));
    assert.equal(receipt.status, "succeeded", `Inspect preserved presentation logs under ${runRoot}`);
    const paths: Record<string, string> = {};
    for (const kind of ["json", "tex", "text", "pdf", "log"] as const) {
      const file = await presentation.readFile(initial.id, stageId, receipt.attemptId, kind);
      paths[kind] = path.join(runRoot, `${name}.${kind === "text" ? "txt" : kind}`);
      await fs.writeFile(paths[kind], file.bytes, { flag: "wx" });
    }
    reports.push({ stageId, receipt, paths });
    assert.equal(JSON.stringify(await controller.read(initial.id)), scienceBefore, "Presentation must not mutate accepted science or budgets");
  }
  const report = { simulation: true, liveRetrieval: false, realApiCalls: 0, simulatedAuthorCalls: completed.totalRequests,
    stageProtocolId: completed.stageProtocolId, stageProtocolSha256: completed.stageProtocolSha256,
    preparedRequests: completed.attempts.map(attempt => ({ stageId: attempt.stageId, kind: attempt.kind,
      inputBytes: attempt.preparedInput?.inputBytes, inputTokenUpperBound: attempt.preparedInput?.inputTokenUpperBound,
      promptSha256: attempt.preparedInput?.promptSha256, contextTokens: attempt.preparedInput?.contextTokens,
      maxOutputTokens: attempt.preparedInput?.maxOutputTokens, safetyTokens: attempt.preparedInput?.safetyTokens })),
    sessionId: completed.id, checkpointRevision: completed.revision,
    scienceSnapshotSha256: createHash("sha256").update(scienceBefore).digest("hex"),
    visualInspection: "pending - inspect rendered pages separately", reports };
  await fs.writeFile(path.join(runRoot, "qa-receipt.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ runRoot, reports: reports.map(({ stageId, paths }) => ({ stageId, paths })), simulatedCalls: completed.totalRequests }));
} finally { presentation.dispose(); controller.dispose(); }
