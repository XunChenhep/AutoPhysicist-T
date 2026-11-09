import { V4BlobIntegrityError, validateV4BlobRef, type V4BlobRef, type V4BlobStore } from "./blobStore.js";
import type { V4Session, V4SessionList, V4Store } from "./types.js";

const WIRE_KEY = "__v4CompactStorage";
const WIRE_SCHEMA = "v4-compact-session-wire-v1";
type Slot = { kind: "artifact_content" | "attempt_response" | "attempt_prepared_input"; index: number; blob: V4BlobRef };
type Wire = V4Session & { __v4CompactStorage?: { schemaVersion: typeof WIRE_SCHEMA; slots: Slot[] } };
const marker = (slot: number) => ({ __v4BlobSlot: slot });
const exactMarker = (value: unknown, slot: number) => !!value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === 1 && (value as Record<string, unknown>).__v4BlobSlot === slot;
function requireJson(value: unknown, ancestors = new Set<object>(), depth = 0): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return;
  if (!value || typeof value !== "object" || depth > 64 || ancestors.has(value)
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new V4BlobIntegrityError("Compact storage requires finite, plain, non-cyclic JSON; no hidden normalization is permitted.");
  ancestors.add(value);
  for (const child of Object.values(value)) requireJson(child, ancestors, depth + 1);
  ancestors.delete(value);
}

/** Transparently hydrates the original V4Session. The core CAS callback remains synchronous and side-effect-free. */
export class CompactSessionStore implements V4Store {
  readonly rootPath: string;
  private readonly store: V4Store;
  private readonly blobs: V4BlobStore;
  constructor(options: { store: V4Store; blobs: V4BlobStore }) {
    this.store = options.store; this.blobs = options.blobs; this.rootPath = options.store.rootPath;
  }
  async list(): Promise<V4SessionList> {
    if (!this.store.list) throw new V4BlobIntegrityError("This backing store does not support passive metadata listing.");
    // Revision envelopes and their complete hash chain are verified by the backing store.
    // Blob bytes are deliberately not hydrated or claimed verified by this sidebar projection.
    return this.store.list();
  }
  private async encode(session: V4Session): Promise<V4Session> {
    if (Object.hasOwn(session, WIRE_KEY)) throw new V4BlobIntegrityError("Caller supplied a reserved compact wire descriptor.");
    requireJson(session);
    // Copy before the first await. The original caller cannot race blob serialization.
    const wire = structuredClone(session) as Wire;
    const descriptor: NonNullable<Wire["__v4CompactStorage"]> = { schemaVersion: WIRE_SCHEMA, slots: [] };
    const pending: Array<{ kind: Slot["kind"]; index: number; bytes: Buffer }> = [];
    const put = (kind: Slot["kind"], index: number, value: unknown): number => {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) throw new V4BlobIntegrityError("Cannot compact an undefined scientific payload.");
      const slot = pending.length; pending.push({ kind, index, bytes: Buffer.from(serialized, "utf8") }); return slot;
    };
    for (const [index, artifact] of wire.artifacts.entries()) artifact.content = marker(put("artifact_content", index, artifact.content));
    for (const [index, attempt] of wire.attempts.entries()) {
      if (attempt.response !== null) {
        const slot = put("attempt_response", index, attempt.response);
        attempt.response = `v4-blob-slot:${slot}`;
      }
      if (attempt.preparedInput !== undefined) {
        const slot = put("attempt_prepared_input", index, attempt.preparedInput);
        // This is an internal, version-marked storage wire, not a provider input. It is hydrated before leaving this adapter.
        attempt.preparedInput = marker(slot) as unknown as V4Session["attempts"][number]["preparedInput"];
      }
    }
    const refs = await this.blobs.putMany(session.id, pending.map(item => item.bytes));
    descriptor.slots = pending.map((item, index) => ({ kind: item.kind, index: item.index, blob: refs[index] }));
    wire.__v4CompactStorage = descriptor;
    return wire;
  }
  async read(id: string): Promise<V4Session | null> {
    const stored = await this.store.read(id) as Wire | null;
    if (!stored) return null;
    if (!Object.hasOwn(stored, WIRE_KEY)) {
      if (stored.stageProtocolId === "manual-research-v1") throw new V4BlobIntegrityError("The blob-backed manual research profile has no compact wire descriptor.");
      return structuredClone(stored); // Existing inline profiles retain their exact old wire.
    }
    const wire = structuredClone(stored);
    const descriptor = wire.__v4CompactStorage;
    if (!descriptor || Object.keys(descriptor).sort().join(",") !== "schemaVersion,slots" || descriptor.schemaVersion !== WIRE_SCHEMA || !Array.isArray(descriptor.slots))
      throw new V4BlobIntegrityError("Unknown or invalid compact wire descriptor; no inline fallback.");
    const expected = wire.artifacts.length + wire.attempts.reduce((sum, attempt) => sum + (attempt.response !== null ? 1 : 0) + (attempt.preparedInput !== undefined ? 1 : 0), 0);
    if (descriptor.slots.length !== expected) throw new V4BlobIntegrityError("Compact payload inventory is incomplete.");
    const seen = new Set<string>();
    for (const [slotNumber, slot] of descriptor.slots.entries()) {
      if (!slot || Object.keys(slot).sort().join(",") !== "blob,index,kind" || !Number.isSafeInteger(slot.index) || slot.index < 0 || !validateV4BlobRef(slot.blob))
        throw new V4BlobIntegrityError("Invalid compact payload slot.");
      const key = `${slot.kind}:${slot.index}`;
      if (seen.has(key)) throw new V4BlobIntegrityError("Duplicate compact payload slot.");
      seen.add(key);
      const artifact = wire.artifacts[slot.index];
      const attempt = wire.attempts[slot.index];
      if (slot.kind === "artifact_content") {
        if (!artifact || !exactMarker(artifact.content, slotNumber)) throw new V4BlobIntegrityError("Artifact blob slot does not match its fixed encoded position.");
      } else if (slot.kind === "attempt_response") {
        if (!attempt || attempt.response !== `v4-blob-slot:${slotNumber}`) throw new V4BlobIntegrityError("Response blob slot does not match its encoded position.");
      } else if (slot.kind === "attempt_prepared_input") {
        if (!attempt || !exactMarker(attempt.preparedInput, slotNumber)) throw new V4BlobIntegrityError("Prepared input blob slot does not match its encoded position.");
      } else throw new V4BlobIntegrityError("Unknown compact payload kind.");
    }
    // Validate every fixed slot before any hydrate; one fresh full quota-chain scan per read.
    const payloads = await this.blobs.readMany(id, descriptor.slots.map(slot => slot.blob));
    for (const [slotNumber, slot] of descriptor.slots.entries()) {
      const bytes = payloads[slotNumber];
      const artifact = wire.artifacts[slot.index];
      const attempt = wire.attempts[slot.index];
      let value: unknown;
      try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
      catch { throw new V4BlobIntegrityError("Referenced compact payload is not exact UTF-8 JSON."); }
      if (slot.kind === "attempt_response") {
        if (typeof value !== "string") throw new V4BlobIntegrityError("Response blob is not a string.");
        attempt.response = value;
      } else {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new V4BlobIntegrityError("Referenced payload is not an object.");
        if (slot.kind === "artifact_content") artifact.content = value as Record<string, unknown>;
        else attempt.preparedInput = value as V4Session["attempts"][number]["preparedInput"];
      }
    }
    delete wire.__v4CompactStorage;
    return wire;
  }
  async create(session: V4Session): Promise<void> { await this.store.create(await this.encode(session)); }
  async commit(id: string, expectedRevision: number, next: V4Session): Promise<void> {
    if (next.id !== id) throw new V4BlobIntegrityError("Compact commit session identity mismatch.");
    await this.store.commit(id, expectedRevision, await this.encode(next));
  }
}
