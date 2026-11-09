// Mechanical, read-only scientific-material export. Explicit registered/delivery/execution
// paths only: never calls, Native/qualification answers, service secrets or task-tree scans.
// Hash completeness is not scientific validity, a successful rerun or portability assurance.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DeliveryRecord } from "./commit.js";
import { EXEC_ID_PATTERN, executionPaths } from "./executionRecords.js";
import { archiveLimitProblems, createArchive, type ArchiveLimits } from "./exports.js";
import { currentManuscriptOf, type CurrentManuscript } from "./researchRecords.js";
import { isStageId, stageDirectory } from "./stages.js";
import { FileRunStore, normalizeTaskPath, StorageIoError } from "./store.js";
import type { ExecutionRecord } from "./tools/python.js";
import { FILE_REGISTRY_PATH, foldFileRegistry, type FileRegistryLine, type RegisteredFile } from "./userFiles.js";

export const REPRODUCTION_LIMITS: Readonly<ArchiveLimits> = Object.freeze({ entries: 5000, fileBytes: 32 * 1024 * 1024, bytes: 128 * 1024 * 1024 });
const METADATA_BYTES = 4 * 1024 * 1024;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const validDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const order = (one: string, other: string) => one < other ? -1 : one > other ? 1 : 0;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export interface ReproductionIssue { path: string; reason: string }
export interface ReproductionFile {
  path: string; bytes: number; sha256: string; origins: string[]; versionRoles: string[];
  recorded: { origin: string; sha256: string | null; bytes: number | null; matches: boolean | null }[];
}
export interface ReproductionManifest {
  schemaVersion: 1; kind: "lightweight-reproduction-materials"; taskId: string;
  notice: string; currentManuscript: CurrentManuscript; files: ReproductionFile[];
  omitted: ReproductionIssue[]; issues: ReproductionIssue[];
  selectedRegistrations: { includedAs: string; registration: RegisteredFile }[];
  executions: { execId: string; recordPath: string; status: string; entrypoint: string | null; sourceCopy: string | null }[];
  snapshot: { paths: { path: string; bytes: number; sha256: string }[]; absentPaths: string[]; executionDirectoryNames: string[]; observedEndpointsStable: true; continuousSnapshotGuaranteed: false };
  environment: { taskLocalSpecificationPaths: string[]; dependencyLockState: "task_local_specifications_present" | "unknown"; explanation: string };
  excluded: string[];
}
export interface ReproductionBundle { name: string; bytes: Buffer; sha256: string; files: number; manifest: ReproductionManifest }

interface Expected { origin: string; sha256: string | null; bytes: number | null }
interface Planned { path: string; origins: Set<string>; roles: Set<string>; expected: Expected[] }
class BundleConflict extends Error {}

/** The existing store's link/ancestor checks, plus a size-bounded descriptor read.
 * The process is read-only, not a same-user adversarial filesystem sandbox. */
class BoundedStore extends FileRunStore {
  readonly observed = new Map<string, Buffer>();
  readonly absent = new Set<string>();
  constructor(private readonly original: FileRunStore, private readonly limit: ArchiveLimits) { super(original.root); }
  private async fresh(relative: string, maximum: number): Promise<Buffer> {
    const normalized = normalizeTaskPath(relative);
    if (await this.original.pathKind(normalized) !== "file") throw new Error(`Not a regular task file: ${normalized}`);
    const target = path.join(this.root, normalized), before = await fs.lstat(target, { bigint: true });
    if (!before.isFile() || before.isSymbolicLink() || before.nlink > 1n || before.size > BigInt(maximum)) throw new Error(`File exceeds its read limit, is hard-linked or is not regular: ${normalized}`);
    const handle = await fs.open(target, "r");
    try {
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile() || opened.nlink > 1n || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error(`File changed before read: ${normalized}`);
      const bytes = Buffer.alloc(Number(opened.size) + 1);
      let length = 0;
      while (length < bytes.length) { const got = await handle.read(bytes, length, bytes.length - length, length); if (!got.bytesRead) break; length += got.bytesRead; }
      const after = await handle.stat({ bigint: true });
      if (after.nlink > 1n || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || length !== Number(opened.size)) throw new Error(`File changed during bounded read: ${normalized}`);
      if (await this.original.pathKind(normalized) !== "file") throw new Error(`File path changed during read: ${normalized}`);
      const named = await fs.lstat(target, { bigint: true });
      if (named.nlink > 1n || named.dev !== opened.dev || named.ino !== opened.ino || named.size !== opened.size || named.mtimeNs !== opened.mtimeNs) throw new Error(`File identity changed during read: ${normalized}`);
      return bytes.subarray(0, length);
    } finally { await handle.close(); }
  }
  async readBytes(relative: string): Promise<Buffer> {
    const normalized = normalizeTaskPath(relative), old = this.observed.get(normalized);
    if (old) return old;
    try {
      if (this.observed.size >= this.limit.entries) throw new Error("Too many explicit files for the bundle read limit.");
      const bytes = await this.fresh(normalized, this.limit.fileBytes);
      if ([...this.observed.values()].reduce((sum, item) => sum + item.length, 0) + bytes.length > this.limit.bytes) throw new Error("Explicit files exceed the total bundle read limit.");
      this.observed.set(normalized, bytes); return bytes;
    } catch (error) { if (error instanceof StorageIoError && error.code === "ENOENT") this.absent.add(normalized); throw new StorageIoError("read", normalized, error); }
  }
  async readText(relative: string): Promise<string> {
    try {
      if (await this.original.fileSize(relative) > Math.min(METADATA_BYTES, this.limit.fileBytes)) throw new Error(`Metadata exceeds the bounded text-read limit: ${relative}`);
      return (await this.readBytes(relative)).toString("utf8");
    } catch (error) { if (error instanceof StorageIoError && error.code === "ENOENT") this.absent.add(normalizeTaskPath(relative)); throw error; }
  }
  async verifyUnchanged(): Promise<void> {
    for (const [relative, bytes] of this.observed) {
      const now = await this.fresh(relative, this.limit.fileBytes);
      if (now.length !== bytes.length || hash(now) !== hash(bytes)) throw new Error(`Snapshot changed while exporting: ${relative}; no consistent export was produced.`);
    }
    for (const relative of this.absent) if (await this.original.pathKind(relative) !== "missing") throw new Error(`Absent snapshot file appeared while exporting: ${relative}`);
  }
}

function scientificPath(value: string): string {
  const normalized = normalizeTaskPath(value), parts = normalized.split("/"), start = parts[0] === "inherited" ? parts.slice(1) : parts;
  if (!["uploads", "sources", "working", "stages", "history"].includes(start[0])) throw new Error("Not an allowed scientific-material path.");
  if (start.slice(0, -1).some(part => /^(?:calls|native(?:[-_].*)?|qualifications?(?:[-_].*)?|first-stage-qualification(?:[-_].*)?|node_modules|\.git|\.venv|venv)$/i.test(part))) throw new Error("Call, qualification, repository or runtime trees are excluded.");
  if (parts.some(part => /^(?:\.env(?:\..*)?|credentials?(?:\..*)?|secrets?(?:\..*)?|id_rsa|id_ed25519)$/i.test(part)) || /\.(?:pem|key|pfx|p12)$/i.test(normalized)) throw new Error("Credential/configuration material is excluded by path.");
  return normalized;
}

function metadataPath(value: string): string {
  const normalized = normalizeTaskPath(value);
  if (/^(?:inherited\/)?stages\/[0-9]{2}-[a-z_]+\/(?:delivery\.json|research-note\.md|issues-and-revisions\.md)$/.test(normalized)
    || /^(?:inherited\/)?run\/(?:current-research\.md|anchor-research-note\.md|user-goal\.md|revision-record\.md|revision-record-index\.jsonl|edits\.jsonl|versions\/research-note-[^/]+\.md)$/.test(normalized)
    || /^run\/executions\/[A-Za-z0-9][A-Za-z0-9_-]{0,160}\/(?:record\.json|receipt\.md|stdout\.txt|stderr\.txt)$/.test(normalized)) return normalized;
  const copy = /^run\/executions\/[A-Za-z0-9][A-Za-z0-9_-]{0,160}\/(?:source|outputs)\/(.+)$/.exec(normalized);
  if (copy) { scientificPath(copy[1]); return normalized; }
  throw new Error("Not an allowed research/execution metadata path; call, service and qualification content is never included.");
}

async function executionNames(store: FileRunStore, limit: number): Promise<string[]> {
  if (await store.pathKind("run/executions") === "missing") return [];
  if (await store.pathKind("run/executions") !== "directory") throw new Error("run/executions is not a real directory.");
  const handle = await fs.opendir(path.join(store.root, "run/executions")), names: string[] = [];
  try { for await (const entry of handle) { if (names.length >= limit) throw new Error("Execution directory exceeds the entry bound."); names.push(entry.name); } }
  finally { await handle.close().catch(() => undefined); }
  return names.sort(order);
}

const README = [
  "AutoPhysicist reproduction MATERIALS package", "",
  "Generated locally, read-only, from explicit task registrations, delivered stages and Python execution records.",
  "This is not an executed reproduction, scientific approval, journal readiness assessment, dependency installation or guarantee of cross-machine portability.",
  "The ZIP timestamp is fixed packaging metadata, not an execution date. task/ preserves the original task-relative file paths. manifest.json inventories every other packaged file; it cannot hash itself.", "",
  "Manual procedure:",
  "1. Extract into a NEW, independent directory. Inspect manifest.json: omitted, issues, expected-versus-actual hashes, current versus executed versions and recorded execution status.",
  "2. Optionally run `python -I verify_package.py` in this extracted package. It uses only the Python standard library and checks packaged file hashes; it NEVER installs dependencies, accesses the network or executes the research programs.",
  "3. Inspect task-local dependency specifications, code, input provenance, execution records and receipts. A missing task-local lockfile means unknown here, not that the original runtime lacked a locked environment.",
  "   manifest.selectedRegistrations retains the included files' recorded retrieval/extraction/source-location facts. Registrations are not proof that material was actually read or that every program dependency was registered.",
  "4. Prepare an appropriate separate, isolated environment yourself. Recorded interpreter paths and arguments may be host-specific. Review them, entry points and working directories rather than blindly copying a generated command.",
  "5. Only if authorized and safe, manually rerun the intended ORIGINAL executed source version with its recorded inputs and parameters. Preserve original results and compare new outputs against the original scientific criteria.",
  "No rerun command or automatic package-install script is generated. A hash match proves byte consistency only; it does not prove correct code, faithful models, scientific coverage or external review.", "",
  "Excluded: model calls/answers, Native and qualification outputs, service/model credentials and settings, application dependencies, external interpreters, caches and arbitrary unregistered task files.",
  "This is a selected scientific-material package, not a task restore checkpoint or sensitivity scrubber. Review any user-provided or author-written scientific files before sharing.", "",
].join("\n");

// A verifier of package bytes only. No subprocess, import of task code or network call.
const VERIFY = `"""Mechanical package verification only; does not run research code."""\nimport hashlib, json, pathlib, sys\nroot = pathlib.Path(__file__).resolve().parent\nmanifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))\nerrors = []\nfor item in manifest["files"]:\n    relative = pathlib.PurePosixPath(item["path"])\n    allowed_root = item["path"] in ("README.txt", "verify_package.py")\n    if relative.is_absolute() or ".." in relative.parts or not relative.parts or (relative.parts[0] != "task" and not allowed_root) or any(":" in p or "\\\\" in p for p in relative.parts):\n        errors.append("unsafe path: " + item["path"]); continue\n    target = root.joinpath(*relative.parts)\n    if target.is_symlink() or any(p.is_symlink() for p in target.parents if p != root and root in p.parents):\n        errors.append("symlink: " + item["path"]); continue\n    if not target.is_file():\n        errors.append("missing: " + item["path"]); continue\n    size = target.stat().st_size\n    digest = hashlib.sha256()\n    with target.open("rb") as source:\n        for block in iter(lambda: source.read(1024 * 1024), b""):\n            digest.update(block)\n    if size != item["bytes"] or digest.hexdigest() != item["sha256"]:\n        errors.append("mismatch: " + item["path"])\nprint(json.dumps({"byteConsistencyOnly": True, "files": len(manifest["files"]), "errors": errors}, sort_keys=True))\nsys.exit(1 if errors else 0)\n`;

/** No mutation, engine, model, network or scientific program invocation. */
export async function reproductionBundle(store: FileRunStore, input: { taskId: string; limits?: Partial<ArchiveLimits> }): Promise<ReproductionBundle | { problem: string }> {
  try {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,160}$/.test(input.taskId)) throw new Error("Invalid task id for a portable bundle name.");
    const limits = { ...REPRODUCTION_LIMITS, ...input.limits };
    for (const key of ["entries", "fileBytes", "bytes"] as const) if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > REPRODUCTION_LIMITS[key]) throw new Error(`Invalid ${key} limit; this export does not raise its bounded defaults.`);
    const bounded = new BoundedStore(store, limits), state = await bounded.readState();
    if (state.openCall || state.machine.kind === "executing") throw new Error("A call or task operation is still active; export at a stable saved boundary without changing the task.");
    // Compare control bytes at the observed endpoints, but do not export service/control configuration.
    if (await store.pathKind("control.json") === "missing") bounded.absent.add("control.json");
    else await bounded.readText("control.json");
    const planned = new Map<string, Planned>(), aliases = new Map<string, string>();
    const omitted: ReproductionIssue[] = [], issues: ReproductionIssue[] = [];
    let registrations: RegisteredFile[] = [];
    const add = (given: string, origin: string, role: string, expected: Partial<Omit<Expected, "origin">> = {}, internal = false) => {
      let relative: string;
      try { relative = internal ? metadataPath(given) : scientificPath(given); }
      catch (error) { omitted.push({ path: given, reason: message(error) }); return; }
      const alias = aliases.get(relative.toLowerCase());
      if (alias && alias !== relative) throw new Error(`Conflicting case-insensitive aliases: ${alias} and ${relative}`);
      aliases.set(relative.toLowerCase(), relative);
      const item = planned.get(relative) ?? { path: relative, origins: new Set<string>(), roles: new Set<string>(), expected: [] };
      item.origins.add(origin); item.roles.add(role);
      const claim: Expected = { origin, sha256: validDigest(expected.sha256) ? expected.sha256.toLowerCase() : null, bytes: typeof expected.bytes === "number" ? expected.bytes : null };
      if (!item.expected.some(old => JSON.stringify(old) === JSON.stringify(claim))) item.expected.push(claim);
      planned.set(relative, item);
      if (planned.size + 3 > limits.entries) throw new Error("Explicit bundle plan exceeds the entry limit; no silently truncated package was produced.");
    };
    const optional = async (relative: string, origin: string, role: string) => { if (await store.pathKind(relative) !== "missing") add(relative, origin, role, {}, true); else bounded.absent.add(relative); };
    for (const relative of ["run/current-research.md", "run/anchor-research-note.md", "run/user-goal.md", "run/revision-record.md", "run/revision-record-index.jsonl", "run/edits.jsonl"])
      await optional(relative, "task_research_record", "research_record");
    if (await store.pathKind(FILE_REGISTRY_PATH) !== "missing") {
      const raw = await bounded.readText(FILE_REGISTRY_PATH), lines: FileRegistryLine[] = [];
      for (const [index, line] of raw.split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        try { const value: unknown = JSON.parse(line); if (!record(value) || value.schemaVersion !== 1 || typeof value.event !== "string") throw new Error("unrecognized record"); lines.push(value as unknown as FileRegistryLine); }
        catch { issues.push({ path: FILE_REGISTRY_PATH, reason: `Unparsed registry line ${index + 1}; omitted registration facts were not reconstructed.` }); }
        if (lines.length > limits.entries) throw new Error("File registry exceeds the record count bound.");
      }
      registrations = foldFileRegistry(lines).filter(file => file.status === "in_use");
      for (const file of registrations)
        add(file.path, `registered:${file.origin}:${file.fileId}`, "current_registered_material", { sha256: file.sha256, bytes: file.bytes });
    } else { bounded.absent.add(FILE_REGISTRY_PATH); issues.push({ path: FILE_REGISTRY_PATH, reason: "No registry is present; unregistered scientific inputs are not guessed or recursively collected." }); }
    for (const stage of [...state.position.inherited ?? [], ...state.position.delivered]) {
      if (!isStageId(stage)) throw new Error("Unknown saved stage identity.");
      const inherited = state.position.inherited?.includes(stage) ?? false;
      const prefix = inherited ? "inherited/" : "", deliveryPath = `${prefix}${stageDirectory(stage)}/delivery.json`;
      let delivery: DeliveryRecord;
      try { delivery = await bounded.readJson<DeliveryRecord>(deliveryPath); }
      catch (error) { omitted.push({ path: deliveryPath, reason: message(error) }); continue; }
      if (delivery.stageId !== stage || typeof delivery.bodyPath !== "string" || !Array.isArray(delivery.files)) { omitted.push({ path: deliveryPath, reason: "Unrecognized delivery metadata; its files were not guessed." }); continue; }
      add(deliveryPath, "stage_delivery_metadata", inherited ? "inherited_delivery_not_new_research" : "delivered_stage", {}, true);
      const located = (relative: string) => inherited && !relative.startsWith("inherited/") ? `inherited/${relative}` : relative;
      for (const relative of [delivery.bodyPath, ...delivery.files]) add(located(relative), `delivery:${stage}`, "delivered_scientific_content", { sha256: delivery.fileSha256?.[relative] });
      for (const relative of [delivery.researchNote?.path, delivery.researchNote?.versionPath, delivery.issuesAndRevisions?.path])
        if (typeof relative === "string") add(located(relative), `delivery:${stage}`, "delivered_research_note_or_revision", {}, true);
    }
    const manuscript = await currentManuscriptOf(bounded, state.position.delivered, state.position.inherited ?? [], { tolerant: true });
    if (manuscript.kind === "determined") {
      if (manuscript.editsUnreadable) issues.push({ path: "run/edits.jsonl", reason: "Current edit history is unreadable; the current manuscript's registered hash is unknown, not the original delivery hash." });
      for (const file of manuscript.files) {
        const expected = manuscript.editsUnreadable ? null : file.lastEdit ? file.lastEdit.sha256 : file.deliveredSha256;
        add(file.path, `current_manuscript:${manuscript.stageId}`, "current_authoritative_manuscript", { sha256: expected });
        if (file.lastEdit && file.lastEdit.sha256 === null) issues.push({ path: file.path, reason: "The latest edit has no registered content hash; an old delivered hash is not substituted for the current manuscript version." });
        if (file.lastEdit?.versionPath) add(file.lastEdit.versionPath, "current_manuscript_edit", "saved_current_manuscript_version", { sha256: file.lastEdit.sha256 });
      }
    }
    else issues.push({ path: "current_manuscript", reason: manuscript.kind === "none" ? "No current manuscript is registered in this task; inherited material is not a newly delivered manuscript." : "Current manuscript registration is undetermined; no earlier manuscript was silently substituted." });
    const names = await executionNames(store, limits.entries), executions: ReproductionManifest["executions"] = [];
    for (const name of names) {
      if (!EXEC_ID_PATTERN.test(name)) { omitted.push({ path: `run/executions/${name}`, reason: "Not an execution-id directory; not followed." }); continue; }
      const paths = executionPaths(name);
      if (await store.pathKind(paths.dir).catch(() => "other") !== "directory") { omitted.push({ path: paths.dir, reason: "Not a real execution directory; links and junctions are not followed." }); continue; }
      let execution: ExecutionRecord;
      try { execution = await bounded.readJson<ExecutionRecord>(paths.record); }
      catch (error) { omitted.push({ path: paths.record, reason: message(error) }); continue; }
      if (execution.schemaVersion !== 1 || execution.tool !== "python" || execution.execId !== name || !Array.isArray(execution.produced)) { omitted.push({ path: paths.record, reason: "Unrecognized Python execution record." }); continue; }
      if (["starting", "running"].includes(execution.status)) throw new Error(`Execution ${name} is active; export from a stable saved boundary.`);
      add(paths.record, `execution:${name}`, "execution_record", {}, true);
      for (const stream of ["stdout", "stderr"] as const) {
        const item = execution[stream];
        if (item?.path !== paths[stream]) omitted.push({ path: item?.path ?? `${paths.dir}/${stream}`, reason: "Stream does not name this Python execution's original stream path." });
        else { add(item.path, `execution:${name}`, `scientific_${stream}`, { bytes: item.bytes }, true); if (typeof item.receivedBytes === "number" && typeof item.bytes === "number" && item.receivedBytes > item.bytes) issues.push({ path: item.path, reason: "Original execution retained only part of this stream; the package does not restore missing bytes." }); }
      }
      if (execution.receipt === paths.receipt) add(paths.receipt, `execution:${name}`, "execution_receipt", {}, true);
      else issues.push({ path: paths.record, reason: "This record has no original retained receipt at the expected path." });
      let sourceCopy: string | null = null;
      if (execution.entrypointCopy && execution.entrypointCopy.path === `${paths.source}/${execution.entrypoint}`) {
        sourceCopy = execution.entrypointCopy.path;
        add(sourceCopy, `execution:${name}`, "executed_source_version", { sha256: execution.entrypointCopy.sha256 }, true);
      } else issues.push({ path: paths.record, reason: "No original executed-source copy is recorded; current code is not substituted for it." });
      if (typeof execution.entrypoint === "string") add(execution.entrypoint, `execution:${name}`, "current_entrypoint_not_necessarily_executed", { sha256: execution.entrypointSha256 });
      for (const output of execution.produced) {
        if (typeof output.keptAt === "string" && output.keptAt === `${paths.outputs}/${output.path}`)
          add(output.keptAt, `execution:${name}`, "executed_output_version", { sha256: output.sha256, bytes: output.bytes }, true);
        else issues.push({ path: typeof output.path === "string" ? output.path : paths.record, reason: "No original saved output version is recorded; the latest file is not labelled as that execution's output copy." });
      }
      executions.push({ execId: name, recordPath: paths.record, status: execution.status, entrypoint: typeof execution.entrypoint === "string" ? execution.entrypoint : null, sourceCopy });
    }
    const usable: { item: Planned; size: number }[] = [], physical = new Map<string, string>();
    for (const item of [...planned.values()].sort((a, b) => order(a.path, b.path))) {
      try {
        const kind = await store.pathKind(item.path);
        if (kind === "missing") bounded.absent.add(item.path);
        if (kind !== "file") throw new Error("File is missing or not a regular file; it was not reconstructed.");
        const info = await fs.lstat(path.join(store.root, item.path), { bigint: true });
        if (info.nlink > 1n) throw new BundleConflict(`Hard-linked task file refused before reading scientific bytes: ${item.path}`);
        const identity = `${info.dev}:${info.ino}`, alias = physical.get(identity);
        if (alias && alias !== item.path) throw new BundleConflict(`Physical file alias conflicts with ${alias}; hard-linked aliases are not exported.`);
        physical.set(identity, item.path); usable.push({ item, size: Number(info.size) });
      } catch (error) { if (error instanceof BundleConflict) throw error; omitted.push({ path: item.path, reason: message(error) }); }
    }
    const preliminary = archiveLimitProblems([...usable.map(({ item, size }) => ({ path: `task/${item.path}`, size })),
      { path: "manifest.json", size: 16384 + 2048 * (planned.size + omitted.length + issues.length) }, { path: "README.txt", size: Buffer.byteLength(README) }, { path: "verify_package.py", size: Buffer.byteLength(VERIFY) }], limits);
    if (preliminary.length) throw new Error(`Bundle limits exceeded before reading scientific files: ${preliminary.map(item => `${item.value}; ${item.acceptable}`).join(" ")}`);
    const entries: { path: string; bytes: Buffer }[] = [], files: ReproductionFile[] = [];
    for (const { item, size } of usable) {
      const bytes = await bounded.readBytes(item.path);
      if (bytes.length !== size) throw new Error(`Planned file changed size: ${item.path}`);
      const digest = hash(bytes), expected = item.expected.map(old => ({ ...old, matches: old.sha256 === null && old.bytes === null ? null : (old.sha256 === null || old.sha256 === digest) && (old.bytes === null || old.bytes === bytes.length) }));
      for (const old of expected) if (old.matches === false) issues.push({ path: item.path, reason: `Actual bytes differ from recorded expectation (${old.origin}); current and historical versions are not interchangeable.` });
      entries.push({ path: `task/${item.path}`, bytes });
      files.push({ path: `task/${item.path}`, bytes: bytes.length, sha256: digest, origins: [...item.origins].sort(order), versionRoles: [...item.roles].sort(order), recorded: expected });
    }
    await bounded.verifyUnchanged();
    if (JSON.stringify(await executionNames(store, limits.entries)) !== JSON.stringify(names)) throw new Error("Execution directory names changed during export; no consistent snapshot was produced.");
    const specificationPaths = files.filter(file => /(?:^|\/)(?:requirements[^/]*\.txt|(?:uv|poetry|pdm|Pipfile)\.lock|pyproject\.toml|Pipfile|environment[^/]*\.ya?ml|conda-lock[^/]*)$/i.test(file.path)).map(file => file.path);
    for (const [relative, content, role] of [["README.txt", README, "mechanical_reproduction_guidance"], ["verify_package.py", VERIFY, "mechanical_byte_verifier_only"]] as const) {
      const bytes = Buffer.from(content); entries.push({ path: relative, bytes });
      files.push({ path: relative, bytes: bytes.length, sha256: hash(bytes), origins: ["locally_generated_export_metadata"], versionRoles: [role], recorded: [] });
    }
    files.sort((a, b) => order(a.path, b.path));
    const includedPaths = new Set(files.map(file => file.path));
    const selectedRegistrations = registrations.flatMap(registration => {
      let relative: string; try { relative = scientificPath(registration.path); } catch { return []; }
      const includedAs = `task/${relative}`;
      return includedPaths.has(includedAs) ? [{ includedAs, registration }] : [];
    });
    const manifest: ReproductionManifest = {
      schemaVersion: 1, kind: "lightweight-reproduction-materials", taskId: input.taskId,
      notice: "Selected material and observed byte identities only; not a scientific rerun, validation, completed research contract or portability guarantee.",
      currentManuscript: manuscript, files, selectedRegistrations, omitted: omitted.sort((a, b) => order(a.path, b.path) || order(a.reason, b.reason)), issues: issues.sort((a, b) => order(a.path, b.path) || order(a.reason, b.reason)), executions,
      snapshot: { paths: [...bounded.observed].map(([relative, bytes]) => ({ path: relative, bytes: bytes.length, sha256: hash(bytes) })).sort((a, b) => order(a.path, b.path)), absentPaths: [...bounded.absent].sort(order), executionDirectoryNames: names, observedEndpointsStable: true, continuousSnapshotGuaranteed: false },
      environment: { taskLocalSpecificationPaths: specificationPaths, dependencyLockState: specificationPaths.length ? "task_local_specifications_present" : "unknown", explanation: "Only explicit registered task-local specifications are included. Their absence does not establish that the original runtime was unlocked; external interpreters, dependency trees and application/service settings are not copied or inferred." },
      excluded: ["calls and model answers", "Native and qualification trees", "service/model/credential configuration", "external interpreters and application dependencies", "unregistered files not explicitly named by delivery or execution records"],
    };
    entries.push({ path: "manifest.json", bytes: json(manifest) });
    const finalProblems = archiveLimitProblems(entries.map(entry => ({ path: entry.path, size: entry.bytes.length })), limits);
    if (finalProblems.length) throw new Error(`Complete metadata and files exceed bundle limits: ${finalProblems.map(item => item.value).join("; ")}`);
    entries.sort((a, b) => order(a.path, b.path)); const bytes = createArchive(entries);
    return { name: `${input.taskId}-reproduction.zip`, bytes, sha256: hash(bytes), files: entries.length, manifest };
  } catch (error) { return { problem: `Reproduction material export was not produced: ${message(error)}` }; }
}
