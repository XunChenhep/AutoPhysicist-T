// M14b historical storage is an explicit second source of the existing linked-run writer.
// No historical acceptance/status/policy determines whether a saved boundary may be inherited.
import { createLinkedRun, type LinkCreateOptions, type LinkPlan, type PlannedFile } from "../linkedRun.js";
import { HISTORICAL_JUDGEMENT, type InheritedRegisteredFile, type InheritedStage, type LegacyInheritanceFacts, type NewRunConfig } from "../linkedRunRecords.js";
import { userGoalRecord } from "../researchRecords.js";
import { LIGHTWEIGHT_STAGES, isStageId, stageIndex, stageLabel, type StageId } from "../stages.js";
import { LegacyReadIoError, LegacyTaskReader, legacyCanonical, legacySha256, type LegacyObject, type LegacyReadLimit, type LegacyTaskRead } from "./taskReader.js";

export interface LegacySourceSelection { rootKey: string; sessionId: string; revision: number; boundaryStageId: StageId }
export interface LegacySourceOptions { now: string; newRun: NewRunConfig; userResearchQuestion?: string }
export interface LegacySourcePlan {
  plan: LinkPlan;
  readLimits: LegacyReadLimit[];
  originalErrors: string[];
  readBytes(relative: string): Promise<Buffer>;
}
export class LegacySourceInputError extends Error {}
const object = (value: unknown): value is LegacyObject => !!value && typeof value === "object" && !Array.isArray(value);
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown): string | null => typeof value === "string" ? value : null;
const portable = (value: string) => value.replace(/[<>:"/\\|?*]/g, "_")
  .replace(/[\s\S]/g, character => character.charCodeAt(0) < 0x20 ? "_" : character)
  .replace(/[. ]+$/, "") || "stored-file";
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const EXTERNAL_BYTES = 64 * 1024;
type ExternalField = LegacyInheritanceFacts["artifacts"][number]["externalFields"][number];
type ProgramCopy = NonNullable<LegacyInheritanceFacts["artifacts"][number]["programCopies"]>[number];

/** Iterative depth-first traversal: no recursion limit, invented executable status, or attempt/prompt traversal. */
export function* legacyProgramStrings(content: unknown): Generator<{ fieldPath: (string | number)[]; text: string }> {
  interface Field { parent: Field | null; key: string | number }
  const stack: { value: unknown; field: Field | null; classified: boolean }[] = [{ value: content, field: null, classified: false }];
  while (stack.length) {
    const item = stack.pop()!;
    if (typeof item.value === "string" && item.classified) {
      const fieldPath: (string | number)[] = [];
      for (let field = item.field; field; field = field.parent) fieldPath.push(field.key);
      yield { fieldPath: fieldPath.reverse(), text: item.value };
    } else if (Array.isArray(item.value)) {
      for (let index = item.value.length - 1; index >= 0; index--)
        stack.push({ value: item.value[index], field: { parent: item.field, key: index }, classified: item.classified });
    } else if (object(item.value)) {
      const entries = Object.entries(item.value);
      for (let index = entries.length - 1; index >= 0; index--) {
        const [key, value] = entries[index];
        stack.push({ value, field: { parent: item.field, key }, classified: item.classified || /program|code|script/i.test(key) });
      }
    }
  }
}

/** Reconstruct only the recorded paths, not marker-looking historical content elsewhere. */
export async function reconstructLegacyArtifact(value: unknown, fields: readonly ExternalField[], readBytes: (path: string) => Promise<Buffer>): Promise<unknown> {
  let result = structuredClone(value);
  for (const field of fields) {
    const bytes = await readBytes(field.path), restored: unknown = field.encoding === "utf8" ? bytes.toString("utf8") : JSON.parse(bytes.toString("utf8"));
    if (!field.fieldPath.length) { result = restored; continue; }
    let parent: unknown = result;
    for (const component of field.fieldPath.slice(0, -1)) parent = (parent as Record<string | number, unknown>)[component];
    (parent as Record<string | number, unknown>)[field.fieldPath.at(-1)!] = restored;
  }
  return result;
}

export async function planLegacySource(reader: LegacyTaskReader, selection: LegacySourceSelection, options: LegacySourceOptions): Promise<LegacySourcePlan> {
  if (!isStageId(selection.boundaryStageId) || stageIndex(selection.boundaryStageId) === LIGHTWEIGHT_STAGES.length - 1) throw new LegacySourceInputError("Choose a saved stage boundary with a stage after it.");
  const read = await reader.read(selection.rootKey, selection.sessionId, selection.revision);
  if (!read?.session) throw new LegacySourceInputError("The selected historical revision has no readable stored session.");
  const session = read.session, k = stageIndex(selection.boundaryStageId), stages = object(session.stages) ? session.stages : {};
  const saved = stages[selection.boundaryStageId];
  if (!object(saved) || (!array(session.artifacts).some(item => object(item) && item.stageId === selection.boundaryStageId)
    && !array(session.attempts).some(item => object(item) && item.stageId === selection.boundaryStageId) && saved.reason == null && saved.startedAt == null
    && ["not_started", "pending", undefined].includes(saved.status as "not_started" | "pending" | undefined))) throw new LegacySourceInputError("This historical stage has no saved record to use as a boundary.");
  if (options.newRun.auto !== false) throw new LegacySourceInputError("A linked run must start with Auto off.");
  const files: PlannedFile[] = [], readers = new Map<string, () => Promise<Buffer>>(), registeredFiles: InheritedRegisteredFile[] = [];
  const limits: LinkPlan["limits"] = read.limits.map(item => ({ kind: item.kind === "artifact_sha" || item.kind === "blob" ? "sha_mismatch" : item.kind === "missing_file" ? "missing_file" : "broken_chain", path: item.path, detail: item.message }));
  const facts: LegacyInheritanceFacts = { rootKey: selection.rootKey, sessionId: selection.sessionId, revision: selection.revision,
    wireSha256: read.source.wireSha256, snapshotSha256: read.source.snapshotSha256, lineage: [], promptPaths: [], artifacts: [] };
  if (Object.hasOwn(session, "totalRequests")) facts.recordedTotalRequests = session.totalRequests;
  const byTarget = new Set<string>();
  function add(target: string, bytes: Buffer, kind: PlannedFile["kind"], originPath = `generated/${target}`, fetch?: () => Promise<Buffer>, rewriteContent?: PlannedFile["rewriteContent"]): void {
    if (byTarget.has(target)) throw new Error("Historical export targets must be unique.");
    const loader = fetch ?? (async () => bytes);
    byTarget.add(target); readers.set(originPath, loader); readers.set(target, loader); readers.set(target.slice("inherited/".length), loader);
    files.push({ originPath, target, kind, size: bytes.length, expected: { sha256: legacySha256(bytes), against: "the storage-only preview" }, ...(rewriteContent ? { rewriteContent } : {}) });
  }
  const addRegistered = (target: string, bytes: Buffer, originalName: string, origin: InheritedRegisteredFile["origin"], rewriteContent = false) => {
    const digest = legacySha256(target), uuid = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
    registeredFiles.push({ fileId: `file-${uuid}`, path: target, origin, requestedBy: origin === "user_provided" ? "user" : "model", originalName,
      mediaType: /\.tex$/i.test(originalName) ? "application/x-tex" : "application/octet-stream", bytes: bytes.length, sha256: legacySha256(bytes), addedAt: options.now,
      status: "in_use", unusedAt: null, registeredInTask: selection.sessionId, originPath: target, note: "Mechanical export of historical storage; this run did not retrieve or execute this material.", ...(rewriteContent ? { rewriteContent: true } : {}) });
  };
  async function stored(relative: string): Promise<Buffer | null> {
    try { return await reader.readStorageFile(selection.rootKey, relative); }
    catch (error) {
      if (error instanceof LegacyReadIoError) throw error;
      limits.push({ kind: "missing_file", path: relative, detail: error instanceof Error ? error.message : String(error) }); return null;
    }
  }
  async function names(relative: string): Promise<string[]> {
    try { return await reader.listStorageDirectory(selection.rootKey, relative); }
    catch (error) { if (error instanceof LegacyReadIoError) throw error; limits.push({ kind: "not_exported", path: relative, detail: error instanceof Error ? error.message : String(error) }); return []; }
  }
  const lineage: LegacyTaskRead[] = [read], seen = new Set([selection.sessionId]);
  while (true) {
    const parent = lineage.at(-1)?.session?.forkedFrom;
    if (!object(parent) || typeof parent.sourceSessionId !== "string" || !Number.isSafeInteger(parent.sourceRevision) || seen.has(parent.sourceSessionId)) break;
    seen.add(parent.sourceSessionId);
    const ancestor = await reader.read(selection.rootKey, parent.sourceSessionId, parent.sourceRevision as number);
    if (!ancestor?.session) { limits.push({ kind: "broken_chain", path: `sessions/${parent.sourceSessionId}`, detail: "Pinned historical ancestor is unavailable." }); break; }
    lineage.push(ancestor);
  }
  facts.lineage = lineage.map(item => ({ sessionId: item.source.sessionId, revision: item.source.revision, wireSha256: item.source.wireSha256, snapshotSha256: item.source.snapshotSha256 }));
  const storingTaskId = read.source.sessionId;
  const artifactChecks = new WeakMap<LegacyObject, LegacyTaskRead["artifacts"][number]>();
  for (const ancestor of lineage) array(ancestor.session?.artifacts).filter(object).forEach((artifact, index) => {
    const check = ancestor.artifacts[index];
    if (check) artifactChecks.set(artifact, check);
  });
  // A stable artifact ID (or even identical bytes) is not evidence that a fork inherited it.
  // Follow only the explicitly recorded prefix at each pinned edge, never an oldest-ID match.
  function artifactOwner(artifact: LegacyObject, artifactIndex: number): { sessionId: string; limitation: string | null } {
    let candidate = artifact, candidateIndex = artifactIndex, owner = storingTaskId;
    for (let edge = 0; edge < lineage.length; edge++) {
      const child = lineage[edge], link = child.session?.forkedFrom;
      if (!object(link)) return { sessionId: owner, limitation: null };
      const failed = (reason: string) => ({ sessionId: owner, limitation: `Earlier artifact ownership is not proven (${reason}); retained storing task ${owner}. A matching ID or SHA alone does not establish inheritance.` });
      const inherited = array(link.inheritedArtifacts), claim = inherited[candidateIndex];
      if (!object(claim) || claim.id !== candidate.id || claim.sha256 !== candidate.sha256
        || inherited.filter(item => object(item) && item.id === candidate.id).length !== 1) return failed("no unambiguous explicit inherited-prefix entry");
      if (!isStageId(candidate.stageId) || !isStageId(link.checkpointStageId) || stageIndex(candidate.stageId) > stageIndex(link.checkpointStageId)) return failed("artifact is outside the recorded fork checkpoint");
      const source = lineage[edge + 1];
      if (!source?.session || source.source.sessionId !== link.sourceSessionId || source.source.revision !== link.sourceRevision
        || source.source.snapshotSha256 !== link.sourceSnapshotSha256
        || !child.lineage.some(item => item.kind === "forkedFrom" && item.sourceSessionId === link.sourceSessionId && item.sourceRevision === link.sourceRevision && item.matches)) return failed("pinned source snapshot is unavailable or inconsistent");
      const check = artifactChecks.get(candidate);
      if (typeof candidate.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(candidate.sha256) || check?.matches !== true) return failed("stored artifact digest is not verified against its canonical content");
      const matches = array(source.session.artifacts).map((item, index) => ({ item, index })).filter(({ item }) => object(item)
        && item.id === candidate.id && item.sha256 === candidate.sha256 && item.stageId === candidate.stageId && item.kind === candidate.kind);
      if (matches.length !== 1 || !object(matches[0].item) || artifactChecks.get(matches[0].item)?.matches !== true
        || artifactChecks.get(matches[0].item)?.canonicalSha256 !== check.canonicalSha256) return failed("source artifact identity and canonical digest are not unambiguous");
      candidate = matches[0].item; candidateIndex = matches[0].index; owner = source.source.sessionId;
    }
    return { sessionId: owner, limitation: null };
  }
  const inheritedStages: InheritedStage[] = [];
  for (const [number, stage] of LIGHTWEIGHT_STAGES.entries()) {
    if (number > k) break;
    const state = object(stages[stage.id]) ? stages[stage.id] as LegacyObject : {};
    const historicalStatus = string(state.status) ?? "unrecorded";
    const label = ["accepted", "delivered"].includes(historicalStatus) ? `Historical old status: ${historicalStatus}`
      : historicalStatus === "failed" ? "Historical judgement, to be re-checked"
        : "Historical: old flow undetermined, not executed or in progress";
    const directory = `inherited/stages/${String(number + 1).padStart(2, "0")}-${stage.id}`;
    const stageFiles: string[] = [], localNotes = [{ kind: "historical_status", text: `${label} (${historicalStatus}).` }];
    const artifacts = array(session.artifacts).map((item, index) => ({ item, index })).filter(({ item }) => object(item) && item.stageId === stage.id && item.kind !== "forked_checkpoint_record");
    let body: string | null = null, presentation: string | null = null, author: string | null = null, stageOwner = selection.sessionId;
    for (const { item, index } of artifacts) {
      if (!object(item)) continue;
      const id = string(item.id) ?? `artifact-${index}`, kind = string(item.kind) ?? "artifact", artifactPath = `${directory}/${portable(kind)}-${String(index).padStart(3, "0")}.json`;
      const provenance = artifactOwner(item, index), owner = provenance.sessionId;
      if (provenance.limitation) {
        limits.push({ kind: "origin_state", path: artifactPath, detail: provenance.limitation });
        localNotes.push({ kind: "historical_provenance_limit", text: `Artifact ${id}: ${provenance.limitation}` });
      }
      const slot = object(read.wire?.__v4CompactStorage) ? array(read.wire.__v4CompactStorage.slots).find(candidate => object(candidate) && candidate.kind === "artifact_content" && candidate.index === index) : null;
      const blob = object(slot) && object(slot.blob) ? slot.blob : null;
      const storagePath = blob && typeof blob.sha256 === "string" ? `blobs/${selection.sessionId}/${blob.sha256}.blob` : null;
      const original = storagePath ? await stored(storagePath) : json(item.content);
      const externalFields: ExternalField[] = [];
      function externalize(value: unknown, fieldPath: (string | number)[]): unknown {
        if (typeof value === "string" && Buffer.byteLength(value) > EXTERNAL_BYTES) {
          const target = `${directory}/fields/${String(index).padStart(3, "0")}-${externalFields.length}.txt`, bytes = Buffer.from(value);
          externalFields.push({ path: target, fieldPath, encoding: "utf8", rewriteContent: true });
          add(target, bytes, "registered", undefined, undefined, { artifactId: id, fieldPath, encoding: "utf8" }); addRegistered(target, bytes, `${kind} field ${fieldPath.join(".")}`, "model_written", true);
          return { historicalExternalField: target, encoding: "utf8" };
        }
        if (fieldPath.length && (Array.isArray(value) || object(value)) && json(value).length > EXTERNAL_BYTES) {
          const target = `${directory}/fields/${String(index).padStart(3, "0")}-${externalFields.length}.json`, bytes = json(value);
          externalFields.push({ path: target, fieldPath, encoding: "json", rewriteContent: true });
          add(target, bytes, "registered", undefined, undefined, { artifactId: id, fieldPath, encoding: "json" }); addRegistered(target, bytes, `${kind} field ${fieldPath.join(".")}`, "model_written", true);
          return { historicalExternalField: target, encoding: "json" };
        }
        if (Array.isArray(value)) return value.map((part, index) => externalize(part, [...fieldPath, index]));
        if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, externalize(part, [...fieldPath, key])]));
        return value;
      }
      const rewritten = externalize(item.content, []), payload = externalFields.length ? json(rewritten) : original ?? json(item.content);
      add(artifactPath, payload, "stage", externalFields.length || !storagePath ? undefined : storagePath,
        !externalFields.length && storagePath && original ? async () => reader.readStorageFile(selection.rootKey, storagePath) : undefined);
      const check = read.artifacts.find(candidate => candidate.id === id), reconstructed = await reconstructLegacyArtifact(rewritten, externalFields, async target => readers.get(`generated/${target}`)!());
      if (legacySha256(legacyCanonical(reconstructed)) !== (check?.canonicalSha256 ?? legacySha256(legacyCanonical(item.content)))) throw new Error("Externalized historical artifact failed local reconstruction.");
      // Standard old compact blobs are JSON.stringify(content); unusual serialization retains an extra exact-byte file.
      if (original && externalFields.length && !original.equals(json(reconstructed))) {
        const preserved = `${directory}/original/${String(index).padStart(3, "0")}.stored.json`;
        add(preserved, original, "record", storagePath ?? undefined, storagePath ? async () => reader.readStorageFile(selection.rootKey, storagePath) : undefined);
        limits.push({ kind: "not_exported", path: artifactPath, detail: `Historical JSON used a different byte serialization; its exact bytes are preserved at ${preserved}.` });
      }
      const programCopies: ProgramCopy[] = [];
      facts.artifacts.push({ id, path: artifactPath, ownerSessionId: owner, recordedCanonicalSha256: check?.recordedSha256 ?? null, canonicalSha256: check?.canonicalSha256 ?? legacySha256(legacyCanonical(item.content)), matches: check?.matches ?? null, storagePath, externalFields, programCopies });
      stageFiles.push(artifactPath, ...externalFields.map(field => field.path));
      if (id === `${stage.id}:${kind}`) { body = artifactPath; stageOwner = owner; } else if (body === null) { body = artifactPath; stageOwner = owner; }
      author ??= string(item.author);
      if (item.author) localNotes.push({ kind: "historical_author", text: `Artifact ${id}; author ${String(item.author)}; stored in ${owner}; original at ${artifactPath}.` });
      if (kind === "source_seed" && object(item.content)) for (const [fileNumber, file] of array(item.content.files).entries()) {
        if (!object(file) || typeof file.contentBase64 !== "string") continue;
        const bytes = Buffer.from(file.contentBase64, "base64"), name = string(file.fileName) ?? `source-${fileNumber}`;
        // Historical display names are not unique storage identities; retain them in registration, not as a collision gate.
        const target = `inherited/source/${String(index).padStart(3, "0")}-${fileNumber}-${portable(name)}`;
        add(target, bytes, "registered"); addRegistered(target, bytes, name, "user_provided");
        if (typeof file.rawSha256 === "string" && file.rawSha256 !== legacySha256(bytes)) limits.push({ kind: "sha_mismatch", path: target, detail: "Stored source-file digest disagrees with its original bytes; bytes inherited unchanged." });
      }
      if (kind === "external_evidence" && object(item.content) && object(item.content.record)) {
        const record = item.content.record, records = object(record.retrievalResult) ? array(record.retrievalResult.evidenceRecords) : [record];
        for (const [recordNumber, evidence] of records.entries()) if (object(evidence) && typeof evidence.text === "string") {
          const target = `inherited/evidence/${String(index).padStart(3, "0")}-${recordNumber}.txt`, bytes = Buffer.from(evidence.text);
          add(target, bytes, "registered"); addRegistered(target, bytes, string(evidence.fileName) ?? "historical evidence", "retrieved");
        }
      }
      for (const { fieldPath, text } of legacyProgramStrings(item.content)) {
        const leaf = typeof fieldPath.at(-1) === "string" ? fieldPath.at(-1) as string : "item";
        const target = `inherited/programs/${String(index).padStart(3, "0")}-${programCopies.length}-${portable(leaf).slice(0, 48)}.txt`, bytes = Buffer.from(text);
        programCopies.push({ path: target, fieldPath, encoding: "utf8", kind: "historical_code_related_string" });
        add(target, bytes, "registered"); addRegistered(target, bytes, `${kind} classified code-related string ${JSON.stringify(fieldPath)}`, "model_written");
        stageFiles.push(target);
        localNotes.push({ kind: "historical_program_copy", text: `${target}: classified code-related string from artifact ${id}, field ${JSON.stringify(fieldPath)}; descriptions and filenames are also historical strings, not evidence of an executable or executed program.` });
      }
      if (/note/.test(kind)) {
        const target = `inherited/notes/${String(index).padStart(3, "0")}-${portable(kind)}.json`;
        add(target, payload, "version");
      }
      if (id === `${stage.id}:${kind}` && typeof item.sha256 === "string") {
        for (const ancestor of lineage) {
          const relative = `presentations/${ancestor.source.sessionId}/${stage.id}/${item.sha256}`;
          let found = false;
          for (const renderer of await names(relative)) {
            for (const attempt of await names(`${relative}/${renderer}`)) {
              const folder = `${relative}/${renderer}/${attempt}`, members = await names(folder);
              if (!members.includes("report.pdf")) continue;
              for (const file of ["report.pdf", "report.txt", "report.tex"]) if (members.includes(file)) {
                const origin = `${folder}/${file}`, bytes = await stored(origin);
                if (bytes) { const target = `${directory}/presentations/${String(index).padStart(3, "0")}/${file}`; add(target, bytes, "presentation", origin, async () => reader.readStorageFile(selection.rootKey, origin)); presentation ??= target; }
              }
              found = true; break;
            }
            if (found) break;
          }
          if (found) break;
        }
      }
    }
    if (state.reason != null) localNotes.push({ kind: "historical_reason", text: `Historical engine stage record; the author of stage.reason was not separately recorded. Verbatim: ${String(state.reason)}` });
    for (const [lineageIndex, ancestor] of lineage.entries()) {
      const childLink = lineage[lineageIndex - 1]?.session?.forkedFrom;
      const cutoff = lineageIndex === 0 ? k : object(childLink) && isStageId(childLink.checkpointStageId) ? stageIndex(childLink.checkpointStageId) : k;
      if (number > cutoff) continue;
      const descriptor = ancestor.wire?.__v4CompactStorage;
      for (const [attemptIndex, attempt] of array(ancestor.session?.attempts).entries()) {
        if (!object(attempt) || attempt.stageId !== stage.id) continue;
        const slots = object(descriptor) ? array(descriptor.slots) : [];
        const response = slots.find(slot => object(slot) && slot.kind === "attempt_response" && slot.index === attemptIndex);
        const prompt = slots.find(slot => object(slot) && slot.kind === "attempt_prepared_input" && slot.index === attemptIndex);
        const promptBlob = object(prompt) && object(prompt.blob) ? prompt.blob : null;
        if (promptBlob && typeof promptBlob.sha256 === "string") facts.promptPaths.push(`blobs/${ancestor.source.sessionId}/${promptBlob.sha256}.blob`);
        else if (attempt.preparedInput !== undefined) facts.promptPaths.push(`sessions/${ancestor.source.sessionId}/revision-${ancestor.source.revision}.json#attempts/${attemptIndex}/preparedInput`);
        const responseBlob = object(response) && object(response.blob) ? response.blob : null;
        const origin = responseBlob && typeof responseBlob.sha256 === "string" ? `blobs/${ancestor.source.sessionId}/${responseBlob.sha256}.blob` : null;
        const bytes = origin ? await stored(origin) : attempt.response === null || attempt.response === undefined ? null : json(attempt.response);
        if (!bytes) continue;
        const target = `inherited/raw/${stage.id}/${portable(ancestor.source.sessionId)}-${attemptIndex}-${portable(string(attempt.kind) ?? "answer")}-${portable(string(attempt.status) ?? "unaccepted")}.response.json`;
        add(target, bytes, "call", origin ?? undefined, origin ? async () => reader.readStorageFile(selection.rootKey, origin) : undefined);
        stageFiles.push(target);
        localNotes.push({ kind: "historical_raw_answer", text: `Author ${String(attempt.author ?? "not recorded")}; ${target}; old flow answer, rejected or unaccepted answers are not accepted science (stored status ${String(attempt.status)}).` });
      }
    }
    inheritedStages.push({ stageId: stage.id, stageNumber: number + 1, label: stageLabel(stage.id), deliveredInTask: stageOwner,
      storageOrigin: { kind: "legacy_storage", stageId: stage.id, rootKey: read.source.rootKey, sessionId: read.source.sessionId,
        revision: read.source.revision, wireSha256: read.source.wireSha256, snapshotSha256: read.source.snapshotSha256 },
      deliveredAt: null, incomplete: historicalStatus !== "accepted", definitionVersion: string(session.workflowVersion),
      releaseFingerprint: null, model: null, author, paths: { delivery: null, body, researchNote: null, issuesAndRevisions: null, files: stageFiles, presentation }, localNotes, status: HISTORICAL_JUDGEMENT });
  }
  facts.promptPaths = [...new Set(facts.promptPaths)].sort();
  const originalInstructions = array(read.project?.project?.messages).filter(object).map(item => string(item.content)).filter((value): value is string => value !== null);
  const goal = userGoalRecord(options.userResearchQuestion ? { researchQuestion: options.userResearchQuestion } : {}, options.now);
  const goalPath = "inherited/source/historical-user-goal.md";
  add(goalPath, Buffer.from(`${goal.text}\n## Historical original instructions (verbatim; awaiting review)\n\n${originalInstructions.join("\n\n")}\n`), "goal");
  const contract = array(session.artifacts).find(item => object(item) && item.stageId === "research_target_contract" && item.kind === "research_contract_bundle");
  let anchor: string | null = null;
  if (k >= stageIndex("research_target_contract") && !options.userResearchQuestion && object(contract)) {
    anchor = "inherited/notes/historical-research-contract.md";
    add(anchor, Buffer.from(`Historical research contract, verbatim; author ${String(contract.author ?? "not recorded")}\n\n${JSON.stringify(contract.content)}\n`), "anchor");
  }
  const afterArtifacts = array(session.artifacts).filter(item => object(item) && isStageId(item.stageId) && stageIndex(item.stageId) > k);
  const afterAttempts = array(session.attempts).filter(item => object(item) && isStageId(item.stageId) && stageIndex(item.stageId) > k);
  // The historical quota counter was reserved before dispatch (including a manual hand-over
  // waiting for an author). Even a valid scalar cannot establish requests actually sent.
  const requestsUnknown = ["Historical totalRequests is a stored reservation/counter, not proof of dispatch; requests sent are unknown. Saved attempts count only saved call records, not requests sent."];
  if (requestsUnknown.length) limits.push({ kind: "origin_state", path: `sessions/${selection.sessionId}#totalRequests`, detail: requestsUnknown[0] });
  const usage = { requestsSent: null, callRecords: array(session.attempts).length, inputTokens: null, outputTokens: null, callsWithoutUsage: null,
    cost: null, currency: null, elapsedMs: null, historicalUsageUnknown: true, unknown: { ...(requestsUnknown.length ? { requests: requestsUnknown } : {}), cost: ["Historical usage is unknown."], time: ["Historical active time is unknown."] } };
  const plan: LinkPlan = { legacy: facts, origin: { taskId: selection.sessionId, flowId: string(session.engine) ?? "historical-v4", createdDefinitionVersion: string(session.workflowVersion),
    machine: null, position: null, busy: false, title: string(read.project?.project?.title) }, boundary: { stageId: selection.boundaryStageId, stageNumber: k + 1, label: stageLabel(selection.boundaryStageId) },
    cutoff: null, inheritedStages, files, limits, records: [], afterBoundary: { stages: [...new Set(afterArtifacts.filter(object).map(item => item.stageId as StageId))], calls: afterAttempts.length, files: afterArtifacts.length,
      records: afterArtifacts.filter(object).map(item => `Historical artifact exists after boundary: ${String(item.id)} (${String(item.stageId)}); contents not inherited.`) },
    consumption: { origin: { ...usage, taskId: selection.sessionId, requestLimit: null, roundCap: null, writingReserveRequests: null }, originInherited: null, cumulative: { ...usage }, linkedRuns: [] },
    newRun: { ...options.newRun, auto: false }, researchNoteAtBoundary: null, anchor, userGoal: goalPath, originGoalMeta: goal.meta, userGoalAddition: null, originLineage: null,
    registeredFiles, bytes: files.reduce((sum, file) => sum + file.size, 0) };
  return { plan, readLimits: read.limits, originalErrors: read.originalErrors,
    async readBytes(relative) { const found = readers.get(relative); if (!found) throw Object.assign(new Error("Historical source plan has no such file."), { code: "ENOENT" }); return found(); } };
}

export async function createLegacyLinkedRun(sourcePlan: LegacySourcePlan, options: Omit<LinkCreateOptions, "sourcePlan" | "originStore">) {
  return createLinkedRun("", {}, { ...options, sourcePlan });
}
