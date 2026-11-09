import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import {
  renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex, renderResearchArtifactJsonAsLatex,
  SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
} from "../services/sourceAuthorityLatexRenderer.js";
import type { V4Artifact, V4Session } from "./types.js";
import type { AuthorProfile } from "../types.js";
import { isManuscriptArticleContent, manuscriptAuthorSnapshot, V4_MANUSCRIPT_ARTICLE_VERSION } from "./manuscriptArticlePresentation.js";
import { collectManuscriptFigureAssets, manuscriptFigureManifestHash, manuscriptImageInfo, validateManuscriptFigureManifest,
  validManuscriptFigureFileName, type ManuscriptFigureAsset, type ManuscriptFigureBundle, type ManuscriptFigureManifestEntry } from "./manuscriptFigureAssets.js";
import { buildV4PresentationSourceArchive, V4PresentationSourceArchiveError } from "./presentationSourceArchive.js";
import { inspectManuscriptDelivery, validateManuscriptDeliveryInspection, finalManuscriptCompilePassLog,
  type ManuscriptDeliveryInspection } from "./manuscriptDeliveryInspection.js";
import { sourcePresentationContext } from "./sourcePresentationContext.js";
import { literaturePresentationContext, type LiteraturePresentationContext } from "./literaturePresentationContext.js";
import { ideaPresentationContext, type IdeaPresentationContext } from "./ideaPresentationContext.js";
import { DATA_PRESENTATION_STAGES, dataPresentationContext, type DataPresentationContext } from "./dataPresentationContext.js";
import { synthesisPresentationAuthorResponse, synthesisPresentationContext, synthesisReaderContextMatchesArtifact, type SynthesisPresentationContext } from "./synthesisPresentationContext.js";
import { readForkedCheckpointSources } from "./forkedCheckpoint.js";
import { renderV4ResearchArtifact, v4PresentationStage, V4_PRESENTATION_STAGE_IDS } from "./researchArtifactPresentation.js";
export { V4_PRESENTATION_STAGE_IDS } from "./researchArtifactPresentation.js";

export class V4PresentationInputError extends Error {}
export class V4PresentationNotFoundError extends Error {}
export class V4PresentationConflictError extends Error {}
export class V4PresentationIntegrityError extends Error {}

export const V4_PRESENTATION_RENDERER_VERSION = `v4-research-presentation-v5-${SOURCE_AUTHORITY_TEX_RENDERER_VERSION}`;
/** Reader projections advance independently of the unchanged manuscript layout. */
export const V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION = `${V4_PRESENTATION_RENDERER_VERSION}-research-reader-v1`;
export const V4_IDEA_PRESENTATION_RENDERER_VERSION = `${V4_PRESENTATION_RENDERER_VERSION}-idea-reader-v1`;
export const V4_DATA_PRESENTATION_RENDERER_VERSION = `${V4_PRESENTATION_RENDERER_VERSION}-data-reader-v2`;
export const V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION = `${V4_PRESENTATION_RENDERER_VERSION}-evidence-synthesis-adverse-reader-v1`;
// The shipped v1 projection covered four Data stages only. Preserve its exact
// receipts and bytes; expanded Derivation support is a new append-only recipe.
const HISTORICAL_DATA_PRESENTATION_RENDERER_VERSION = "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-data-reader-v1";
const HISTORICAL_DATA_PRESENTATION_STAGES = new Set(["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation"]);
const DATA_SNAPSHOT_RENDERER_VERSIONS = new Set([V4_DATA_PRESENTATION_RENDERER_VERSION, HISTORICAL_DATA_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-data-reader-v2"]);
const SYNTHESIS_SNAPSHOT_RENDERER_VERSIONS = new Set([V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-evidence-synthesis-adverse-reader-v1"]);
export const V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION = `v4-research-presentation-v5-local_deterministic_json_to_tex-v12-${V4_MANUSCRIPT_ARTICLE_VERSION}`;
const MANUSCRIPT_RENDERER_VERSIONS = new Set([
  V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-prd-revtex-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-article-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-article-v2",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-article-v3",
]);
const MANUSCRIPT_FIGURE_RENDERER_VERSIONS = new Set([
  V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-prd-revtex-v1",
]);
const MANUSCRIPT_INSPECTION_RENDERER_VERSIONS = new Set([
  V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11-manuscript-prd-revtex-v1",
]);
const READABLE_RENDERER_VERSIONS = new Set([
  V4_PRESENTATION_RENDERER_VERSION,
  V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION,
  V4_IDEA_PRESENTATION_RENDERER_VERSION,
  V4_DATA_PRESENTATION_RENDERER_VERSION,
  V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION,
  HISTORICAL_DATA_PRESENTATION_RENDERER_VERSION,
  ...MANUSCRIPT_RENDERER_VERSIONS,
  // Preserve exact shipped recipes when the current source renderer advances:
  // every historical claim is validated before a new presentation can append.
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v12",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v12-research-reader-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-research-reader-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-idea-reader-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-data-reader-v2",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-evidence-synthesis-adverse-reader-v1",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v10",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v11",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v9",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v8",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v7",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v6",
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v5",
  "v4-source-presentation-v4-local_deterministic_json_to_tex-v5",
  "v4-source-presentation-v4-local_deterministic_json_to_tex-v4",
  "v4-source-presentation-v3-local_deterministic_json_to_tex-v4",
  "v4-source-presentation-v2-local_deterministic_json_to_tex-v4",
  "v4-source-presentation-v1-local_deterministic_json_to_tex-v3",
]);
const LITERATURE_SNAPSHOT_RENDERER_VERSIONS = new Set([
  V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-research-reader-v1",
]);
const IDEA_SNAPSHOT_RENDERER_VERSIONS = new Set([
  V4_IDEA_PRESENTATION_RENDERER_VERSION,
  "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-idea-reader-v1",
]);
const IDEA_PRESENTATION_STAGES = new Set(["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]);
export const V4_PRESENTATION_NOTICE = "SIMULATION ONLY - Offline pipeline test, not a research paper or scientific acceptance.";
function presentationNotice(stageProtocolId: string | undefined): { notice: string; warning: string } {
  if (stageProtocolId === "manual-research-v1" || stageProtocolId === "user-provided-source-v1") {
    const profile = stageProtocolId === "manual-research-v1" ? "Research workflow" : "Source validation";
    return {
      notice: `VALIDATION ONLY - ${profile} with recorded author content; not a research paper or scientific acceptance.`,
      warning: `VALIDATION ONLY: ${profile} presents accepted author content from supplied material and recorded evidence. Acceptance does not establish scientific correctness or journal readiness.`,
    };
  }
  if (stageProtocolId === undefined || stageProtocolId === "source-literature-offline-v1") {
    return {
      notice: V4_PRESENTATION_NOTICE,
      warning: "SIMULATION ONLY: this is a presentation of accepted mock science, not a journal-readiness assessment.",
    };
  }
  return {
    notice: "VALIDATION ONLY - Accepted Source presentation, not a research paper or scientific acceptance.",
    warning: "VALIDATION ONLY: accepted Source content is a presentation input, not a scientific-correctness or journal-readiness assessment.",
  };
}
const SCHEMA = "autophysicist-v4-presentation-v1";
const DEADLINE_MS = 120_000;
const MAX_ATTEMPTS = 3;
const HASH = /^[a-f0-9]{64}$/;
const ATTEMPT = /^attempt-[a-f0-9-]{36}$/;
const liveCompiles = new Set<string>();
const FILES = { json: "accepted.json", tex: "report.tex", text: "report.txt", pdf: "report.pdf", log: "compile.log" } as const;
export type V4PresentationFileKind = keyof typeof FILES;
export interface V4PresentationFileLocation {
  sessionId: string; stageId: string; artifactId: string; authoritySha256: string;
  rendererVersion: string; attemptId: string; kind: V4PresentationFileKind;
  absolutePath: string; sha256: string; byteLength: number;
}
type Descriptor = { name: string; sha256: string; byteLength: number };
type FileMap = Partial<Record<V4PresentationFileKind, Descriptor>>;
export interface V4PresentationReceipt {
  schemaVersion: typeof SCHEMA;
  sessionId: string;
  stageId: string;
  artifactId: string;
  authoritySha256: string;
  rendererVersion: string;
  attemptId: string;
  attemptNumber: number;
  requestIdSha256: string;
  payloadSha256: string;
  /** Manuscript display metadata is bound separately from scientific authority. */
  presentationRecipeSha256?: string;
  authorSnapshotSha256?: string;
  authorSnapshot?: AuthorProfile[];
  figureManifestSha256?: string;
  figureManifest?: ManuscriptFigureManifestEntry[];
  /** Mechanical observations, not scientific review. Frozen with the inputs. */
  deliveryInspection?: ManuscriptDeliveryInspection;
  deliveryInspectionSha256?: string;
  /** Exact bibliographic display snapshot, independent of accepted science. */
  literatureSnapshot?: LiteraturePresentationContext;
  literatureSnapshotSha256?: string;
  /** Frozen native Idea identity and bibliography display context, never scientific authority. */
  ideaSnapshot?: IdeaPresentationContext;
  ideaSnapshotSha256?: string;
  /** Exact Data author response and original input identity directory. */
  dataSnapshot?: DataPresentationContext;
  dataSnapshotSha256?: string;
  /** Exact recorded nonpass Evidence Synthesis, author response and downgrade. */
  synthesisSnapshot?: SynthesisPresentationContext;
  synthesisSnapshotSha256?: string;
  status: "pending" | "succeeded" | "failed";
  startedAt: number;
  completedAt?: number;
  deadlineAt: number;
  ownerId: string;
  ownerPid: number;
  warnings: string[];
  error?: string | null;
  files: FileMap;
  simulation: true;
  scientificAuthorityChanged: false;
}
export type V4PresentationView = V4PresentationReceipt & { isCurrentRecipe: boolean };
type Claim = { schemaVersion: typeof SCHEMA; sequence: number; sha256: string; receipt: V4PresentationReceipt };
export type V4PresentationCompiler = (input: {
  workingDirectory: string; texPath: string; signal: AbortSignal; assets?: readonly ManuscriptFigureAsset[];
}) => Promise<{ pdf?: Buffer; log: string; timedOut?: boolean }>;

function hash(value: string | Buffer): string { return createHash("sha256").update(value).digest("hex"); }
// Must match V4Controller's accepted-content hash; file-byte hashes remain separate.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function manuscriptRecipeHash(authoritySha256: string, rendererVersion: string, authorSnapshotSha256: string, figureManifestSha256?: string): string {
  return hash(canonical({ authoritySha256, rendererVersion, authorSnapshotSha256, ...(figureManifestSha256 === undefined ? {} : { figureManifestSha256 }) }));
}
function validateFigureAssets(assets: readonly ManuscriptFigureAsset[]): void {
  const names = new Set<string>(); let total = 0;
  for (const asset of assets) {
    if (!validManuscriptFigureFileName(asset.fileName) || names.has(asset.fileName) || !Buffer.isBuffer(asset.bytes)
      || asset.byteLength !== asset.bytes.length || hash(asset.bytes) !== asset.sha256 || !asset.fileName.includes(asset.sha256))
      throw new V4PresentationIntegrityError("Invalid immutable manuscript compiler asset.");
    const info = manuscriptImageInfo(asset.bytes);
    if (!asset.fileName.endsWith(`.${info.extension}`) || (total += asset.byteLength) > 64 * 1024 * 1024)
      throw new V4PresentationIntegrityError("Manuscript compiler assets exceed their fixed media/size envelope.");
    names.add(asset.fileName);
  }
}
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }
async function temporaryDirectory(prefix: string): Promise<string> {
  // libuv's Windows mkdtemp path handling does not add the long-path prefix in
  // every Node build. Keep durable identities full length; never shorten a SHA.
  const directory = await fs.mkdtemp(process.platform === "win32" ? path.toNamespacedPath(prefix) : prefix);
  if (process.platform !== "win32") return directory;
  if (directory.startsWith("\\\\?\\UNC\\")) return `\\\\${directory.slice(8)}`;
  return directory.startsWith("\\\\?\\") ? directory.slice(4) : directory;
}
function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  return normalize(left) === normalize(right);
}
function identities(sessionId: string, stageId: string): void {
  if (!/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,155}$/.test(sessionId)) throw new V4PresentationInputError("Invalid v4 presentation session id.");
  if (!V4_PRESENTATION_STAGE_IDS.includes(stageId)) throw new V4PresentationInputError("Only registered accepted forward-workflow stages have artifact presentations.");
}
async function directoryChain(directory: string, create = false): Promise<boolean> {
  const resolved = path.resolve(directory);
  const root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) {
      if (!missing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure; }
      info = await fs.lstat(current);
    }
    if (info.isSymbolicLink() || !info.isDirectory() || !samePath(await fs.realpath(current), current)) throw new V4PresentationIntegrityError("Unsafe presentation directory or link.");
  }
  return true;
}
async function plainFile(filename: string, expectedByteLength?: number): Promise<Buffer> {
  if (expectedByteLength !== undefined && (!Number.isSafeInteger(expectedByteLength) || expectedByteLength < 0))
    throw new V4PresentationIntegrityError("Invalid expected presentation file size.");
  await directoryChain(path.dirname(filename));
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || !samePath(await fs.realpath(filename), filename)) throw new V4PresentationIntegrityError("Unsafe presentation file or link.");
  if (expectedByteLength !== undefined && before.size !== expectedByteLength)
    throw new V4PresentationIntegrityError("Presentation file size differs from its immutable manifest.");
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev) throw new V4PresentationIntegrityError("Presentation file changed while opening.");
    if (expectedByteLength === undefined) return await handle.readFile();
    if (opened.size !== expectedByteLength) throw new V4PresentationIntegrityError("Presentation file size changed while opening.");
    // Archive inputs are bounded before allocation. A racing file growth cannot
    // turn a small declared asset into an unbounded read; exact hashes follow.
    const bytes = Buffer.alloc(expectedByteLength);
    let offset = 0;
    while (offset < bytes.length) {
      const next = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!next.bytesRead) throw new V4PresentationIntegrityError("Presentation file ended before its recorded size.");
      offset += next.bytesRead;
    }
    if ((await handle.stat()).size !== expectedByteLength) throw new V4PresentationIntegrityError("Presentation file size changed while reading.");
    return bytes;
  } finally { await handle.close(); }
}
async function exclusiveFile(filename: string, bytes: Buffer): Promise<void> {
  await directoryChain(path.dirname(filename), true);
  const temporary = path.join(path.dirname(filename), `.pending-${randomUUID()}`);
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await directoryChain(path.dirname(filename));
    await fs.link(temporary, filename); // Atomic exclusive publication; never overwrite.
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}
function descriptor(kind: V4PresentationFileKind, bytes: Buffer): Descriptor { return { name: FILES[kind], sha256: hash(bytes), byteLength: bytes.length }; }
function isLive(receipt: V4PresentationReceipt, at: number): boolean {
  if (at >= receipt.deadlineAt) return false;
  if (receipt.ownerPid === process.pid) return liveCompiles.has(`${receipt.ownerId}:${receipt.attemptId}`);
  try { process.kill(receipt.ownerPid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}
function parseRecord<T>(bytes: Buffer): T {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T; }
  catch { throw new V4PresentationIntegrityError("Unreadable presentation record."); }
}

/** Fixed engine, fixed filenames, no shell, no provider, no legacy repair ladder. */
export const compileV4SourcePresentation: V4PresentationCompiler = async ({ texPath, signal, assets = [] }) => {
  validateFigureAssets(assets);
  // TeX tools have their own Windows path limits. Compile exact saved bytes in
  // a short, uniquely owned scratch cwd, then return bytes/logs to the manifest.
  await directoryChain(os.tmpdir());
  const workingDirectory = await temporaryDirectory(path.join(os.tmpdir(), "v4tex-"));
  try {
  await exclusiveFile(path.join(workingDirectory, "report.tex"), await plainFile(texPath));
  for (const asset of assets) await exclusiveFile(path.join(workingDirectory, asset.fileName), asset.bytes);
  let log = "";
  for (let pass = 1; pass <= 2; pass++) {
    if (signal.aborted) return { log: `${log}\nCompilation interrupted.`, timedOut: true };
    const result = await new Promise<{ code: number | null; output: string }>(resolve => {
      const child = spawn("xelatex", ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "report.tex"],
        { cwd: workingDirectory, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let settled = false;
      const append = (bytes: Buffer) => { if (output.length < 2_000_000) output += bytes.toString("utf8").slice(0, 2_000_000 - output.length); };
      const abort = () => { child.kill(); };
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true; signal.removeEventListener("abort", abort); resolve({ code, output });
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      child.stdout.on("data", append); child.stderr.on("data", append);
      child.once("error", error => { append(Buffer.from(error.message)); finish(null); });
      child.once("close", finish);
    });
    log += `\n--- XeLaTeX pass ${pass} (no shell escape) ---\n${result.output}`;
    try { log += `\n${(await plainFile(path.join(workingDirectory, "report.log"))).toString("utf8")}`; } catch (error) { if (!missing(error)) throw error; }
    if (result.code !== 0 || signal.aborted) return { log, timedOut: signal.aborted };
  }
  try { return { pdf: await plainFile(path.join(workingDirectory, "report.pdf")), log }; }
  catch (error) { return { log: `${log}\nPDF unavailable: ${error instanceof Error ? error.message : String(error)}` }; }
  } finally {
    if (samePath(path.dirname(workingDirectory), os.tmpdir()) && path.basename(workingDirectory).startsWith("v4tex-")) {
      await directoryChain(workingDirectory);
      await fs.rm(workingDirectory, { recursive: true, force: true });
    }
  }
};

/** Presentation is an independent append-only projection. This port cannot commit science or dispatch a model. */
export class V4PresentationService {
  readonly rootPath: string;
  private readonly readSession: (id: string) => Promise<V4Session | null>;
  private readonly readAuthors: (id: string) => Promise<AuthorProfile[]>;
  private readonly compiler: V4PresentationCompiler;
  private readonly now: () => number;
  private readonly ownerId = randomUUID();
  private readonly owned = new Map<string, AbortController>();
  private disposed = false;

  constructor(options: { rootPath: string; readSession: (id: string) => Promise<V4Session | null>; readAuthors?: (id: string) => Promise<AuthorProfile[]>; compiler?: V4PresentationCompiler; now?: () => number }) {
    if (!options.rootPath?.trim()) throw new V4PresentationInputError("An explicit presentation root is required.");
    this.rootPath = path.resolve(options.rootPath); this.readSession = options.readSession; this.compiler = options.compiler ?? compileV4SourcePresentation; this.now = options.now ?? Date.now;
    this.readAuthors = options.readAuthors ?? (async () => []);
  }

  private async authority(sessionId: string, stageId: string): Promise<{ artifact: V4Artifact; stageProtocolId: string | undefined; session: V4Session }> {
    identities(sessionId, stageId);
    const session = await this.readSession(sessionId);
    if (!session) throw new V4PresentationNotFoundError("V4 session not found.");
    if (session.id !== sessionId || session.mode !== "simulation" || session.engine !== "v4-forward" || session.schemaVersion !== "autophysicist-v4-session-v1") throw new V4PresentationIntegrityError("Mismatched scientific session authority.");
    const stage = session.stages[stageId];
    const { artifactKind } = v4PresentationStage(stageId);
    const matches = session.artifacts.filter(item => item.stageId === stageId && item.kind === artifactKind);
    if (!["accepted", "failed"].includes(stage?.status) || !matches.length) throw new V4PresentationNotFoundError("The stage has no accepted scientific artifact.");
    if (matches.length !== 1 || matches[0].id !== `${stageId}:${artifactKind}` || !stage.acceptedArtifactIds.includes(matches[0].id)) throw new V4PresentationIntegrityError("Ambiguous or unbound accepted stage artifact.");
    const artifact = JSON.parse(JSON.stringify(matches[0])) as V4Artifact;
    if (!HASH.test(artifact.sha256) || hash(canonical(artifact.content)) !== artifact.sha256) throw new V4PresentationIntegrityError("Accepted scientific content hash mismatch.");
    if (stage.status === "failed") {
      let adverse: DataPresentationContext | undefined;
      let synthesis: SynthesisPresentationContext | undefined;
      try { adverse = dataPresentationContext(session, artifact); synthesis = synthesisPresentationContext(session, artifact); }
      catch (error) { throw new V4PresentationIntegrityError(error instanceof Error ? error.message : "Adverse presentation binding failed."); }
      if (!adverse?.adverseDecision && !synthesis) throw new V4PresentationNotFoundError("The failed stage has no exact accepted adverse Data, Derivation or Evidence Synthesis artifact.");
    }
    return { artifact, stageProtocolId: session.stageProtocolId, session };
  }

  private attemptDirectory(receipt: V4PresentationReceipt): string {
    identities(receipt.sessionId, receipt.stageId);
    if (!HASH.test(receipt.authoritySha256) || !ATTEMPT.test(receipt.attemptId) || !READABLE_RENDERER_VERSIONS.has(receipt.rendererVersion)) throw new V4PresentationIntegrityError("Invalid or unsupported presentation identity.");
    return path.join(this.rootPath, receipt.sessionId, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  }

  private validateReceipt(receipt: V4PresentationReceipt): void {
    this.attemptDirectory(receipt);
    if (receipt.schemaVersion !== SCHEMA || !HASH.test(receipt.requestIdSha256) || !HASH.test(receipt.payloadSha256)
      || !Number.isSafeInteger(receipt.attemptNumber) || receipt.attemptNumber < 1 || receipt.attemptNumber > MAX_ATTEMPTS
      || !Number.isSafeInteger(receipt.startedAt) || receipt.deadlineAt !== receipt.startedAt + DEADLINE_MS
      || !Number.isSafeInteger(receipt.ownerPid) || receipt.ownerPid <= 0 || !/^[a-f0-9-]{36}$/.test(receipt.ownerId)
      || !["pending", "succeeded", "failed"].includes(receipt.status) || !Array.isArray(receipt.warnings)
      || receipt.simulation !== true || receipt.scientificAuthorityChanged !== false || !receipt.files) throw new V4PresentationIntegrityError("Invalid presentation receipt.");
    if (MANUSCRIPT_RENDERER_VERSIONS.has(receipt.rendererVersion)) {
      let authors: AuthorProfile[];
      try { authors = manuscriptAuthorSnapshot(receipt.authorSnapshot); }
      catch { throw new V4PresentationIntegrityError("Invalid manuscript author snapshot."); }
      if (MANUSCRIPT_FIGURE_RENDERER_VERSIONS.has(receipt.rendererVersion)) {
        try { validateManuscriptFigureManifest(receipt.figureManifest); }
        catch { throw new V4PresentationIntegrityError("Invalid manuscript figure manifest."); }
        if (receipt.figureManifestSha256 !== manuscriptFigureManifestHash(receipt.figureManifest))
          throw new V4PresentationIntegrityError("Manuscript figure manifest binding mismatch.");
      } else if (receipt.figureManifest !== undefined || receipt.figureManifestSha256 !== undefined)
        throw new V4PresentationIntegrityError("Historical manuscript recipe cannot acquire new figure metadata.");
      if (receipt.stageId !== "manuscript_draft" || receipt.authorSnapshotSha256 !== hash(canonical(authors))
        || receipt.presentationRecipeSha256 !== manuscriptRecipeHash(receipt.authoritySha256, receipt.rendererVersion, receipt.authorSnapshotSha256, receipt.figureManifestSha256))
        throw new V4PresentationIntegrityError("Manuscript presentation recipe binding mismatch.");
    } else if (receipt.presentationRecipeSha256 !== undefined || receipt.authorSnapshotSha256 !== undefined || receipt.authorSnapshot !== undefined
      || receipt.figureManifest !== undefined || receipt.figureManifestSha256 !== undefined) {
      throw new V4PresentationIntegrityError("Historical presentation cannot acquire manuscript recipe metadata.");
    }
    // The shipped v11 PRD recipe acquired inspections before the renderer bump.
    // Preserve both historical forms; a present inspection remains fully bound,
    // while every newly generated current recipe still requires one.
    const hasInspection = receipt.deliveryInspection !== undefined || receipt.deliveryInspectionSha256 !== undefined;
    if (MANUSCRIPT_INSPECTION_RENDERER_VERSIONS.has(receipt.rendererVersion)
      && (receipt.rendererVersion === V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION || hasInspection)) {
      try { validateManuscriptDeliveryInspection(receipt.deliveryInspection); }
      catch { throw new V4PresentationIntegrityError("Invalid manuscript delivery inspection."); }
      if (receipt.deliveryInspectionSha256 !== hash(canonical(receipt.deliveryInspection)))
        throw new V4PresentationIntegrityError("Manuscript delivery inspection binding mismatch.");
    } else if (hasInspection)
      throw new V4PresentationIntegrityError("Historical presentation cannot acquire a new delivery inspection.");
    if (receipt.literatureSnapshot !== undefined || receipt.literatureSnapshotSha256 !== undefined) {
      if (receipt.stageId !== "literature_survey" || !LITERATURE_SNAPSHOT_RENDERER_VERSIONS.has(receipt.rendererVersion)
        || !receipt.literatureSnapshot || receipt.literatureSnapshotSha256 !== hash(canonical(receipt.literatureSnapshot)))
        throw new V4PresentationIntegrityError("Literature presentation metadata snapshot binding mismatch.");
    }
    const ideaRenderer = IDEA_SNAPSHOT_RENDERER_VERSIONS.has(receipt.rendererVersion);
    if (ideaRenderer || receipt.ideaSnapshot !== undefined || receipt.ideaSnapshotSha256 !== undefined) {
      const snapshot = receipt.ideaSnapshot;
      if (!ideaRenderer || !IDEA_PRESENTATION_STAGES.has(receipt.stageId) || !snapshot
        || !HASH.test(snapshot.bindingSha256) || !Array.isArray(snapshot.artifactAliases) || !Array.isArray(snapshot.candidates)
        || !Array.isArray(snapshot.sourceEntries) || !Array.isArray(snapshot.references) || typeof snapshot.warning !== "string"
        || receipt.ideaSnapshotSha256 !== hash(canonical(snapshot)))
        throw new V4PresentationIntegrityError("Idea presentation metadata snapshot binding mismatch.");
    }
    const dataRenderer = DATA_SNAPSHOT_RENDERER_VERSIONS.has(receipt.rendererVersion);
    if (dataRenderer || receipt.dataSnapshot !== undefined || receipt.dataSnapshotSha256 !== undefined) {
      const snapshot = receipt.dataSnapshot;
      if (!dataRenderer || !DATA_PRESENTATION_STAGES.includes(receipt.stageId as typeof DATA_PRESENTATION_STAGES[number]) || !snapshot
        || (receipt.rendererVersion === HISTORICAL_DATA_PRESENTATION_RENDERER_VERSION && !HISTORICAL_DATA_PRESENTATION_STAGES.has(receipt.stageId))
        || snapshot.schemaVersion !== "v4-data-reader-context-v1" || snapshot.stageId !== receipt.stageId || snapshot.artifactId !== receipt.artifactId
        || snapshot.authoritySha256 !== receipt.authoritySha256 || !HASH.test(snapshot.bindingSha256) || !HASH.test(snapshot.directorySha256)
        || typeof snapshot.rawResponse !== "string" || hash(snapshot.rawResponse) !== snapshot.rawResponseSha256
        || !Array.isArray(snapshot.artifactAliases) || !Array.isArray(snapshot.identityAliases) || typeof snapshot.warning !== "string"
        || receipt.dataSnapshotSha256 !== hash(canonical(snapshot)))
        throw new V4PresentationIntegrityError("Data presentation metadata snapshot binding mismatch.");
    }
    const synthesisRenderer = SYNTHESIS_SNAPSHOT_RENDERER_VERSIONS.has(receipt.rendererVersion);
    if (synthesisRenderer || receipt.synthesisSnapshot !== undefined || receipt.synthesisSnapshotSha256 !== undefined) {
      const snapshot = receipt.synthesisSnapshot;
      const response = snapshot && typeof snapshot.rawResponse === "string" ? synthesisPresentationAuthorResponse(snapshot) : undefined;
      const authored = response && Array.isArray(response.artifacts) ? response.artifacts[0]?.content : undefined;
      if (!synthesisRenderer || receipt.stageId !== "evidence_synthesis" || !snapshot || snapshot.sessionId !== receipt.sessionId
        || snapshot.artifactId !== receipt.artifactId || snapshot.authoritySha256 !== receipt.authoritySha256
        || !synthesisReaderContextMatchesArtifact(authored, snapshot) || receipt.synthesisSnapshotSha256 !== hash(canonical(snapshot)))
        throw new V4PresentationIntegrityError("Synthesis presentation metadata snapshot binding mismatch.");
    }
    for (const [kind, file] of Object.entries(receipt.files)) {
      if (!(kind in FILES) || !file || file.name !== FILES[kind as V4PresentationFileKind] || !HASH.test(file.sha256)
        || !Number.isSafeInteger(file.byteLength) || file.byteLength < 0) throw new V4PresentationIntegrityError("Unsafe presentation manifest file descriptor.");
    }
    if (!["json", "tex", "text"].every(kind => receipt.files[kind as V4PresentationFileKind])) throw new V4PresentationIntegrityError("Incomplete immutable presentation input files.");
    if (receipt.status === "succeeded" && (!receipt.files.pdf || !receipt.files.log)) throw new V4PresentationIntegrityError("Successful presentation is missing bound output.");
  }

  private async claims(sessionId: string): Promise<Claim[]> {
    const directory = path.join(this.rootPath, sessionId, "claims");
    if (!await directoryChain(directory)) return [];
    const names = (await fs.readdir(directory)).filter(name => !name.startsWith(".pending-"));
    if (names.some(name => !/^claim-[1-9][0-9]*\.json$/.test(name))) throw new V4PresentationIntegrityError("Unexpected presentation claim entry.");
    names.sort((left, right) => Number(left.slice(6, -5)) - Number(right.slice(6, -5)));
    const claims: Claim[] = [];
    for (const [index, name] of names.entries()) {
      const claim = parseRecord<Claim>(await plainFile(path.join(directory, name)));
      if (!claim || claim.schemaVersion !== SCHEMA || claim.sequence !== index + 1 || name !== `claim-${index + 1}.json`
        || claim.sha256 !== hash(JSON.stringify(claim.receipt)) || claim.receipt.sessionId !== sessionId) throw new V4PresentationIntegrityError("Broken immutable presentation claim journal.");
      this.validateReceipt(claim.receipt);
      if (claim.receipt.status !== "pending" || claims.some(previous => previous.receipt.requestIdSha256 === claim.receipt.requestIdSha256)) throw new V4PresentationIntegrityError("Repeated request or invalid claim state.");
      const count = claims.filter(previous => previous.receipt.stageId === claim.receipt.stageId && previous.receipt.authoritySha256 === claim.receipt.authoritySha256
        && (claim.receipt.presentationRecipeSha256 === undefined || previous.receipt.presentationRecipeSha256 === claim.receipt.presentationRecipeSha256)).length + 1;
      if (count !== claim.receipt.attemptNumber) throw new V4PresentationIntegrityError("Presentation attempt budget chain mismatch.");
      claims.push(claim);
    }
    return claims;
  }

  private async receipt(claim: Claim): Promise<V4PresentationReceipt> {
    const initial = claim.receipt;
    const filename = path.join(this.attemptDirectory(initial), "manifest.json");
    let final: V4PresentationReceipt;
    try { final = parseRecord<V4PresentationReceipt>(await plainFile(filename)); }
    catch (error) { if (missing(error)) return structuredClone(initial); throw error; }
    this.validateReceipt(final);
    for (const key of ["sessionId", "stageId", "artifactId", "authoritySha256", "rendererVersion", "attemptId", "attemptNumber", "requestIdSha256", "payloadSha256", "presentationRecipeSha256", "authorSnapshotSha256", "figureManifestSha256", "deliveryInspectionSha256", "literatureSnapshotSha256", "ideaSnapshotSha256", "dataSnapshotSha256", "synthesisSnapshotSha256", "startedAt", "deadlineAt", "ownerId", "ownerPid"] as const)
      if (final[key] !== initial[key]) throw new V4PresentationIntegrityError("Presentation final manifest identity mismatch.");
    if (canonical(final.authorSnapshot) !== canonical(initial.authorSnapshot)) throw new V4PresentationIntegrityError("Presentation changed its immutable author snapshot.");
    if (canonical(final.figureManifest) !== canonical(initial.figureManifest)) throw new V4PresentationIntegrityError("Presentation changed its immutable figure manifest.");
    if (canonical(final.deliveryInspection) !== canonical(initial.deliveryInspection)) throw new V4PresentationIntegrityError("Presentation changed its immutable delivery inspection.");
    if (canonical(final.literatureSnapshot) !== canonical(initial.literatureSnapshot)) throw new V4PresentationIntegrityError("Presentation changed its immutable literature snapshot.");
    if (canonical(final.ideaSnapshot) !== canonical(initial.ideaSnapshot)) throw new V4PresentationIntegrityError("Presentation changed its immutable Idea snapshot.");
    if (canonical(final.dataSnapshot) !== canonical(initial.dataSnapshot)) throw new V4PresentationIntegrityError("Presentation changed its immutable Data snapshot.");
    if (canonical(final.synthesisSnapshot) !== canonical(initial.synthesisSnapshot)) throw new V4PresentationIntegrityError("Presentation changed its immutable Synthesis snapshot.");
    for (const key of ["json", "tex", "text"] as const) if (JSON.stringify(final.files[key]) !== JSON.stringify(initial.files[key])) throw new V4PresentationIntegrityError("Presentation changed an immutable input binding.");
    if (final.status === "pending") throw new V4PresentationIntegrityError("Published final manifest must be terminal.");
    return final;
  }

  async read(sessionId: string, stageId: string): Promise<V4PresentationReceipt[]> {
    const { artifact, session } = await this.authority(sessionId, stageId);
    const receipts = await Promise.all((await this.claims(sessionId)).filter(claim => claim.receipt.stageId === stageId && claim.receipt.authoritySha256 === artifact.sha256).map(claim => this.receipt(claim)));
    const synthesis = synthesisPresentationContext(session, artifact);
    for (const receipt of receipts) if (receipt.synthesisSnapshot
      && (!synthesis || canonical(receipt.synthesisSnapshot) !== canonical(synthesis)))
      throw new V4PresentationIntegrityError("Synthesis presentation frozen snapshot differs from its current recorded attempt binding.");
    return receipts;
  }

  private async recipe(sessionId: string, stageId: string, artifact: V4Artifact, bundle?: ManuscriptFigureBundle, session?: V4Session): Promise<{
    rendererVersion: string; presentationRecipeSha256?: string; authorSnapshotSha256?: string; authorSnapshot?: AuthorProfile[];
    figureManifest?: ManuscriptFigureManifestEntry[]; figureManifestSha256?: string;
    literatureSnapshot?: LiteraturePresentationContext; literatureSnapshotSha256?: string;
    ideaSnapshot?: IdeaPresentationContext; ideaSnapshotSha256?: string;
    dataSnapshot?: DataPresentationContext; dataSnapshotSha256?: string;
    synthesisSnapshot?: SynthesisPresentationContext; synthesisSnapshotSha256?: string;
  }> {
    if (stageId !== "manuscript_draft" || !isManuscriptArticleContent(artifact.content)) {
      const literatureSnapshot = stageId === "literature_survey" && session ? literaturePresentationContext(session, artifact) : undefined;
      let ideaSnapshot: IdeaPresentationContext | undefined;
      try { ideaSnapshot = IDEA_PRESENTATION_STAGES.has(stageId) && session ? ideaPresentationContext(session, artifact) : undefined; }
      catch (error) { throw new V4PresentationIntegrityError(error instanceof Error ? error.message : "Idea presentation identity check failed."); }
      let dataSnapshot: DataPresentationContext | undefined;
      try {
        if (DATA_PRESENTATION_STAGES.includes(stageId as typeof DATA_PRESENTATION_STAGES[number]) && session) {
          const inherited = session.forkedFrom?.inheritedArtifacts.some(item => item.id === artifact.id);
          const source = inherited ? await readForkedCheckpointSources(session, this.readSession) : undefined;
          dataSnapshot = dataPresentationContext(session, artifact, source);
        }
      }
      catch (error) { throw new V4PresentationIntegrityError(`Data presentation identity check failed: ${error instanceof Error ? error.message : "unknown binding error"}`); }
      let synthesisSnapshot: SynthesisPresentationContext | undefined;
      try { synthesisSnapshot = session ? synthesisPresentationContext(session, artifact) : undefined; }
      catch (error) { throw new V4PresentationIntegrityError(`Synthesis presentation identity check failed: ${error instanceof Error ? error.message : "unknown binding error"}`); }
      return { rendererVersion: ["source_resolution_digest", "source_formula_ledger"].includes(stageId)
        ? V4_PRESENTATION_RENDERER_VERSION : synthesisSnapshot ? V4_SYNTHESIS_ADVERSE_PRESENTATION_RENDERER_VERSION : dataSnapshot ? V4_DATA_PRESENTATION_RENDERER_VERSION : ideaSnapshot ? V4_IDEA_PRESENTATION_RENDERER_VERSION : V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION,
        ...(literatureSnapshot ? { literatureSnapshot, literatureSnapshotSha256: hash(canonical(literatureSnapshot)) } : {}),
        ...(ideaSnapshot ? { ideaSnapshot, ideaSnapshotSha256: hash(canonical(ideaSnapshot)) } : {}),
        ...(dataSnapshot ? { dataSnapshot, dataSnapshotSha256: hash(canonical(dataSnapshot)) } : {}),
        ...(synthesisSnapshot ? { synthesisSnapshot, synthesisSnapshotSha256: hash(canonical(synthesisSnapshot)) } : {}) };
    }
    const authorSnapshot = manuscriptAuthorSnapshot(await this.readAuthors(sessionId));
    const authorSnapshotSha256 = hash(canonical(authorSnapshot));
    const rendererVersion = V4_MANUSCRIPT_PRESENTATION_RENDERER_VERSION;
    if (!bundle) throw new V4PresentationIntegrityError("Manuscript recipe requires its complete figure projection.");
    return { rendererVersion, authorSnapshotSha256, authorSnapshot, figureManifest: bundle.manifest, figureManifestSha256: bundle.manifestSha256,
      presentationRecipeSha256: manuscriptRecipeHash(artifact.sha256, rendererVersion, authorSnapshotSha256, bundle.manifestSha256) };
  }

  /** Volatile UI comparison only. Old files and journal receipts are never edited. */
  async readViews(sessionId: string, stageId: string): Promise<V4PresentationView[]> {
    const { artifact, session } = await this.authority(sessionId, stageId);
    const figures = stageId === "manuscript_draft" && isManuscriptArticleContent(artifact.content) ? collectManuscriptFigureAssets(session, artifact) : undefined;
    const recipe = await this.recipe(sessionId, stageId, artifact, figures, session);
    return (await this.read(sessionId, stageId)).map(receipt => ({ ...receipt,
      isCurrentRecipe: receipt.rendererVersion === recipe.rendererVersion && receipt.presentationRecipeSha256 === recipe.presentationRecipeSha256
        && receipt.literatureSnapshotSha256 === recipe.literatureSnapshotSha256 && receipt.ideaSnapshotSha256 === recipe.ideaSnapshotSha256
        && receipt.dataSnapshotSha256 === recipe.dataSnapshotSha256 && receipt.synthesisSnapshotSha256 === recipe.synthesisSnapshotSha256 }));
  }

  private async verifiedFile(sessionId: string, stageId: string, attemptId: string, kind: V4PresentationFileKind): Promise<{ bytes: Buffer; location: V4PresentationFileLocation }> {
    if (!ATTEMPT.test(attemptId) || !Object.hasOwn(FILES, kind)) throw new V4PresentationInputError("Invalid presentation file identity.");
    const receipt = (await this.read(sessionId, stageId)).find(item => item.attemptId === attemptId);
    const file = receipt?.files[kind];
    if (!receipt || !file) throw new V4PresentationNotFoundError("Presentation file is not published in this manifest.");
    const absolutePath = path.join(this.attemptDirectory(receipt), file.name);
    const bytes = await plainFile(absolutePath);
    if (hash(bytes) !== file.sha256 || bytes.length !== file.byteLength) throw new V4PresentationIntegrityError("Presentation file bytes differ from the immutable manifest.");
    return { bytes, location: { sessionId, stageId, artifactId: receipt.artifactId, authoritySha256: receipt.authoritySha256,
      rendererVersion: receipt.rendererVersion, attemptId, kind, absolutePath, sha256: file.sha256, byteLength: file.byteLength } };
  }

  /** Original local-app Copy Path projection: fixed identities only, with the same checks as Open. Never creates a file. */
  async readFileLocation(sessionId: string, stageId: string, attemptId: string, kind: V4PresentationFileKind): Promise<V4PresentationFileLocation> {
    return (await this.verifiedFile(sessionId, stageId, attemptId, kind)).location;
  }

  async readFile(sessionId: string, stageId: string, attemptId: string, kind: V4PresentationFileKind): Promise<{ bytes: Buffer; contentType: string }> {
    const { bytes } = await this.verifiedFile(sessionId, stageId, attemptId, kind);
    return { bytes, contentType: kind === "pdf" ? "application/pdf" : kind === "json" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8" };
  }

  /** Exact saved inputs only. Export never regenerates a presentation, reads
   * current author metadata, dispatches a provider or repairs a missing file. */
  async readSourcePackage(sessionId: string, stageId: string, attemptId: string) {
    if (!ATTEMPT.test(attemptId)) throw new V4PresentationInputError("Invalid presentation attempt identity.");
    if (stageId !== "manuscript_draft") throw new V4PresentationInputError("Source packages belong to manuscript presentations only.");
    const receipt = (await this.read(sessionId, stageId)).find(item => item.attemptId === attemptId);
    if (!receipt) throw new V4PresentationNotFoundError("This exact manuscript presentation does not exist.");
    const directory = this.attemptDirectory(receipt);
    try {
      return await buildV4PresentationSourceArchive({ receipt, readFile: async (name, expectedByteLength) => {
        if (!Object.values(FILES).includes(name as typeof FILES[keyof typeof FILES]) && !validManuscriptFigureFileName(name))
          throw new V4PresentationIntegrityError("Unsafe source-package member identity.");
        return await plainFile(path.join(directory, name), expectedByteLength);
      } });
    } catch (error) {
      if (missing(error) || error instanceof V4PresentationSourceArchiveError)
        throw new V4PresentationIntegrityError(`The exact saved source package is incomplete or invalid: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  async render(sessionId: string, stageId: string, options: { requestId: string; retry?: boolean }): Promise<V4PresentationReceipt> {
    if (this.disposed) throw new V4PresentationConflictError("Presentation runtime is disposed; use a new runtime for an explicit local retry.");
    if (!options || typeof options.requestId !== "string" || !options.requestId.trim() || options.requestId.length > 160
      || (options.retry !== undefined && typeof options.retry !== "boolean") || Object.keys(options).some(key => !["requestId", "retry"].includes(key))) throw new V4PresentationInputError("A bounded, explicit presentation request id is required.");
    const { artifact, stageProtocolId, session } = await this.authority(sessionId, stageId);
    const figures = stageId === "manuscript_draft" && isManuscriptArticleContent(artifact.content) ? collectManuscriptFigureAssets(session, artifact) : undefined;
    const recipe = await this.recipe(sessionId, stageId, artifact, figures, session);
    let sourcePreview: ReturnType<typeof sourcePresentationContext>;
    try { sourcePreview = stageId === "source_formula_ledger"
      || (stageId === "source_resolution_digest" && artifact.content.schemaVersion === "v4-source-assessment-v1")
      ? sourcePresentationContext(session, artifact) : undefined; }
    catch (error) { throw new V4PresentationIntegrityError(error instanceof Error ? error.message : "Source preview identity check failed."); }
    const { notice, warning } = presentationNotice(stageProtocolId);
    const requestIdSha256 = hash(options.requestId);
    const payloadSha256 = hash(JSON.stringify({ sessionId, stageId, authoritySha256: artifact.sha256, rendererVersion: recipe.rendererVersion, retry: options.retry ?? false,
      ...(recipe.presentationRecipeSha256 ? { presentationRecipeSha256: recipe.presentationRecipeSha256 } : {}),
      ...(recipe.literatureSnapshotSha256 ? { literatureSnapshotSha256: recipe.literatureSnapshotSha256 } : {}),
      ...(recipe.ideaSnapshotSha256 ? { ideaSnapshotSha256: recipe.ideaSnapshotSha256 } : {}),
      ...(recipe.dataSnapshotSha256 ? { dataSnapshotSha256: recipe.dataSnapshotSha256 } : {}),
      ...(recipe.synthesisSnapshotSha256 ? { synthesisSnapshotSha256: recipe.synthesisSnapshotSha256 } : {}),
      ...(sourcePreview ? { sourcePreviewBindingSha256: sourcePreview.bindingSha256 } : {}) }));
    let claim: Claim | undefined;
    let abort: AbortController | undefined;
    for (let collision = 0; collision < 8; collision++) {
      const claims = await this.claims(sessionId);
      const same = claims.find(item => item.receipt.requestIdSha256 === requestIdSha256);
      if (same) {
        if (same.receipt.payloadSha256 !== payloadSha256) throw new V4PresentationConflictError("This request id is already bound to another presentation payload.");
        return await this.receipt(same);
      }
      const previous = claims.filter(item => item.receipt.stageId === stageId && item.receipt.authoritySha256 === artifact.sha256);
      const recipePrevious = recipe.presentationRecipeSha256 ? previous.filter(item => item.receipt.presentationRecipeSha256 === recipe.presentationRecipeSha256) : previous;
      const previousReceipts = await Promise.all(previous.map(item => this.receipt(item)));
      if (previousReceipts.some(item => item.status === "succeeded" && item.rendererVersion === recipe.rendererVersion
        && item.presentationRecipeSha256 === recipe.presentationRecipeSha256 && item.literatureSnapshotSha256 === recipe.literatureSnapshotSha256
        && item.ideaSnapshotSha256 === recipe.ideaSnapshotSha256 && item.dataSnapshotSha256 === recipe.dataSnapshotSha256
        && item.synthesisSnapshotSha256 === recipe.synthesisSnapshotSha256)) {
        throw new V4PresentationConflictError("A successful immutable presentation already exists for this renderer; it will not be overwritten.");
      }
      // An explicit Generate request starts a new manuscript recipe. Repeated
      // attempts within that recipe require retry:true; all other stages keep
      // the historical authority-wide retry gate and budget. Files stay put.
      if (previousReceipts.some(item => item.status === "pending" && isLive(item, this.now()))) throw new V4PresentationConflictError("Another local compiler still owns this authority; do not duplicate it.");
      if (recipePrevious.length >= MAX_ATTEMPTS) throw new V4PresentationConflictError(`The three local presentation attempts for this ${recipe.presentationRecipeSha256 ? "manuscript recipe" : "authority"} are exhausted; scientific JSON remains accepted.`);
      if (recipePrevious.length && !options.retry) throw new V4PresentationConflictError("An explicit retry:true is required after failed or unknown local presentation.");
      if (this.disposed) throw new V4PresentationConflictError("Presentation runtime is disposed.");
      const attemptId = `attempt-${randomUUID()}`;
      const startedAt = this.now();
      if (!Number.isSafeInteger(startedAt) || startedAt < 0) throw new V4PresentationInputError("Invalid presentation clock.");
      const deliveryInspection = recipe.presentationRecipeSha256 ? inspectManuscriptDelivery({ manuscript: artifact.content,
        authors: recipe.authorSnapshot, figures: recipe.figureManifest }) : undefined;
      const initial: V4PresentationReceipt = {
        schemaVersion: SCHEMA, sessionId, stageId, artifactId: artifact.id, authoritySha256: artifact.sha256,
        ...recipe, ...(deliveryInspection ? { deliveryInspection, deliveryInspectionSha256: hash(canonical(deliveryInspection)) } : {}),
        attemptId, attemptNumber: recipePrevious.length + 1,
        requestIdSha256, payloadSha256, status: "pending", startedAt, deadlineAt: startedAt + DEADLINE_MS,
        ownerId: this.ownerId, ownerPid: process.pid, warnings: [
          recipe.presentationRecipeSha256 ? "Manuscript draft layout from accepted author text. Publication readiness has not been established."
            : recipe.synthesisSnapshot ? "Recorded adverse Evidence Synthesis. This stage is not scientifically accepted; publication readiness has not been established." : warning,
          recipe.presentationRecipeSha256 ? "Saved workspace Author Information is a separately bound presentation snapshot, not scientific authority." : "Unsupported Unicode is displayed using literal [U+XXXX] carriers; supported Latin diacritics use portable typography. Accepted JSON and text retain the original characters.",
          "Formula previews are allowlisted, non-authoritative views; exact transcription remains literal.",
          "PDF compilation alone does not establish visual or scientific correctness.",
          ...(sourcePreview ? [sourcePreview.warning] : []),
          ...(recipe.literatureSnapshot ? [recipe.literatureSnapshot.warning] : []),
          ...(recipe.ideaSnapshot ? [recipe.ideaSnapshot.warning] : []),
          ...(recipe.dataSnapshot ? [recipe.dataSnapshot.warning] : []),
          ...(recipe.synthesisSnapshot ? [recipe.synthesisSnapshot.warning] : []),
          ...(recipe.authorSnapshot && !recipe.authorSnapshot.some(author => author.name.trim()) ? ["No author names are saved in workspace Author Information; no byline was invented."] : []),
          ...(figures?.assets.length ? ["Exact recorded calculation images are embedded as a separately hash-bound display projection; their accepted review roles are unchanged."] : []),
          ...(figures?.manifest.some(item => item.status === "not_embedded")
            ? ["Unbound, unavailable or unresolved figure/table references retain their saved captions; no replacement material is invented."] : []),
          ...(deliveryInspection?.totalObservationCount ? [`Local delivery inspection records ${deliveryInspection.totalObservationCount} advisory observations; this is not a scientific verdict or a new workflow gate.`] : []),
        ], files: {}, simulation: true, scientificAuthorityChanged: false,
      };
      const json = Buffer.from(`${JSON.stringify(artifact.content, null, 2)}\n`);
      const listingNotice = recipe.dataSnapshot?.adverseDecision || recipe.synthesisSnapshot
        ? "Recorded adverse stage JSON, lossless text listing. The stage remains failed; recording the response does not establish scientific acceptance. No scientific reevaluation."
        : "Accepted stage JSON, lossless text listing. No scientific reevaluation.";
      const text = Buffer.from(`${notice}\n${listingNotice}\n\n${json.toString("utf8")}`);
      const rendered = stageId === "source_resolution_digest" ? renderSourceDigestJsonAsLatex(artifact.content, sourcePreview?.options)
        : stageId === "source_formula_ledger" ? renderSourceFormulaLedgerJsonAsLatex(artifact.content, sourcePreview?.options)
        : recipe.literatureSnapshot ? renderResearchArtifactJsonAsLatex(artifact.content, v4PresentationStage(stageId).label, {
          literatureReferences: new Map(recipe.literatureSnapshot.references.map(ref => [ref.evidenceArtifactId, {
            title: ref.title ?? undefined, authors: ref.authors ?? undefined, year: ref.year ?? undefined,
            url: ref.sourceUrl ?? undefined, issue: ref.issues.length ? ref.issues.join("; ") : undefined }])) })
          : renderV4ResearchArtifact(stageId, artifact.content, recipe.authorSnapshot, recipe.figureManifest, recipe.ideaSnapshot, recipe.dataSnapshot, recipe.synthesisSnapshot);
      const latex = recipe.presentationRecipeSha256 ? rendered : rendered
        .replace("\\begin{document}", `\\usepackage{needspace}\n\\begin{document}\n\\noindent\\textbf{${notice}}\\par\\medskip`)
        .replace(/^\\(sub)?section\*\{/gm, (heading, sub: string | undefined) => `\\Needspace{${sub ? 5 : 8}\\baselineskip}\n${heading}`)
        .replaceAll("\\textit{Whitelisted display preview (non-authoritative):}\\par",
          "\\Needspace{6\\baselineskip}\n\\textit{Whitelisted display preview (non-authoritative):}\\par\\nopagebreak");
      const tex = Buffer.from(latex);
      if (latex.includes("presentation depth limit") || latex.includes("depth limit 24")) initial.warnings.push("The TeX depth limit omitted a deeply nested view; complete content remains in accepted.json and report.txt.");
      const directory = this.attemptDirectory(initial);
      await directoryChain(path.dirname(directory), true);
      const temporary = await temporaryDirectory(path.join(path.dirname(directory), ".pending-"));
      for (const [kind, bytes] of [["json", json], ["tex", tex], ["text", text]] as const) {
        await exclusiveFile(path.join(temporary, FILES[kind]), bytes); initial.files[kind] = descriptor(kind, bytes);
      }
      validateFigureAssets(figures?.assets ?? []);
      for (const asset of figures?.assets ?? []) await exclusiveFile(path.join(temporary, asset.fileName), asset.bytes);
      await directoryChain(path.dirname(directory));
      try { await fs.lstat(directory); throw new V4PresentationIntegrityError("Unique presentation directory unexpectedly exists."); } catch (error) { if (!missing(error)) throw error; }
      await fs.rename(temporary, directory);
      const candidate: Claim = { schemaVersion: SCHEMA, sequence: claims.length + 1, sha256: hash(JSON.stringify(initial)), receipt: initial };
      abort = new AbortController();
      this.owned.set(attemptId, abort); liveCompiles.add(`${this.ownerId}:${attemptId}`);
      try {
        await exclusiveFile(path.join(this.rootPath, sessionId, "claims", `claim-${candidate.sequence}.json`), Buffer.from(`${JSON.stringify(candidate)}\n`));
        claim = candidate; break;
      } catch (error) {
        this.owned.delete(attemptId); liveCompiles.delete(`${this.ownerId}:${attemptId}`);
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // The losing unique directory is retained but unpublished; it is never a claimed attempt or a readFile target.
      }
    }
    if (!claim || !abort) throw new V4PresentationConflictError("Concurrent presentation claims changed repeatedly; no compilation started here.");
    const initial = claim.receipt;
    const directory = this.attemptDirectory(initial);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let removeAbort: (() => void) | undefined;
    try {
      if (this.disposed) return structuredClone(initial);
      const workingDirectory = path.join(directory, "compile");
      await directoryChain(workingDirectory, true);
      await exclusiveFile(path.join(workingDirectory, "report.tex"), await plainFile(path.join(directory, "report.tex")));
      const compilerAssets: ManuscriptFigureAsset[] = [];
      for (const entry of initial.figureManifest ?? []) if (entry.status === "embedded" && !compilerAssets.some(item => item.fileName === entry.fileName)) {
        const bytes = await plainFile(path.join(directory, entry.fileName!));
        compilerAssets.push({ fileName: entry.fileName!, bytes, sha256: entry.sha256!, byteLength: entry.byteLength! });
      }
      validateFigureAssets(compilerAssets);
      for (const asset of compilerAssets) await exclusiveFile(path.join(workingDirectory, asset.fileName), asset.bytes);
      let output: Awaited<ReturnType<V4PresentationCompiler>>;
      try {
        output = await Promise.race([
          Promise.resolve().then(() => {
            if (this.disposed || abort!.signal.aborted) throw new Error("Local compiler interrupted before dispatch.");
            const at = this.now();
            if (!Number.isSafeInteger(at) || at < initial.startedAt || at >= initial.deadlineAt) throw new Error("Local compiler was not started: the fixed clock/deadline boundary is invalid or exhausted.");
            return this.compiler({ workingDirectory, texPath: path.join(workingDirectory, "report.tex"), signal: abort!.signal, ...(compilerAssets.length ? { assets: compilerAssets } : {}) });
          }),
          new Promise<never>((_resolve, reject) => {
            const interrupt = () => reject(new Error("Local compilation interrupted or exceeded its fixed deadline."));
            abort!.signal.addEventListener("abort", interrupt, { once: true });
            removeAbort = () => abort!.signal.removeEventListener("abort", interrupt);
            timer = setTimeout(() => abort!.abort(), Math.max(1, initial.deadlineAt - this.now()));
            if (abort!.signal.aborted) interrupt();
          }),
        ]);
      } catch (error) { output = { log: error instanceof Error ? error.message : String(error), timedOut: abort.signal.aborted }; }
      if (this.disposed) return structuredClone(initial);
      const final = structuredClone(initial);
      final.completedAt = this.now();
      const log = Buffer.from(String(output.log ?? ""));
      await exclusiveFile(path.join(directory, FILES.log), log); final.files.log = descriptor("log", log);
      const missingGlyph = /Missing character:|missing glyph|not contain.*glyph/i.test(log.toString("utf8"));
      const overfull = log.toString("utf8").match(/Overfull \\[hv]box/g)?.length ?? 0;
      if (overfull) final.warnings.push(`${overfull} overfull-box diagnostics require visual inspection.`);
      if (initial.deliveryInspection) {
        const compilationInspection = inspectManuscriptDelivery({ manuscript: {}, finalPassCompileLog: finalManuscriptCompilePassLog(log.toString("utf8")) });
        for (const observation of compilationInspection.observations)
          if (observation.code.startsWith("compile_")) final.warnings.push(observation.message);
      }
      const pdf = output.pdf;
      const validPdf = Buffer.isBuffer(pdf) && pdf.length >= 512 && pdf.subarray(0, 5).toString("ascii") === "%PDF-"
        && /%%EOF\s*$/.test(pdf.subarray(Math.max(0, pdf.length - 2048)).toString("latin1"));
      final.error = output.timedOut || !Number.isSafeInteger(this.now()) || this.now() < initial.startedAt || this.now() >= initial.deadlineAt ? "Local compilation exceeded its fixed clock/deadline boundary."
        : missingGlyph ? "The local PDF contains a missing-character/glyph diagnostic."
          : !validPdf ? "The local compiler did not produce a complete PDF." : null;
      final.status = final.error ? "failed" : "succeeded";
      if (validPdf) { await exclusiveFile(path.join(directory, FILES.pdf), pdf!); final.files.pdf = descriptor("pdf", pdf!); }
      if (this.disposed) return structuredClone(initial);
      await exclusiveFile(path.join(directory, "manifest.json"), Buffer.from(`${JSON.stringify(final, null, 2)}\n`));
      return final;
    } finally {
      if (timer) clearTimeout(timer); removeAbort?.();
      this.owned.delete(initial.attemptId); liveCompiles.delete(`${this.ownerId}:${initial.attemptId}`);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, abort] of this.owned) { abort.abort(); liveCompiles.delete(`${this.ownerId}:${id}`); }
    this.owned.clear();
  }
}
