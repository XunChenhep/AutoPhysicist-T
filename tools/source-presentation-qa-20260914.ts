/** Read-only scientific snapshot; only derived presentation files are written. No model calls. */
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { V4PresentationService } from "../server/src/v4/presentation.js";
import type { V4Session } from "../server/src/v4/types.js";

const id = "v4-c4c9c489-020f-4fcd-9ebc-cd51262bb9cf";
const response = await fetch(`http://127.0.0.1:8788/api/v4/workspace/projects/${id}`);
if (!response.ok) throw new Error(`Snapshot read failed: ${response.status}`);
const { session } = await response.json() as { session: V4Session };
if (session.revision !== 17 || session.activeAttemptId || session.stageId !== "literature_survey") throw new Error("Research checkpoint changed; stop QA.");
const snapshotHash = createHash("sha256").update(JSON.stringify(session)).digest("hex");
const root = path.resolve("output/pdf/source-presentation-20260914");
await fs.mkdir(root, { recursive: true });
const renderRoot = await fs.mkdtemp(path.join(root, "visual-iteration-"));
const service = new V4PresentationService({ rootPath: path.join(renderRoot, "presentations"),
  readSession: async requested => requested === id ? structuredClone(session) : null });
try {
  const results = [];
  for (const [stage, name] of [["source_resolution_digest", "source-digest"], ["source_formula_ledger", "source-formula-ledger"]]) {
    const receipt = await service.render(id, stage!, { requestId: `layout-${name}-${Date.now()}` });
    if (receipt.status !== "succeeded") throw new Error(`PDF failed: ${receipt.error}`);
    for (const kind of ["pdf", "tex", "log"] as const) {
      const file = await service.readFile(id, stage!, receipt.attemptId, kind);
      await fs.writeFile(path.join(root, `${name}.${kind}`), file.bytes);
    }
    results.push({ stage, receipt });
  }
  const after = await (await fetch(`http://127.0.0.1:8788/api/v4/workspace/projects/${id}`)).json() as { session: V4Session };
  if (snapshotHash !== createHash("sha256").update(JSON.stringify(after.session)).digest("hex")) throw new Error("Scientific snapshot changed during QA.");
  await fs.writeFile(path.join(root, "qa-receipt.json"), JSON.stringify({ sessionId: id, revision: session.revision, snapshotHash,
    unchangedScientificRecord: true, modelCalls: 0, results }, null, 2));
  console.log(JSON.stringify({ root, snapshotHash, results: results.map(item => ({ stage: item.stage, status: item.receipt.status })) }));
} finally { service.dispose(); }
