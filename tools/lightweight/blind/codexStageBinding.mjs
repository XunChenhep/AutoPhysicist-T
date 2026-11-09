// Deployment qualification only. No answer, scientific judgement, or source writes.
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { ensure, preparedTaskRoot, readRegular, samePath, sha256, within } from "./common.mjs";
import { validateHistoricalFirstCallProof } from "./historicalFirstCallProof.mjs";
import { consumeCodexSavedCaptureFirstQualification } from "./codexSavedCaptureFirstQualification.mjs";

export const CODEX_CAPTURE_SCHEMA = "codex-first-request-capture-v2";
export const CODEX_STAGE_BINDING_SCHEMA = "lightweight-codex-stage-binding-v2";
export const CODEX_CAPTURE_SETTINGS = Object.freeze(["data/models.json", "app-data/lightweight/model-limits.json", "app-data/lightweight/model-prices.json", ".lightweight-instance/blind-services.json", "shared/local-runtime.json"]);
export const CODEX_CAPTURE_MODULES = Object.freeze([
  "server/dist/lightweight/engine.js", "server/dist/lightweight/recordsSummary.js", "server/dist/lightweight/identity.js", "server/dist/lightweight/state.js", "server/dist/lightweight/toolRequests.js",
  "server/dist/lightweight/tools/composite.js", "server/dist/lightweight/tools/sources.js", "server/dist/lightweight/tools/python.js",
  "server/dist/generated/lightweightFlow.generated.js", "server/dist/generated/releaseContract.generated.js", "tools/release-contract.mjs", "shared/release-contract.mjs",
]);
const HISTORICAL_FIRST_CALL_TICKETS = new WeakSet();
const fail = message => ensure(false, "CODEX_STAGE_BINDING_INVALID", message);
const equal = isDeepStrictEqual;
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const iso = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
/** Offline receipts must cover this deployment, including the explicit historical default ports. */
export function validateCodexCaptureOfflineReceipts(prepared, guards) {
  const roles = ["frontend", "backend", "relay"], configured = prepared?.ports;
  ensure(object(configured) && equal(Object.keys(configured).sort(), [...roles].sort())
    && roles.every(role => Number.isSafeInteger(configured[role]) && configured[role] >= 1 && configured[role] <= 65535)
    && new Set(roles.map(role => configured[role])).size === roles.length,
  "CODEX_STAGE_BINDING_INVALID", "The deployment must explicitly bind its three distinct valid service ports.");
  const ports = roles.map(role => configured[role]);
  for (const receipt of [guards?.offlineBefore, guards?.offlineAfter]) ensure(receipt?.schemaVersion === "codex-capture-offline-v1" && receipt.platform === "win32" && iso(receipt.checkedAt)
    && equal(receipt.ports, ports)
    && equal(receipt.listeners, []) && equal(receipt.instanceProcessIds, []) && Array.isArray(receipt.excludedProcessIds) && receipt.excludedProcessIds.length > 0 && receipt.excludedProcessIds.every(pid => Number.isSafeInteger(pid) && pid > 0),
  "CODEX_STAGE_BINDING_INVALID", "The diagnostic operation lacks its deployment-bound offline metadata receipts.");
  return ports;
}
// Same mechanical basename contract as services/sessionIdentity.ts; historical ids need not be UUIDs.
const safeOriginId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value);
const callIdValid = value => typeof value === "string" && /^call-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const clone = value => JSON.parse(JSON.stringify(value));
const lineCount = bytes => bytes.length === 0 ? 0 : decode(bytes).split("\n").length - (bytes.at(-1) === 10 ? 1 : 0);
const decode = bytes => {
  const text = bytes.toString("utf8");
  ensure(Buffer.from(text).equals(bytes), "CODEX_STAGE_BINDING_INVALID", "Capture text is not byte-preserving UTF-8.");
  return text;
};
export function captureRelative(file) {
  ensure(typeof file === "string" && file.length > 0 && !path.isAbsolute(file) && !/[\\:\0]/.test(file) && file.split("/").every(part => part !== "" && part !== "." && part !== ".."),
    "CODEX_STAGE_BINDING_INVALID", "Capture paths must be plain relative paths.");
  return file;
}
const at = (root, relative) => path.join(root, ...captureRelative(relative).split("/"));
async function regular(file) {
  const resolved = path.resolve(file), parts = [];
  for (let dir = path.dirname(resolved); ; dir = path.dirname(dir)) { parts.push(dir); if (path.dirname(dir) === dir) break; }
  for (const dir of parts.reverse()) {
    const stat = await fs.lstat(dir);
    ensure(stat.isDirectory() && !stat.isSymbolicLink(), "CODEX_STAGE_BINDING_INVALID", "A capture ancestor redirects storage.");
  }
  const stat = await fs.lstat(resolved);
  ensure(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && samePath(await fs.realpath(resolved), resolved), "CODEX_STAGE_BINDING_INVALID", "Capture evidence must be a single-link regular file.");
  return readRegular(resolved);
}
async function bound(root, reference, expectedFile) {
  ensure(object(reference) && reference.file === expectedFile && digest(reference.sha256) && Number.isSafeInteger(reference.bytes) && reference.bytes >= 0,
    "CODEX_STAGE_BINDING_INVALID", "A capture file reference is not the expected byte/hash-bound path.");
  const bytes = await regular(at(root, expectedFile));
  ensure(bytes.length === reference.bytes && sha256(bytes) === reference.sha256, "CODEX_STAGE_BINDING_CHANGED", "A bound capture file changed.");
  return bytes;
}
async function optional(root, reference, expectedFile) {
  ensure(object(reference) && reference.file === expectedFile && typeof reference.present === "boolean", "CODEX_STAGE_BINDING_INVALID", "A configuration reference names a different path.");
  if (reference.present) return bound(root, reference, expectedFile);
  ensure(reference.bytes === null && reference.sha256 === null, "CODEX_STAGE_BINDING_INVALID", "An absent configuration must preserve absence.");
  try { await fs.lstat(at(root, expectedFile)); fail("A configuration recorded absent is now present."); } catch (error) { if (error.code !== "ENOENT") throw error; }
  return null;
}

/** A complete inventory, not a chosen subset of the source task or deployed build. */
export function validateCaptureInventory(value) {
  ensure(value?.schemaVersion === "codex-first-request-inventory-v1" && Array.isArray(value.entries), "CODEX_STAGE_BINDING_INVALID", "Unknown capture inventory.");
  let previous = "";
  for (const item of value.entries) {
    captureRelative(item?.path);
    ensure(item.path > previous && ["file", "directory"].includes(item.kind), "CODEX_STAGE_BINDING_INVALID", "Inventory entries must be unique and strictly sorted.");
    ensure(equal(Object.keys(item).sort(), (item.kind === "file" ? ["path", "kind", "bytes", "sha256"] : ["path", "kind"]).sort()), "CODEX_STAGE_BINDING_INVALID", "Unknown inventory fields.");
    if (item.kind === "file") ensure(Number.isSafeInteger(item.bytes) && item.bytes >= 0 && digest(item.sha256), "CODEX_STAGE_BINDING_INVALID", "Invalid inventory bytes/hash.");
    previous = item.path;
  }
  return value.entries;
}
export async function inventoryCaptureTree(root) {
  const rootInfo = await fs.lstat(root);
  ensure(rootInfo.isDirectory() && !rootInfo.isSymbolicLink() && samePath(await fs.realpath(root), root), "CODEX_STAGE_BINDING_INVALID", "A capture tree redirects storage.");
  const entries = [];
  async function visit(directory, prefix) {
    for (const name of (await fs.readdir(directory)).sort()) {
      const relative = prefix ? `${prefix}/${name}` : name; captureRelative(relative);
      const full = path.join(directory, name), stat = await fs.lstat(full);
      ensure(!stat.isSymbolicLink(), "CODEX_STAGE_BINDING_INVALID", "A capture tree contains a link.");
      if (stat.isDirectory()) { entries.push({ path: relative, kind: "directory" }); await visit(full, relative); }
      else { const bytes = await regular(full); entries.push({ path: relative, kind: "file", bytes: bytes.length, sha256: sha256(bytes) }); }
    }
  }
  await visit(root, "");
  return entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
async function inventoryReference(directory, reference, file) {
  ensure(reference?.file === file && digest(reference.sha256), "CODEX_STAGE_BINDING_INVALID", "Inventory names a different path.");
  const bytes = await regular(at(directory, file));
  ensure(sha256(bytes) === reference.sha256, "CODEX_STAGE_BINDING_CHANGED", "The source inventory changed.");
  return validateCaptureInventory(JSON.parse(decode(bytes)));
}

const SUMMARY_LABEL = "Records summary of this task, generated locally for this request from the application's own records";
const SUMMARY_TAIL = ", from this task's own records: the call records (calls/<callId>/meta.json and inputs.json), the file registry (run/files.jsonl), the tool operation records (calls/<callId>/ops/), the user's tool requests (service/user-tools.jsonl) and the program execution records (run/executions/<execId>/record.json). No model wrote it. It states what the application observed (which model answered, what each request carried, what the tools obtained, what programs actually ran, where each file came from); it does not say that anything was read, understood or correct, and it is not a condition for advancing. It covers what was recorded before this request was prepared.";
// Exact literal-row producer in request.readEvidenceDirectory. This is not a
// general path/hash/date normalizer or permission to discard the directory.
// Admit both exact producer generations without rewriting their prose: different
// notes must still differ in normalized request comparison (including historical replay).
const SUMMARY_AVAILABILITY_HEADING = "## Saved read availability in this request";
const SUMMARY_AVAILABILITY_NOTES = Object.freeze([
  "Each saved-body SHA identifies the stored rendering supplied or listed now, including its range annotations. Only matched saved-output identity confirms agreement with the operation's recorded output bytes/SHA; changed or unknown identity does not establish the original returned rendering. Requested ranges below are tool parameters only; they do not establish actual returned source coverage. A current-inventory source SHA names that material now, not the version read earlier. Only provided bodies are present; path_only bodies need reading unless an identical verified saved body is named.",
  "Each saved-body SHA identifies the entire unchanged returned rendering, including its original range annotations. Requested ranges below are tool parameters only; they do not establish actual returned source coverage. A current-inventory source SHA names that material now, not the version read earlier. Only provided bodies are present; path_only bodies need reading unless an identical provided body is named.",
]);
const SUMMARY_AVAILABILITY_LABEL = "current local records summary, not a read_file result";
const summaryAvailabilityRow = (file, hash, delivery) => `- ${file} (${SUMMARY_AVAILABILITY_LABEL}; source current-inventory sha256 ${hash}; this request ${delivery})`;
export const CODEX_SUMMARY_HEADER_TEMPLATE = { producer: "server/dist/lightweight/recordsSummary.js", line: 3, prefix: "Generated locally by the application for call ", suffix: SUMMARY_TAIL };
function summaryShape(bytes, callId, request, stageId) {
  if (bytes === null) return null;
  const text = decode(bytes), lines = text.split("\n");
  const stage = request.split("\n", 1)[0].match(new RegExp(`: stage (\\d+) of (\\d+), (.+) \\(${stageId}\\)$`));
  ensure(stage && lines[0] === "# Records summary of this task" && lines[1] === "", "CODEX_STAGE_BINDING_INVALID", "Unknown generated summary header.");
  const prefix = `Generated locally by the application for call ${callId} (stage ${stage[1].padStart(2, "0")} ${stage[3]}) at `;
  ensure(lines[2]?.startsWith(prefix) && lines[2].endsWith(SUMMARY_TAIL), "CODEX_STAGE_BINDING_INVALID", "The summary is not this call's fixed producer header.");
  const timestamp = lines[2].slice(prefix.length, -SUMMARY_TAIL.length);
  ensure(iso(timestamp), "CODEX_STAGE_BINDING_INVALID", "The summary generation timestamp is not canonical ISO.");
  const header = lines[2];
  lines[2] = `Generated locally by the application for call <current-call> (stage ${stage[1].padStart(2, "0")} ${stage[3]}) at <generated-at>${SUMMARY_TAIL}`;
  return { bytes: bytes.length, sha256: sha256(bytes), text, normalized: lines.join("\n"), header, timestamp };
}
function currentSummaryEntry(inputs, callId, summary) {
  const ownPath = `calls/${callId}/records-summary.md`;
  ensure(inputs?.schemaVersion === 1 && inputs.callId === callId && Array.isArray(inputs.entries), "CODEX_STAGE_BINDING_INVALID", "The input inventory is not this captured call.");
  const entries = inputs.entries.filter(item => item.path === ownPath);
  ensure(entries.length === 1 && entries[0].role === "records_summary" && ["provided", "path_only"].includes(entries[0].delivery)
    && entries[0].bytes === summary.bytes && entries[0].sha256 === summary.sha256,
  "CODEX_STAGE_BINDING_INVALID", "The unique current summary inventory does not describe its witnessed complete file and provision.");
  return entries[0];
}
// Flow 1.5.0 (F2): inputs.json requestLayout names where the engine wrote the call line. Absent (every request before 1.5.0, so
// historical captures and replays): line 5, after the stage line and the next-stage line. 2: the first line of the last section
// "## This request" (common text request-status), which the current records summary, when there is one, follows. No other value.
const STATUS_HEADING = "## This request";
function requestLayoutOf(inputs) {
  ensure(object(inputs) && (!Object.hasOwn(inputs, "requestLayout") || inputs.requestLayout === 2), "CODEX_STAGE_BINDING_INVALID", "Unknown request layout.");
  return Object.hasOwn(inputs, "requestLayout") ? 2 : 1;
}
function callHeaderLine(lines, callId, layout) {
  const header = `Call ${callId}.`;
  ensure(lines[1] === "" && lines[3] === "", "CODEX_STAGE_BINDING_INVALID", "Only the generated first-stage call header can differ.");
  if (layout === 1) {
    ensure(lines[4] === header, "CODEX_STAGE_BINDING_INVALID", "Only the generated first-stage call header can differ.");
    return 4;
  }
  // The unique call line, directly under the last line that is the last-section heading (only the engine's records summary
  // follows that section; a material may quote the heading earlier); nothing of the header stays at line 5.
  const at = lines.flatMap((line, index) => line === header ? [index] : []), heading = lines.lastIndexOf(STATUS_HEADING);
  ensure(at.length === 1 && heading === at[0] - 2 && lines[at[0] - 1] === "" && heading > 4 && !lines[4].startsWith("Call "),
    "CODEX_STAGE_BINDING_INVALID", "Only the generated first-stage call header can differ.");
  return at[0];
}
function normalizeRequest(text, callId, summary, inputs, differences) {
  const lines = text.split("\n"), ownPath = `calls/${callId}/records-summary.md`, normalizedPath = "calls/<current-call>/records-summary.md";
  const layout = requestLayoutOf(inputs), header = callHeaderLine(lines, callId, layout);
  differences.push({ kind: "current_call_header", line: header + 1, original: lines[header], ...(layout === 2 ? { requestLayout: 2 } : {}) }); lines[header] = "Call <current-call>.";
  if (!summary) return lines.join("\n");
  const entry = currentSummaryEntry(inputs, callId, summary), begin = `----- begin ${ownPath} -----`, end = `----- end ${ownPath} -----`;
  const block = `${begin}\n${summary.text}${summary.text.endsWith("\n") ? "" : "\n"}${end}`;
  const provided = entry.delivery === "provided", occurrences = value => text.split(value).length - 1;
  ensure(occurrences(block) === (provided ? 1 : 0) && lines.filter(line => line === begin).length === (provided ? 1 : 0)
    && lines.filter(line => line === end).length === (provided ? 1 : 0) && lines.filter(line => line === summary.header).length === (provided ? 1 : 0),
  "CODEX_STAGE_BINDING_INVALID", "The current summary provision differs from its complete witnessed inline body or path-only absence.");
  const availability = summaryAvailabilityRow(ownPath, summary.sha256, entry.delivery);
  const directoryHeaders = lines.flatMap((line, index) => line === SUMMARY_AVAILABILITY_HEADING ? [index] : []);
  const directoryRows = lines.flatMap((line, index) => line.startsWith("- ") && line.includes(` (${SUMMARY_AVAILABILITY_LABEL};`) ? [index] : []);
  if (directoryHeaders.length || directoryRows.length) {
    const header = directoryHeaders[0], row = directoryRows[0];
    ensure(directoryHeaders.length === 1 && directoryRows.length === 1 && lines[header + 1] === "" && SUMMARY_AVAILABILITY_NOTES.includes(lines[header + 2])
      && lines[header + 3] === "" && row >= header + 4 && lines.slice(header + 4, row).every(line => line.startsWith("- ")) && lines[row] === availability,
    "CODEX_STAGE_BINDING_INVALID", "The current summary availability is not its unique exact producer row, witnessed SHA and actual provision.");
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === availability) {
      differences.push({ kind: "current_summary_availability", line: i + 1, original: line, producer: "server/dist/lightweight/request.js", sha256: summary.sha256, delivery: entry.delivery });
      lines[i] = summaryAvailabilityRow(normalizedPath, sha256(summary.normalized), entry.delivery); continue;
    }
    if (line === summary.header) { differences.push({ kind: "summary_generated_header", line: i + 1, original: line }); lines[i] = summary.normalized.split("\n")[2]; continue; }
    if (!line.includes(ownPath)) continue;
    // Layout 2 names no path in the local-records paragraph (the summary's heading or listing line gives it).
    const known = line.startsWith(`### ${SUMMARY_LABEL}: ${ownPath} (`) || line.startsWith(`- ${ownPath} (${SUMMARY_LABEL}; `)
      || line === `----- begin ${ownPath} -----` || line === `----- end ${ownPath} -----`
      || layout === 1 && line.includes(`A summary of them, generated for this request, is among the materials of this stage (${ownPath}).`);
    ensure(known && line.split(ownPath).length === 2, "CODEX_STAGE_BINDING_INVALID", "A current summary path occurs outside its producer templates.");
    if (line.startsWith("### ") || line.startsWith("- ")) ensure(line.includes(`text file, ${summary.bytes.toLocaleString("en-US")} bytes, ${lineCount(Buffer.from(summary.normalized)).toLocaleString("en-US")} lines`),
      "CODEX_STAGE_BINDING_INVALID", "A derived summary listing does not describe the witnessed full bytes.");
    differences.push({ kind: "current_summary_path", line: i + 1, original: ownPath }); lines[i] = line.replace(ownPath, normalizedPath);
  }
  return lines.join("\n");
}
const exactKeys = (value, keys) => object(value) && equal(Object.keys(value).sort(), [...keys].sort());
const nullableText = value => value === null || typeof value === "string";
const amount = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const nullableAmount = value => value === null || amount(value);
/** engine.budgetNow reads the clock before context/summary composition; calls.prepare reads it
 * again only after writing request.md and inputs.json. Only that witnessed BudgetStatus.at
 * may differ, never its values, prose, unknown fields or any other date in the inventory.
 */
function normalizeBudgetSnapshot(value, meta, summary, stageId, taskCreatedAt, differences) {
  ensure(exactKeys(value, ["schemaVersion", "at", "stageId", "currency", "manualCalls", "requests", "cost", "time", "costCurrency", "text", "reserveDetail"])
    && value.schemaVersion === 1 && value.stageId === stageId && nullableText(value.currency) && Number.isSafeInteger(value.manualCalls) && value.manualCalls >= 0
    && exactKeys(value.text, ["remainingBudget", "writingReserve"]) && Object.values(value.text).every(item => typeof item === "string") && nullableText(value.reserveDetail),
  "CODEX_STAGE_BINDING_INVALID", "The budget snapshot is not the complete production BudgetStatus v1 structure.");
  for (const field of ["requests", "cost", "time"]) {
    const item = value[field];
    ensure(exactKeys(item, ["limit", "used", "knownUsed", "applies", "reason", "reached", "reserve", "belowReserve"])
      && nullableAmount(item.limit) && nullableAmount(item.used) && amount(item.knownUsed) && nullableText(item.reason)
      && [item.applies, item.reached, item.belowReserve].every(flag => typeof flag === "boolean")
      && exactKeys(item.reserve, ["total", "held", "items"]) && nullableAmount(item.reserve.total) && amount(item.reserve.held) && Array.isArray(item.reserve.items)
      && item.reserve.items.every(part => exactKeys(part, ["stageId", "amount", "released"]) && typeof part.stageId === "string" && /^[a-z_]+$/.test(part.stageId) && amount(part.amount) && typeof part.released === "boolean"),
    "CODEX_STAGE_BINDING_INVALID", "A budget item is not its complete production structure.");
  }
  ensure(exactKeys(value.costCurrency, ["budget", "reserve"]) && Object.values(value.costCurrency).every(item => exactKeys(item, ["given", "readIn", "notApplied", "note"]) && Object.values(item).every(nullableText)),
    "CODEX_STAGE_BINDING_INVALID", "The budget currency facts are incomplete or unknown.");
  ensure(iso(taskCreatedAt) && iso(value.at) && iso(meta?.preparedAt) && Date.parse(taskCreatedAt) <= Date.parse(value.at) && Date.parse(value.at) <= Date.parse(meta.preparedAt)
    && (!summary || Date.parse(value.at) <= Date.parse(summary.timestamp) && Date.parse(summary.timestamp) <= Date.parse(meta.preparedAt)),
  "CODEX_STAGE_BINDING_INVALID", "The budget snapshot clock is not between this task's original creation and its own call preparation/summary.");
  differences.push({ kind: "budget_snapshot_at", path: "budget.at", original: value.at, taskCreatedAt, preparedAt: meta.preparedAt });
  value.at = "<budget-snapshot-at>";
}
function normalizeInputs(value, callId, summary, request, estimateTokens, meta, taskCreatedAt, differences) {
  const result = clone(value), ownPath = `calls/${callId}/records-summary.md`;
  ensure(result.schemaVersion === 1 && result.callId === callId && Array.isArray(result.entries), "CODEX_STAGE_BINDING_INVALID", "The input inventory is not this captured call.");
  result.callId = "<current-call>";
  const entries = result.entries.filter(item => item.role === "records_summary" && item.path === ownPath);
  ensure(entries.length === (summary ? 1 : 0), "CODEX_STAGE_BINDING_INVALID", "The current records-summary inventory is incomplete or duplicated.");
  if (summary) {
    const entry = entries[0];
    currentSummaryEntry(value, callId, summary);
    entry.path = "calls/<current-call>/records-summary.md"; entry.sha256 = sha256(summary.normalized); entry.bytes = Buffer.byteLength(summary.normalized);
  }
  if (result.limitWalk) {
    ensure(typeof estimateTokens === "function" && result.limitWalk.estimatedTokens === estimateTokens(request), "CODEX_STAGE_BINDING_INVALID", "The local limit-walk estimate is not derived from this request.");
    result.limitWalk.estimatedTokens = "<recomputed-local-estimate>";
    result.limitWalk.steps = result.limitWalk.steps.map(step => step === `level2:${ownPath}` ? "level2:calls/<current-call>/records-summary.md" : step);
  }
  if (taskCreatedAt !== null || Object.hasOwn(result, "budget")) normalizeBudgetSnapshot(result.budget, meta, summary, result.stageId, taskCreatedAt, differences);
  return result;
}
function preparationMeta(value, callId) {
  const result = clone(value);
  ensure(result.callId === callId && result.channel === "api" && result.author?.kind === "api" && result.author.declared === false && iso(result.preparedAt), "CODEX_STAGE_BINDING_INVALID", "Invalid first-call preparation metadata.");
  if (result.sentWith) ensure(["definitionVersion", "definitionContentSha256", "releaseFingerprint"].every(field => result.sentWith[field] === result[field]) && iso(result.sentWith.at), "CODEX_STAGE_BINDING_INVALID", "The sender used a different producer build.");
  // Only lifecycle fields which the production CallRepository appends after prepare.
  for (const field of ["status", "history", "preparedAt", "sentWith", "receipt", "endedAt"]) delete result[field];
  result.callId = "<current-call>";
  return result;
}
/** Never removes arbitrary UUIDs, dates, source bytes, budget values, or scientific prose. */
export function compareCodexFirstRequests({ capturedRequest, actualRequest, capturedCallId, actualCallId, capturedInputs, actualInputs, capturedMeta, actualMeta, capturedSummary = null, actualSummary = null, stageId, estimateTokens, taskCreatedAt = null }) {
  ensure(callIdValid(capturedCallId) && callIdValid(actualCallId) && /^[a-z_]+$/.test(stageId ?? ""), "CODEX_STAGE_BINDING_INVALID", "Invalid stage/call identity.");
  const a = decode(capturedRequest), b = decode(actualRequest), aSummary = summaryShape(capturedSummary, capturedCallId, a, stageId), bSummary = summaryShape(actualSummary, actualCallId, b, stageId);
  ensure(Boolean(aSummary) === Boolean(bSummary) && (!aSummary || aSummary.normalized === bSummary.normalized), "CODEX_FIRST_REQUEST_DIFFERS", "The complete records summary differs beyond its current-call producer header.");
  const capturedDifferences = [], actualDifferences = [];
  ensure(normalizeRequest(a, capturedCallId, aSummary, capturedInputs, capturedDifferences) === normalizeRequest(b, actualCallId, bSummary, actualInputs, actualDifferences), "CODEX_FIRST_REQUEST_DIFFERS", "The actual first request differs beyond explicitly witnessed mechanical fields.");
  ensure(capturedInputs.stageId === stageId && actualInputs.stageId === stageId, "CODEX_STAGE_BINDING_INVALID", "The input budget/inventory names a different stage.");
  ensure(equal(normalizeInputs(capturedInputs, capturedCallId, aSummary, a, estimateTokens, capturedMeta, taskCreatedAt, capturedDifferences), normalizeInputs(actualInputs, actualCallId, bSummary, b, estimateTokens, actualMeta, taskCreatedAt, actualDifferences)), "CODEX_FIRST_INPUTS_DIFFER", "The actual input inventory, budget or limit walk differs.");
  ensure(equal(preparationMeta(capturedMeta, capturedCallId), preparationMeta(actualMeta, actualCallId)), "CODEX_FIRST_META_DIFFERS", "The first call's model, tool offering, plan, release or preparation settings differ.");
  return { rawRequestByteEqual: capturedRequest.equals(actualRequest), captured: { bytes: capturedRequest.length, sha256: sha256(capturedRequest) }, actual: { bytes: actualRequest.length, sha256: sha256(actualRequest) },
    ...(aSummary ? { summary: { captured: { bytes: aSummary.bytes, sha256: aSummary.sha256 }, actual: { bytes: bSummary.bytes, sha256: bSummary.sha256 }, normalizedSha256: sha256(aSummary.normalized), producerTemplate: CODEX_SUMMARY_HEADER_TEMPLATE } } : {}),
    mechanicalDifferences: { captured: capturedDifferences, actual: actualDifferences } };
}

/** The linked-run writer retains its completed creation receipt; it is not a pending intent.
 * Only this exact producer record is exempt, with its immutable bytes checked at both phases.
 * linkId has no second producer record: validate its UUID shape, never invent a cross-reference.
 */
async function completedLinkIntent(task, copiedTask, before, identity, state, capturedAt) {
  const intentPath = "run/link-intent.json", entry = before.find(item => item.path === intentPath);
  if (!entry) {
    await optional(task, { file: intentPath, present: false, bytes: null, sha256: null }, intentPath);
    return;
  }
  const readSnapshotRecord = async file => {
    const item = before.find(candidate => candidate.path === file);
    ensure(item?.kind === "file", "CODEX_STAGE_BINDING_INVALID", "A completed link requires its complete original inheritance and receipt files.");
    const reference = { file, bytes: item.bytes, sha256: item.sha256 };
    const bytes = await bound(copiedTask, reference, file);
    await bound(task, reference, file); // Retained creation facts must also remain unchanged at first-call.
    return JSON.parse(decode(bytes));
  };
  const intent = await readSnapshotRecord(intentPath), inheritance = await readSnapshotRecord("inherited/inheritance.json");
  const inherited = state.position?.inherited;
  ensure(object(intent) && equal(Object.keys(intent).sort(), ["schemaVersion", "linkId", "status", "taskId", "originTaskId", "boundaryStageId", "requestedAt", "completedAt"].sort())
    && intent.schemaVersion === 1 && intent.status === "completed" && typeof intent.linkId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(intent.linkId)
    && Array.isArray(inherited) && inherited.length > 0 && inherited.every(stage => typeof stage === "string" && stage.length > 0)
    && intent.taskId === identity.taskId && safeOriginId(intent.originTaskId)
    && intent.originTaskId === identity.linkedFrom?.taskId && intent.boundaryStageId === identity.linkedFrom?.boundaryStageId && intent.boundaryStageId === inherited.at(-1)
    && inheritance?.schemaVersion === 1 && inheritance.kind === "autophysicist-lightweight-inheritance" && inheritance.taskId === identity.taskId
    && inheritance.origin?.taskId === intent.originTaskId && inheritance.boundary?.stageId === intent.boundaryStageId && inheritance.boundary.stageNumber === inherited.length
    && Array.isArray(inheritance.inheritedStages) && equal(inheritance.inheritedStages.map(stage => stage?.stageId), inherited)
    && inheritance.inheritedStages.every((stage, index) => stage?.stageNumber === index + 1)
    && iso(intent.requestedAt) && intent.requestedAt === intent.completedAt && intent.requestedAt === identity.createdAt && intent.requestedAt === inheritance.createdAt
    && Date.parse(intent.completedAt) <= Date.parse(capturedAt), "CODEX_STAGE_BINDING_INVALID", "The exact completed link receipt does not match this task's original creation identity and inherited boundary.");
}

/** Replays raw capture provenance; phase before additionally proves the source is still at rest. */
export async function replayCodexStageBinding({ prepared, captureProof, requestFile, stageId, phase = "before", firstCall = null, historicalBinding = null }) {
  ensure(["before", "first-call", "historical-first-call"].includes(phase)
    && (phase === "historical-first-call" ? HISTORICAL_FIRST_CALL_TICKETS.has(historicalBinding) : historicalBinding === null)
    && object(captureProof) && path.isAbsolute(captureProof.file ?? "") && digest(captureProof.sha256), "CODEX_STAGE_BINDING_INVALID", "A v2 capture-proof file and hash are required.");
  const proofBytes = await regular(captureProof.file);
  ensure(sha256(proofBytes) === captureProof.sha256, "CODEX_STAGE_BINDING_CHANGED", "The source capture proof changed.");
  const proof = JSON.parse(decode(proofBytes)), source = proof.source, capture = proof.capture, target = prepared.target;
  ensure(proof.schemaVersion === CODEX_CAPTURE_SCHEMA && proof.mode === "fresh_or_legacy_linked" && iso(proof.capturedAt)
    && ["fresh", "linked"].includes(source?.kind) && !prepared.carry && samePath(source.instance ?? "", target) && /^lw-[0-9a-f-]{36}$/.test(source.taskId ?? "")
    && source.release === prepared.fingerprint?.current,
  "CODEX_STAGE_BINDING_INVALID", "The proof is not this fresh or legacy-linked instance/task/release; carried checkpoints are not yet supported.");
  const task = preparedTaskRoot(prepared, source.taskId), taskRelativePath = path.relative(target, task).split(path.sep).join("/");
  ensure(source.taskRelativePath === taskRelativePath, "CODEX_STAGE_BINDING_INVALID", "The capture task path differs from this preparation's task root.");
  const snapshot = proof.snapshot, diagnostic = snapshot?.directory;
  ensure(path.isAbsolute(diagnostic ?? "") && !within(target, diagnostic) && !within(diagnostic, target) && samePath(path.dirname(captureProof.file), diagnostic)
    && snapshot.taskRelativePath === source.taskRelativePath, "CODEX_STAGE_BINDING_INVALID", "The diagnostic snapshot must be a separate named copy.");
  await bound(target, source.prepared, ".lightweight-instance/blind-prepare-record.json");
  ensure(equal(JSON.parse(decode(await regular(at(target, ".lightweight-instance/blind-prepare-record.json")))), prepared), "CODEX_STAGE_BINDING_CHANGED", "The supplied preparation differs from its original record.");
  try { await fs.lstat(at(diagnostic, "capture-failed.json")); fail("A failed/incomplete diagnostic cannot qualify."); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const completionBytes = await regular(at(diagnostic, "capture-completed.json")), completion = JSON.parse(decode(completionBytes));
  ensure(completion.schemaVersion === "codex-first-request-capture-completion-v1" && iso(completion.completedAt) && Date.parse(completion.completedAt) >= Date.parse(proof.capturedAt)
    && completion.sourceProof?.file === "first-request-source.json" && completion.sourceProof.sha256 === captureProof.sha256 && completion.capacity?.file === "capacity-result.json" && digest(completion.capacity.sha256)
    && completion.modelCalled === false && completion.toolsExecuted === 0 && completion.researchAnswersPublished === 0, "CODEX_STAGE_BINDING_INVALID", "The diagnostic capture lacks an intact, non-publishing completion receipt.");
  const capacityBytes = await regular(at(diagnostic, "capacity-result.json")), capacity = JSON.parse(decode(capacityBytes));
  ensure(sha256(capacityBytes) === completion.capacity.sha256 && capacity.schemaVersion === "codex-first-capacity-v2" && capacity.sourceProofFile === "first-request-source.json" && capacity.sourceProofSha256 === captureProof.sha256
    && capacity.modelCalled === false && capacity.toolsExecuted === 0 && capacity.researchAnswersPublished === 0, "CODEX_STAGE_BINDING_INVALID", "The capacity receipt is incomplete or references another capture.");
  const before = await inventoryReference(diagnostic, snapshot.before, "source-before.json"), after = await inventoryReference(diagnostic, snapshot.after, "source-after.json"), copyBefore = await inventoryReference(diagnostic, snapshot.copyBefore, "copy-before.json");
  ensure(equal(before, after) && equal(before, copyBefore), "CODEX_STAGE_BINDING_INVALID", "The source-before, source-after and copied-before inventories differ.");
  ensure(!before.some(item => (item.kind === "file" && (item.path.startsWith("calls/") || item.path.startsWith("run/executions/")))
    || /(?:^|\/)(?:\.engine-lock|\.creating-|redo-intent|link-intent)/.test(item.path) && !(item.path === "run/link-intent.json" && item.kind === "file")),
    "CODEX_STAGE_BINDING_INVALID", "This capture mode supports fresh/legacy-linked tasks, not prior author calls, executions or pending write intents.");
  const sourceBytes = {};
  for (const [field, file, captureFile] of [["state", "run/state.json", "source-state.json"], ["control", "control.json", "source-control.json"], ["identity", "task.json", "source-task.json"]]) {
    const reference = source[field], entry = before.find(item => item.path === file);
    ensure(entry?.kind === "file" && reference?.file === file && reference.bytes === entry.bytes && reference.sha256 === entry.sha256, "CODEX_STAGE_BINDING_INVALID", "The source state/config/identity is not bound to the complete snapshot.");
    ensure(reference.captureFile === captureFile, "CODEX_STAGE_BINDING_INVALID", "The raw pre-dispatch state/control/identity snapshot is absent.");
    sourceBytes[field] = await bound(diagnostic, { ...reference, file: captureFile }, captureFile);
    // State and control evolve after dispatch; immutable copy-before facts remain independently checked.
    if (phase === "before" || field === "identity") await bound(task, reference, file);
  }
  const identity = JSON.parse(decode(sourceBytes.identity)), state = JSON.parse(decode(sourceBytes.state));
  const sourceControl = JSON.parse(decode(sourceBytes.control));
  if (phase === "historical-first-call" && historicalBinding.savedCapture) {
    const original = JSON.parse(decode(historicalBinding.savedCapture.originalControl));
    for (const value of [original, { ...sourceControl }]) ensure(value.schemaVersion === 1 && typeof value.auto === "boolean"
      && value.request === "none" && iso(value.updatedAt), "CODEX_STAGE_BINDING_INVALID", "Unknown pre-change control lifecycle fields.");
    const budget = value => Object.fromEntries(Object.entries(value).filter(([key]) => !["auto", "request", "updatedAt"].includes(key)));
    ensure(equal(budget(original), budget(sourceControl)), "CODEX_STAGE_BINDING_CHANGED", "Registered pre-change controls differ from the original capacity capture.");
  }
  ensure(identity.taskId === source.taskId && identity.createdReleaseFingerprint === source.release && iso(identity.createdAt) && state.position?.stageId === stageId && state.openCall === null && state.machine?.kind === "waiting_user"
    && Array.isArray(state.position.delivered) && state.position.delivered.length === 0 && sourceControl.auto === false && sourceControl.request === "none"
    && source.kind === ((state.position.inherited?.length ?? 0) ? "linked" : "fresh"), "CODEX_STAGE_BINDING_INVALID", "The raw source identity/state/control is not a new at-rest Auto-off task of this instance (a legacy inherited prefix is allowed).");
  await completedLinkIntent(task, at(diagnostic, source.taskRelativePath), before, identity, state, proof.capturedAt);
  if (phase === "first-call") {
    const originalControl = JSON.parse(decode(sourceBytes.control)), currentControl = JSON.parse(decode(await regular(at(task, "control.json"))));
    for (const value of [originalControl, currentControl]) {
      ensure(value.schemaVersion === 1 && typeof value.auto === "boolean" && ["none", "pause", "stop"].includes(value.request) && iso(value.updatedAt), "CODEX_STAGE_BINDING_INVALID", "Unknown control lifecycle fields.");
      // These explicit operator/runtime switches do not change request content. All settings, including the stop boundary, remain pinned.
      for (const field of ["auto", "request", "updatedAt"]) delete value[field];
    }
    ensure(equal(originalControl, currentControl), "CODEX_STAGE_BINDING_CHANGED", "The source task's public settings changed after capacity qualification.");
    const runConfig = before.find(item => item.path === "service/run-config.json");
    await optional(task, runConfig?.kind === "file" ? { file: runConfig.path, present: true, bytes: runConfig.bytes, sha256: runConfig.sha256 }
      : { file: "service/run-config.json", present: false, bytes: null, sha256: null }, "service/run-config.json");
  }
  if (phase === "before") ensure(equal(await inventoryCaptureTree(task), before), "CODEX_STAGE_SOURCE_CHANGED", "The source task is no longer the unchanged pre-dispatch snapshot.");
  const settings = proof.settings;
  ensure(settings?.modelId === prepared.run?.config?.relayModel && equal(settings.profile, prepared.run.config.codexProfile) && settings.deadlineMs === 90 * 60_000
    && settings.deadlineMs === prepared.engineDeadline?.callTimeoutMs && Array.isArray(settings.files) && equal(settings.files.map(item => item.file).sort(), [...CODEX_CAPTURE_SETTINGS].sort())
    && samePath(prepared.serviceConfig?.file ?? "", at(target, ".lightweight-instance/blind-services.json")), "CODEX_STAGE_BINDING_INVALID", "The capture's model/profile/deadline/configuration paths differ from the deployment.");
  for (const item of settings.files) await optional(target, item, item.file);
  for (const [file, expected] of [["data/models.json", prepared.modelsOverride?.sha256], [".lightweight-instance/blind-services.json", prepared.serviceConfig?.sha256], ["shared/local-runtime.json", prepared.deploy?.localRuntimeOverride]]) {
    ensure(digest(expected) && settings.files.find(item => item.file === file)?.sha256 === expected, "CODEX_STAGE_BINDING_INVALID", "The capture settings do not match the immutable prepare overrides.");
  }
  const execution = await optional(task, settings.executionConfig, "service/execution-config.json");
  ensure(execution !== null, "CODEX_STAGE_BINDING_INVALID", "An explicit instance-owned Python configuration is required.");
  const configured = JSON.parse(decode(execution));
  ensure(configured.schemaVersion === 1 && path.isAbsolute(configured.pythonExecutable ?? "") && within(target, configured.pythonExecutable, { allowRoot: false }) && samePath(await fs.realpath(configured.pythonExecutable), configured.pythonExecutable), "CODEX_STAGE_BINDING_INVALID", "The configured interpreter is not an unredirected file inside this instance.");
  await regular(configured.pythonExecutable);
  ensure(Array.isArray(capture?.engineModules) && equal(capture.engineModules.map(item => item.file).sort(), [...CODEX_CAPTURE_MODULES].sort()), "CODEX_STAGE_BINDING_INVALID", "The capture does not bind the exact deployed producer/tool modules.");
  for (const module of capture.engineModules) await bound(target, module, module.file);
  const runtime = await inventoryReference(diagnostic, source.runtimeInventory, "runtime-files.json");
  const runtimeAfter = await inventoryReference(diagnostic, source.runtimeInventoryAfter, "runtime-after.json");
  ensure(equal(runtime, runtimeAfter), "CODEX_STAGE_BINDING_CHANGED", "The runtime changed during diagnostic capture.");
  ensure(equal(await inventoryCaptureTree(at(target, "server/dist")), runtime), "CODEX_STAGE_BINDING_CHANGED", "The deployed runtime differs from the capture runtime inventory.");
  const guards = proof.guards;
  ensure(guards?.sourceUnchanged === true && guards.settingsUnchanged === true && guards.publicControlUnchanged === true && guards.runtimeUnchanged === true && proof.modelCalled === false && proof.toolsExecuted === 0 && proof.researchAnswersPublished === 0,
    "CODEX_STAGE_BINDING_INVALID", "The capture is not an unchanged offline, non-publishing diagnostic operation.");
  validateCodexCaptureOfflineReceipts(prepared, guards);
  ensure(capture?.stageId === stageId && capture.modelId === settings.modelId && callIdValid(capture.callId) && Array.isArray(capture.offeredTools) && capture.offeredTools.includes("python") && object(capture.toolNotes) && object(capture.toolLimits), "CODEX_STAGE_BINDING_INVALID", "The captured stage, model or actual tool offering is different.");
  const request = await bound(diagnostic, capture.request, "first.request.txt");
  ensure(capacity.request?.callId === capture.callId && capacity.request.stageId === stageId && capacity.request.bytes === request.length && capacity.request.sha256 === sha256(request), "CODEX_STAGE_BINDING_INVALID", "The capacity receipt names a different generated call/request.");
  ensure(samePath(requestFile, at(diagnostic, capture.request.file)) && decode(request).split("\n", 1)[0].endsWith(`(${stageId})`), "CODEX_STAGE_BINDING_INVALID", "The probe source is not the bound generated request.");
  const base = `${source.taskRelativePath}/calls/${capture.callId}`;
  ensure((await regular(at(diagnostic, `${base}/request.md`))).equals(request), "CODEX_STAGE_BINDING_CHANGED", "The source text is not the original diagnostic engine request.");
  const inputs = JSON.parse(decode(await bound(diagnostic, capture.inputs, `${base}/inputs.json`))), meta = JSON.parse(decode(await bound(diagnostic, capture.meta, "captured-meta.json")));
  const summary = capture.recordsSummary === null ? null : await bound(diagnostic, capture.recordsSummary, `${base}/records-summary.md`);
  ensure(inputs.callId === capture.callId && inputs.stageId === stageId && meta.callId === capture.callId && meta.stageId === stageId && meta.model?.id === settings.modelId && equal(meta.offeredTools, capture.offeredTools), "CODEX_STAGE_BINDING_INVALID", "The generated call artifacts do not match the proof.");
  const { estimateTokens } = await import(pathToFileURL(at(target, "server/dist/lightweight/modelLimits.js")).href);
  const { DEFAULT_TOOL_LIMITS, toolCapabilityLists } = await import(pathToFileURL(at(target, "server/dist/lightweight/toolRequests.js")).href);
  const { PythonTools } = await import(pathToFileURL(at(target, "server/dist/lightweight/tools/python.js")).href);
  const program = new PythonTools({ detectPython: async () => { throw new Error("Implicit interpreter detection is not allowed in qualification."); }, spawnProcess: () => { throw new Error("Qualification never starts an interpreter."); } });
  const toolNotes = await program.capabilityNotes(task);
  ensure(equal(capture.toolLimits, DEFAULT_TOOL_LIMITS) && equal(capture.toolNotes, toolNotes), "CODEX_STAGE_BINDING_INVALID", "The declared tool configuration differs from the deployed configured-only capability.");
  const capability = toolCapabilityLists(capture.offeredTools, toolNotes);
  ensure(decode(request).includes(capability.toolList) && decode(request).includes(capability.rulePrompts), "CODEX_STAGE_BINDING_INVALID", "The source request does not actually offer the bound tool capability and rules.");
  compareCodexFirstRequests({ capturedRequest: request, actualRequest: request, capturedCallId: capture.callId, actualCallId: capture.callId, capturedInputs: inputs, actualInputs: inputs, capturedMeta: meta, actualMeta: meta, capturedSummary: summary, actualSummary: summary, stageId, estimateTokens, taskCreatedAt: identity.createdAt });
  let actual = null;
  if (phase === "first-call" || phase === "historical-first-call") {
    ensure(firstCall?.taskId === source.taskId && callIdValid(firstCall.callId) && firstCall.stageId === stageId && firstCall.timeoutMs === settings.deadlineMs, "CODEX_FIRST_CALL_UNBOUND", "The actual first call is not this source task/stage/deadline.");
    const actualBase = `calls/${firstCall.callId}`;
    const actualRequest = await regular(at(task, `${actualBase}/request.md`)), actualInputs = JSON.parse(decode(await regular(at(task, `${actualBase}/inputs.json`)))), actualMeta = JSON.parse(decode(await regular(at(task, `${actualBase}/meta.json`))));
    let actualSummary = null;
    try { actualSummary = await regular(at(task, `${actualBase}/records-summary.md`)); } catch (error) { if (error.code !== "ENOENT") throw error; }
    actual = { taskId: firstCall.taskId, callId: firstCall.callId, stageId, timeoutMs: firstCall.timeoutMs,
      ...compareCodexFirstRequests({ capturedRequest: request, actualRequest, capturedCallId: capture.callId, actualCallId: firstCall.callId, capturedInputs: inputs, actualInputs, capturedMeta: meta, actualMeta, capturedSummary: summary, actualSummary, stageId, estimateTokens, taskCreatedAt: identity.createdAt }) };
  }
  return { schemaVersion: CODEX_STAGE_BINDING_SCHEMA, captureProof, source: { instance: target, taskId: source.taskId, kind: source.kind, stateSha256: source.state.sha256, inventorySha256: snapshot.before.sha256 },
    stageId, profile: settings.profile, request: { sourceFile: requestFile, bytes: request.length, sha256: sha256(request) }, actual,
    checks: { sourceSnapshotBound: true, deploymentSettingsBound: true, producerRuntimeBound: true, generatedCallBound: true, offlineCaptureBound: true, ...(actual ? { actualFirstRequestBound: true } : {}) } };
}

/** Latest stage record is a byte-bound dependency of the actual first-call record. */
export async function replayCodexFirstCallBinding({ prepared, taskId, firstCall, stageVerification = null, historicalBinding = null,
  savedCaptureWitness = null, firstVerificationRaw = null }) {
  const originalProof = historicalBinding === null ? null : { ...historicalBinding, raw: Buffer.from(historicalBinding.raw) };
  ensure(historicalBinding === null || savedCaptureWitness === null, "CODEX_STAGE_BINDING_INVALID", "Historical replay scopes cannot be mixed.");
  const saved = savedCaptureWitness === null ? null : consumeCodexSavedCaptureFirstQualification(savedCaptureWitness,
    { prepared, taskId, firstCall, stageVerification, firstRaw: firstVerificationRaw });
  if (saved) await saved.stable();
  const historical = originalProof === null ? saved : validateHistoricalFirstCallProof({ prepared, taskId, firstCall, stageVerification, historicalBinding: originalProof });
  if (historical) {
    ensure((await regular(historical.reference.file)).equals(originalProof?.raw ?? firstVerificationRaw), "CODEX_STAGE_BINDING_CHANGED", "The original first verification changed.");
    stageVerification ??= historical.record.codexStageBinding.stageVerification;
  }
  const directory = path.join(prepared.blindRun, "deployment");
  const names = (await fs.readdir(directory)).filter(name => /^verify-codex-stage-selftest-.*\.json$/.test(name)).sort();
  ensure(names.length > 0, "CODEX_STAGE_BINDING_REQUIRED", "There is no stage capture qualification for this run.");
  const file = path.join(directory, names.at(-1)), bytes = await regular(file), value = JSON.parse(decode(bytes)), reference = { file, sha256: sha256(bytes) };
  if (stageVerification) ensure(samePath(stageVerification.file ?? "", file) && stageVerification.sha256 === reference.sha256, "CODEX_STAGE_BINDING_CHANGED", "The first-call record does not bind the current immutable stage verification.");
  ensure(value.passed === true && value.bindingSchema === CODEX_STAGE_BINDING_SCHEMA && value.binding?.schemaVersion === CODEX_STAGE_BINDING_SCHEMA && equal(value.profile, prepared.run.config.codexProfile)
    && value.checks?.profilePinned === true && value.checks?.stagePacket === true && value.checks?.channelReplayed === true && iso(value.verifiedAt), "CODEX_STAGE_BINDING_REQUIRED", "An unbound historical probe is not a v2 first-stage qualification.");
  const task = preparedTaskRoot(prepared, taskId), found = [];
  for (const name of (await fs.readdir(path.join(task, "calls"))).filter(callIdValid)) {
    const meta = JSON.parse(decode(await regular(at(task, `calls/${name}/meta.json`))));
    ensure(meta.callId === name && iso(meta.preparedAt), "CODEX_FIRST_CALL_UNBOUND", "The actual call directory/metadata identity differs.");
    found.push(meta);
  }
  found.sort((a, b) => a.preparedAt.localeCompare(b.preparedAt) || a.callId.localeCompare(b.callId));
  const first = found[0];
  ensure(first && first.callId === firstCall?.callId && first.stageId === firstCall.stageId && first.model?.id === prepared.run.config.relayModel
    && ["sent", "received"].includes(first.status) && Date.parse(first.preparedAt) >= Date.parse(value.verifiedAt), "CODEX_FIRST_CALL_UNBOUND", "The record is not the real earliest post-qualification engine call.");
  const timer = JSON.parse(decode(await regular(at(task, `service/timers/${first.callId}.json`))));
  ensure(timer.timeoutMs === firstCall.timeoutMs, "CODEX_FIRST_CALL_UNBOUND", "The actual engine timer differs from the recorded first-call deadline.");
  if (historical) ensure(first.preparedAt === historical.first.preparedAt && first.stageId === historical.first.stageId
    && first.model?.id === historical.first.modelId, "CODEX_FIRST_CALL_UNBOUND", "The anchored original is not this unchanged earliest call.");
  const ticket = historical ? { originalProof, historical, ...(saved ? { savedCapture: saved } : {}) } : null;
  if (ticket) HISTORICAL_FIRST_CALL_TICKETS.add(ticket);
  const binding = await replayCodexStageBinding({ prepared, captureProof: value.binding.captureProof, requestFile: value.request?.sourceFile, stageId: value.stageId,
    phase: historical ? "historical-first-call" : "first-call", firstCall: { ...firstCall, taskId }, historicalBinding: ticket });
  if (historical) ensure(binding.actual.actual.sha256 === historical.record.codexStageBinding.actual.actual.sha256
    && binding.actual.actual.bytes === historical.record.codexStageBinding.actual.actual.bytes
    && binding.request.sha256 === historical.record.codexStageBinding.request.sha256
    && binding.request.bytes === historical.record.codexStageBinding.request.bytes
    && (await regular(historical.reference.file)).equals(originalProof?.raw ?? firstVerificationRaw), "CODEX_STAGE_BINDING_CHANGED", "Original first-call input/verification bytes changed during historical replay.");
  if (saved) await saved.stable();
  ensure(value.request.sha256 === binding.request.sha256 && value.request.bytes === binding.request.bytes && value.binding.source.taskId === taskId, "CODEX_STAGE_BINDING_CHANGED", "The stage qualification source request/task binding changed.");
  return { ...binding, stageVerification: reference, passed: true,
    ...(historical ? { replayScope: saved ? "registered-saved-capture-first-call" : "historical-bound-first-call", currentPublicSettingsQualified: false,
      historicalFirstVerification: historical.reference, ...(saved ? { savedCaptureHistoricalQualification: saved.proof } : { historicalChainAnchor: historical.anchor }) } : {}) };
}
