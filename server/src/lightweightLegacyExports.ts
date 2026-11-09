// Explicit, pinned exports of an externally registered historical source.
// Normal sources keep their existing URLs. Nothing here renders, repairs or writes.
import { Router, type Express, type Request, type Response } from "express";
import path from "node:path";
import { LegacyTaskReader, legacySha256, type LegacyObject, type LegacyTaskRead } from "./lightweight/legacy/taskReader.js";

export interface LegacyExportPresentation {
  read(sessionId: string, stageId: string): Promise<unknown[]>;
  readFile(sessionId: string, stageId: string, attemptId: string, kind: never): Promise<{ bytes: Buffer; contentType: string }>;
  readFileLocation(sessionId: string, stageId: string, attemptId: string, kind: never): Promise<unknown>;
  readSourcePackage(sessionId: string, stageId: string, attemptId: string): Promise<{ bytes: Buffer; contentType: string; fileName: string; sha256: string }>;
  dispose(): void;
}
export interface LegacyExportProjectors {
  /** The injected port exposes only existing reads, never render or a compiler. */
  presentation(input: { rootPath: string; readSession: (id: string) => Promise<LegacyObject | null> }): LegacyExportPresentation;
  finalDelivery(session: LegacyObject): unknown;
}
class ExportError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const object = (value: unknown): value is LegacyObject => !!value && typeof value === "object" && !Array.isArray(value);
const values = (value: unknown): LegacyObject[] => Array.isArray(value) ? value.filter(object) : [];
const SHA = /^[a-f0-9]{64}$/;
const PREFIX = "/:rootKey/tasks/:id/revisions/:revision/exports";

export function mountLightweightLegacyExports(app: Express, flow: unknown | null, reader: LegacyTaskReader | null, projectors: LegacyExportProjectors): void {
  if (!flow || !reader) return;
  app.use("/api/v4/lightweight/legacy", createLightweightLegacyExportRouter(reader, projectors));
}

export function createLightweightLegacyExportRouter(reader: LegacyTaskReader, projectors: LegacyExportProjectors): Router {
  const router = Router();
  async function source(request: Request, response: Response): Promise<LegacyTaskRead & { session: LegacyObject }> {
    const rootKey = String(request.params.rootKey), id = String(request.params.id), revisionText = String(request.params.revision);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(rootKey) || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(id)
      || !/^(0|[1-9][0-9]*)$/.test(revisionText) || !Number.isSafeInteger(Number(revisionText))
      || Object.keys(request.query).join(",") !== "wireSha256" || typeof request.query.wireSha256 !== "string" || !SHA.test(request.query.wireSha256))
      throw new ExportError(400, "Historical export requires an explicit registered root, session, saved revision and wire SHA256; no source was guessed.");
    if (!reader.roots.some(root => root.key === rootKey)) throw new ExportError(404, "Historical root is not registered.");
    const read = await reader.read(rootKey, id, Number(revisionText));
    if (!read || !read.wireBytes.length) throw new ExportError(404, "The pinned historical revision does not exist.");
    if (read.source.wireSha256 !== request.query.wireSha256) throw new ExportError(409, "Historical source bytes changed since this view; refresh before exporting. No alternate revision or root was selected.");
    if (!read.session || read.session.id !== id || read.session.revision !== Number(revisionText))
      throw new ExportError(422, "The pinned historical session is unreadable or differently bound. Its stored bytes were not repaired.");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Historical-Source-Root", rootKey);
    response.setHeader("X-Historical-Source-Revision", revisionText);
    response.setHeader("X-Historical-Source-Wire-SHA256", read.source.wireSha256);
    response.setHeader("X-Historical-Storage-Limit-Count", String(read.limits.length));
    return read as LegacyTaskRead & { session: LegacyObject };
  }
  const route = (suffix: string, work: (request: Request, response: Response, read: LegacyTaskRead & { session: LegacyObject }) => Promise<void> | void) => {
    router.get(`${PREFIX}${suffix}`, (request, response, next) => {
      void source(request, response).then(read => work(request, response, read)).catch(next);
    });
  };
  async function presentation<T>(read: LegacyTaskRead & { session: LegacyObject }, work: (port: LegacyExportPresentation) => Promise<T>): Promise<T> {
    // This safe directory read also checks the registered root for redirects.
    await reader.listStorageDirectory(read.source.rootKey, `presentations/${read.source.sessionId}`);
    const port = projectors.presentation({ rootPath: path.join(reader.root(read.source.rootKey).path, "presentations"),
      readSession: async id => id === read.source.sessionId ? read.session : null });
    try { return await work(port); } finally { port.dispose(); }
  }
  route("/artifacts/:artifactId", (request, response, read) => {
    const matches = values(read.session.artifacts).filter(item => item.id === request.params.artifactId);
    if (!matches.length) throw new ExportError(404, "Artifact is not in this pinned historical session.");
    if (matches.length !== 1) throw new ExportError(409, "Artifact identity is ambiguous in the stored session; no record was guessed.");
    response.setHeader("Content-Disposition", 'attachment; filename="v4-accepted-artifact.json"');
    response.json(matches[0]); // Original stored content, even when its historical SHA limitation is disclosed.
  });
  route("/source-files/:index", (request, response, read) => {
    const seeds = values(read.session.artifacts).filter(item => item.author === "user_seed"), index = String(request.params.index);
    if (seeds.length !== 1 || !/^(0|[1-9][0-9]*)$/.test(index) || !Number.isSafeInteger(Number(index)))
      throw new ExportError(404, "No uniquely registered source file at that index.");
    const seed = seeds[0].content, file = object(seed) && Array.isArray(seed.files) ? seed.files[Number(index)] : undefined;
    if (!object(file)) throw new ExportError(404, "No registered source file at that index.");
    if (typeof file.contentBase64 !== "string" || typeof file.mediaType !== "string" || Array.from(file.mediaType).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))
      throw new ExportError(422, "Stored source bytes or media receipt are unreadable; nothing was extracted or reconstructed.");
    const bytes = Buffer.from(file.contentBase64, "base64");
    if (bytes.toString("base64") !== file.contentBase64 || !Number.isSafeInteger(file.rawBytes) || file.rawBytes !== bytes.length
      || typeof file.rawSha256 !== "string" || !SHA.test(file.rawSha256) || legacySha256(bytes) !== file.rawSha256)
      throw new ExportError(422, "Stored source bytes disagree with their original byte/SHA receipt; no replacement was produced.");
    response.setHeader("Content-Disposition", 'attachment; filename="v4-source-original.bin"');
    response.type(file.mediaType).send(bytes);
  });
  route("/manual-request", (_request, response, read) => {
    const attempt = values(read.session.attempts).find(item => item.id === read.session.activeAttemptId && item.status === "waiting_manual");
    if (!attempt || !object(attempt.preparedInput) || !object(read.session.manualProvider))
      throw new ExportError(409, "No saved manual request is waiting. A read cannot create one.");
    const adoption = read.session.capacityPolicyAdoption;
    response.setHeader("Content-Disposition", 'attachment; filename="v4-manual-request.json"');
    response.json({ schemaVersion: "v4-manual-request-export-v1", sessionId: read.session.id, stageId: attempt.stageId,
      attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256,
      requestDeadlineAt: attempt.deadlineAt, sessionDeadlineAt: read.session.deadlineAt,
      manualProvider: object(adoption) ? adoption.manualProvider ?? read.session.manualProvider : read.session.manualProvider,
      preparedInput: attempt.preparedInput,
      usageNotice: "Reserved request slot only. This download does not invoke an API. Consult separate automatic-provider receipts for application dispatches and provider-reported tokens; external cost is unknown." });
  });
  route("/report", (_request, response, read) => {
    const terminal = read.session.terminal;
    if (!object(terminal) || typeof terminal.reportText !== "string") throw new ExportError(409, "No terminal control report has been committed.");
    response.type("text/plain").send(terminal.reportText);
  });
  route("/scientific-report", (_request, response, read) => {
    const report = values(read.session.artifacts).find(item => item.kind === "final_report");
    if (read.session.forwardRuntimePolicy && report && (report.author === "local_mechanical" || object(report.content) && report.content.schemaVersion === "v4-limited-final-report-v1"))
      throw new ExportError(409, "A factual or limited Final Report is available through the final-delivery and artifact downloads; it is not an accepted scientific Final Report.");
    if (!report || !object(report.content) || typeof report.content.report !== "string") throw new ExportError(409, "No accepted authored Final Report exists. Use the terminal control report for an earlier closure or technical stop.");
    response.type("text/plain").send(report.content.report);
  });
  for (const download of [false, true]) route(download ? "/final-delivery.txt" : "/final-delivery", (_request, response, read) => {
    const value = projectors.finalDelivery(read.session);
    if (!object(value)) throw new ExportError(422, "Historical final delivery cannot be projected; no replacement was produced.");
    if (!download) { response.json(value); return; }
    if (typeof value.reportText !== "string") throw new ExportError(409, "This task has not closed; no final delivery has been inferred.");
    response.setHeader("Content-Disposition", 'attachment; filename="v4-final-delivery.txt"');
    response.type("text/plain").send(value.reportText);
  });
  route("/presentations/:stageId", async (request, response, read) => {
    const stageId = String(request.params.stageId);
    const receipts = await presentation(read, port => port.read(read.source.sessionId, stageId));
    if (receipts.some(item => !object(item) || item.stageId !== stageId || item.sessionId !== read.source.sessionId))
      throw new ExportError(422, "Saved presentation receipts are bound to a different session or stage; no files were adopted.");
    response.json(receipts.map(item => ({ ...(item as LegacyObject), isCurrentRecipe: false })));
  });
  route("/presentations/:stageId/:attemptId/source-package", async (request, response, read) => {
    const value = await presentation(read, port => port.readSourcePackage(read.source.sessionId, String(request.params.stageId), String(request.params.attemptId)));
    response.setHeader("Content-Disposition", `attachment; filename="${value.fileName}"`);
    response.setHeader("X-Source-Package-SHA256", value.sha256);
    response.type(value.contentType).send(value.bytes);
  });
  for (const location of [false, true]) route(`/presentations/:stageId/:attemptId/:kind${location ? "/location" : ""}`, async (request, response, read) => {
    const kind = String(request.params.kind);
    if (!["json", "tex", "text", "pdf", "log"].includes(kind)) throw new ExportError(400, "Unknown presentation file kind.");
    if (location) response.json(await presentation(read, port => port.readFileLocation(read.source.sessionId, String(request.params.stageId), String(request.params.attemptId), kind as never)));
    else {
      const value = await presentation(read, port => port.readFile(read.source.sessionId, String(request.params.stageId), String(request.params.attemptId), kind as never));
      response.type(value.contentType).send(value.bytes);
    }
  });
  router.use((error: unknown, _request: Request, response: Response, next: (error: unknown) => void) => {
    if (error instanceof ExportError) { response.status(error.status).json({ error: error.message, storageReadOnly: true }); return; }
    if (error instanceof Error && error.name === "V4PresentationNotFoundError") { response.status(404).json({ error: error.message, storageReadOnly: true }); return; }
    if (error instanceof Error && error.name === "V4PresentationInputError") { response.status(400).json({ error: error.message, storageReadOnly: true }); return; }
    next(error); // Actual I/O and integrity failures remain failures, never another root or new science.
  });
  return router;
}
