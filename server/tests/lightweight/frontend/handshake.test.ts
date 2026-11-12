// M6 (plan M6 item 3; FP-E04, UI-02): a failed release handshake of the page. src/v4OriginalApi.ts keeps the
// mismatch for the lightweight task in the page address (?session=lw-…) in the page's storage and, after the
// next handshake that passes, records it in that task's run/events.jsonl (source: handshake), where it is
// counted with the technical conditions. Without an lw task in the address, or with the flag off, it is only
// shown. The page globals the data layer reads (location, localStorage) are installed before the page modules
// are imported: the page's client takes its storage when its module loads. The lightweight routes are the
// real service (the M5 HTTP harness); the legacy endpoints are stubs. Nothing leaves the process.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

class MemoryStorage {
  private readonly items = new Map<string, string>();
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void { this.items.set(key, String(value)); }
  removeItem(key: string): void { this.items.delete(key); }
}
const storage = new MemoryStorage();
const page = { href: "http://127.0.0.1/" };
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "location", { value: page, configurable: true });
const { originalWorkspaceFetch } = await import("../../../../src/v4OriginalApi.js");
const { RELEASE_MISMATCH_STORAGE_KEY } = await import("../../../../src/lightweight/client.js");

const OTHER_RELEASE = `${"0".repeat(63)}1`;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const stored = () => JSON.parse(storage.getItem(RELEASE_MISMATCH_STORAGE_KEY) ?? "[]") as Array<{ taskId: string; source: string; backendRelease: string | null; recordId: string }>;

interface Backend { mismatch: boolean; lightweightFlow: boolean; lightweightWrites: string[] }
/** The page's transport: lightweight routes to the harness, the configuration and the legacy lists from stubs. */
function install(t: TestContext, h: Harness): Backend {
  const backend: Backend = { mismatch: false, lightweightFlow: true, lightweightWrites: [] };
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    if (url.startsWith(`${LW}/`)) {
      if (method !== "GET") backend.lightweightWrites.push(`${method} ${url}`);
      return real(`${h.base}${url}`, init);
    }
    if (url === "/api/v4/workspace/config") {
      const releaseContract = backend.mismatch ? { ...FRONTEND_RELEASE_CONTRACT, fingerprint: OTHER_RELEASE, sourceFingerprint: OTHER_RELEASE } : FRONTEND_RELEASE_CONTRACT;
      return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {}, releaseContract, workspaceProjects: true,
        ...(backend.lightweightFlow ? { lightweightFlow: true } : {}) });
    }
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    throw new Error(`Unexpected transport in the handshake test: ${method} ${url}`);
  });
  return backend;
}
async function frontendMismatches(h: Harness, taskId: string) {
  const events = (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body as { events: Array<Record<string, unknown>>; countsByClass: Record<string, number> };
  return { records: events.events.filter(event => event.kind === "technical_pause" && event.cause === "identity_mismatch" && event.scope === "frontend"),
    technical: events.countsByClass.technical_condition ?? 0 };
}

test("FP-E04 a failed handshake while ?session=lw-… is open is kept for that task and recorded (source: handshake) after the next handshake that passes; otherwise it is only shown", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const backend = install(t, h);
  backend.mismatch = true;

  // Flag off: the mismatch is shown (the bootstrap fails as before) and nothing is kept.
  backend.lightweightFlow = false;
  page.href = `http://127.0.0.1/?session=${taskId}`;
  await assert.rejects(originalWorkspaceFetch("/api/bootstrap"), /The frontend and backend do not match/);
  assert.deepEqual(stored(), []);
  backend.lightweightFlow = true;
  // No lightweight task in the address (none, or a legacy id): shown only (M6 part B decision 7).
  for (const href of ["http://127.0.0.1/", "http://127.0.0.1/?session=v4-00000000-0000-4000-8000-0000000000aa"]) {
    page.href = href;
    await assert.rejects(originalWorkspaceFetch("/api/bootstrap"), /The frontend and backend do not match/);
    assert.deepEqual(stored(), [], href);
  }

  // The page opens the lw task against another release: the bootstrap fails and the mismatch is kept for that task.
  page.href = `http://127.0.0.1/?session=${encodeURIComponent(taskId)}`;
  await assert.rejects(originalWorkspaceFetch("/api/bootstrap"), /The frontend and backend do not match/);
  const [kept] = stored();
  assert.deepEqual([stored().length, kept.taskId, kept.source, kept.backendRelease], [1, taskId, "handshake", OTHER_RELEASE]);
  assert.deepEqual(backend.lightweightWrites, [], "nothing is written while the releases differ");
  assert.deepEqual(await frontendMismatches(h, taskId), { records: [], technical: 0 });

  // The matching backend is back: the handshake passes and the kept mismatch is recorded once in the task's events.
  backend.mismatch = false;
  const booted = await (await originalWorkspaceFetch("/api/bootstrap")).json() as { lightweightFlow?: boolean };
  assert.equal(booted.lightweightFlow, true);
  let recorded = await frontendMismatches(h, taskId);
  for (let waited = 0; !recorded.records.length; waited += 10) {
    assert.ok(waited < 5000, "the mismatch is recorded after the handshake passes");
    await new Promise(resolve => setTimeout(resolve, 10));
    recorded = await frontendMismatches(h, taskId);
  }
  assert.deepEqual(backend.lightweightWrites, [`POST ${LW}/tasks/${taskId}/release-mismatch`]);
  assert.equal(recorded.records.length, 1);
  assert.deepEqual([recorded.records[0].source, recorded.records[0].recordId, recorded.technical], ["handshake", kept.recordId, 1]);
  assert.match(String(recorded.records[0].detail), /the release handshake failed/);
  // The service records the mismatch before it answers, so the events can show it a moment before the page has read
  // the answer and cleared its storage: wait for the page too.
  for (let waited = 0; stored().length; waited += 10) {
    assert.ok(waited < 5000, "a recorded mismatch leaves the page's storage");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  // A further handshake sends nothing more.
  await originalWorkspaceFetch("/api/bootstrap");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(backend.lightweightWrites.length, 1);
  assert.equal((await frontendMismatches(h, taskId)).technical, 1);
});
