// HTTP routes of the lightweight flow, mounted at /api/v4/lightweight when AP_LIGHTWEIGHT_FLOW=1
// (implementation plan M5 item 2; file-handoff.md section 22). They inherit the backend's write-release
// guard and the 64 MiB JSON limit of /api/v4. Every GET is a pure read: no recovery, compile, retrieval
// or disk write. Operations that may call a model answer 202 once they hold the task (or 409 when
// refused through the check registry) and continue in the background; the page polls GETs, which
// never start anything. The legacy interface's dispatch (PATCH and DELETE of a task, the batch DELETE,
// the auto-research and external-data-acquisition calls, chat turns) maps onto the same operations:
// PATCH auto-research is Auto on or off, and POST auto-research/resume is the legacy Auto On (Auto on,
// resuming a paused or stopped run). A task file is streamed as it is saved, never read whole.
import { createReadStream } from "node:fs";
import { Router, type NextFunction, type Request, type Response } from "express";
import { LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } from "../generated/lightweightFlow.generated.js";
import { BACKEND_RELEASE_CONTRACT } from "../services/releaseContract.js";
import { EditNotApplied } from "./edits.js";
import { REQUEST_PACKAGE_FILES, RequestPackageUnavailable, exportRequestPackage } from "./requestExport.js";
import { isTaskId, TaskNotFound } from "./service/paths.js";
import {
  AutoOffNotSaved, ControlNotSaved, DefaultAuthorsNotSaved, ForeignFlowTask, PartialSaveError, UserToolRecordNotSaved, type Answer, type LightweightService,
} from "./service/service.js";
import { StorageIoError } from "./store.js";

type Handler = (request: Request, response: Response) => Promise<void>;
const id = (request: Request) => String(request.params.id);
const body = (request: Request): unknown => request.body;
const recycleRequested = (request: Request) => request.method === "DELETE" && request.query.disposition === "recycle";

function send(response: Response, answer: Answer<unknown>): void {
  if (answer.ok) response.status(answer.status ?? 200).json(answer.value);
  else response.status(answer.status).json(answer.body);
}

const contentTypeOf = (name: string) => /\.pdf$/i.test(name) ? "application/pdf" : /\.png$/i.test(name) ? "image/png" : /\.jpe?g$/i.test(name) ? "image/jpeg"
  : /\.json$/i.test(name) ? "application/json; charset=utf-8" : /\.(md|tex|txt|log|bib|py|csv|jsonl)$/i.test(name) ? "text/plain; charset=utf-8" : "application/octet-stream";

function fileHeaders(response: Response, name: string): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Disposition", `${/\.pdf$/i.test(name) ? "inline" : "attachment"}; filename="task-file"; filename*=UTF-8''${encodeURIComponent(name)}`);
  response.type(contentTypeOf(name));
}

function sendBytes(response: Response, name: string, bytes: Buffer): void {
  fileHeaders(response, name);
  response.send(bytes);
}

/**
 * Streams a verified task file with its length, never reading it whole: exactly the size found when the
 * file was verified is sent (a file that grows meanwhile does not overrun its Content-Length). A read
 * failure before the first byte is a storage error (500); after it the connection is closed.
 */
function streamFile(response: Response, file: { path: string; absolutePath: string; size: number }): Promise<void> {
  if (file.size === 0) {
    fileHeaders(response, file.path.split("/").at(-1)!);
    response.setHeader("Content-Length", "0");
    response.end();
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const stream = createReadStream(file.absolutePath, { start: 0, end: file.size - 1 });
    stream.once("error", error => {
      if (response.headersSent) { response.destroy(error); resolve(); }
      else reject(new StorageIoError("read", file.path, error));
    });
    stream.once("open", () => {
      fileHeaders(response, file.path.split("/").at(-1)!);
      response.setHeader("Content-Length", String(file.size));
      stream.pipe(response);
    });
    response.once("close", () => { stream.destroy(); resolve(); });
  });
}

const record = (request: Request) => (body(request) as Record<string, unknown> | null) ?? {};
/** A line count of GET events (eventsFrom, activityFrom): a whole number written in digits, or null. */
const lineCount = (value: unknown) => (typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : null);

export function createLightweightRouter(service: LightweightService): Router {
  const router = Router();
  const handle = (run: Handler) => (request: Request, response: Response, next: NextFunction) => {
    const taskId = request.params.id;
    const isRecycle = recycleRequested(request) && request.route.path === "/tasks/:id";
    if (typeof taskId !== "string" || ["GET", "HEAD"].includes(request.method) || isRecycle) {
      void run(request, response).catch(next);
      return;
    }
    const release = service.beginTaskWrite(taskId);
    if (!release) { response.status(409).json({ error: "This project is being moved to the Recycle Bin." }); return; }
    void run(request, response).finally(release).catch(next);
  };
  router.use((_request, response, next) => { response.setHeader("Cache-Control", "no-store"); next(); });
  router.param("id", (_request, response, next, value: string) => {
    if (isTaskId(value)) next();
    else response.status(404).json({ error: `No lightweight task ${JSON.stringify(value)}; task ids are lw-<uuid>.` });
  });

  router.get("/status", (_request, response) => {
    response.json({ enabled: true, flowId: LIGHTWEIGHT_FLOW.flowId, definitionVersion: LIGHTWEIGHT_FLOW.version, definitionContentSha256: LIGHTWEIGHT_FLOW_CONTENT_SHA256,
      releaseFingerprint: BACKEND_RELEASE_CONTRACT.fingerprint });
  });
  router.get("/model-limits", handle(async (_request, response) => { response.json(await service.readModelLimits()); }));
  // Default authors for new tasks (M6: UI-16 edits them from an empty workspace; no task is created).
  router.get("/author-defaults", handle(async (_request, response) => { response.json(await service.authorDefaults()); }));
  router.put("/author-defaults", handle(async (request, response) => { send(response, await service.saveAuthorDefaults(body(request))); }));

  // Tasks
  router.get("/tasks", handle(async (request, response) => { response.json(await service.list(request.query.includeArchived === "1")); }));
  router.post("/tasks", handle(async (request, response) => { send(response, await service.create(body(request) as never)); }));
  router.delete("/tasks", handle(async (request, response) => {
    send(response, await (recycleRequested(request) ? service.recycleMany(body(request)) : service.archiveMany(body(request))));
  }));
  router.get("/tasks/:id", handle(async (request, response) => { response.json(await service.view(id(request))); }));
  router.patch("/tasks/:id", handle(async (request, response) => { send(response, await service.editMetadata(id(request), body(request))); }));
  router.delete("/tasks/:id", handle(async (request, response) => {
    send(response, await (recycleRequested(request) ? service.recycleTask(id(request)) : service.editMetadata(id(request), { archived: true })));
  }));
  router.post("/tasks/:id/archive", handle(async (request, response) => { send(response, await service.editMetadata(id(request), { archived: true })); }));
  router.post("/tasks/:id/restore", handle(async (request, response) => { send(response, await service.editMetadata(id(request), { archived: false })); }));
  router.post("/tasks/:id/rename", handle(async (request, response) => {
    const input = body(request) as Record<string, unknown> | null;
    send(response, await service.editMetadata(id(request), { title: input?.title }));
  }));

  // Control
  router.patch("/tasks/:id/goal", handle(async (request, response) => { send(response, await service.appendGoal(id(request), (body(request) as Record<string, unknown> | null)?.text)); }));
  router.put("/tasks/:id/boundary", handle(async (request, response) => { send(response, await service.setBoundary(id(request), body(request))); }));
  router.put("/tasks/:id/run-config", handle(async (request, response) => { send(response, await service.setRunConfig(id(request), body(request))); }));
  router.post("/tasks/:id/advance", handle(async (request, response) => { send(response, await service.advance(id(request), body(request))); }));
  router.post("/tasks/:id/auto", handle(async (request, response) => { send(response, await service.setAuto(id(request), { enabled: record(request).enabled, modelId: record(request).modelId })); }));
  router.post("/tasks/:id/pause", handle(async (request, response) => { send(response, await service.pause(id(request))); }));
  router.post("/tasks/:id/stop", handle(async (request, response) => { send(response, await service.stop(id(request))); }));
  router.post("/tasks/:id/resume", handle(async (request, response) => { send(response, await service.resume(id(request))); }));
  router.post("/tasks/:id/cancel", handle(async (request, response) => { send(response, await service.cancel(id(request))); }));
  router.post("/tasks/:id/extend", handle(async (request, response) => { send(response, await service.extend(id(request), body(request))); }));
  router.post("/tasks/:id/exit", handle(async (request, response) => { send(response, await service.exit(id(request), body(request))); }));
  // M10a (UI-09): the redo of the stage just delivered, and a user edit of an authoritative file saved as a new version.
  router.post("/tasks/:id/redo", handle(async (request, response) => { send(response, await service.redo(id(request), body(request))); }));
  router.post("/tasks/:id/edits", handle(async (request, response) => { send(response, await service.edit(id(request), body(request))); }));
  // M10a part B (UI-13): lw -> lw linked runs from a saved stage boundary (the preview is a pure read), and the read-only ZIP
  // export of the task, whole or as the checkpoint at a boundary (restoring a checkpoint is creating a linked run from it).
  router.get("/tasks/:id/linked-runs/preview", handle(async (request, response) => { send(response, await service.linkPreview(id(request), request.query.boundary)); }));
  router.post("/tasks/:id/linked-runs", handle(async (request, response) => { send(response, await service.createLinked(id(request), body(request))); }));
  router.get("/tasks/:id/export.zip", handle(async (request, response) => {
    const answer = await service.exportArchive(id(request), request.query.boundary);
    if (!answer.ok) { send(response, answer); return; }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename="task-export.zip"; filename*=UTF-8''${encodeURIComponent(answer.value.name)}`);
    response.setHeader("X-Export-Files", String(answer.value.files));
    response.type("application/zip");
    response.status(200);
    // M10a review, batch 1: written entry by entry (one file in memory at a time), with the response's backpressure; a
    // client that goes away stops the export. A real I/O failure after the first bytes were sent cannot become an error
    // answer any more: the response is destroyed, so the client gets a broken download, never a ZIP that looks complete.
    let closed = false;
    response.once("close", () => { closed = true; });
    try {
      await answer.value.write(async chunk => {
        if (closed) throw new Error("The client closed the export before it was written.");
        if (!response.write(chunk)) await new Promise<void>(resolve => { const done = () => { response.off("drain", done); response.off("close", done); resolve(); }; response.once("drain", done); response.once("close", done); });
      });
      response.end();
    } catch (error) {
      if (!response.headersSent) {
        // Nothing was sent yet: the error handler answers as for any operation (not as a ZIP attachment).
        for (const header of ["Content-Disposition", "X-Export-Files", "Content-Type"]) response.removeHeader(header);
        throw error;
      }
      response.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  }));

  // Hand-over
  router.get("/tasks/:id/requests/:callId", handle(async (request, response) => { response.json(await service.requestPackage(id(request), String(request.params.callId))); }));
  router.get("/tasks/:id/requests/:callId/:file", handle(async (request, response) => {
    const file = String(request.params.file);
    if (!(REQUEST_PACKAGE_FILES as readonly string[]).includes(file)) { response.status(404).json({ error: `A request package has ${REQUEST_PACKAGE_FILES.join(", ")}.` }); return; }
    const pkg = await exportRequestPackage((await service.tasks.requireTask(id(request))), String(request.params.callId));
    const entry = pkg.files.find(item => item.name === file)!;
    response.setHeader("X-Content-SHA256", entry.sha256);
    sendBytes(response, `${pkg.callId}-${file}`, entry.bytes);
  }));
  router.post("/tasks/:id/manual-response", handle(async (request, response) => { send(response, await service.manualResponse(id(request), body(request))); }));
  router.post("/tasks/:id/messages", handle(async (request, response) => { send(response, await service.chat(id(request), body(request))); }));
  router.post("/tasks/:id/workflow/turn", handle(async (request, response) => { send(response, await service.chat(id(request), body(request))); }));

  // The legacy interface's dispatch of Auto and external acquisition.
  router.patch("/tasks/:id/auto-research", handle(async (request, response) => {
    send(response, await service.setAuto(id(request), { enabled: record(request).autoResearchEnabled, modelId: record(request).modelId ?? record(request).chairAiModelId }));
  }));
  router.post("/tasks/:id/auto-research/resume", handle(async (request, response) => { send(response, await service.autoResearchResume(id(request), body(request))); }));
  router.patch("/tasks/:id/external-data-acquisition", handle(async (request, response) => { send(response, await service.externalData(id(request), body(request))); }));

  // Files
  router.get("/tasks/:id/files", handle(async (request, response) => { response.json(await service.files(id(request))); }));
  router.post("/tasks/:id/files", handle(async (request, response) => { send(response, await service.addFile(id(request), body(request))); }));
  router.get("/tasks/:id/files/content", handle(async (request, response) => {
    const file = await service.fileForDownload(id(request), request.query.path);
    if (!file) { response.status(404).json({ error: "No such file in this task." }); return; }
    await streamFile(response, file);
  }));
  router.get("/tasks/:id/files/location", handle(async (request, response) => {
    const location = await service.fileLocation(id(request), request.query.path);
    if (!location) { response.status(404).json({ error: "No such file in this task." }); return; }
    response.json(location);
  }));
  router.delete("/tasks/:id/files/:fileId", handle(async (request, response) => { send(response, await service.markFileUnused(id(request), String(request.params.fileId))); }));

  // Read-only, bounded scientific-material export; no UI control or task mutation.
  router.get("/tasks/:id/reproduction.zip", handle(async (request, response) => {
    const answer = await service.reproduction(id(request));
    if (!answer.ok) { send(response, answer); return; }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename="reproduction-materials.zip"; filename*=UTF-8''${encodeURIComponent(answer.value.name)}`);
    response.setHeader("X-Reproduction-Package-SHA256", answer.value.sha256);
    response.type("application/zip");
    response.send(answer.value.bytes);
  }));

  // PDFs, derived presentation JSON, events
  router.get("/tasks/:id/pdf", handle(async (request, response) => { response.json(await service.pdfStatus(id(request))); }));
  router.get("/tasks/:id/pdf/:stageId", handle(async (request, response) => {
    const status = await service.pdfStatus(id(request), String(request.params.stageId));
    if (!status) { response.status(404).json({ error: "Unknown stage." }); return; }
    response.json(status);
  }));
  router.post("/tasks/:id/pdf/:stageId/retry", handle(async (request, response) => { send(response, await service.renderAgain(id(request), String(request.params.stageId), "retry")); }));
  router.post("/tasks/:id/pdf/:stageId/regenerate", handle(async (request, response) => { send(response, await service.renderAgain(id(request), String(request.params.stageId), "regenerate")); }));
  // M13a B3, B4 (design R9-R11; decisions D10, D29): the manuscript PDF of a manuscript stage (presentations/NN-<stageId>/manuscript/), its
  // retry and regenerate, the files of an attempt (pdf, tex, log, figures, author-snapshot), and an attempt's source bundle (a ZIP of every
  // byte it compiled with README.txt and manifest.json; no page button, FP-MS06). Every GET is a pure read.
  router.get("/tasks/:id/pdf/:stageId/manuscript", handle(async (request, response) => {
    const status = await service.manuscriptPdfStatus(id(request), String(request.params.stageId));
    if (!status) { response.status(404).json({ error: "Unknown stage." }); return; }
    response.json(status);
  }));
  router.post("/tasks/:id/pdf/:stageId/manuscript/retry", handle(async (request, response) => { send(response, await service.renderAgain(id(request), String(request.params.stageId), "retry", "manuscript")); }));
  router.post("/tasks/:id/pdf/:stageId/manuscript/regenerate", handle(async (request, response) => { send(response, await service.renderAgain(id(request), String(request.params.stageId), "regenerate", "manuscript")); }));
  router.get("/tasks/:id/pdf/:stageId/manuscript/:attemptId/source.zip", handle(async (request, response) => {
    const answer = await service.manuscriptSource(id(request), String(request.params.stageId), String(request.params.attemptId));
    if (!answer.ok) { send(response, answer); return; }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename="manuscript-source.zip"; filename*=UTF-8''${encodeURIComponent(answer.value.name)}`);
    response.setHeader("X-Source-Package-SHA256", answer.value.sha256);
    response.type("application/zip");
    response.send(answer.value.bytes);
  }));
  router.get("/tasks/:id/pdf/:stageId/manuscript/:attemptId/:kind", handle(async (request, response) => {
    const file = await service.manuscriptPdfFile(id(request), String(request.params.stageId), String(request.params.attemptId), String(request.params.kind));
    if (!file) { response.status(404).json({ error: "No such manuscript PDF file." }); return; }
    sendBytes(response, file.name, file.bytes);
  }));
  router.get("/tasks/:id/pdf/:stageId/:attemptId/:kind", handle(async (request, response) => {
    const file = await service.pdfFile(id(request), String(request.params.stageId), String(request.params.attemptId), String(request.params.kind));
    if (!file) { response.status(404).json({ error: "No such presentation file." }); return; }
    sendBytes(response, file.name, file.bytes);
  }));
  router.get("/tasks/:id/stages/:stageId", handle(async (request, response) => {
    const presentation = await service.stagePresentation(id(request), String(request.params.stageId));
    if (!presentation) { response.status(404).json({ error: "The stage has no delivery in this task." }); return; }
    response.json(presentation);
  }));
  // M6 review: eventsFrom and activityFrom (line counts the page holds) give only the lines appended since; without them the whole record.
  router.get("/tasks/:id/events", handle(async (request, response) => {
    const { eventsFrom, activityFrom } = request.query;
    if (eventsFrom === undefined && activityFrom === undefined) { response.json(await service.events(id(request))); return; }
    const events = lineCount(eventsFrom), activity = lineCount(activityFrom);
    if (events === null || activity === null) {
      response.status(400).json({ error: "eventsFrom and activityFrom are line counts (whole numbers from 0), given together; nothing was read." });
      return;
    }
    response.json(await service.eventsFrom(id(request), { events, activity }));
  }));
  // M6: every call with its record and file sizes (UI-23 raw records); a release mismatch the page saw (plan M6 item 3).
  router.get("/tasks/:id/calls", handle(async (request, response) => { response.json(await service.calls(id(request))); }));
  router.post("/tasks/:id/release-mismatch", handle(async (request, response) => { send(response, await service.releaseMismatch(id(request), body(request))); }));

  // Authors, execution configuration, user tools
  router.get("/tasks/:id/authors", handle(async (request, response) => { response.json(await service.authors(id(request))); }));
  router.put("/tasks/:id/authors", handle(async (request, response) => { send(response, await service.saveAuthors(id(request), body(request))); }));
  router.get("/tasks/:id/execution-config", handle(async (request, response) => { response.json(await service.executionConfig(id(request))); }));
  router.put("/tasks/:id/execution-config", handle(async (request, response) => { send(response, await service.saveExecutionConfig(id(request), body(request))); }));
  router.post("/tasks/:id/tools", handle(async (request, response) => { send(response, await service.userTool(id(request), body(request))); }));
  // M11a: program runs (execution records; +30m/+1h for a run in flight).
  router.get("/tasks/:id/executions", handle(async (request, response) => { response.json(await service.executions(id(request))); }));
  router.get("/tasks/:id/executions/:execId", handle(async (request, response) => {
    const record = await service.execution(id(request), String(request.params.execId));
    if (!record) { response.status(404).json({ error: "No execution record with this id." }); return; }
    response.json(record);
  }));
  router.post("/tasks/:id/executions/:execId/extend", handle(async (request, response) => { send(response, await service.extendExecution(id(request), String(request.params.execId), body(request))); }));

  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (response.headersSent) { next(error); return; }
    if (error instanceof TaskNotFound || error instanceof RequestPackageUnavailable) { response.status(404).json({ error: error.message }); return; }
    if (error instanceof ForeignFlowTask) { response.status(409).json({ error: error.message, cause: "identity_mismatch" }); return; }
    if (error instanceof PartialSaveError) { response.status(500).json({ error: `${error.message}.`, cause: "storage_io", saved: error.saved, notSaved: error.notSaved }); return; }
    if (error instanceof AutoOffNotSaved) { response.status(500).json({ error: `${error.message}.`, cause: "storage_io", autoInThisProcess: false }); return; }
    if (error instanceof DefaultAuthorsNotSaved) { response.status(500).json({ error: `${error.message}.`, cause: "storage_io" }); return; }
    // M7: the tool ran; only its record was not saved (never "the operation did not complete").
    if (error instanceof UserToolRecordNotSaved) { response.status(500).json({ error: `${error.message}.`, cause: "storage_io", toolExecuted: true, operation: error.operation }); return; }
    if (error instanceof ControlNotSaved) {
      response.status(500).json({ error: `${error.message}.`, cause: "storage_io", appliedInThisProcess: true, ...(error.control === "stop" ? { autoInThisProcess: false } : {}) });
      return;
    }
    // M10a: an edit registered (its bytes kept) whose file could not be replaced is applied when the next request is prepared.
    if (error instanceof EditNotApplied) { response.status(500).json({ error: `${error.message}.`, cause: "storage_io", editRegistered: true, versionPath: error.record.versionPath }); return; }
    if (error instanceof StorageIoError) { response.status(500).json({ error: `${error.message}. The operation did not complete, and nothing it may have written before the failure is used; try again.`, cause: "storage_io" }); return; }
    response.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  });
  return router;
}
