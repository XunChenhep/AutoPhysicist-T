import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4MockProvider, type V4MockScenario } from "../src/v4/mockProvider.js";
import { createV4Router } from "../src/v4/routes.js";
import { projectFinalDelivery, type V4FinalDelivery, type V4SessionList } from "../src/v4/workspaceViews.js";
import type { V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext, compact = false) {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-workspace-"));
  const raw = new V4SessionStore(path.join(temporaryRoot, "sessions"));
  const blobs = new V4BlobStore({ rootPath: path.join(temporaryRoot, "blobs") });
  const store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  const provider = new V4MockProvider();
  const controller = new V4Controller({ store, provider });
  const app = express();
  app.use(express.json());
  app.use("/api/v4", createV4Router(controller));
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    void _next; // Express identifies error middleware by its four-argument arity.
    response.status(500).json({ error: error.message, unhandled: true });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  t.after(async () => {
    controller.dispose();
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
    assert.equal(path.dirname(path.resolve(temporaryRoot)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temporaryRoot).startsWith("ap-v4-workspace-"));
    await fs.rm(temporaryRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const request = (url: string, body?: unknown) => fetch(`${baseUrl}${url}`, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const create = (scenario: V4MockScenario = "success") => controller.create({ seed: { scenario }, limits: { retryBackoffMs: 0 } });
  const journal = async (id: string) => {
    const directory = path.join(raw.rootPath, id);
    return Promise.all((await fs.readdir(directory)).sort().map(async name => ({ name, bytes: (await fs.readFile(path.join(directory, name))).toString("base64") })));
  };
  return { temporaryRoot, raw, blobs, store, provider, controller, request, create, journal };
}

test("workspace: missing-root list and missing delivery are passive, bounded DTOs and never initialize storage", async t => {
  const f = await fixture(t, true);
  for (let i = 0; i < 2; i++) {
    const reply = await f.request("/sessions");
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: [], issues: [] });
  }
  for (const suffix of ["final-delivery", "final-delivery.txt"]) assert.equal((await f.request(`/sessions/v4-missing/${suffix}`)).status, 404);
  await assert.rejects(fs.stat(f.raw.rootPath), { code: "ENOENT" });
  await assert.rejects(fs.stat(f.blobs.rootPath), { code: "ENOENT" });
  assert.equal(f.provider.calls.length, 0);
});

test("workspace: compact listing verifies revision metadata without hydrating blobs, exporting source bytes or changing journals", async t => {
  const f = await fixture(t, true);
  const session = await f.controller.create({ seed: { scenario: "success", privateSourceText: "DO-NOT-LIST-SECRET ".repeat(2000) } });
  let blobReads = 0;
  const original = f.blobs.readMany.bind(f.blobs);
  f.blobs.readMany = async (...args) => { blobReads++; return original(...args); };
  const before = await f.journal(session.id);
  const response = await f.request("/sessions");
  const result = await response.json() as V4SessionList;
  assert.equal(response.status, 200);
  assert.equal(result.sessions[0].id, session.id);
  assert.equal(result.sessions[0].title, session.id);
  assert.equal(result.sessions[0].artifactCount, 1);
  assert.equal(result.sessions[0].totalRequests, 0);
  assert.equal(result.integrityScope, "revision_metadata_only");
  assert.equal(blobReads, 0);
  assert.ok(!JSON.stringify(result).includes("DO-NOT-LIST-SECRET"));
  assert.ok(!JSON.stringify(result).includes(f.temporaryRoot));
  assert.deepEqual(await f.journal(session.id), before);
  assert.equal(f.provider.calls.length, 0);
});

test("workspace: corrupt revision stays visible as an issue next to healthy tasks, with no path leakage or auto recovery", async t => {
  const f = await fixture(t);
  const good = await f.create(); const bad = await f.create();
  const filename = path.join(f.raw.rootPath, bad.id, "revision-0.json");
  const record = JSON.parse(await fs.readFile(filename, "utf8"));
  record.session.totalRequests = 999;
  await fs.writeFile(filename, JSON.stringify(record));
  const before = await f.journal(bad.id);
  const response = await f.request("/sessions");
  const result = await response.json() as V4SessionList;
  assert.equal(response.status, 200);
  assert.deepEqual(result.sessions.map(session => session.id), [good.id]);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].sessionId, bad.id);
  assert.equal(result.issues[0].code, "integrity_error");
  assert.ok(!JSON.stringify(result).includes(f.temporaryRoot));
  const delivery = await f.request(`/sessions/${bad.id}/final-delivery`);
  assert.equal(delivery.status, 500);
  const failure = await delivery.json();
  assert.equal(failure.code, "v4_store_integrity_error");
  assert.ok(!JSON.stringify(failure).includes(f.temporaryRoot));
  assert.deepEqual(await f.journal(bad.id), before);
  assert.equal(f.provider.calls.length, 0);
});

test("workspace: malformed journal, empty task directory and unsafe v4 file entries are explicit issues", async t => {
  const f = await fixture(t);
  const session = await f.create();
  await fs.writeFile(path.join(f.raw.rootPath, session.id, "revision-999.json"), "{}");
  await fs.mkdir(path.join(f.raw.rootPath, "v4-empty"));
  await fs.writeFile(path.join(f.raw.rootPath, "v4-file"), "not a session directory");
  const result = await (await f.request("/sessions")).json() as V4SessionList;
  assert.equal(result.sessions.length, 0);
  assert.deepEqual(new Set(result.issues.map(issue => issue.sessionId)), new Set([session.id, "v4-empty", "v4-file"]));
});

test("workspace: oversize journal is not read unbounded or hidden as a successful empty list", async t => {
  const f = await fixture(t);
  const session = await f.create();
  await fs.truncate(path.join(f.raw.rootPath, session.id, "revision-0.json"), 64 * 1024 * 1024 + 1);
  const result = await (await f.request("/sessions")).json() as V4SessionList;
  assert.equal(result.sessions.length, 0);
  assert.equal(result.issues[0].sessionId, session.id);
});

test("workspace: active delivery is only progress, not an invented final scientific report", async t => {
  const f = await fixture(t); const session = await f.create(); const before = await f.journal(session.id);
  const response = await f.request(`/sessions/${session.id}/final-delivery`);
  assert.equal(response.status, 200);
  const delivery = await response.json() as V4FinalDelivery;
  assert.equal(delivery.status, "in_progress");
  assert.equal(delivery.terminalKind, null); assert.equal(delivery.reportText, null);
  assert.equal(delivery.scientificFinalReport, null); assert.equal(delivery.scientificFinalReportExecuted, false);
  assert.deepEqual(delivery.claims, []); assert.deepEqual(delivery.limitations, []);
  assert.equal(delivery.publicationReady, false); assert.equal(delivery.stages.length, 25);
  assert.equal((await f.request(`/sessions/${session.id}/final-delivery.txt`)).status, 409);
  assert.deepEqual(await f.journal(session.id), before);
  assert.equal(f.provider.calls.length, 0);
});

for (const [scenario, terminalKind] of [["success", "manuscript_candidate"], ["missing_evidence", "evidence_insufficient"],
  ["invalid_premise", "invalid_premise"], ["permanent_failure", "technical_stop"], ["cancel", "cancelled"]] as const) {
  test(`workspace: ${terminalKind} has an honest immutable final delivery and continued/replayed reads use no additional calls`, async t => {
    const f = await fixture(t); const created = await f.create(scenario === "cancel" ? "success" : scenario);
    const command = { requestId: "finish-task", action: scenario === "cancel" ? "stop" as const : "auto" as const };
    const terminal = await f.controller.command(created.id, command);
    assert.equal(terminal.terminal?.kind, terminalKind);
    const before = await f.journal(created.id); const calls = f.provider.calls.length;
    for (let i = 0; i < 2; i++) {
      const response = await f.request(`/sessions/${created.id}/final-delivery`);
      assert.equal(response.status, 200);
      const delivery = await response.json() as V4FinalDelivery;
      assert.equal(delivery.status, "closed"); assert.equal(delivery.terminalKind, terminalKind);
      assert.equal(delivery.controlReportText, terminal.terminal!.reportText);
      assert.equal(delivery.publicationReady, false);
      assert.equal(new Set([...delivery.execution.executedStageIds, ...delivery.execution.skippedStageIds, ...delivery.execution.notExecutedStageIds]).size, 25);
      assert.equal(delivery.scientificFinalReportExecuted, scenario === "success");
      assert.equal(Boolean(delivery.scientificFinalReport), scenario === "success");
      assert.match(delivery.reportText!, /Read-only control projection/);
      if (scenario !== "success") {
        assert.match(delivery.reportText!, /not executed; no scientific report produced/);
        assert.ok(delivery.execution.notExecutedStageIds.includes("final_report"));
        assert.deepEqual(delivery.claims, []);
      }
      const download = await f.request(`/sessions/${created.id}/final-delivery.txt`);
      assert.equal(download.status, 200); assert.equal(await download.text(), delivery.reportText);
      assert.match(download.headers.get("content-disposition")!, /attachment/);
      await f.request("/sessions");
      assert.deepEqual(await f.controller.command(created.id, command), terminal);
      assert.deepEqual(await f.controller.command(created.id, { requestId: `continue-after-terminal-${i}`, action: "continue" }), terminal);
    }
    assert.equal(f.provider.calls.length, calls);
    assert.equal((await f.controller.read(created.id))!.totalRequests, terminal.totalRequests);
    assert.deepEqual(await f.journal(created.id), before);
  });
}

test("workspace: final projection copies only accepted actual claims and limitations and never mutates artifacts", async t => {
  const f = await fixture(t); const session = await f.create();
  const projected = structuredClone(session) as V4Session;
  const final = { id: "actual-final", stageId: "final_report", kind: "final_report", sha256: "b".repeat(64), author: "simulated_api" as const,
    content: { report: "The bounded authored report.", retainedClaimIds: ["C1"], limitations: ["No new live retrieval."], publicationReady: false } };
  projected.artifacts.push(final);
  const withoutAcceptance = projectFinalDelivery(projected);
  assert.equal(withoutAcceptance.scientificFinalReport, null); assert.deepEqual(withoutAcceptance.claims, []);
  // An accepted early-closing scientific artifact is still accepted even when
  // terminalization truthfully marks the originating stage failed.
  projected.stages.final_report.status = "failed";
  projected.stages.final_report.acceptedArtifactIds.push(final.id);
  const before = structuredClone(projected);
  const delivery = projectFinalDelivery(projected);
  assert.deepEqual(delivery.claims, [{ claimId: "C1", sourceArtifactId: final.id, designation: "retained_by_authored_final_report" }]);
  assert.deepEqual(delivery.limitations, ["No new live retrieval."]);
  assert.deepEqual(delivery.scientificFinalReport?.content, final.content);
  delivery.scientificFinalReport!.content.report = "caller changed copy";
  assert.deepEqual(projected, before);
});

test("workspace: nested router validates its own session parameter", async t => {
  const f = await fixture(t);
  for (const id of ["legacy-task", "v4-%2e%2e", "v4-unsafe%5Csecret"]) {
    assert.equal((await f.request(`/sessions/${id}/final-delivery`)).status, 400);
    assert.equal((await f.request(`/sessions/${id}/final-delivery.txt`)).status, 400);
  }
  await assert.rejects(fs.stat(f.raw.rootPath), { code: "ENOENT" });
});
