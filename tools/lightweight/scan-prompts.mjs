// Neutral blacklist scan of the lightweight flow's prompt texts (implementation plan M4 item 6 and the
// flow revision procedure; charter 3.1: stage task texts and common texts name no specific paper,
// physical system, notation or expected answer). It scans every Markdown file under
// shared/lightweight-flow/, the prompt export docs/lightweight/flow-prompts.txt and, from the M7 review on,
// the engine's own source (server/src/lightweight/**/*.ts: rejection texts, tool results and notes that the
// engine writes into requests; a rejection text once quoted a development paper there, outside the prompt
// files) for the arXiv identifiers, run identifiers and system names used during development (gathered from
// docs/lightweight/implementation-log.md, the output/ directory names and the M9, M15 and M17 entries of
// the implementation plan), and for any arXiv-style identifier at all. A hit is reported with file, line
// and column and makes the scan fail; the remedy is a neutral rewording or deletion, never an exception
// list (charter 3.1). Part of `npm run check:lightweight-flow`.
//
// Usage: node tools/lightweight/scan-prompts.mjs [--root <project>]
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** arXiv identifiers of papers used during development (runs, fixtures, probes and handoff notes). */
export const DEVELOPMENT_ARXIV_IDS = Object.freeze([
  "2512.01836", "2603.25571", "1406.1865", "0812.0792", "2609.11800", "2512.06044", "2401.06417", "2405.06179", "2309.00579", "1201.0820",
  "1001.3208", "2507.06729", "2004.12112", "2601.18133", "2609.20164", "2404.12109", "2202.09184", "1702.06731", "2603.20482", "2505.04569",
  "2405.02394", "2312.09689", "2102.12042", "2008.05597", "1110.6038", "1108.2029", "1012.1864", "1009.5211",
]);

/** Run and session identifiers of development runs named in the plan and the implementation log. */
export const DEVELOPMENT_RUN_IDS = Object.freeze(["9c71fb40", "b5956ec8"]);

/**
 * Physical systems, observables and notation of the development runs. Acronyms match as whole words
 * and case-sensitively; phrases match case-insensitively.
 */
export const DEVELOPMENT_SYSTEM_TERMS = Object.freeze([
  { term: "EMD", acronym: true },
  { term: "QCD", acronym: true },
  { term: "CEP", acronym: true },
  { term: "KSS", acronym: true },
  { term: "Einstein-Maxwell-dilaton" },
  { term: "dilaton" },
  { term: "holographic" },
  { term: "holography" },
  { term: "AdS/CFT" },
  { term: "gauge/gravity" },
  { term: "critical end point" },
  { term: "critical endpoint" },
  { term: "baryon" },
  { term: "chemical potential" },
  { term: "quark" },
  { term: "gluon" },
  { term: "equation of state" },
  { term: "bulk viscosity" },
  { term: "shear viscosity" },
  { term: "zeta/s" },
  { term: "eta/s" },
  { term: "ζ/s" },
  { term: "η/s" },
  { term: "Buchel" },
  { term: "Maxwell relation" },
  { term: "isentrope" },
  { term: "black brane" },
  { term: "black hole" },
  { term: "kappa_2" },
  { term: "κ₂" },
  { term: "κ_2" },
  { term: "mu_B" },
  { term: "μ_B" },
]);

const escape = text => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const phrase = text => escape(text).replace(/[-\s]+/g, "[-\\s‐‑–]+");

/** Every rule of the scan: a label, a category and a pattern. */
export function blacklistRules() {
  const rules = [];
  for (const id of DEVELOPMENT_ARXIV_IDS) rules.push({ label: id, category: "development arXiv id", pattern: new RegExp(`(?<![0-9.])${escape(id)}(?![0-9])`, "g") });
  for (const id of DEVELOPMENT_RUN_IDS) rules.push({ label: id, category: "development run id", pattern: new RegExp(`(?<![0-9a-f])${id}(?![0-9a-f])`, "gi") });
  for (const { term, acronym } of DEVELOPMENT_SYSTEM_TERMS)
    rules.push({ label: term, category: "development system name", pattern: acronym ? new RegExp(`(?<![A-Za-z0-9])${escape(term)}(?![A-Za-z0-9])`, "gu") : new RegExp(phrase(term), "giu") });
  // Any arXiv-style identifier: a prompt names no paper (new style 2512.01836 or 2512.01836v2; old style hep-th/0603001).
  rules.push({ label: "arXiv-style identifier", category: "paper identifier", pattern: /(?<![0-9.])\d{4}\.\d{4,5}(?:v\d+)?(?![0-9])/g });
  rules.push({ label: "arXiv-style identifier", category: "paper identifier", pattern: /(?<![A-Za-z])[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{7}(?![0-9])/g });
  return rules;
}

/** The hits of one text: file, line, column, the rule and the matched text. */
export function scanText(text, file, rules = blacklistRules()) {
  const hits = [];
  const seen = new Set();
  for (const [index, line] of text.replace(/\r\n?/g, "\n").split("\n").entries()) {
    for (const rule of rules) {
      rule.pattern.lastIndex = 0;
      for (const match of line.matchAll(rule.pattern)) {
        const key = `${index}:${match.index}:${match[0]}`;
        if (seen.has(key)) continue; // the same text matched by an explicit rule and the generic identifier rule is reported once
        seen.add(key);
        hits.push({ file, line: index + 1, column: match.index + 1, rule: rule.label, category: rule.category, match: match[0] });
      }
    }
  }
  return hits;
}

async function filesEndingWith(directory, extension) {
  let entries;
  try { entries = await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesEndingWith(full, extension));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) files.push(full);
  }
  return files;
}

/** The engine source whose texts reach requests (rejections, tool results, notes): every file is scanned whole, comments included. */
export const ENGINE_SOURCE_DIRECTORY = "server/src/lightweight";

/** Scans the prompt sources, the prompt export and the engine source of a project; returns the files scanned and every hit. */
export async function scanPrompts(root) {
  const files = await filesEndingWith(path.join(root, "shared/lightweight-flow"), ".md");
  const exported = path.join(root, "docs/lightweight/flow-prompts.txt");
  try { await fs.access(exported); files.push(exported); } catch { /* not generated yet: build-flow --check reports it */ }
  files.push(...await filesEndingWith(path.join(root, ENGINE_SOURCE_DIRECTORY), ".ts"));
  const rules = blacklistRules();
  const hits = [];
  for (const file of files) hits.push(...scanText(await fs.readFile(file, "utf8"), path.relative(root, file).split(path.sep).join("/"), rules));
  return { files: files.map(file => path.relative(root, file).split(path.sep).join("/")), hits };
}

async function main() {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf("--root");
  if (args.some((arg, index) => arg !== "--root" && args[index - 1] !== "--root") || (rootIndex >= 0 && !args[rootIndex + 1])) throw new Error("Usage: scan-prompts.mjs [--root <project>]");
  const root = rootIndex >= 0 ? path.resolve(args[rootIndex + 1]) : fileURLToPath(new URL("../..", import.meta.url));
  const { files, hits } = await scanPrompts(root);
  if (hits.length) {
    for (const hit of hits) process.stderr.write(`${hit.file}:${hit.line}:${hit.column}: ${hit.category} "${hit.match}" (rule: ${hit.rule})\n`);
    throw new Error(`Neutral blacklist scan: ${hits.length} hit${hits.length === 1 ? "" : "s"} in ${new Set(hits.map(hit => hit.file)).size} of ${files.length} prompt files. Reword neutrally or delete (charter 3.1); do not add exceptions.`);
  }
  process.stdout.write(`Neutral blacklist scan: ${files.length} prompt files, 0 hits.\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
