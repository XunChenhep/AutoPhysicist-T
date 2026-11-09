import "./deny-network.mjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { emptyOfflineAuditReport, runOfflineAudit, offlineAuditCodeFingerprint, offlineAuditExitCode } from "../helpers/v4OfflineAuditHarness.js";

const args = process.argv.slice(2);
let stage = "", answer: string | undefined, promptPath: string | undefined, reportPath: string | undefined;
let report = emptyOfflineAuditReport(stage);
try {
  stage = args.shift() ?? "";
  const used = new Set<string>();
  while (args.length) {
    const key = args.shift()!, value = args.shift();
    if (!["--answer", "--prompt-out", "--report-out"].includes(key) || !value || value.startsWith("--") || used.has(key))
      throw new Error("Usage: cli.mts <stageId> [--answer file] [--prompt-out NEW-file] [--report-out NEW-file]");
    used.add(key);
    if (key === "--answer") answer = value;
    else if (key === "--prompt-out") promptPath = value;
    else reportPath = value;
  }
  if (promptPath && reportPath && path.resolve(promptPath) === path.resolve(reportPath))
    throw new Error("Prompt and report destinations must be different new files.");
  const result = await runOfflineAudit(stage, answer);
  report = result.report;
  report.codeFingerprint = await offlineAuditCodeFingerprint();
  // Never overwrite an existing prompt, answer, report or source file. No implicit directory creation.
  if (promptPath && result.prompt !== undefined) await fs.writeFile(promptPath, result.prompt, { encoding: "utf8", flag: "wx" });
  if (reportPath) await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
} catch (error) {
  report.stageId = stage;
  report.gatePassed = false;
  report.errors.push(error instanceof Error ? error.message : String(error));
}
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
process.exitCode = offlineAuditExitCode(report);
