// Human-in-the-loop OpenAI-compatible relay for AutoPhysicist.
//
// A workflow request is saved under runtime/inbox. A human or coding agent
// authors the raw assistant response under runtime/outbox, and this relay
// returns it as a standard non-streaming chat completion. No model API is
// called by this process.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { LOCAL_RUNTIME } from "../shared/local-runtime.mjs";
import { requireLocalRuntimeWorkingDirectory } from "../shared/local-runtime-paths.mjs";
import { humanRelayCompletion } from "./live-relay-response.mjs";
import { readRelayFailure, relayFailureError, relayFailureName } from "./lightweight/blind/relayFailure.mjs";
// The opt-in finish-reason sidecar (owner consent 2026-09-26, implementation plan section 7 row 6): off by
// default; with it off no sidecar is read or moved and every completion is unchanged (finish_reason stop).
import {
  archiveFinishReasonSidecar,
  FINISH_REASON_SIDECAR_SCHEMA,
  finishReasonSidecarOption,
  readFinishReasonSidecar,
  resolveFinishReasonSidecarConfig,
} from "./live-relay-response.mjs";
import {
  resolveLiveRelayWaitPolicy,
  waitForLiveRelayResponseFile,
  waitForRelayDelay,
} from "./live-relay-wait.mjs";
import {
  LIVE_RELAY_SOCKET_MARGIN_MS,
  parseIntegerMilliseconds,
  resolveWorkflowTimeoutConfigFromEnv,
} from "../shared/workflow-timeouts.mjs";
import {
  pruneLiveRelayArchive,
  resolveLiveRelayRetentionConfig,
} from "./live-relay-retention.mjs";

function readOption(name, fallback) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((entry) => entry.startsWith(prefix));
  if (inline) {
    return inline.slice(prefix.length);
  }
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const projectRoot = requireLocalRuntimeWorkingDirectory(import.meta.url, process.cwd(), "relay");
const port = Number(readOption("port", String(LOCAL_RUNTIME.relayPort)));
const modelId = readOption("model", "codex-live");
const displayName = readOption("name", "Codex Live");
const runtimeRoot = path.resolve(projectRoot, readOption("runtime", "app-data/live-api/codex"));
const timeoutConfig = resolveWorkflowTimeoutConfigFromEnv(process.env, {
  // The CLI remains available for one-off relay runs and takes precedence over
  // AP_LIVE_RELAY_WAIT_MS. Cross-layer safety is validated by the shared policy.
  liveRelayWaitMs: readOption("wait-ms", undefined),
});
const waitLimitMs = timeoutConfig.liveRelayWaitMs;
const pollMs = parseIntegerMilliseconds(readOption("poll-ms", "500"), {
  name: "--poll-ms",
  minMs: 10,
  maxMs: Math.min(waitLimitMs, 60_000),
});
const retentionConfig = resolveLiveRelayRetentionConfig(process.env, {
  ttlMs: readOption("retention-ttl-ms", undefined),
  maxRequests: readOption("retention-max-requests", undefined),
  dryRun: readOption("retention-dry-run", undefined),
});
// --finish-reason-sidecar (bare, or =on/off) wins over AP_LIVE_RELAY_FINISH_REASON_SIDECAR; neither is off.
const finishReasonSidecar = resolveFinishReasonSidecarConfig(process.env, finishReasonSidecarOption(process.argv));
// Workflow review stages can legitimately carry several complete LaTeX/JSON
// artifacts plus execution manifests. Keep the relay transport comfortably
// above those payloads; scientific context selection belongs to the workflow,
// not to this local HTTP bridge.
const maxBodyBytes = Number(readOption("max-body-bytes", String(64 * 1024 * 1024)));

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid relay port: ${port}`);
}
if (!Number.isFinite(maxBodyBytes) || maxBodyBytes < 1) {
  throw new Error(`Invalid relay maximum request size: ${maxBodyBytes}`);
}

const inbox = path.join(runtimeRoot, "inbox");
const outbox = path.join(runtimeRoot, "outbox");
const done = path.join(runtimeRoot, "done");
for (const directory of [inbox, outbox, done]) {
  fs.mkdirSync(directory, { recursive: true });
}

function existingRequestNumbers() {
  return [inbox, outbox, done]
    .flatMap((directory) => fs.readdirSync(directory))
    .map((name) => (/^(?:req|resp)-(\d+)(?:-[^.]+)?\.(?:json|txt)$/i.exec(name)
      ?? /^resp-(\d+)\.failure\.json$/i.exec(name))?.[1])
    .filter(Boolean)
    .map(Number);
}

// A wall-clock floor prevents archive retention from causing request-id reuse
// after every older done/ file has legitimately expired.
let counter = existingRequestNumbers().reduce(
  (largest, requestNumber) => Number.isSafeInteger(requestNumber)
    ? Math.max(largest, requestNumber)
    : largest,
  Date.now(),
);
let served = 0;
let finishSidecarsApplied = 0;
let finishSidecarsIgnored = 0;
// Only this process can own these HTTP waits. Retained inbox files from an
// interrupted process are evidence, not live requests to answer or replay.
const activeRequests = new Set();
let retentionStatus = {
  ...retentionConfig,
  lastRunAt: null,
  filesDeleted: 0,
  bytesDeleted: 0,
  errors: [],
};

function runArchiveRetention(trigger) {
  if (!retentionConfig.enabled) {
    return;
  }
  let result;
  try {
    result = pruneLiveRelayArchive(done, retentionConfig);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    retentionStatus = {
      ...retentionStatus,
      lastRunAt: new Date().toISOString(),
      trigger,
      errors: [message],
    };
    console.error(`[${modelId}] archive retention ${trigger} failed safely: ${message}`);
    return;
  }
  retentionStatus = {
    enabled: result.enabled,
    ttlMs: retentionConfig.ttlMs,
    maxRequests: retentionConfig.maxRequests,
    dryRun: result.dryRun,
    lastRunAt: new Date().toISOString(),
    trigger,
    requestGroupsFound: result.requestGroupsFound,
    requestGroupsSelected: result.requestGroupsSelected,
    filesSelected: result.filesSelected,
    bytesSelected: result.bytesSelected,
    filesDeleted: result.filesDeleted,
    bytesDeleted: result.bytesDeleted,
    ignoredFiles: result.ignoredFiles,
    errors: result.errors,
  };
  const verb = result.dryRun ? "would delete" : "deleted";
  const affectedFiles = result.dryRun ? result.filesSelected : result.filesDeleted;
  const affectedBytes = result.dryRun ? result.bytesSelected : result.bytesDeleted;
  console.log(
    `[${modelId}] archive retention ${trigger}: ${verb} ${affectedFiles} `
      + `file(s), ${affectedBytes} byte(s)`,
  );
  for (const error of result.errors) {
    console.error(`[${modelId}] archive retention error: ${error}`);
  }
}

runArchiveRetention("startup");
const retentionInterval = retentionConfig.enabled
  ? setInterval(() => runArchiveRetention("periodic"), 60 * 60_000)
  : undefined;
retentionInterval?.unref?.();

function writeJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function beginLongJsonResponse(response) {
  if (!response.headersSent) {
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    });
    // JSON permits leading whitespace. Sending it immediately avoids the HTTP
    // client's response-header timeout while a human/API authors a long reply.
    response.write(" ");
  }

  const heartbeat = setInterval(() => {
    if (!response.writableEnded && !response.destroyed) {
      // Keep the response body active without changing the eventual JSON value.
      response.write("\n");
    }
  }, 15_000);
  heartbeat.unref?.();
  return () => clearInterval(heartbeat);
}

function endLongJsonResponse(response, value) {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  if (!response.headersSent) {
    writeJson(response, 200, value);
    return;
  }
  response.end(JSON.stringify(value));
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;
    request.on("data", (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBodyBytes) {
        if (!tooLarge) {
          tooLarge = true;
          const error = new Error(`request body exceeds ${maxBodyBytes} bytes`);
          error.code = "RELAY_BODY_TOO_LARGE";
          reject(error);
        }
        return;
      }
      if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    request.on("end", () => {
      if (!tooLarge) {
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    request.on("error", reject);
  });
}

function renderPrompt(messages) {
  return (Array.isArray(messages) ? messages : [])
    .map((message) => {
      const role = typeof message?.role === "string" ? message.role : "unknown";
      const content = typeof message?.content === "string"
        ? message.content
        : JSON.stringify(message?.content ?? "");
      return `--- ${role} ---\n${content}`;
    })
    .join("\n\n");
}

function archiveRequest(id, suffix = "") {
  const source = path.join(inbox, `req-${id}.json`);
  if (!fs.existsSync(source)) {
    return;
  }
  const tail = suffix ? `-${suffix}` : "";
  fs.renameSync(source, path.join(done, `req-${id}${tail}.json`));
}

// The response has already been read. A writer or scanner may still hold the
// file for a moment on Windows, and a transient EBUSY/EPERM there must not
// end the relay process and fail the workflow call that is already answered.
async function archiveResponse(responsePath, id, signal, deadlineAtMs) {
  const target = path.join(done, `resp-${id}.txt`);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (signal.aborted || Date.now() >= deadlineAtMs) return;
    try {
      fs.renameSync(responsePath, target);
      return;
    } catch (error) {
      if (error?.code !== "EBUSY" && error?.code !== "EPERM" && error?.code !== "EACCES") {
        console.warn(`[${modelId}] resp-${id} could not be archived: ${error?.message ?? error}`);
        return;
      }
      await waitForRelayDelay(Math.min(250, Math.max(0, deadlineAtMs - Date.now())), signal);
    }
  }
  console.warn(`[${modelId}] resp-${id} stayed locked; leaving it in the outbox`);
}

// Switch on only: the sidecar of a response is read once the response is stable (the blind harness writes
// it whole before it links the response) and moved to done/ after the response. A missing, unknown or
// malformed sidecar leaves finish_reason stop.
function takeFinishReasonSidecar(id, text) {
  const finish = readFinishReasonSidecar({ outbox, id, text });
  if (finish.sidecar === "applied") finishSidecarsApplied += 1;
  if (finish.sidecar === "ignored") {
    finishSidecarsIgnored += 1;
    console.warn(`[${modelId}] req-${id} finish-reason sidecar ignored (${finish.reason}); finish_reason stop`);
  }
  return finish;
}

async function waitForResponse(id, signal, waitPolicy, requestSha256) {
  const responsePath = path.join(outbox, `resp-${id}.txt`);
  const result = await waitForLiveRelayResponseFile({
    responsePath,
    deadlineAtMs: waitPolicy.finalDeadlineAtMs,
    pollMs,
    signal,
    readFailure: () => readRelayFailure({ outbox, done, id, model: modelId, requestSha256 }),
  });
  if (result.status === "terminal_conflict") return { technicalConflict: true };
  if (result.status === "author_failed") {
    // Archive trouble cannot turn a known technical notification into another
    // long wait. The immutable claim and any unarchived file remain evidence.
    try { fs.renameSync(result.failure.file, path.join(done, relayFailureName(id))); }
    catch { console.warn(`[${modelId}] req-${id} technical failure archive retained in outbox`); }
    try { archiveRequest(id, "author_failed"); }
    catch { console.warn(`[${modelId}] req-${id} technical failure request archive retained in inbox`); }
    return { technicalFailure: true, ...(result.failure.outcomeUnknown ? { outcomeUnknown: true } : {}),
      ...(result.failure.cooperativeNoAnswer ? { cooperativeNoAnswer: result.failure.cooperativeNoAnswer } : {}) };
  }
  if (result.status !== "response") {
    archiveRequest(id, result.status);
    return null;
  }
  const finish = finishReasonSidecar.enabled ? takeFinishReasonSidecar(id, result.text) : null;
  await archiveResponse(responsePath, id, signal, waitPolicy.finalDeadlineAtMs);
  if (finish && finish.sidecar !== "absent") {
    const archived = archiveFinishReasonSidecar({ outbox, done, id });
    if (!archived.archived) console.warn(`[${modelId}] resp-${id} finish-reason sidecar left in the outbox (${archived.reason})`);
  }
  const status = signal.aborted ? "aborted"
    : Date.now() >= waitPolicy.finalDeadlineAtMs ? "timeout" : "";
  archiveRequest(id, status);
  return status ? null : { text: result.text, finishReason: finish?.finishReason === "length" ? "length" : null };
}

function requestStatus() {
  const sortNames = (names) => names.sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  return {
    pending: sortNames([...activeRequests]),
    orphaned: sortNames(fs.readdirSync(inbox)
      .filter((name) => /^req-\d+\.json$/i.test(name) && !activeRequests.has(name))),
  };
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

  if (request.method === "GET" && requestUrl.pathname === "/__status") {
    writeJson(response, 200, {
      mode: "human_in_the_loop",
      model: modelId,
      displayName,
      ...requestStatus(),
      served,
      runtimeRoot,
      timeouts: timeoutConfig,
      retention: retentionStatus,
      ...(finishReasonSidecar.enabled ? {
        finishReasonSidecar: {
          enabled: true,
          source: finishReasonSidecar.source,
          schemaVersion: FINISH_REASON_SIDECAR_SCHEMA,
          applied: finishSidecarsApplied,
          ignored: finishSidecarsIgnored,
        },
      } : {}),
    });
    return;
  }

  if (request.method === "GET" && requestUrl.pathname === "/v1/models") {
    writeJson(response, 200, {
      object: "list",
      data: [{ id: modelId, object: "model", owned_by: "local-human-relay" }],
    });
    return;
  }

  if (request.method !== "POST" || requestUrl.pathname !== "/v1/chat/completions") {
    writeJson(response, 404, { error: { message: "not found", type: "invalid_request_error" } });
    return;
  }

  const declaredBodyBytes = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declaredBodyBytes) && declaredBodyBytes > maxBodyBytes) {
    request.resume();
    writeJson(response, 413, {
      error: {
        message: `request body exceeds the Codex Live relay limit of ${maxBodyBytes} bytes`,
        type: "request_too_large",
      },
    });
    return;
  }

  let payload;
  let waitPolicy;
  try {
    payload = JSON.parse(await readRequestBody(request));
    waitPolicy = resolveLiveRelayWaitPolicy({
      headers: request.headers,
      remoteAddress: request.socket.remoteAddress,
      originalWaitMs: waitLimitMs,
    });
  } catch (error) {
    if (!response.writableEnded && !response.destroyed) {
      const statusCode = error?.code === "RELAY_BODY_TOO_LARGE" ? 413 : 400;
      writeJson(response, statusCode, {
        error: { message: `bad request: ${error instanceof Error ? error.message : String(error)}` },
      });
    }
    return;
  }

  // A client can disappear while its body is arriving. Do not create an orphan
  // inbox request when it has already closed before the response wait starts.
  if (request.aborted || response.destroyed) return;

  const abortController = new AbortController();
  const { signal } = abortController;
  request.once("aborted", () => abortController.abort());
  response.once("close", () => {
    if (!response.writableEnded) abortController.abort();
  });

  counter += 1;
  const id = String(counter).padStart(6, "0");
  const prompt = renderPrompt(payload.messages);
  const requestArtifact = {
    id,
    receivedAt: new Date(waitPolicy.acceptedAtMs).toISOString(),
    relayModel: modelId,
    requestedModel: payload.model,
    waitPolicy,
    request: payload,
    prompt,
    responseInstructions: {
      path: path.join(outbox, `resp-${id}.txt`),
      format: "Write the raw assistant response only. It may itself be JSON or LaTeX as requested by the prompt.",
    },
  };
  const requestArtifactBytes = `${JSON.stringify(requestArtifact, null, 2)}\n`;
  fs.writeFileSync(
    path.join(inbox, `req-${id}.json`),
    requestArtifactBytes,
    "utf8",
  );
  console.log(`[${modelId}] req-${id} queued (${prompt.length} characters)`);

  const requestName = `req-${id}.json`;
  activeRequests.add(requestName);
  let answer;
  let stopHeartbeat;
  try {
    stopHeartbeat = beginLongJsonResponse(response);
    answer = await waitForResponse(id, signal, waitPolicy, createHash("sha256").update(requestArtifactBytes).digest("hex"));
  } finally {
    stopHeartbeat?.();
    activeRequests.delete(requestName);
  }
  if (signal.aborted || response.destroyed) {
    console.log(`[${modelId}] req-${id} client aborted`);
    return;
  }
  if (answer === null) {
    endLongJsonResponse(response, {
      error: {
        message: `Codex Live timed out waiting for resp-${id}.txt. Keep this Codex task active and ask Codex to answer the pending relay request.`,
        type: "live_relay_timeout",
      },
    });
    console.log(`[${modelId}] req-${id} timed out`);
    return;
  }
  if (answer.technicalFailure || answer.technicalConflict) {
    endLongJsonResponse(response, relayFailureError(answer.technicalConflict === true,
      answer.cooperativeNoAnswer ? "cooperative_no_answer" : answer.outcomeUnknown ? "outcome_unknown" : "terminal_failed", answer.cooperativeNoAnswer));
    console.log(`[${modelId}] req-${id} technical terminal notification; ${answer.cooperativeNoAnswer ? "cooperative no deliverable answer (usage unknown)" : "outcome unknown"}`);
    return;
  }

  served += 1;
  endLongJsonResponse(response, humanRelayCompletion({
    id: `chatcmpl-${modelId}-${id}`,
    model: payload.model ?? modelId,
    text: answer.text,
    ...(answer.finishReason ? { finishReason: answer.finishReason } : {}),
  }));
  console.log(`[${modelId}] req-${id} served (${answer.text.length} characters)`
    + (answer.finishReason ? `, finish_reason ${answer.finishReason}` : ""));
});

server.requestTimeout = 0;
// This is an idle-socket timer, kept alive by JSON-whitespace heartbeats. The
// per-request immutable file-wait deadline (and client abort) remains the final
// boundary; an explicit local ceiling does not globally lengthen this default.
server.timeout = waitLimitMs + LIVE_RELAY_SOCKET_MARGIN_MS;
server.listen(port, "127.0.0.1", () => {
  console.log(`[${modelId}] ${displayName} relay listening on http://127.0.0.1:${port}/v1`);
  console.log(`[${modelId}] runtime inbox: ${inbox}`);
  if (finishReasonSidecar.enabled) {
    console.log(`[${modelId}] finish-reason sidecar on (${finishReasonSidecar.source}): a response with a valid outbox/resp-<id>.finish.json is returned with finish_reason length`);
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
