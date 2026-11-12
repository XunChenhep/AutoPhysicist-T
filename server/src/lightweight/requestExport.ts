// Request package export (implementation plan M4 item 5; charter 10 "diagnostics and handover: request
// package export"). The same function serves the engine, tests and the future interface export: a
// package is exactly the bytes the call's request carried (calls/<callId>/request.md is what was sent
// or handed to the manual author, read back byte for byte), its input inventory and its call record.
// Nothing else goes into it: no model configuration, no API key or environment value, no author
// setting (such as an e-mail address), no other task file. The export only reads; it never writes,
// sends, resumes or turns Auto on (charter 9.3).
import { createHash } from "node:crypto";
import { callPaths } from "./calls.js";
import { CALL_ID_PATTERN } from "./state.js";
import { FileRunStore } from "./store.js";

export const REQUEST_PACKAGE_FILES = ["request.md", "inputs.json", "meta.json"] as const;
export type RequestPackageFileName = typeof REQUEST_PACKAGE_FILES[number];

export interface RequestPackageFile { name: RequestPackageFileName; path: string; bytes: Buffer; sha256: string }
export interface RequestPackage { taskId: string; callId: string; files: RequestPackageFile[] }

/** A package cannot be exported: the call id is not one, or its request files are not on disk (yet). */
export class RequestPackageUnavailable extends Error {
  constructor(message: string, readonly callId: string) { super(message); this.name = "RequestPackageUnavailable"; }
}

/**
 * The request package of a call: request.md, inputs.json and meta.json exactly as saved. A call that
 * was only planned (no request files yet) has no package; its request is written when the call is
 * prepared, before it is sent (file-handoff.md section 4).
 */
export async function exportRequestPackage(task: string | FileRunStore, callId: string): Promise<RequestPackage> {
  if (typeof callId !== "string" || !CALL_ID_PATTERN.test(callId)) throw new RequestPackageUnavailable(`${JSON.stringify(callId)} is not a call id (call-<uuid>).`, String(callId));
  const store = typeof task === "string" ? new FileRunStore(task) : task;
  const paths = callPaths(callId);
  const sources: Record<RequestPackageFileName, string> = { "request.md": paths.request, "inputs.json": paths.inputs, "meta.json": paths.meta };
  const absent: string[] = [];
  for (const name of REQUEST_PACKAGE_FILES) if (!await store.exists(sources[name])) absent.push(sources[name]);
  if (absent.length) throw new RequestPackageUnavailable(`Call ${callId} has no request package: ${absent.join(", ")} ${absent.length === 1 ? "is" : "are"} not on disk.`, callId);
  const files: RequestPackageFile[] = [];
  for (const name of REQUEST_PACKAGE_FILES) {
    const bytes = await store.readBytes(sources[name]);
    files.push({ name, path: sources[name], bytes, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  return { taskId: store.root.split(/[\\/]/).at(-1)!, callId, files };
}
