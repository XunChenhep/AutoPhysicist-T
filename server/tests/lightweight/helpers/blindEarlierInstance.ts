// An earlier blind instance as prepare-run.mjs and a finished blind run leave one (M10b preparation; moved here from
// blindCarry.test.ts in the M11b fix of the tool-offering self-test, which carries such an instance's task as run-04 does): one
// constructed task (a synthetic source note, no real paper) whose first request the real engine sent to the real relay (127.0.0.1,
// port taken from port 0), a blind run took in, a scripted Plan author answered, and the answer was published and audited; audit-final
// passed; then the relay and the service stopped. The instance records name ports on which nothing listens. No model is called.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { BLIND_MODEL, constructedTaskInput, loadBlind, readAllParts, relayService, startRelay, waitForInbox, writeTranscript } from "./blindHarness.js";
import { tempDirectory } from "./taskFixture.js";

const RECORDS = ".lightweight-instance";

/** A port the OS gave for port 0 and that was closed again (nothing listens on it). */
export async function freePort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

/** Every entry below root without following links: files with size, sha256 and mtime, directories, links (what "never written" is checked against). */
export async function treeSnapshot(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (directory: string, prefix: string) => {
    for (const name of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, name), rel = prefix ? `${prefix}/${name}` : name;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) out.set(rel, `link ${await fs.readlink(full)}`);
      else if (info.isDirectory()) { out.set(rel, "dir"); await walk(full, rel); }
      else out.set(rel, `file ${info.size} ${createHash("sha256").update(await fs.readFile(full)).digest("hex")} ${info.mtimeMs}`);
    }
  };
  await walk(root, "");
  return out;
}

export interface Earlier { root: string; earlier: string; appData: string; tasksRoot: string; taskId: string; callIds: string[]; blindRun: string; auditFile: string; otherTask: string }

/** An earlier instance as run-01 left it: one task delivered through a blind run whose audit-final passed, services stopped. */
export async function earlierInstance(t: TestContext): Promise<Earlier> {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const earlier = path.join(root, "earlier");
  const appData = path.join(earlier, "app-data");
  const runtime = path.join(appData, "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const service = relayService(appData, relay.origin);
  await service.start();
  let disposed = false;
  const dispose = async () => { if (disposed) return; disposed = true; await service.idle().catch(() => undefined); service.dispose(); };
  t.after(dispose);
  const created = await service.create(constructedTaskInput("Carried task"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  assert.ok((await service.setBoundary(taskId, { stopAfterStageId: "reference_intake" })).ok);
  assert.ok((await service.advance(taskId, {})).ok);
  await waitForInbox(runtime, 1);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  const claude = path.join(root, "claude-projects");
  const blindRun = path.join(root, "earlier-blind");
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 5 });
  await harness.beginEpoch(blindRun, { label: "coordinator-1" });
  assert.equal((await harness.intake(blindRun, { epoch: 1 })).queued.length, 1);
  const { spawn } = await harness.claim(blindRun, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: spawn.prompt, tools: await readAllParts(path.join(blindRun, "packets", "req-0001")),
    finalText: "The carried stage's answer.\n" });
  await harness.publish(blindRun, { epoch: 1, req: "req-0001" });
  await service.idle(taskId);
  await harness.audit(blindRun, { epoch: 1, req: "req-0001" });
  const final = await harness.auditFinal(blindRun);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest?.[0]?.findings ?? final));
  await relay.stop();
  await dispose();
  const state = JSON.parse(await fs.readFile(path.join(tasksRoot, taskId, "run", "state.json"), "utf8"));
  assert.deepEqual([state.machine.kind, state.openCall], ["waiting_user", null], JSON.stringify(state.machine));
  // The records of an instance prepared by prepare-run.mjs, and what a carry leaves behind.
  await fs.mkdir(path.join(earlier, RECORDS), { recursive: true });
  await fs.writeFile(path.join(earlier, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target: earlier, blindRun,
    ports: { frontend: await freePort(), backend: await freePort(), relay: relay.port } }));
  await fs.writeFile(path.join(earlier, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: "f".repeat(64) } } }));
  const otherTask = `lw-${randomUUID()}`;
  for (const [relative, text] of [["model-key.bin", "not a real key"], ["settings.json", "{}"], ["sessions/s1.json", "{}"], ["uploads/u.txt", "upload"], ["sandboxes/sb/x.txt", "sandbox"],
    ["lightweight/model-limits.json", "{\"schemaVersion\":1,\"models\":{}}"], [`lightweight/tasks/${otherTask}/task.json`, "{}"],
    ["lightweight/cache/search/0123abcd/response.bin", "cached search response"], ["lightweight/cache/acquire/4567ef01/meta.json", "{\"cached\":true}"]] as const) {
    await fs.mkdir(path.dirname(path.join(appData, relative)), { recursive: true });
    await fs.writeFile(path.join(appData, relative), text);
  }
  const callIds = (await fs.readdir(path.join(tasksRoot, taskId, "calls"))).filter(name => name.startsWith("call-")).sort();
  assert.ok(callIds.length >= 1);
  return { root, earlier, appData, tasksRoot, taskId, callIds, blindRun, auditFile: final.file, otherTask };
}
