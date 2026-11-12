// The current research note and the records kept with it (charter 5, 6, 9.3; implementation plan
// M3 item 10). The scientific part, run/current-research.md, is written by the model and versioned in
// run/versions/; the registry part, run/registry.json, is maintained mechanically from the saved
// delivery records. The user goal record run/user-goal.md is written at task creation and only
// appended to; it goes verbatim with every request. When the user gave no research question, the
// research note in effect when Research Contract is delivered is kept as run/anchor-research-note.md
// and goes verbatim with every later request and the Final Report. None of these files is parsed
// for scientific content.
//
// M13a part A (implementation plan M13a item 1; charter 6; decisions D2-D5): the current manuscript is judged by one rule,
// currentManuscriptOf, which the requests and the task view use, and whose core (latestManuscriptRegistration) the registry
// uses: the manuscript the latest manuscript-stage delivery of this run registered, and after it the user's version of its
// files. Nothing of a manuscript's content is read for this. (Part A review: currentManuscriptOf itself asks the core rule which
// delivery decides, so the requests, the view and run/registry.json cannot disagree on it.)
import { createHash } from "node:crypto";
import { EDITS_PATH, latestEditIn, readEdits, readFailureText, type EditRecord } from "./edits.js";
import { INITIAL_RESEARCH_NOTE_VERSION, RESEARCH_NOTE_PATH, VERSIONS_DIRECTORY } from "./researchNotePaths.js";
import { RUNTIME_DEFAULTS } from "./runtimeDefaults.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export { INITIAL_RESEARCH_NOTE_VERSION, RESEARCH_NOTE_PATH, VERSIONS_DIRECTORY };
export const USER_GOAL_PATH = "run/user-goal.md";
export const USER_GOAL_META_PATH = "run/user-goal.json";
export const ANCHOR_PATH = "run/anchor-research-note.md";
export const REGISTRY_PATH = "run/registry.json";
export const ANCHOR_STAGE: StageId = "research_target_contract";
export const MANUSCRIPT_STAGES: readonly StageId[] = ["manuscript_draft", "manuscript_review", "journal_fit_review"];

export const isManuscriptStage = (stageId: StageId) => MANUSCRIPT_STAGES.includes(stageId);

/**
 * The manuscript a delivery registers (charter 6: fixed mechanically, never by judging its content).
 * A manuscript-stage delivery with manuscript files registers them as a whole; a Manuscript Draft
 * delivery without manuscript files registers its stage body as the manuscript (implementation plan
 * M13a item 1, in force from definition 0.1.0 so that the stage task text states what the engine does);
 * Manuscript Review and Journal-Fit Review register a new manuscript only with manuscript files.
 * null: the delivery registers no manuscript.
 */
export function registeredManuscript(delivery: { stageId: StageId; body: string; manuscriptFiles: readonly string[] }): string[] | null {
  if (!isManuscriptStage(delivery.stageId)) return null;
  if (delivery.manuscriptFiles.length) return [...delivery.manuscriptFiles];
  return delivery.stageId === "manuscript_draft" ? [delivery.body] : null;
}

/**
 * A manuscript-stage delivery as the core rule reads it: its stage body and the manuscript files its record lists, or, after
 * continue_with_limitation, why its record could not be read.
 */
export type ManuscriptStageDelivery = { stageId: StageId; body: string; manuscriptFiles: readonly string[] } | { stageId: StageId; unreadable: string };

/**
 * The core rule of the current manuscript (charter 6; M13a part A): walking back over the deliveries given (this run's, in order),
 * the latest manuscript-stage delivery that registered a manuscript (registeredManuscript) decides; a Manuscript Review or
 * Journal-Fit Review that registered none is passed over. A delivery whose record could not be read, met before one that decides,
 * leaves the manuscript undetermined (decision D4: an earlier manuscript is never taken for the current one). null: none registered.
 */
export function latestManuscriptRegistration(deliveries: readonly ManuscriptStageDelivery[]):
  { kind: "registered"; stageId: StageId; files: string[] } | { kind: "unreadable"; stageId: StageId; reason: string } | null {
  for (const delivery of [...deliveries].reverse()) {
    if (!isManuscriptStage(delivery.stageId)) continue;
    if ("unreadable" in delivery) return { kind: "unreadable", stageId: delivery.stageId, reason: delivery.unreadable };
    const files = registeredManuscript(delivery);
    if (files) return { kind: "registered", stageId: delivery.stageId, files };
  }
  return null;
}

/** The last change of a file of the current manuscript (edits.ts latestEditIn): a user's (or test driver's) edit, a change found outside the application. */
export type ManuscriptEdit = Pick<EditRecord, "kind" | "version" | "editor" | "at" | "versionPath" | "sha256">;

export interface CurrentManuscriptFile {
  /** The authoritative file: stages/NN-<stageId>/files/..., or the stage body registered as the manuscript. */
  path: string;
  /** The name the model gave its manuscript-file block (delivery.json fileBlocks); null for a stage body. */
  givenName: string | null;
  /** sha256 of the bytes the delivery wrote (delivery.json fileSha256); null when its record names none (records before M10a). */
  deliveredSha256: string | null;
  /** Whether its block was closed by the end-of-file separator (decision D5: registered either way, and said); null for a stage body. */
  terminated: boolean | null;
  /** The last change in the file's chain of this delivery (run/edits.jsonl); null: the file is as delivered. */
  lastEdit: ManuscriptEdit | null;
}

/**
 * The current manuscript (currentManuscriptOf):
 *   none          no delivery of this run registered one; inheritedStage: the latest manuscript stage a linked run inherited (charter 11:
 *                 an inherited manuscript is not the current manuscript), else null;
 *   determined    the manuscript the latest delivery that registered one registered, as stage body or manuscript files, each file with
 *                 its last change; incomplete: that delivery is recorded as incomplete (decision D5); editsUnreadable: (tolerant only)
 *                 run/edits.jsonl could not be read, so whether the user changed the files is not known;
 *   undetermined  (tolerant only) the delivery record of a manuscript stage that could decide it could not be read (decision D4): its
 *                 path, and why (without the absolute paths of the machine).
 */
export type CurrentManuscript =
  | { kind: "none"; inheritedStage: StageId | null }
  | { kind: "determined"; stageId: StageId; deliveryPath: string; deliveredAt: string; registeredAs: "manuscript_files" | "stage_body"; incomplete: boolean;
    files: CurrentManuscriptFile[]; editsUnreadable: string | null }
  | { kind: "undetermined"; stageId: StageId; path: string; reason: string };

/** The fields of a delivery record (commit.ts DeliveryRecord) the current manuscript is judged from; commit.ts imports this module. */
interface ManuscriptDeliveryFacts {
  bodyPath: string; deliveredAt: string; incomplete?: boolean; manuscriptFiles?: unknown; fileSha256?: Record<string, string>;
  fileBlocks?: { path: string; givenName: string; manuscript: boolean; terminated: boolean }[];
}

/** The recording facts both the registry and the manuscript reader need; never a check of model text. */
export function requireManuscriptDeliveryFacts(record: unknown, deliveryPath: string): asserts record is ManuscriptDeliveryFacts {
  if (!record || typeof record !== "object" || !("bodyPath" in record) || typeof record.bodyPath !== "string"
    || !("deliveredAt" in record) || typeof record.deliveredAt !== "string")
    throw new StorageIoError("read", deliveryPath, new Error("it is not a delivery record (no bodyPath or deliveredAt)"));
}

/**
 * The one rule of the current manuscript (charter 6; implementation plan M13a item 1; M13a part A, decisions D2-D5), used by the
 * requests (request.ts), the task view (service/tasks.ts) and the registry (buildRegistry): which delivery decides is
 * latestManuscriptRegistration's answer for all three. delivered: this run's delivered stages (position.delivered; for a request, those
 * before its stage); inherited: the stages a linked run inherited, whose manuscript is never the current one. The delivery records of
 * this run's manuscript stages are read as the core rule takes them (a record that cannot be read: its stage and why); for the
 * delivery that decides, run/edits.jsonl gives each of its files' last change in the chain of that delivery, so a later user (or
 * outside) version of a file of the manuscript is the current version, and an edit of a file of an earlier, replaced manuscript
 * brings nothing back (decision D2). A delivery recorded as incomplete and a block not terminated register as any other and say so
 * (decision D5). A delivery record that cannot be read and that the rule reaches: tolerant (continue_with_limitation, and the task view)
 * undetermined (decision D4); otherwise its storage failure is thrown, as for any input of a request (a record the rule does not reach,
 * behind the delivery that decides, is never thrown). run/edits.jsonl that cannot be read: tolerant, editsUnreadable; otherwise thrown.
 * Pure read; nothing of the files' content is read.
 */
export async function currentManuscriptOf(store: FileRunStore, delivered: readonly StageId[], inherited: readonly StageId[], options: { tolerant?: boolean } = {}): Promise<CurrentManuscript> {
  const own = delivered.filter(stageId => isManuscriptStage(stageId) && !inherited.includes(stageId));
  // M13a part A review: the records in the shape the core rule reads (at most three), each with the failure that made it unreadable.
  const read = await Promise.all(own.map(async stageId => {
    const deliveryPath = `${stageDirectory(stageId)}/delivery.json`;
    try {
      const record = await store.readJson<ManuscriptDeliveryFacts>(deliveryPath);
      requireManuscriptDeliveryFacts(record, deliveryPath);
      const manuscriptFiles = Array.isArray(record.manuscriptFiles) ? record.manuscriptFiles.filter((item): item is string => typeof item === "string") : [];
      return { stageId, deliveryPath, record, manuscriptFiles, failure: null };
    } catch (error) { return { stageId, deliveryPath, record: null, manuscriptFiles: [], failure: error }; }
  }));
  const registration = latestManuscriptRegistration(read.map((item): ManuscriptStageDelivery => (item.record
    ? { stageId: item.stageId, body: item.record.bodyPath, manuscriptFiles: item.manuscriptFiles }
    : { stageId: item.stageId, unreadable: readFailureText(item.failure, store.root) })));
  if (!registration) return { kind: "none", inheritedStage: [...inherited].reverse().find(isManuscriptStage) ?? null };
  const deciding = read.find(item => item.stageId === registration.stageId)!;
  if (registration.kind === "unreadable") {
    if (!options.tolerant || !(deciding.failure instanceof StorageIoError)) throw deciding.failure;
    return { kind: "undetermined", stageId: deciding.stageId, path: deciding.deliveryPath, reason: registration.reason };
  }
  // The deciding delivery's own facts: when it was delivered, the bytes it wrote, its blocks, and the edits in its chain.
  const record = deciding.record!;
  let edits: EditRecord[] = [];
  let editsUnreadable: string | null = null;
  try { edits = await readEdits(store); }
  catch (error) {
    if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
    editsUnreadable = `${EDITS_PATH} could not be read (${readFailureText(error, store.root)})`;
  }
  const scope = `${deciding.stageId}@${record.deliveredAt}`;
  const blocks = Array.isArray(record.fileBlocks) ? record.fileBlocks : [];
  return {
    kind: "determined", stageId: deciding.stageId, deliveryPath: deciding.deliveryPath, deliveredAt: record.deliveredAt,
    registeredAs: deciding.manuscriptFiles.length ? "manuscript_files" : "stage_body", incomplete: record.incomplete === true, editsUnreadable,
    files: registration.files.map(path => {
      const block = blocks.find(item => item?.path === path) ?? null;
      const last = latestEditIn(edits, path, scope);
      return { path, givenName: block?.givenName ?? null, deliveredSha256: record.fileSha256?.[path] ?? null, terminated: block ? block.terminated !== false : null,
        lastEdit: last ? { kind: last.kind, version: last.version, editor: last.editor, at: last.at, versionPath: last.versionPath, sha256: last.sha256 } : null };
    }),
  };
}

/** Version file of the research note given with a stage delivery. */
export function researchNoteVersionPath(stageId: StageId): string {
  return `${VERSIONS_DIRECTORY}/research-note-${String(stageIndex(stageId) + 1).padStart(2, "0")}-${stageId}.md`;
}

// ---------------------------------------------------------------- user goal

export interface UserGoalInput {
  /** Optional: when absent, the research question is the one of the anchored Research Contract research note. */
  researchQuestion?: string;
  /** Optional desired submission potential; when absent, record the current contribution-seeking default, not a promise of publication. */
  submissionPotential?: string;
  /** Directions to focus on or to exclude. */
  focusOrExclusions?: string;
  /** Resources available to the research. */
  resources?: string;
}

/** run/user-goal.json: written once at creation, never changed; later additions go to user-goal.md only. */
export interface UserGoalMeta {
  schemaVersion: 1;
  createdAt: string;
  researchQuestionGiven: boolean;
  submissionPotential: string;
  submissionPotentialDefaulted: boolean;
}

const given = (value: string | undefined) => (typeof value === "string" && value.trim() ? value.trim() : null);

export function userGoalRecord(input: UserGoalInput, now: string): { text: string; meta: UserGoalMeta } {
  const question = given(input.researchQuestion);
  const potential = given(input.submissionPotential);
  const focus = given(input.focusOrExclusions);
  const resources = given(input.resources);
  const text = [
    "# User goal record",
    "",
    `Recorded at task creation (${now}). Later additions by the user are appended below in time order. This record is the user's instruction for the run.`,
    "",
    "## Research question",
    "",
    question ?? "Not given by the user. The research question is the one stated in the research note in effect when Research Contract is delivered (kept as the anchor research note).",
    "",
    "## Desired submission potential",
    "",
    potential ?? `${RUNTIME_DEFAULTS.defaultSubmissionPotential} (not given by the user; the default is recorded)`,
    "",
    "## Focus or excluded directions",
    "",
    focus ?? "Not given.",
    "",
    "## Available resources",
    "",
    resources ?? "Not given.",
    "",
  ].join("\n");
  return { text, meta: { schemaVersion: 1, createdAt: now, researchQuestionGiven: question !== null,
    submissionPotential: potential ?? RUNTIME_DEFAULTS.defaultSubmissionPotential, submissionPotentialDefaulted: potential === null } };
}

export function userGoalAddition(text: string, now: string): string { return `\n## Addition by the user (${now})\n\n${text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n`; }

export async function readUserGoalMeta(store: FileRunStore): Promise<UserGoalMeta | null> {
  const value = await store.readOptionalJson<UserGoalMeta>(USER_GOAL_META_PATH);
  if (value === null) return null;
  if (value.schemaVersion !== 1 || typeof value.researchQuestionGiven !== "boolean") throw new StorageIoError("read", USER_GOAL_META_PATH, new Error("run/user-goal.json is not a valid user goal record."));
  return value;
}

// ---------------------------------------------------------------- anchor

/**
 * Keeps the research note in effect after Research Contract as the anchor when the user gave no
 * research question. A delivery of Research Contract again (a redo) replaces it; the previous anchor
 * is kept in run/versions/. Repeating the same delivery changes nothing.
 */
export async function writeAnchorIfDue(store: FileRunStore, stageId: StageId, note: string, deliveredAt: string): Promise<boolean> {
  if (stageId !== ANCHOR_STAGE) return false;
  const goal = await readUserGoalMeta(store);
  if (goal?.researchQuestionGiven) return false;
  if (await store.exists(ANCHOR_PATH)) {
    const current = await store.readText(ANCHOR_PATH);
    if (current === note) return false;
    const stamp = deliveredAt.replace(/[^0-9A-Za-z]/g, "-");
    await store.writeText(`${VERSIONS_DIRECTORY}/anchor-research-note-before-${stamp}.md`, current);
  }
  await store.writeText(ANCHOR_PATH, note);
  return true;
}

// ---------------------------------------------------------------- registry part

export interface RegistryDelivery {
  stageId: StageId;
  stageNumber: number;
  delivery: string;
  body: string;
  researchNote: string;
  issuesAndRevisions: string | null;
  files: string[];
  manuscriptFiles: string[];
  incomplete: boolean;
}

/** run/registry.json: the mechanically maintained part of the current research note (charter 5). */
export interface RegistryFile {
  schemaVersion: 1;
  userGoal: { path: string; researchQuestionGiven: boolean | null; submissionPotential: string | null };
  position: { stageId: StageId | null; delivered: StageId[]; inherited?: StageId[] };
  researchNote: { path: string; version: string };
  anchor: string | null;
  revisionRecord: { index: string; files: string[] };
  deliveries: RegistryDelivery[];
  /**
   * The manuscript of the latest manuscript-stage delivery that registered one (registeredManuscript; charter 6); null when none yet.
   * M13a part A (decisions D3, D4): by the core rule of currentManuscriptOf (latestManuscriptRegistration), as registered by the
   * deliveries; null also when (continue_with_limitation) the record of a manuscript stage that could decide it was left out (the note
   * that names the record says so). The user's edits are not recorded here: the requests, the view and run/edits.jsonl give them.
   */
  currentManuscript: { stageId: StageId; files: string[] } | null;
  /**
   * M10a part B, a linked run: the origin task, the boundary, the inherited stages and the inheritance list. Inherited stages are
   * not deliveries of this run and are not listed under deliveries; their files are under inherited/ (read-only).
   */
  linkedRun?: RegistryLinkedRun;
}

export interface RegistryLinkedRun {
  originTaskId: string; boundaryStageId: StageId; inheritedStages: StageId[]; inheritanceList: string; inheritanceRecord: string; createdAt: string;
  note: string;
}

/**
 * unreadable (M13a part A, decision D4): the delivered stages whose records writeRegistry left out after continue_with_limitation, so
 * that the core rule meets them in their place among the deliveries.
 */
export function buildRegistry(input: {
  goal: UserGoalMeta | null; delivered: readonly StageId[]; next: StageId | null; noteVersion: string;
  anchor: boolean; revisionFiles: string[]; revisionIndex: string; deliveries: RegistryDelivery[]; linkedRun?: RegistryLinkedRun; unreadable?: readonly StageId[];
}): RegistryFile {
  const listed = new Map(input.deliveries.map(delivery => [delivery.stageId, delivery]));
  const inOrder: ManuscriptStageDelivery[] = [...input.deliveries];
  for (const stageId of input.unreadable ?? []) {
    // In its place among the deliveries (the order of the delivered stages).
    const at = inOrder.findIndex(delivery => stageIndex(delivery.stageId) > stageIndex(stageId));
    if (!listed.has(stageId)) inOrder.splice(at < 0 ? inOrder.length : at, 0, { stageId, unreadable: "its delivery record could not be read" });
  }
  const registration = latestManuscriptRegistration(inOrder);
  const currentManuscript: RegistryFile["currentManuscript"] = registration?.kind === "registered" ? { stageId: registration.stageId, files: registration.files } : null;
  return {
    schemaVersion: 1,
    userGoal: { path: USER_GOAL_PATH, researchQuestionGiven: input.goal?.researchQuestionGiven ?? null, submissionPotential: input.goal?.submissionPotential ?? null },
    position: { stageId: input.next, delivered: [...input.delivered], ...(input.linkedRun ? { inherited: [...input.linkedRun.inheritedStages] } : {}) },
    researchNote: { path: RESEARCH_NOTE_PATH, version: input.noteVersion },
    anchor: input.anchor ? ANCHOR_PATH : null,
    revisionRecord: { index: input.revisionIndex, files: input.revisionFiles },
    deliveries: input.deliveries,
    currentManuscript,
    ...(input.linkedRun ? { linkedRun: input.linkedRun } : {}),
  };
}

export const stageCount = LIGHTWEIGHT_STAGES.length;
export const sha256Text = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
