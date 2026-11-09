// Records summary generator (charter 7 and 8; implementation plan M11a item 3). The application records, without a
// model writing anything, each model call with its model and author kind and the materials its request carried, the
// retrieval results of the tools, the program runs actually executed, and the origin class of every task file. The
// requests of Derivation Review, Computation Review, Evidence Synthesis, the three manuscript stages and Final Report
// carry a summary of these records (the engine writes it beside the request, calls/<callId>/records-summary.md); every
// other request names the records by path. The summary states observed facts only: it judges no research, is read by no
// advance or branch decision (the engine gets this generator from the service and never imports it; importRules.test.ts),
// and nothing in it is a condition for advancing. A record that cannot be read is named as such; rows beyond a section's
// bound are counted and pointed to, never dropped silently.
// M13a part C (design R13; decisions D19-D22): after the retrieval section, a section on the references of the current manuscript and
// their access in this task's records (referenceMatch.ts), whenever the request is prepared with a current manuscript (one mechanical
// rule, no stage named: in practice Manuscript Review, Journal-Fit Review and Final Report); without one there is no such section. It
// has its own try/catch: when it cannot be made it says so in one sentence and the rest of the summary is as before. It adds no write
// (the summary is written as before, by the engine) and is only a pointer, never read to decide anything.
import path from "node:path";
import { callPaths, type InputInventory } from "./calls.js";
import type { DeliveryRecord } from "./commit.js";
import { readFailureText } from "./edits.js";
import { readRunRecords } from "./events.js";
import { programReproductionLines, withoutAbsoluteArgumentPaths, withoutAbsolutePaths } from "./executionRecords.js";
import { INHERITANCE_RECORD_PATH, INHERITED_DIRECTORY, readLinkedRun, validatedStoredOrigin, type InheritedStage, type StoredLegacyOrigin } from "./linkedRunRecords.js";
import { matchManuscriptReferences, referenceAccessMarkdown } from "./referenceMatch.js";
import { supersededCalls } from "./redoHistory.js";
import { currentManuscriptLabel, currentManuscriptPresentationAccess } from "./request.js";
import { currentManuscriptOf } from "./researchRecords.js";
import type { ReviewMode } from "./reviewMode.js";
import { REVIEW_STAGES } from "./reviewer.js";
import { CALL_ID_PATTERN } from "./state.js";
import { isStageId, stageDirectory, stageIndex, stageLabel, type StageId } from "./stages.js";
import { FileRunStore, StorageIoError } from "./store.js";
import { EXECUTIONS_DIRECTORY, executionPaths, type ExecutionRecord } from "./tools/python.js";
import { readToolOp, readToolRound, toolRoundPaths, type ToolOpRecord } from "./toolRounds.js";
import type { CallMeta, RunState } from "./types.js";
import { FILE_ORIGINS, readFileRegistry, sha256Bytes, type FileOrigin, type RegisteredFile } from "./userFiles.js";

/** Rows shown per section; the rest are counted and pointed to (the most recent rows are shown). */
export const SUMMARY_ROWS = 200;
/** Files listed per origin class (the most recent registrations). */
export const SUMMARY_FILES_PER_CLASS = 60;
/** Complete recorded settings for recent launched runs only; every earlier record remains named by path. Not a scientific gate. */
export const REPRODUCTION_SUMMARY_RUNS = 12;
const CELL = 180;
const RETRIEVAL_TOOLS = new Set(["search", "acquire", "extract_source"]);
/** Only presentation records, not PDF contents or a publication-readiness verdict. */
async function manuscriptPresentationLines(store: FileRunStore, manuscript: Extract<Awaited<ReturnType<typeof currentManuscriptOf>>, { kind: "determined" }>, requestStage: string): Promise<string[]> {
  const directory = `presentations/${stageDirectory(manuscript.stageId).split("/").at(-1)}/manuscript`;
  const statusPath = `${directory}/status.json`;
  const lines = ["## Recorded presentation and reproduction access", "",
    "These are locally observed presentation records and export capabilities, not scientific acceptance, visual inspection, or evidence that an export was produced or reproduced.",
    "A read-only reproduction material bundle can be requested at GET /api/v4/lightweight/tasks/<task-id>/reproduction.zip or with tools/lightweight/export-reproduction.mts. It retains recorded scientific inputs, versions and execution evidence; its manifest declares missing files and limitations. The capability alone does not establish that a bundle was generated or scientifically reproduced."];
  try {
    const status = await store.readOptionalJson<{ status?: string; current?: { attemptId?: string; pdfPath?: string } | null;
      attempts?: { attemptId?: string; status?: string; renderer?: string; logPath?: string | null; warnings?: string[]; inputs?: { path: string; sha256: string }[] }[] }>(statusPath);
    if (!status) return [...lines, `No manuscript presentation status was recorded at ${statusPath}; this does not establish that no PDF exists elsewhere.`, ""];
    const rawId = status.current?.attemptId;
    const selectedId = typeof rawId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(rawId) ? rawId : undefined;
    const pdfPath = status.current?.pdfPath;
    const selectedPdf = selectedId !== undefined && pdfPath === `${directory}/${selectedId}/manuscript.pdf`;
    const attempt = selectedPdf
      ? status.attempts?.find(item => item.attemptId === selectedId) : undefined;
    const kind = typeof pdfPath === "string" ? await store.pathKind(pdfPath).catch(() => null) : null;
    const exists = kind === "file" ? true : kind === "missing" ? false : null;
    lines.push(`Recorded status: ${status.status ?? "unknown"}; status file ${statusPath}.`,
      `Current recorded PDF: ${typeof pdfPath === "string" ? pdfPath : "none"}; file observed ${exists === true ? "present" : exists === false ? "missing" : "not established"}.`,
      `Recorded renderer: ${attempt?.renderer ?? "unknown"}. Compilation or file presence alone does not establish readable formulas or publication-format quality.`,
      `Recorded PDF path belongs to the selected attempt: ${selectedPdf ? "yes" : "not established"}.`);
    for (const file of manuscript.files) {
      const expected = manuscript.editsUnreadable ? null : file.lastEdit ? file.lastEdit.sha256 : file.deliveredSha256;
      const used = attempt?.inputs?.find(item => item.path === file.path)?.sha256;
      lines.push(`- ${file.path}: presentation input matches the current registered source identity: ${expected && used ? expected === used ? "yes" : "no (the PDF may show another version)" : "not established"}. Actual unregistered disk edits are not certified by this metadata comparison.`);
    }
    if (!attempt) lines.push("Selected attempt metadata is unavailable; presentation warnings are unknown, not established as absent.");
    else if (attempt.warnings?.length) lines.push("Recorded presentation warnings:", ...attempt.warnings.map(warning => `- ${warning}`));
    else lines.push("No warnings were recorded for the selected attempt; this is not proof of visual fidelity. An empty or absent warning list does not establish a warning-free compiler log.");
    const access = await currentManuscriptPresentationAccess(store, requestStage);
    const expectedLog = selectedId ? `${directory}/${selectedId}/compile.log` : null;
    if (attempt?.logPath && attempt.logPath === expectedLog && pdfPath === `${directory}/${selectedId}/manuscript.pdf`) {
      const logKind = await store.pathKind(attempt.logPath).catch(() => null);
      lines.push(`Selected attempt compiler log: ${attempt.logPath}; file observed ${logKind === "file" ? "present" : logKind === "missing" ? "missing" : "not established"}. ${access.kind === "available" && access.logPath === attempt.logPath ? "A bounded actual-log excerpt is attempted below; omitted lines remain uninspected by the author." : "Its contents are not read by this summary;"} warning completeness and a warning-free compile are not established. Read the actual log separately when evaluating compiler diagnostics.`);
    } else lines.push("A compiler log path bound to the selected attempt was not recorded or could not be established; compiler diagnostics remain unknown. A different attempt's log must not stand in for it.");
    if (access.kind !== "available") lines.push(`Current presentation content access is unavailable: ${access.reason}. Missing diagnostics remain unknown; this adds no delivery or scientific gate.`);
    else {
      lines.push(`Identity-bound latest presentation diagnostic attempt: ${access.attemptId}; recorded status ${access.status}. Older successful attempts do not stand in for this attempt's diagnostics.`,
        access.pdfPath ? `Identity-bound current PDF access: extract_source path ${access.pdfPath} supplies page-marked text when extraction succeeds; read_file can read the resulting text.` : "The latest matching attempt has no available PDF; an older successful PDF is not supplied as this attempt's output.",
        "Neither text extraction nor hex/file presence supplies page pixels. Actual visual inspection of every page remains separate and must be reported as unperformed unless it actually occurred.");
      if (access.logPath) {
        lines.push(`Identity-bound current compiler log access: read_file path ${access.logPath}, with explicit startLine/endLine or find, supplies the saved log's actual lines. This does not authenticate unrecorded changes to the log or prove visual quality.`);
        try {
          if (await store.fileSize(access.logPath) > 2 * 1024 * 1024) lines.push("The saved compiler log exceeds the inline diagnostic scan bound (2 MiB); no log contents are supplied here. Use bounded read_file ranges; diagnostics remain uninspected.");
          else {
            const bytes = await store.readBytes(access.logPath), text = bytes.toString("utf8"), all = text.split(/\r?\n/);
            if (all.at(-1) === "") all.pop();
            const indices = new Set(all.slice(0, 8).map((_, i) => i));
            for (let i = 0; i < all.length; i++) if (/^!|fatal|error|warning|overfull|underfull|undefined|missing character|no pages|output written/i.test(all[i])) {
              for (let j = Math.max(0, i - 1); j <= Math.min(all.length - 1, i + 1); j++) indices.add(j);
            }
            const shown: string[] = []; let used = 0;
            for (const i of [...indices].sort((a, b) => a - b)) {
              const line = `${i + 1}| ${all[i]}`;
              if (shown.length >= 80 || used + Buffer.byteLength(line) > 16384) break;
              shown.push(line); used += Buffer.byteLength(line);
            }
            lines.push(`Actual saved compiler-log excerpt (${access.logPath}; SHA256 ${sha256Bytes(bytes)}): supplied ${shown.length} of ${all.length} lines; first lines and mechanically matched diagnostic neighborhoods, at most 80 lines/16384 bytes. Omitted lines are not supplied or inspected by the author; this selection does not establish a warning-free compile.`,
              "----- begin saved compiler-log lines (line numbers added; log bytes unchanged) -----", ...shown,
              "----- end saved compiler-log lines -----");
          }
        } catch { lines.push("The selected compiler log could not be read safely; no log contents were supplied and compiler diagnostics remain unknown."); }
      } else lines.push("The selected attempt has no canonically bound compiler log; compiler-log content access remains unavailable.");
    }
  } catch (error) {
    lines.push(`Presentation metadata could not be read (${readFailureText(error, store.root)}); presentation availability is unknown and the research summary remains available.`);
  }
  return [...lines, ""];
}
const USER_TOOLS_PATH = "service/user-tools.jsonl";
const ORIGIN_LABELS: Record<FileOrigin, string> = {
  user_provided: "user-provided", retrieved: "retrieved", extracted_from_source: "extracted from a source", model_written: "written by a model (write_file)", program_output: "produced by a program run",
};

const count = (value: number) => value.toLocaleString("en-US");
/** "NN <label>" of a stage, "(no stage)" otherwise (exported for the local part of the Final Report, M13a part D). */
export const stageName = (stageId: string | null | undefined) => (stageId && isStageId(stageId) ? `${String(stageIndex(stageId) + 1).padStart(2, "0")} ${stageLabel(stageId)}` : "(no stage)");
/** The heading of the section on the references of the current manuscript (M13a part C). */
export const REFERENCES_SECTION_HEADING = "## References of the current manuscript and their access in this task's records";
/** A table cell: one line, pipes escaped; longer text is cut with a mark that names where the full text is. */
function cell(text: string, fullAt?: string): string {
  const flat = text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
  if (flat.length <= CELL) return flat;
  return `${flat.slice(0, CELL - 1)}… [cut here${fullAt ? `; the full text is in ${fullAt}` : ""}]`;
}
function tail<T>(rows: readonly T[]): { shown: readonly T[]; omitted: number } {
  return rows.length > SUMMARY_ROWS ? { shown: rows.slice(rows.length - SUMMARY_ROWS), omitted: rows.length - SUMMARY_ROWS } : { shown: rows, omitted: 0 };
}

/** Only the metadata this summary consumes, not the executor's entire record schema or a scientific result check.
 * Keep earlier records without stream/copy/launch fields readable; an absent produced list is unknown, not empty.
 * These strings are descriptive metadata, not paths being opened here, so no new path or ISO-time policy is imposed. */
function summaryExecutionRecord(value: unknown, name: string): ExecutionRecord {
  const object = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const optionalText = (item: unknown) => item === undefined || item === null || typeof item === "string";
  const check = (condition: unknown, field: string) => {
    if (!condition) throw new Error(`unusable execution metadata: ${field}`);
  };
  check(object(value), "record");
  const record = value as Record<string, unknown>;
  check(record.schemaVersion === 1, "schemaVersion");
  check(record.execId === name, "execId");
  check(typeof record.registeredAt === "string", "registeredAt");
  check(optionalText(record.launchedAt) && optionalText(record.endedAt), "launch times");
  check(typeof record.status === "string" && typeof record.requestedBy === "string", "status/requestedBy");
  check(typeof record.entrypoint === "string", "entrypoint");
  check(Array.isArray(record.args) && record.args.every(argument => typeof argument === "string"), "args");
  check(object(record.operation), "operation");
  const operation = record.operation as Record<string, unknown>;
  check(optionalText(operation.callId) && optionalText(operation.stageId), "operation call/stage");
  if (record.interpreter !== undefined && record.interpreter !== null) {
    check(object(record.interpreter) && optionalText(record.interpreter.path), "interpreter.path");
  }
  if (record.produced !== undefined && record.produced !== null) {
    check(Array.isArray(record.produced), "produced");
    for (const file of record.produced as unknown[]) {
      check(object(file), "produced item");
      const item = file as Record<string, unknown>;
      check(typeof item.path === "string" && typeof item.registered === "boolean", "produced path/registered");
      check(optionalText(item.sha256) && optionalText(item.keptAt), "produced sha256/keptAt");
      if (item.sameAs !== undefined && item.sameAs !== null)
        check(object(item.sameAs) && typeof item.sameAs.origin === "string", "produced sameAs");
    }
  }
  return value as ExecutionRecord;
}

/** Optional launch details are separate from the run/output facts. Do not describe damaged fields as complete settings. */
function summaryLaunchSettingsUsable(record: ExecutionRecord): boolean {
  const object = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const strings = (item: unknown) => Array.isArray(item) && item.every(value => typeof value === "string");
  const number = (item: unknown) => typeof item === "number" && Number.isFinite(item);
  if (record.workingDirectory != null && typeof record.workingDirectory !== "string") return false;
  const command: unknown = record.command;
  if (command != null && (!object(command) || !strings(command.flags) || typeof command.wrapper !== "string"
    || typeof command.wrapperSha256 !== "string" || typeof command.shell !== "boolean")) return false;
  const environment: unknown = record.environment;
  if (environment != null && (!object(environment) || !strings(environment.inherited) || !strings(environment.set)
    || !strings(environment.blanked) || typeof environment.localDirectories !== "string")) return false;
  const limits: unknown = record.limits;
  if (limits != null && (!object(limits) || !number(limits.timeoutMs) || !number(limits.configuredTimeoutMs)
    || (limits.requestedTimeoutMs != null && !number(limits.requestedTimeoutMs)))) return false;
  const extensions: unknown = record.extensions;
  return extensions == null || (Array.isArray(extensions) && extensions.every(item => object(item)
    && typeof item.at === "string" && number(item.additionalSeconds)));
}

interface CallRow { meta: CallMeta; inventory: InputInventory | null }

async function readCalls(store: FileRunStore, unreadable: string[]): Promise<CallRow[]> {
  const rows: CallRow[] = [];
  for (const name of (await store.list("calls").catch(() => [] as string[])).filter(item => CALL_ID_PATTERN.test(item))) {
    const meta = await store.readOptionalJson<CallMeta>(callPaths(name).meta).catch(() => { unreadable.push(callPaths(name).meta); return null; });
    if (!meta) continue;
    const inventory = await store.readOptionalJson<InputInventory>(callPaths(name).inputs).catch(() => { unreadable.push(callPaths(name).inputs); return null; });
    rows.push({ meta, inventory });
  }
  return rows.sort((a, b) => a.meta.preparedAt.localeCompare(b.meta.preparedAt) || a.meta.callId.localeCompare(b.meta.callId));
}

/** How a call's answer was authored, as the records say (exported for the local part of the Final Report, M13a part D). */
export function authorText(meta: CallMeta): string {
  if (meta.author?.kind === "api" && !meta.author.declared) return "API (recorded by the application)";
  if (meta.author?.declared) return `manual, declared by the importer as ${meta.author.kind}`;
  return meta.channel === "api" ? "API (no answer recorded)" : "manual (no answer imported)";
}

function materialsText(inventory: InputInventory | null): string {
  if (!inventory) return "(inputs.json not available)";
  const by = { provided: 0, partial: 0, path_only: 0, missing: 0 };
  let bytes = 0;
  for (const entry of inventory.entries) {
    by[entry.delivery]++;
    if (entry.delivery === "provided" && typeof entry.bytes === "number") bytes += entry.bytes;
  }
  return `${by.provided} complete (${count(bytes)} bytes), ${by.partial} in part, ${by.path_only} by path${by.missing ? `, ${by.missing} not available` : ""}; shape ${inventory.requestShape}`;
}

/**
 * M12a review (findings 4, 19): what the section on program runs says first in a linked run. Its inherited stages were done in the
 * task that delivered them (the origin, or a task earlier in the origin's lineage), where their program runs, the model's and the
 * user's, are recorded; execution records are not inherited, so the table of this task cannot list them, and no result an inherited
 * stage reports is shown to be uncomputed by their absence here. The inherited call records (inherited/calls/, the
 * calls of the inherited stages) still hold the model's program requests of those stages: counted by stage and by the outcome their
 * operation records give. A record that cannot be read is named among the records that could not be read. M12a review fix batch 10
 * (recheck of findings 4 and 19): table says whether the section goes on with this task's table of runs; without one (no run of its own)
 * the text names this section, not "the table below" (the next table is the files by origin class); one inherited stage is one.
 */
async function inheritedProgramsText(store: FileRunStore, inherited: readonly StageId[], unreadable: string[], table: boolean): Promise<string> {
  const linked = await readLinkedRun(store).catch(() => { unreadable.push(INHERITANCE_RECORD_PATH); return null; });
  const origin = linked ? `the origin task ${linked.origin.taskId}` : "the origin task named in the inheritance list";
  const stored: { stage: InheritedStage; pins: StoredLegacyOrigin }[] = [], invalid = new Set<StageId>();
  if (linked) for (const stageId of inherited) {
    const stage = linked.inheritedStages.find(entry => entry.stageId === stageId);
    if (!stage) continue;
    try { const pins = validatedStoredOrigin(linked, stage); if (pins) stored.push({ stage, pins }); }
    catch (error) { invalid.add(stageId); unreadable.push(`${INHERITANCE_RECORD_PATH}: ${readFailureText(error, store.root)}`); }
  }
  if (linked && (stored.length || invalid.size)) {
    // Storage-only histories preserve original bytes and classified strings, not lightweight
    // tool-round/receipt records. Their absence here cannot establish zero historical requests.
    let paths: string[] = [], pathsUnreadable = invalid.size > 0;
    try {
      if (!stored.every(({ stage }) => Array.isArray(stage.paths.files) && stage.paths.files.every(relative => typeof relative === "string")
        && (stage.paths.body === null || typeof stage.paths.body === "string") && (stage.paths.presentation === null || typeof stage.paths.presentation === "string")))
        throw new Error("Historical original-path metadata is not a usable stored record.");
      paths = [...new Set(stored.flatMap(({ stage }) => [stage.paths.body, ...stage.paths.files, stage.paths.presentation]).filter((relative): relative is string => relative !== null))];
    } catch (error) { pathsUnreadable = true; unreadable.push(`${INHERITANCE_RECORD_PATH}: ${readFailureText(error, store.root)}`); }
    for (const relative of paths) {
      try {
        if (typeof relative !== "string" || !relative.startsWith(`${INHERITED_DIRECTORY}/`)) throw new Error("Historical material path is not inside inherited/.");
        await store.fileSize(relative);
      } catch (error) { unreadable.push(`${relative}: ${readFailureText(error, store.root)}`); }
    }
    const origins = [...new Set(stored.map(({ pins }) => `${pins.rootKey}/${pins.sessionId}@r${pins.revision} (wire SHA256 ${pins.wireSha256})`))];
    const text = `This task is a linked run with storage-only history from ${origins.join(", ") || "storage-origin metadata that could not be read"}. Historical program requests and runs were not mapped into lightweight call or execution records; their counts are unknown, not zero. `
      + (table ? "The table below lists only this task's own runs. " : "This section lists only this task's own runs. ")
      + "Original artifact/raw paths and classified code-related string copies (not proof that a string was executable or executed): "
      + (paths.length ? paths.join(", ") + (pathsUnreadable ? " (additional original-path metadata could not be read)" : "") : pathsUnreadable ? "original-path metadata could not be read" : "none were recorded in this inheritance record")
      + ". No historical computation or non-computation is inferred from the absence of lightweight records."
      + (linked.limits.length ? ` Stored inheritance limitations: ${linked.limits.map(limit => `${limit.kind}${limit.path ? ` (${limit.path})` : ""}: ${limit.detail}`).join("; ")}` : "");
    const storageIds = new Set(stored.map(({ stage }) => stage.stageId)), ordinary = inherited.filter(stageId => !storageIds.has(stageId) && !invalid.has(stageId));
    return text + (ordinary.length ? `\n\nThe other inherited stages have lightweight call records:\n${await inheritedProgramsText(store, ordinary, unreadable, table)}` : "");
  }
  const calls = `${INHERITED_DIRECTORY}/calls`;
  const inheritedStore = new FileRunStore(path.join(store.root, INHERITED_DIRECTORY));
  const byStage = new Map<string, number>(), byOutcome = new Map<string, number>();
  let requests = 0;
  const names = await inheritedStore.list("calls").catch(() => { unreadable.push(`${calls}/`); return [] as string[]; });
  for (const callId of names.filter(name => CALL_ID_PATTERN.test(name))) {
    const round = await readToolRound(inheritedStore, callId).catch(() => { unreadable.push(`${INHERITED_DIRECTORY}/${toolRoundPaths(callId).round}`); return null; });
    if (round && !inherited.includes(round.stageId)) continue;
    for (const entry of round?.entries ?? []) {
      if (!entry.executable || entry.tool !== "python") continue;
      const op = await readToolOp(inheritedStore, callId, entry.position).catch(() => { unreadable.push(`${INHERITED_DIRECTORY}/${toolRoundPaths(callId).op(entry.position)}`); return null; });
      const outcome = op?.result?.outcome ?? op?.status ?? "no operation record";
      requests++;
      byStage.set(stageName(round!.stageId), (byStage.get(stageName(round!.stageId)) ?? 0) + 1);
      byOutcome.set(outcome, (byOutcome.get(outcome) ?? 0) + 1);
    }
  }
  // Stages in flow order (their names begin with the stage number), outcomes by name.
  const counts = (map: Map<string, number>) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, n]) => `${key} ${count(n)}`).join(", ");
  // M12a review fix batch 11: one inherited stage is "that stage" throughout, the clause on the inherited program requests too.
  const thoseStages = inherited.length === 1 ? "that stage" : "those stages";
  const stages = inherited.length === 1 ? `its first stage, ${stageName(inherited[0])}, was inherited from ${origin}. Program runs of ${thoseStages}`
    : `its first ${count(inherited.length)} stages, up to ${stageName(inherited.at(-1))}, were inherited from ${origin}. Program runs of ${thoseStages}`;
  return `This task is a linked run: ${stages} `
    + `(requested by the model or by the user) were made in the task that delivered ${inherited.length === 1 ? "it" : "each stage"} and are recorded there: execution records are not inherited, `
    + (table ? "so the table below lists only this task's own runs, and no result of an inherited stage is shown to be uncomputed by its absence from it. "
      : "so this section lists only this task's own runs, and no result of an inherited stage is shown to be uncomputed by its runs not being listed here. ")
    + (requests
      ? `The inherited call records (${calls}/) hold ${count(requests)} program request${requests === 1 ? "" : "s"} of the model in ${thoseStages} (by stage: ${counts(byStage)}; by outcome: ${counts(byOutcome)}).`
      : `The inherited call records (${calls}/) hold no program request of the model.`);
}

/**
 * M13a part C (design R13; decisions D19-D22): the section on the references of the current manuscript of the request about to be
 * prepared: the current manuscript as request.ts judges it (researchRecords.ts currentManuscriptOf over this run's stages before this
 * one and the inherited ones, tolerant: a delivery record that cannot be read leaves it not determined), its files named with the labels
 * the request gives them, then the matching (referenceMatch.ts). No current manuscript: no section. Its own try/catch: what cannot be
 * made is said in one sentence, and the rest of the summary is as before.
 */
async function referencesSection(store: FileRunStore, input: { root: string; stageId: string; now: string }, state: RunState | null,
  match: typeof matchManuscriptReferences): Promise<string[]> {
  const heading = [REFERENCES_SECTION_HEADING, ""];
  let presentation: string[] = [];
  if (!state) return [...heading, "Whether this request has a current manuscript is not known (run/state.json could not be read), so no reference is matched.", ""];
  try {
    const limit = isStageId(input.stageId) ? stageIndex(input.stageId) : Number.POSITIVE_INFINITY;
    const inherited = (state.position.inherited ?? []).filter(stageId => stageIndex(stageId) < limit);
    const manuscript = await currentManuscriptOf(store, state.position.delivered.filter(stageId => stageIndex(stageId) < limit && !inherited.includes(stageId)), inherited, { tolerant: true });
    if (manuscript.kind === "none") return [];
    if (manuscript.kind === "undetermined")
      return [...heading, `The current manuscript cannot be determined: ${manuscript.path} could not be read (${manuscript.reason}), so no reference is matched.`, ""];
    presentation = await manuscriptPresentationLines(store, manuscript, input.stageId);
    const report = await match({ root: input.root, manuscriptFiles: manuscript.files.map(file => file.path), now: input.now });
    return [...heading, "The current manuscript, as the labels of this request's materials name it:", ...manuscript.files.map(file => `- ${file.path}: ${currentManuscriptLabel(manuscript, file)}`), "",
      referenceAccessMarkdown(report).trimEnd(), "", ...presentation];
  } catch (error) {
    const reason = error instanceof StorageIoError ? `${error.relativePath}: ${readFailureText(error, input.root)}`
      : withoutAbsolutePaths(error instanceof Error ? error.message : String(error), [input.root], null).replace(/\.+$/, "");
    return [...heading, `The references of the current manuscript could not be matched (${reason}); the rest of this summary is not affected.`, "", ...presentation];
  }
}

/**
 * The records summary of a task for one request (Markdown). Reads only; a record that cannot be read is named. options.matchReferences
 * (tests): the matching of the references of the current manuscript in place of referenceMatch.ts's.
 */
export async function generateRecordsSummary(input: { root: string; callId: string; stageId: string; now: string },
  options: { matchReferences?: typeof matchManuscriptReferences } = {}): Promise<string> {
  const store = new FileRunStore(input.root);
  const unreadable: string[] = [];
  const lines: string[] = [];
  lines.push("# Records summary of this task",
    "",
    `Generated locally by the application for call ${input.callId} (stage ${stageName(input.stageId)}) at ${input.now}, from this task's own records: the call records (calls/<callId>/meta.json and inputs.json), `
    + "the file registry (run/files.jsonl), the tool operation records (calls/<callId>/ops/), the user's tool requests (service/user-tools.jsonl) and the program execution records (run/executions/<execId>/record.json). "
    + "No model wrote it. It states what the application observed (which model answered, what each request carried, what the tools obtained, what programs actually ran, where each file came from); "
    + "it does not say that anything was read, understood or correct, and it is not a condition for advancing. It covers what was recorded before this request was prepared.",
    "");

  // Model calls.
  const calls = await readCalls(store, unreadable);
  const answered = calls.filter(row => row.meta.status === "received");
  const api = answered.filter(row => row.meta.author?.kind === "api" && !row.meta.author.declared).length;
  const declared = answered.filter(row => row.meta.author?.declared);
  const declaredKinds = [...new Set(declared.map(row => row.meta.author!.kind))];
  const models = [...new Set(calls.map(row => row.meta.model.id))];
  lines.push("## Model calls", "",
    `${count(calls.length)} call record${calls.length === 1 ? "" : "s"} (${count(answered.length)} answered: ${count(api)} through the API as recorded by the application, ${count(declared.length)} imported by hand${declaredKinds.length ? ` with the author kind declared by the importer as ${declaredKinds.join(", ")}` : ""}). `
    + `Models named in the call records: ${models.length ? models.join(", ") : "none"}. A call's model is the one the application sent the request to (API) or recorded for the manual hand-over; for an imported answer the author kind is the importer's declaration.`, "");
  if (calls.length) {
    const { shown, omitted } = tail(calls);
    if (omitted) lines.push(`The ${count(omitted)} earlier calls are not listed here; their records are in calls/.`, "");
    lines.push("| Stage | Call | Model (role) | Channel and author | Status | Request materials |", "| --- | --- | --- | --- | --- | --- |");
    for (const row of shown) {
      const meta = row.meta;
      const purpose = meta.plan?.purpose && meta.plan.purpose !== "stage" ? `, ${meta.plan.purpose}` : meta.plan?.afterToolRound ? ", after a tool round" : "";
      lines.push(`| ${stageName(meta.stageId)} | ${meta.callId}${purpose} | ${cell(meta.model.id)} (${meta.modelRole ?? "author"}) | ${authorText(meta)} | ${meta.status}${meta.wrapUp ? `, wrap-up (${meta.wrapUp})` : ""} | ${materialsText(row.inventory)} |`);
    }
    lines.push("");
  }

  // Review mode of the review stages delivered so far.
  const state = await store.readOptionalJson<RunState>("run/state.json").catch(() => { unreadable.push("run/state.json"); return null; });
  const delivered = state?.position.delivered ?? [];
  const reviews: string[] = [];
  for (const stageId of REVIEW_STAGES.filter(id => delivered.includes(id))) {
    const recordPath = `${stageDirectory(stageId)}/delivery.json`;
    const record = await store.readOptionalJson<DeliveryRecord>(recordPath).catch(() => { unreadable.push(recordPath); return null; });
    const mode = record?.reviewMode as ReviewMode | { unavailable: string } | undefined;
    reviews.push(`- ${stageName(stageId)}: ${!mode ? "no review mode is recorded for this delivery (delivered before the application recorded it)" : "unavailable" in mode ? mode.unavailable : mode.text}`);
  }
  lines.push("## Review mode of the review stages delivered so far", "", ...(reviews.length ? reviews : ["No review stage has been delivered yet."]), "");

  // Retrieval results of the tools.
  const operations: { op: ToolOpRecord; path: string }[] = [];
  const programOps: { op: ToolOpRecord; path: string }[] = [];
  for (const row of calls) {
    const round = await readToolRound(store, row.meta.callId).catch(() => { unreadable.push(`calls/${row.meta.callId}/tool-round.json`); return null; });
    for (const entry of round?.entries ?? []) {
      if (!entry.executable || !entry.tool) continue;
      const opPath = `calls/${row.meta.callId}/ops/${String(entry.position).padStart(2, "0")}.json`;
      const op = await readToolOp(store, row.meta.callId, entry.position).catch(() => { unreadable.push(opPath); return null; });
      if (!op) continue;
      if (RETRIEVAL_TOOLS.has(op.tool)) operations.push({ op, path: opPath });
      if (op.tool === "python") programOps.push({ op, path: opPath });
    }
  }
  const userTools = (await readRunRecords<{ operationId?: string; at?: string; tool?: string; status?: string; summary?: string; executed?: Record<string, unknown>; params?: Record<string, unknown> }>(store, USER_TOOLS_PATH)
    .catch(() => { unreadable.push(USER_TOOLS_PATH); return { records: [] }; })).records.filter(record => record && typeof record.tool === "string");
  const retrievalRows = [
    ...operations.map(({ op, path }) => ({ at: op.history.at(-1)?.at ?? "", text: `| ${stageName(op.stageId)} | ${op.opId} (model request) | ${op.tool} | ${cell(JSON.stringify(op.params))} | ${op.result?.outcome ?? op.status} | ${cell(op.result?.summary ?? "(no result saved)", path)} |` })),
    ...userTools.filter(record => RETRIEVAL_TOOLS.has(record.tool!)).map(record => ({ at: record.at ?? "", text: `| (user) | ${record.operationId ?? "(no id)"} (user request) | ${record.tool} | ${cell(JSON.stringify(record.executed ?? record.params ?? {}))} | ${record.status ?? "(unknown)"} | ${cell(record.summary ?? "", USER_TOOLS_PATH)} |` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  lines.push("## Retrieval (search, acquire, extract_source)", "");
  if (!retrievalRows.length) lines.push("No search, acquisition or extraction was recorded.", "");
  else {
    const counts = new Map<string, number>();
    for (const { op } of operations) counts.set(op.result?.outcome ?? op.status, (counts.get(op.result?.outcome ?? op.status) ?? 0) + 1);
    lines.push(`${count(retrievalRows.length)} operation${retrievalRows.length === 1 ? "" : "s"} (model requests by outcome: ${[...counts].map(([outcome, n]) => `${outcome} ${n}`).join(", ") || "none"}; user requests: ${userTools.filter(record => RETRIEVAL_TOOLS.has(record.tool!)).length}). `
      + "A search result lists records a service returned; an acquisition names the bytes obtained and their representation; neither says that a source was read or that it applies.", "");
    const { shown, omitted } = tail(retrievalRows);
    if (omitted) lines.push(`The ${count(omitted)} earlier operations are not listed here; their records are in calls/<callId>/ops/ and ${USER_TOOLS_PATH}.`, "");
    lines.push("| Stage | Operation | Tool | Request as executed | Outcome | Result |", "| --- | --- | --- | --- | --- | --- |", ...shown.map(row => row.text), "");
  }

  // M13a part C: the references of the current manuscript and their access in this task's records (no section without a current manuscript).
  lines.push(...await referencesSection(store, input, state, options.matchReferences ?? matchManuscriptReferences));

  // The file registry, read once for the program runs and the files by origin class (a failure is named where it was before: below).
  const registry: RegisteredFile[] | null = await readFileRegistry(store).catch(() => null);

  // Program runs actually executed.
  const executions: ExecutionRecord[] = [];
  // Runs whose record is here but not in the table: it could not be read, or it is not a record this summary reads.
  const notRead: string[] = [];
  const names = await store.list(EXECUTIONS_DIRECTORY).catch(() => { unreadable.push(`${EXECUTIONS_DIRECTORY}/`); return null; });
  for (const name of names ?? []) {
    const recordPath = executionPaths(name).record;
    let value: unknown;
    try { value = await store.readOptionalJson<unknown>(recordPath); }
    catch { unreadable.push(recordPath); notRead.push(name); continue; }
    if (value && typeof value === "object" && (value as Record<string, unknown>).schemaVersion !== 1) {
      unreadable.push(`${recordPath} (a record format this summary does not read)`);
      notRead.push(name);
      continue;
    }
    try {
      if (value === null) throw new Error("listed execution record absent or null");
      const record = summaryExecutionRecord(value, name);
      executions.push(record);
    } catch {
      unreadable.push(`${recordPath} (unreadable or unusable execution metadata)`);
      notRead.push(name);
    }
  }
  executions.sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
  const recorded = new Set(executions.map(record => record.execId));
  const withoutRecord = programOps.filter(({ op }) => !recorded.has(op.opId) && !notRead.includes(op.opId));
  lines.push("## Program runs", "");
  // M12a review (findings 4, 19): in a linked run, first what the inherited stages' program runs are and where they are recorded.
  const inheritedStages = state?.position.inherited ?? [];
  const noOwnRuns = !executions.length && !withoutRecord.length && !notRead.length && names !== null;
  if (inheritedStages.length) lines.push(await inheritedProgramsText(store, inheritedStages, unreadable, !noOwnRuns), "");
  if (noOwnRuns)
    lines.push(inheritedStages.length ? "This linked run itself has requested or executed no program run since it was created." : "No program run was requested or executed.", "");
  else {
    const ran = executions.filter(record => record.launchedAt);
    const byStatus = new Map<string, number>();
    for (const record of executions) byStatus.set(record.status, (byStatus.get(record.status) ?? 0) + 1);
    // M12a part A: a model's run made in a pass of a stage that a redo replaced (run/redo-history.jsonl) is marked as such.
    const superseded = await supersededCalls(store).catch(() => { unreadable.push("run/redo-history.jsonl"); return new Map<string, string>(); });
    const rows: string[] = [];
    for (const record of executions) {
      const time = record.launchedAt && record.endedAt ? `${((Date.parse(record.endedAt) - Date.parse(record.launchedAt)) / 1000).toFixed(1)} s` : "not started";
      // M11a review, chunk 6: a file whose registration by this run is no longer in use was replaced or marked unused later (the
      // file's content now is not what this run left); a file whose bytes kept an earlier registration says so. M12a part A: where
      // the copy of the bytes this run left is kept (or that no copy is named in its record). M12a review (finding 18): the copy its
      // record names is said to be in outputs/ only when it is on disk now, as the replacement notes of a run say (python.ts whereKept)
      // and level two of a request lists it; a copy not on disk, or one that could not be looked up, is said to be so.
      const recordPath = executionPaths(record.execId).record;
      const copyState = async (keptAt: string) => {
        const there = await store.exists(keptAt).catch(() => null);
        return there ? "a copy of this run's bytes is in outputs/ beside its record" : there === false ? "its record names a copy in outputs/, not on disk now"
          : "its record names a copy in outputs/; whether it is on disk could not be checked now";
      };
      const state = async (file: ExecutionRecord["produced"][number]) => {
        if (file.sameAs) return ` (bytes unchanged: kept as ${file.sameAs.origin})`;
        if (!file.registered) return " (not registered)";
        const own = registry?.find(item => item.path === file.path && item.sha256 === file.sha256 && item.execution?.recordPath === recordPath);
        return own && own.status !== "in_use"
          ? ` (${own.replacedBy ? "replaced later" : "marked unused later"}: its content now is not this run's; ${file.keptAt ? await copyState(file.keptAt) : "its record names no copy"})` : "";
      };
      const states: string[] = [];
      for (const file of record.produced ?? []) states.push(`${file.path}${await state(file)}`);
      const produced = record.produced == null ? "output list not recorded (unknown)" : states.length ? states.join(", ") : "none";
      const exit = record.exitCode === null ? (record.exitSignal ? `signal ${record.exitSignal}` : "-") : String(record.exitCode);
      const redone = record.operation.callId && superseded.has(record.operation.callId) ? ", from a redone pass" : "";
      const mask = (value: string) => withoutAbsolutePaths(value, [store.root], record.interpreter?.path ?? null);
      const maskArgument = (argument: string) => withoutAbsoluteArgumentPaths(argument, [store.root], record.interpreter?.path ?? null);
      rows.push(`| ${stageName(record.operation.stageId)} | ${record.execId} (${record.requestedBy} request${redone}) | ${cell(`${mask(record.entrypoint)}${record.args.length ? ` ${JSON.stringify(record.args.map(maskArgument))}` : ""}`, executionPaths(record.execId).record)} | ${record.status} | ${exit} | ${time} | ${cell(produced, executionPaths(record.execId).record)} | ${executionPaths(record.execId).record} |`);
    }
    const { shown, omitted } = tail(rows);
    // M11a review: the table is the whole list of runs only when no run is left out of it (rows beyond the bound, a record
    // not read, a directory not listed); otherwise the sentence says so instead of saying that a run not below computed nothing.
    const leftOut = [
      ...(omitted ? [`the ${count(omitted)} earlier run${omitted === 1 ? "" : "s"} beyond the ${count(SUMMARY_ROWS)} listed`] : []),
      ...(notRead.length ? [`${count(notRead.length)} run${notRead.length === 1 ? "" : "s"} whose record could not be read (${notRead.join(", ")})`] : []),
      ...(names === null ? [`any run in ${EXECUTIONS_DIRECTORY}/, which could not be listed`] : []),
    ];
    const unknownOutputs = executions.filter(record => record.produced == null);
    lines.push(`${count(executions.length)} execution record${executions.length === 1 ? "" : "s"} (${count(ran.length)} started a process; by status: ${[...byStatus].map(([status, n]) => `${status} ${n}`).join(", ") || "none"})`
      + `${notRead.length ? `, ${count(notRead.length)} execution record${notRead.length === 1 ? "" : "s"} not read` : ""}`
      + `${withoutRecord.length ? `, and ${count(withoutRecord.length)} program request${withoutRecord.length === 1 ? "" : "s"} without an execution record (never started: ${withoutRecord.map(({ op }) => `${op.opId} ${op.result?.outcome ?? op.status}`).join(", ")})` : ""}. `
      + "Only a run with an execution record that started a process was executed; "
      + (unknownOutputs.length
        ? `Output lists were not recorded for ${count(unknownOutputs.length)} run${unknownOutputs.length === 1 ? "" : "s"} (${unknownOutputs.map(record => executionPaths(record.execId).record).join(", ")}); absence of an output from this table does not establish that it was not computed. ${leftOut.length ? `The table also omits ${leftOut.join(", ")}. ` : ""}`
        : leftOut.length
        ? `the table below does not list ${leftOut.join(", ")}, so a result, number or figure that no run below produced may still come from one of those; one that no run recorded in ${EXECUTIONS_DIRECTORY}/ produced was not computed by this task's programs. `
        : "a result, number or figure that no run below produced was not computed by this task's programs. ")
      + "An exit code of 0 does not show that a result is correct.", "");
    // M12a part A: what a run keeps beside its record, and what "from a redone pass" means (said only when a run is so marked).
    lines.push("Beside a record that names them are the run's receipt (receipt.md), the copy of its script as it started (source/) and copies of the bytes it left in the files it registered (outputs/); records made before these were kept name none."
      + `${executions.some(record => record.operation.callId && superseded.has(record.operation.callId)) ? " A run marked \"from a redone pass\" was made in a pass of its stage that a redo replaced; its results belong to that earlier pass." : ""}`, "");
    lines.push("Use each execution ID to join its record, named source snapshot, receipt and output copies. Arguments and directory inventories are not a complete manifest of files the program actually read. A completed file-reading tool may still be supplied only by path or as an excerpt here; use the current material headings to check what is actually visible before relying on it.", "");
    if (omitted) lines.push(`The ${count(omitted)} earlier runs are not listed here; their records are in ${EXECUTIONS_DIRECTORY}/.`, "");
    lines.push("| Stage | Execution | Program | Status | Exit | Time | Files produced | Record |", "| --- | --- | --- | --- | --- | --- | --- | --- |", ...shown, "");
    if (ran.length) {
      const recent = ran.slice(-REPRODUCTION_SUMMARY_RUNS);
      lines.push("### Recorded launch settings", "", "These are complete recorded setting fields for the most recent launched runs, not a reconstructed command, environment lockfile, or scientific validation. A lockfile absent from these task materials does not establish that the execution environment lacked a separately recorded version lock; distinguish runtime evidence, manuscript-bundled reproduction files and facts not inspected.", "");
      if (ran.length > recent.length) lines.push(`${count(ran.length - recent.length)} earlier launched runs are not expanded here; their complete settings remain in the records listed above or ${EXECUTIONS_DIRECTORY}/.`, "");
      for (const record of recent) {
        const redone = record.operation.callId && superseded.has(record.operation.callId) ? "; from a redone pass, not this stage's current pass" : "";
        // Expand only the bounded recent set, as before. A damaged optional detail in one run does not
        // discard its output facts, another run's settings, or the rest of this records summary.
        let settings: string[];
        try {
          if (!summaryLaunchSettingsUsable(record)) throw new Error("unusable optional launch metadata");
          settings = programReproductionLines(record,
            text => withoutAbsolutePaths(text, [store.root], record.interpreter?.path ?? null),
            argument => withoutAbsoluteArgumentPaths(argument, [store.root], record.interpreter?.path ?? null));
        } catch {
          unreadable.push(`${executionPaths(record.execId).record} (recorded launch settings unusable)`);
          settings = ["- Recorded launch settings unavailable: optional execution metadata is unusable; original fields remain in the record above. No settings were reconstructed."];
        }
        lines.push(`#### ${record.execId} (${stageName(record.operation.stageId)}${redone})`, "", `Source: ${executionPaths(record.execId).record}`,
          ...settings, "");
      }
    }
  }

  // Files by origin class.
  if (!registry) unreadable.push("run/files.jsonl");
  const files: RegisteredFile[] = registry ?? [];
  lines.push("## Task files by origin class (run/files.jsonl)", "", "| Origin class | In use | No longer used |", "| --- | --- | --- |");
  for (const origin of FILE_ORIGINS) {
    const of = files.filter(file => file.origin === origin);
    lines.push(`| ${ORIGIN_LABELS[origin]} | ${of.filter(file => file.status === "in_use").length} | ${of.filter(file => file.status !== "in_use").length} |`);
  }
  lines.push("");
  for (const origin of FILE_ORIGINS) {
    const inUse = files.filter(file => file.origin === origin && file.status === "in_use");
    if (!inUse.length) continue;
    const shown = inUse.slice(-SUMMARY_FILES_PER_CLASS);
    lines.push(`Files ${ORIGIN_LABELS[origin]} in use${inUse.length > shown.length ? ` (the ${count(shown.length)} most recent of ${count(inUse.length)}; the others are in run/files.jsonl)` : ""}:`);
    for (const file of shown) {
      const how = file.execution ? `run ${file.execution.recordPath}` : file.retrieval ? `${file.retrieval.mode} ${cell(file.retrieval.url)}` : file.extraction ? `${file.extraction.representation} of ${file.extraction.from}` : file.operation ? `${file.operation.tool} ${file.operation.opId}` : `added ${file.addedAt}`;
      lines.push(`- ${file.path} (${count(file.bytes)} bytes, sha256 ${file.sha256.slice(0, 16)}; ${file.requestedBy === "user" ? "requested by the user" : "requested by the model"}; ${how})`);
    }
    lines.push("");
  }

  if (unreadable.length) lines.push("## Records that could not be read", "", `These records could not be read when the summary was generated, so what they hold is missing above: ${[...new Set(unreadable)].join(", ")}.`, "");
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}
