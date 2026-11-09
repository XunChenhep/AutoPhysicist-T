// The review mode of a review stage (charter 8.1 and 2 item 1; implementation plan M11a item 4), filled locally from
// the call records when the stage is delivered, never from what a model says about itself: the model that actually
// answered each call and why (the author model, or the reviewer model chosen in the run configuration), whether it is
// the model that wrote the material it reviewed, and the versions of that material the request carried (paths and
// sha256 from the call's input inventory). It goes into the stage's delivery record (reviewMode) and into the records
// summary; it is never a condition for advancing, and no automatic review is called an external or independent peer review.
//
// M13a part A (decision D8; charter 8.1 "收到的稿件版本"): a reviewed file the request carried with other bytes than its delivery wrote
// (delivery.json fileSha256) was changed after that delivery, by the user or outside the application: its writers then include
// "changed after delivery (user edit vN)" (the version from run/edits.jsonl whose bytes it carried, when one has them), so a model
// that wrote the delivery wrote only part of what it received (mixed). Only reviews delivered from then on say so; earlier delivery
// records are never rewritten.
import { callPaths, type InputInventory } from "./calls.js";
import type { DeliveryRecord } from "./commit.js";
import { readEdits, type EditRecord } from "./edits.js";
import { inheritedDeliveryPath, INHERITED_DIRECTORY } from "./linkedRunRecords.js";
import { isStageId, LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "./stages.js";
import type { FileRunStore } from "./store.js";
import type { CallChannel, CallMeta } from "./types.js";

/** One version of reviewed material a review request carried (level two of its input inventory). */
export interface ReviewedVersion {
  path: string;
  sha256: string | null;
  bytes: number | null;
  delivery: "provided" | "partial" | "path_only" | "missing";
  role: string;
  /** The stage that delivered the file (null: not a stage file, for example a registered task file). */
  deliveredIn: StageId | null;
  /**
   * The models that answered the calls of that delivery (empty when not known). M13a part A (decision D8): and, when the bytes received
   * are not those the delivery wrote, changedAfterDelivery.
   */
  writtenBy: string[];
  /**
   * M13a part A (decision D8): the bytes received are not those the delivery wrote (a stage file of this run whose delivery record gives
   * its sha256): "changed after delivery (user edit vN)", "(test driver edit vN)", "(changed outside the application, vN)", or with no
   * version when no version of its chain has those bytes. Absent: as delivered, or not known.
   */
  changedAfterDelivery?: string;
}

export type SameAsAuthor = "same" | "different" | "mixed" | "unknown";

export interface ReviewCall {
  callId: string;
  model: string;
  modelRole: "author" | "reviewer";
  channel: CallChannel;
  author: CallMeta["author"];
  received: ReviewedVersion[];
  /** Whether the model that answered is the model that wrote the reviewed material: same, different, mixed (it wrote part of it), unknown. */
  sameAsAuthor: SameAsAuthor;
}

export interface ReviewMode {
  schemaVersion: 1;
  stageId: StageId;
  /** The reviewer model the run configuration named when the stage was delivered (null: none, the author model reviews). */
  reviewerModelChosen: string | null;
  calls: ReviewCall[];
  /** Models that answered calls of the stage, in order. */
  models: string[];
  /** Models that wrote the reviewed material. */
  authorModels: string[];
  sameAsAuthor: SameAsAuthor;
  /** In words, for the records summary and the final report. */
  text: string;
}

// M11a review fix, batch 2: the program runs a review request carries (material part "programs"): scripts, their output, the data files they wrote.
// M12a part A: and their receipts (decision D4), and every file they registered (decision D3).
const REVIEWED_ROLES = new Set(["previous_stage_body", "previous_stage_file", "stage_material", "manuscript_file", "program_source", "program_log", "program_file", "program_receipt"]);
const STAGE_PATH = /^(inherited\/)?stages\/(\d{2})-([a-z_]+)\//;
const unique = (values: readonly string[]) => [...new Set(values)];

/** What a review mode reads of a delivery: who wrote it, and (M13a part A) the sha256 of what it wrote and when (its edit chains). */
interface DeliveryWriters { writers: string[]; fileSha256: Record<string, string>; deliveredAt: string | null }

/** The models that answered the calls of a delivery (its record's calls; a delivery inherited by a linked run: the model its record names). */
async function writersOf(store: FileRunStore, stageId: StageId, inherited: boolean, cache: Map<string, DeliveryWriters>): Promise<DeliveryWriters> {
  const key = `${inherited ? "inherited:" : ""}${stageId}`;
  const known = cache.get(key);
  if (known) return known;
  let writers: string[] = [];
  const record = await store.readOptionalJson<DeliveryRecord>(inherited ? inheritedDeliveryPath(stageId) : `${stageDirectory(stageId)}/delivery.json`).catch(() => null);
  if (record) {
    if (!inherited) {
      for (const callId of record.stageCallIds ?? record.callIds) {
        const meta = await store.readOptionalJson<CallMeta>(callPaths(callId).meta).catch(() => null);
        if (meta && meta.status === "received") writers.push(meta.model.id);
      }
    }
    if (!writers.length && record.model?.id) writers = [record.model.id];
  }
  // An inherited delivery's record names the origin task's paths (and its files are read-only here): no change after it is said.
  const facts = { writers: unique(writers), fileSha256: !inherited && record?.fileSha256 ? record.fileSha256 : {}, deliveredAt: record?.deliveredAt ?? null };
  cache.set(key, facts);
  return facts;
}

/**
 * M13a part A (decision D8): how a stage file received with other bytes than its delivery wrote was changed: the version of its chain
 * (<stageId>@<deliveredAt>, run/edits.jsonl) whose bytes these are, by its kind and editor; without one, only that it changed.
 */
function changeAfterDelivery(edits: readonly EditRecord[] | null, path: string, scope: string, sha256: string): string {
  const version = (edits ?? []).filter(record => record.path === path && record.scope === scope && record.sha256 === sha256 && (record.kind === "edit" || record.kind === "external_edit")).at(-1);
  if (!version) return "changed after delivery";
  if (version.kind === "external_edit") return `changed after delivery (changed outside the application, v${version.version})`;
  return `changed after delivery (${version.editor === "test-driver" ? "test driver" : "user"} edit v${version.version})`;
}

function sameAs(model: string, writers: readonly string[]): SameAsAuthor {
  if (!writers.length) return "unknown";
  if (!writers.includes(model)) return "different";
  return writers.every(writer => writer === model) ? "same" : "mixed";
}

function overall(values: readonly SameAsAuthor[]): SameAsAuthor {
  if (!values.length || values.every(value => value === "unknown")) return "unknown";
  const known = values.filter(value => value !== "unknown");
  return known.every(value => value === known[0]) ? known[0] : "mixed";
}

/**
 * The review mode of a review stage from its answered calls (stageCalls: every call of the stage's current pass) and the
 * reviewer model the run configuration names now. Reads call records, input inventories and delivery records only.
 */
export async function reviewModeOf(store: FileRunStore, stageId: StageId, stageCalls: readonly CallMeta[], reviewerModelChosen: string | null): Promise<ReviewMode> {
  const cache = new Map<string, DeliveryWriters>();
  // M13a part A (decision D8): the edit chains, read once and only when a file was received changed (null: they could not be read).
  let edits: Promise<EditRecord[] | null> | null = null;
  const calls: ReviewCall[] = [];
  for (const meta of stageCalls.filter(item => item.status === "received")) {
    const inventory = await store.readOptionalJson<InputInventory>(callPaths(meta.callId).inputs).catch(() => null);
    const received: ReviewedVersion[] = [];
    for (const entry of inventory?.entries ?? []) {
      if (!REVIEWED_ROLES.has(entry.role) || entry.level === 3) continue;
      const match = STAGE_PATH.exec(entry.path);
      const deliveredIn = match && isStageId(match[3]) && LIGHTWEIGHT_STAGES[Number(match[2]) - 1]?.id === match[3] ? match[3] : null;
      const delivery = deliveredIn ? await writersOf(store, deliveredIn, Boolean(match?.[1]) || entry.path.startsWith(`${INHERITED_DIRECTORY}/`), cache) : null;
      const delivered = delivery?.fileSha256[entry.path];
      let changedAfterDelivery: string | undefined;
      if (delivery && delivered && entry.sha256 && entry.sha256 !== delivered) {
        edits ??= readEdits(store).catch(() => null);
        changedAfterDelivery = changeAfterDelivery(await edits, entry.path, `${deliveredIn}@${delivery.deliveredAt}`, entry.sha256);
      }
      const writtenBy = [...delivery?.writers ?? [], ...changedAfterDelivery ? [changedAfterDelivery] : []];
      received.push({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes, delivery: entry.delivery, role: entry.role, deliveredIn, writtenBy, ...changedAfterDelivery ? { changedAfterDelivery } : {} });
    }
    const writers = unique(received.flatMap(item => item.writtenBy));
    calls.push({ callId: meta.callId, model: meta.model.id, modelRole: meta.modelRole ?? "author", channel: meta.channel, author: meta.author, received, sameAsAuthor: sameAs(meta.model.id, writers) });
  }
  const models = unique(calls.map(call => call.model));
  // The models only: a change after delivery is named apart (below).
  const authorModels = unique(calls.flatMap(call => call.received.flatMap(item => item.writtenBy.filter(writer => writer !== item.changedAfterDelivery))));
  const changed = unique(calls.flatMap(call => call.received.filter(item => item.changedAfterDelivery).map(item => `${item.path} (${item.changedAfterDelivery})`)));
  const same = overall(calls.map(call => call.sameAsAuthor));
  // Inventory provision is not semantic reading. Keep the original per-call ledger and writer attribution unchanged;
  // a path/version may occur in more than one group when different calls carried different provision states.
  const versions = (delivery: ReviewedVersion["delivery"]) => unique(calls.flatMap(call => call.received
    .filter(item => item.delivery === delivery).map(item => `${item.path}${item.sha256 ? ` (sha256 ${item.sha256.slice(0, 16)})` : ""}`)));
  const provision = [
    `Full contents provided (provided): ${versions("provided").join(", ") || "none"}`,
    `Partial contents provided (partial): ${versions("partial").join(", ") || "none"}`,
    `Path/identity only (path_only; no file contents): ${versions("path_only").join(", ") || "none"}`,
    `Missing (missing; no contents available): ${versions("missing").join(", ") || "none"}`,
  ].join(". ");
  const how = reviewerModelChosen ? `the reviewer model chosen in the run configuration is ${reviewerModelChosen}` : "no reviewer model is chosen in the run configuration, so the author model reviews";
  const sameText = same === "same" ? "the same model that wrote the reviewed material" : same === "different" ? "a model other than the one that wrote the reviewed material"
    : same === "mixed" ? "partly the model that wrote the reviewed material" : "not known to be the same as or other than the model that wrote the reviewed material";
  const text = calls.length
    ? `Review mode (recorded locally from the call records): ${how}; the calls of this stage were answered by ${models.join(", ")} (${calls.map(call => `${call.callId}: ${call.model}, ${call.channel === "api" ? "API" : `manual${call.author?.declared ? `, declared ${call.author.kind}` : ""}`}`).join("; ")}), `
      + `${sameText}${authorModels.length ? ` (${authorModels.join(", ")})` : ""}. ${provision}. `
      + (changed.length ? `Inventory identities with other hashes than their delivery wrote: ${changed.join(", ")}. ` : "")
      + "Provision states describe request content, not whether a model read or understood it or whether the material is scientifically valid. "
      + "An automatic review in a new context is not an external or independent peer review."
    : `Review mode (recorded locally from the call records): ${how}; no answered call of this stage is recorded.`;
  return { schemaVersion: 1, stageId, reviewerModelChosen, calls, models, authorModels, sameAsAuthor: same, text };
}
