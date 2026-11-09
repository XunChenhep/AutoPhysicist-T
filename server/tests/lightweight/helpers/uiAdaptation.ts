// The rows of docs/lightweight/ui-adaptation.md, for the page tests that check how an interface item is registered (M10a review,
// batch 1: a visible element beyond the agreed form is registered before it is built). Moved here from frontend/uiPendingM10a.test.ts
// in M12a part C, so that frontend/usageBudget.test.ts reads the rows with the same function.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** The row of ui-adaptation.md for one interface item (UI-09, ...). */
export async function adaptationRow(item: string): Promise<string> {
  const text = await fs.readFile(path.join(REPO, "docs", "lightweight", "ui-adaptation.md"), "utf8");
  const row = text.split("\n").find(line => line.startsWith(`| ${item} |`));
  assert.ok(row, item);
  return row;
}

/** The revision record of ui-adaptation.md for one version (v0.20, ...). */
export async function adaptationRevision(version: string): Promise<string> {
  const text = await fs.readFile(path.join(REPO, "docs", "lightweight", "ui-adaptation.md"), "utf8");
  const row = text.split("\n").find(line => line.startsWith(`| ${version} |`));
  assert.ok(row, version);
  return row;
}
