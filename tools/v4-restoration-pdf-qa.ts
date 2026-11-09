/** Synthetic visual fixture. Does not read or write any real research session. */
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { V4Controller } from "../server/src/v4/controller.js";
import { V4SessionStore } from "../server/src/v4/sessionStore.js";
import { V4PresentationService } from "../server/src/v4/presentation.js";
const root = path.resolve("output/qa/v4-restoration-pdf");
const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "synthetic-only")),
  provider: { mode: "simulation", complete: async () => { throw new Error("This visual fixture cannot call a model."); } } });
const session = await controller.create({ seed: { syntheticPresentationOnly: true } });
const content = {
  title: "Synthetic mathematical presentation fixture",
  abstract: String.raw`This is a layout test, not a research result. The relation \(q=2r\) is displayed only through the closed math allow-list.`,
  sections: [
    { heading: "Exact mathematical text", text: String.raw`A display equation follows: \[E=\frac{1}{2}m v^2\] The integral \(\int_0^1 x^2\,dx=\frac{1}{3}\) must remain legible. Literal percent 100%, underscores q_test, and an ampersand A & B must not become commands.` },
    { heading: "Long expressions and provenance", text: String.raw`\[\Delta E=\alpha_1 x_1+\alpha_2 x_2+\alpha_3 x_3+\alpha_4 x_4+\alpha_5 x_5+\alpha_6 x_6\] Only a synthetic field renderer was exercised. No source was scientifically read and no provider was called.` },
  ],
  safetyExample: String.raw`The text \input{DO-NOT-READ} and \write18{DO-NOT-EXECUTE} is literal, never executable.`,
  limitations: ["No journal-level scientific assessment is implied.", "The exact JSON remains the authority; this PDF is its presentation."],
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const id = "manuscript_draft:manuscript_draft";
session.artifacts.push({ id, stageId: "manuscript_draft", kind: "manuscript_draft", content, author: "simulated_api",
  sha256: createHash("sha256").update(canonical(content)).digest("hex") });
session.stages.manuscript_draft = { ...session.stages.manuscript_draft, status: "accepted", acceptedArtifactIds: [id] };
const service = new V4PresentationService({ rootPath: path.join(root, "presentations"), readSession: async requested => requested === session.id ? structuredClone(session) : null });
try {
  const receipt = await service.render(session.id, "manuscript_draft", { requestId: "synthetic-layout-fixture-v1" });
  await fs.mkdir("output/pdf", { recursive: true });
  await fs.writeFile(path.join(root, "receipt.json"), JSON.stringify(receipt, null, 2));
  if (receipt.status !== "succeeded") throw new Error(`Synthetic PDF compile failed: ${receipt.error}`);
  const file = await service.readFile(session.id, "manuscript_draft", receipt.attemptId, "pdf");
  await fs.writeFile("output/pdf/v4-restoration-visual-fixture.pdf", file.bytes);
  console.log(JSON.stringify({ syntheticOnly: true, pdf: path.resolve("output/pdf/v4-restoration-visual-fixture.pdf"), receipt: path.join(root, "receipt.json") }));
} finally { service.dispose(); controller.dispose(); }
