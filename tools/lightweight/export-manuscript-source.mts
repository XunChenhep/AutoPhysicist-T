// Read-only command: the source bundle of a manuscript PDF attempt of a lightweight task (implementation plan M13a item 2; feature
// preservation FP-MS06; design R10; decision D29: no page button, the route and this command). The same bundle as
// GET /api/v4/lightweight/tasks/:id/pdf/:stageId/manuscript/:attemptId/source.zip (server/src/lightweight/render/manuscript/sourceBundle.ts):
// every byte the attempt compiled, its figure list and compile log, README.txt and manifest.json. Nothing in the task is written, nothing
// is sent, and an existing output file is never replaced.
//
//   cd server
//   node --import tsx ../tools/lightweight/export-manuscript-source.mts --task <task directory> --stage <stage id> [--attempt <attempt id>] --out <file.zip>
//
// Without --attempt: the attempt of the stage's current manuscript PDF (the latest available), else its latest attempt. A stage a linked
// run inherited is read from inherited/. Exit code 0 when the bundle was written, 1 otherwise (the reason on standard error).
import { promises as fs } from "node:fs";
import path from "node:path";
import { manuscriptSourceBundle } from "../../server/src/lightweight/render/manuscript/sourceBundle.js";
import { manuscriptPdfDirectory, type PdfAttempt, type PdfStageStatus } from "../../server/src/lightweight/render/queue.js";
import { isManuscriptStage } from "../../server/src/lightweight/researchRecords.js";
import { isStageId } from "../../server/src/lightweight/stages.js";
import { FileRunStore } from "../../server/src/lightweight/store.js";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<string> {
  const task = option("--task"), stageId = option("--stage"), wanted = option("--attempt"), out = option("--out");
  if (!task || !stageId || !out) throw new Error("usage: --task <task directory> --stage <stage id> [--attempt <attempt id>] --out <file.zip>");
  if (!isStageId(stageId) || !isManuscriptStage(stageId)) throw new Error(`${stageId} is not a manuscript stage (manuscript_draft, manuscript_review, journal_fit_review).`);
  const root = path.resolve(task);
  const target = path.resolve(out);
  // Outside the task only when the relative path leaves it (its first part is ..; a directory named ..notes is in the task) or is on another drive.
  const relative = path.relative(root, target);
  const outside = path.isAbsolute(relative) || relative.split(/[\\/]/)[0] === "..";
  if (!outside) throw new Error("The output file must be outside the task directory; nothing in the task is written.");
  const store = new FileRunStore(root);
  const inherited = (await store.readState()).position.inherited?.includes(stageId) ?? false;
  const directory = `${inherited ? "inherited/" : ""}${manuscriptPdfDirectory(stageId)}`;
  const status = await store.readOptionalJson<PdfStageStatus>(`${directory}/status.json`);
  if (!status) throw new Error(`${stageId} has no manuscript PDF in this task.`);
  const chosen = wanted ? status.attempts.find(item => item.attemptId === wanted) : status.attempts.find(item => item.attemptId === status.current?.attemptId) ?? status.attempts.at(-1);
  if (!chosen) throw new Error(`No manuscript PDF attempt ${wanted ?? ""} of ${stageId}.`);
  // An inherited stage's attempt names the paths it had in its origin task.
  const attempt: PdfAttempt = inherited ? { ...chosen, sourceDirectory: chosen.sourceDirectory && `inherited/${chosen.sourceDirectory}`, texPath: chosen.texPath && `inherited/${chosen.texPath}` } : chosen;
  const bundle = await manuscriptSourceBundle(store, { taskId: path.basename(root), stageId, attempt, directory });
  if ("problem" in bundle) throw new Error(bundle.problem);
  await fs.writeFile(target, bundle.bytes, { flag: "wx" });
  return `${target}: ${bundle.files} files, ${bundle.bytes.length} bytes, sha256 ${bundle.sha256} (attempt ${attempt.number}, ${attempt.attemptId})`;
}

main().then(line => { console.log(line); }, (error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
