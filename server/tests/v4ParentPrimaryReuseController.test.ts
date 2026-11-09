/** Synthetic local integration only. Loopback HTTP is permitted; external HTTP, providers and credentials are forbidden. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore, V4BlobIntegrityError } from "../src/v4/blobStore.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { validatedFullTextResources, readResourceFiles } from "../src/v4/fullTextResources.js";
import { validatedReadingNotes } from "../src/v4/fullTextReading.js";
import { selectResearchContext } from "../src/v4/researchContext.js";
import { dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import { buildParentPrimaryReuseArtifacts, createParentPrimaryBindingRecords } from "../src/v4/parentPrimaryReuse.js";
import { parentPrimaryFixture, rehashPrimaryArtifact } from "./helpers/v4ParentPrimaryReuseFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import { engine } from "./helpers/v4FullTextResourceFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext, options: { childClaim?: "missing" | "mismatched" } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "v4-parent-primary-controller-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(directory, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(directory, "blobs") }) });
  const controllers: V4Controller[] = [];
  let preparations = 0, dispatches = 0, credentials = 0;
  let closeServer = async () => {}, disposeRuntime = () => {};
  t.after(async () => {
    await closeServer(); disposeRuntime(); controllers.forEach(value => value.dispose());
    assert.equal(preparations, 0); assert.equal(dispatches, 0); assert.equal(credentials, 0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^v4-parent-primary-controller-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    preparations++; return manualResearchProtocol.prepare(request);
  } };
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async () => {
      dispatches++; throw new Error("Synthetic parent-primary fixture forbids model dispatch.");
    } } });
    controllers.push(controller); return controller;
  };
  const controller = restart();
  const base = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-parent-primary-author"), dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const primary = await parentPrimaryFixture(base);
  await store.commit(base.id, base.revision, primary.parent);
  const parent = (await controller.read(base.id))!;
  const projects = new V4WorkspaceProjects(path.join(directory, "projects"));
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(directory, "metadata") });
  const driver = new V4AutomaticDriver({ rootPath: path.join(directory, "automatic"), controller, readModels: async () => [], resolveModel: async () => {
    credentials++; throw new Error("Synthetic parent-primary fixture forbids credentials.");
  } });
  const runtime = new V4OriginalWorkspaceRuntime({ controller, projects, metadata, driver, readModels: async () => [], workspacePath: async () => directory });
  disposeRuntime = () => runtime.dispose();
  const project = await projects.create(directory, parent.id);
  const receipt = await projects.blobs.put(parent.id, Buffer.from(primary.outcomeJson));
  assert.deepEqual(receipt, primary.claim.receipt);
  await projects.update(parent.id, project.revision, value => { value.title = "Synthetic parent primary reuse"; value.retrievalClaims = [structuredClone(primary.claim)]; });
  const forkInput = { expectedRevision: parent.revision, requestId: "synthetic-parent-primary-route-fork", fromStageId: "research_target_contract" };
  const child = options.childClaim
    ? await controller.createForkedCheckpoint(parent.id, forkInput)
    : (await runtime.createForkedCheckpoint(parent.id, forkInput)).session!;
  if (options.childClaim) {
    const project = await projects.create(directory, child.id);
    if (options.childClaim === "mismatched") {
      const wrong = structuredClone(primary.claim); wrong.checkpointFingerprint = "e".repeat(64);
      await projects.blobs.put(child.id, Buffer.from(primary.outcomeJson));
      await projects.update(child.id, project.revision, value => { value.retrievalClaims = [wrong]; });
    }
  }
  const input = { ...primary.input, expectedRevision: child.revision, sourceSessionId: parent.id, sourceRevision: parent.revision,
    sourceSnapshotSha256: child.forkedFrom!.sourceSnapshotSha256 };
  const app = express(); app.use(express.json({ limit: "4mb" })); app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(runtime));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  closeServer = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4/workspace/projects/${child.id}`;
  const request = async (body?: unknown) => {
    const response = await fetch(`${url}${body === undefined ? "" : "/parent-primary-reuse"}`,
      body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as { session?: V4Session; runtime?: { busy: boolean; autoResearchEnabled: boolean }; error?: string } };
  };
  const blobPath = (ownerId = child.id) => path.join(projects.blobs.rootPath, ownerId, `${receipt.sha256}.blob`);
  return { directory, store, controller, restart, primary, parent, child, projects, metadata, driver, runtime, input, request, blobPath, receipt };
}

function unchangedOperationState(before: V4Session, after: V4Session) {
  const expected = structuredClone(before), actual = structuredClone(after);
  delete (expected as Partial<V4Session>).artifacts; delete (actual as Partial<V4Session>).artifacts;
  delete (expected as Partial<V4Session>).revision; delete (actual as Partial<V4Session>).revision;
  assert.deepEqual(actual, expected, "Admission changes only immutable artifacts and the saved revision.");
  assert.deepEqual(after.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.equal(after.status, "paused"); assert.equal(after.forwardOperatorPaused, true);
  assert.equal(after.totalRequests, 0); assert.deepEqual(after.attempts, []); assert.deepEqual(after.commands, []);
}

test("HTTP trusted parent primary reuse persists complete available-not-read resources without changing science, pause or allowances", async t => {
  const f = await fixture(t), projectBefore = await f.projects.read(f.child.id), parentProjectBefore = await f.projects.read(f.parent.id);
  const automaticBefore = await f.driver.read(f.child.id), metadataBefore = await f.metadata.read();
  assert.equal(validatedFullTextResources(f.child.artifacts).length, 0);
  assert.deepEqual((await f.request()).body.session, f.child);
  const response = await f.request(f.input);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const admitted = response.body.session!;
  unchangedOperationState(f.child, admitted); assert.equal(admitted.revision, f.child.revision + 1);
  assert.equal(response.body.runtime!.busy, false); assert.equal(response.body.runtime!.autoResearchEnabled, false);
  assert.deepEqual(admitted.artifacts.find(item => item.kind === "research_contract_bundle"), f.child.artifacts.find(item => item.kind === "research_contract_bundle"));
  assert.equal(admitted.artifacts.filter(item => item.kind === "data_contract").length, 0, "Old Data Contract is provenance, not a newly accepted current contract.");
  const resources = validatedFullTextResources(admitted.artifacts);
  assert.equal(resources.length, f.primary.originals.length);
  for (const [index, resource] of resources.entries()) {
    const original = f.primary.originals[index].content.record as { text: string };
    assert.equal(resource.record.readingStatus, "available_not_read");
    assert.deepEqual(readResourceFiles(resource), JSON.parse(original.text).files);
  }
  assert.equal(validatedReadingNotes(admitted.artifacts).length, 0, "Trusted original availability does not grant full reading.");
  const later = structuredClone(admitted);
  const contract = researchFixtureArtifact("data_contract", { requirements: resources.map((resource, index) =>
    ({ dataNeedId: `CURRENT-D${index + 1}`, sourceIdentity: resource.artifact.id, requiredAccess: "full_text" })) });
  later.artifacts.push(contract); later.stageId = "data_auto_acquisition";
  later.stages.data_contract.status = "accepted"; later.stages.data_contract.acceptedArtifactIds = [contract.id];
  const laterBefore = structuredClone(later), adapter = createParentPrimaryBindingRecords(later);
  assert.equal(adapter.length, 1); assert.deepEqual(later, laterBefore, "Current contract binding is a pure record preparation.");
  later.artifacts.push(...adapter.map(item => engine(item.artifactId, item.record, later.stageId)));
  const boundResources = validatedFullTextResources(later.artifacts);
  assert.deepEqual(boundResources.map(resource => resource.artifact), resources.map(resource => resource.artifact), "Current Data binding preserves every resource ID and descriptor byte.");
  for (const [index, resource] of boundResources.entries()) {
    assert.deepEqual(resource.currentDataSupplyBinding?.dataNeedIds, [`CURRENT-D${index + 1}`]);
    assert.equal(resource.currentDataSupplyBinding?.contractArtifactSha256, contract.sha256);
    assert.equal(resource.record.readingStatus, "available_not_read");
  }
  assert.equal(validatedReadingNotes(later.artifacts).length, 0);
  assert.deepEqual(await f.store.read(admitted.id), admitted); assert.deepEqual(await f.restart().read(admitted.id), admitted);
  assert.deepEqual((await f.request()).body.session, admitted); assert.deepEqual((await f.request()).body.session, admitted);
  assert.deepEqual(await f.projects.read(f.child.id), projectBefore); assert.deepEqual(await f.projects.read(f.parent.id), parentProjectBefore);
  assert.deepEqual(await f.driver.read(f.child.id), automaticBefore); assert.deepEqual(await f.metadata.read(), metadataBefore);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("HTTP parent primary reuse is idempotent at its original revision and rejects stale or foreign source bindings without writes", async t => {
  const f = await fixture(t);
  for (const changed of [{ expectedRevision: f.child.revision + 1 }, { sourceSessionId: f.child.id },
    { sourceRevision: f.parent.revision + 1 }, { sourceSnapshotSha256: "f".repeat(64) },
    { sourceArtifactIds: ["external:missing-primary"] }, { outcomeJson: f.primary.outcomeJson }]) {
    const response = await f.request({ ...f.input, ...changed });
    assert(response.status >= 400 && response.status < 500, JSON.stringify(response));
    assert.deepEqual(await f.store.read(f.child.id), f.child);
  }
  const first = await f.request(f.input); assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual((await f.request(f.input)).body.session, first.body.session);
  assert.deepEqual(await f.restart().read(f.child.id), first.body.session);
  const conflict = await f.request({ ...f.input, sourceArtifactIds: [...f.input.sourceArtifactIds].reverse() });
  assert(conflict.status >= 400 && conflict.status < 500, JSON.stringify(conflict));
  assert.deepEqual(await f.store.read(f.child.id), first.body.session);
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("Data Need and Contract prepare reusable source descriptors and exact SourceRefs without sending the original bank or granting reading", async t => {
  const f = await fixture(t), response = await f.request(f.input);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const admitted = response.body.session!, before = structuredClone(admitted), resources = validatedFullTextResources(admitted.artifacts);
  for (const stageId of ["data_need_check", "data_contract"]) {
    const artifacts = structuredClone(admitted.artifacts);
    if (stageId === "data_contract") {
      const result = providedResearchTestResult(researchFixtureRequest("data_need_check", artifacts));
      artifacts.push(...result.artifacts.map(item => researchFixtureArtifact(item.kind, item.content, "data_need_check")));
    }
    const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts), sessionId: admitted.id,
      attemptId: `synthetic-prepare-only-${stageId}`, modelId: admitted.manualProvider!.modelId, manualProvider: admitted.manualProvider,
      dataDerivationAssessmentPolicy: admitted.dataDerivationAssessmentPolicy, dataSupplyPolicy: admitted.dataSupplyPolicy,
      providerInputAdmissionPolicy: admitted.providerInputAdmissionPolicy, contextEconomyPolicy: admitted.contextEconomyPolicy,
      contextAdmissionPolicy: admitted.contextAdmissionPolicy, forwardRuntimePolicy: admitted.forwardRuntimePolicy,
      remainingReadingBudget: { requests: 4, artifactAccess: 2 } };
    const selected = selectResearchContext(request);
    for (const resource of resources) assert(selected.artifacts.some(item => item.id === resource.artifact.id), `${stageId} supplies a complete small resource descriptor.`);
    for (const resource of resources) assert(!selected.artifacts.some(item => item.id === resource.libraryArtifact.id), "The complete original closure bank is never ordinary model context.");
    const prepared = manualResearchProtocol.prepare(request);
    assert.equal(prepared.responseTemplate.templateKind, "data_derivation_assessment_slots_v1", "Descriptor availability does not force a pre-contract full-text reading request.");
    const directory = dataAssessmentDirectory(artifacts, prepared.readArtifactIds);
    for (const resource of resources) {
      assert(prepared.readArtifactIds.includes(resource.artifact.id));
      assert(directory.sourceRows.some(item => item.artifactId === resource.artifact.id && /^S\d+$/.test(item.ref)), "Current Data Contract has exact selectable source identities.");
    }
    assert(!prepared.prompt.includes("originalClosureJson"));
    for (const source of f.primary.originals) {
      const text = String((source.content.record as { text: string }).text);
      assert(!prepared.prompt.includes(text), "Pre-contract descriptor context must not include complete old primary text.");
    }
  }
  assert.deepEqual(await f.controller.read(admitted.id), before); assert.equal(validatedReadingNotes(admitted.artifacts).length, 0);
});

test("HTTP parent primary reuse refuses an active workspace operation and resumes no work after a passive GET", async t => {
  const f = await fixture(t);
  for (const id of [f.child.id, f.parent.id]) {
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; });
    const revision = id === f.child.id ? f.child.revision : f.parent.revision;
    const operation = f.runtime.atIdleCheckpoint(id, revision, async () => { entered(); await waiting; });
    try {
      await ready;
      const response = await f.request(f.input);
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.deepEqual(await f.store.read(f.child.id), f.child);
      assert.deepEqual((await f.request()).body.session, f.child);
    } finally { release(); await operation; }
  }
  const passive = await f.request(); assert.equal(passive.status, 200); assert.equal(passive.body.runtime!.busy, false);
  assert.deepEqual(passive.body.session, f.child); assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

for (const childClaim of ["missing", "mismatched"] as const)
  test(`HTTP parent primary reuse rejects a ${childClaim} cloned project claim`, async t => {
    const f = await fixture(t, { childClaim }), projectBefore = await f.projects.read(f.child.id);
    const response = await f.request(f.input);
    assert.equal(response.status, 422, JSON.stringify(response.body));
    assert.deepEqual(await f.store.read(f.child.id), f.child); assert.deepEqual(await f.projects.read(f.child.id), projectBefore);
    assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  });

for (const mutation of ["missing-child", "changed-child", "changed-parent"] as const)
  test(`HTTP parent primary reuse rejects the actual ${mutation} blob before admission`, async t => {
    const f = await fixture(t), ownerId = mutation === "changed-parent" ? f.parent.id : f.child.id;
    const blobPath = f.blobPath(ownerId);
    assert.equal(path.dirname(blobPath), path.join(f.projects.blobs.rootPath, ownerId));
    if (mutation === "missing-child") await fs.unlink(blobPath);
    else { const bytes = await fs.readFile(blobPath); bytes[0] ^= 1; await fs.writeFile(blobPath, bytes); }
    const response = await f.request(f.input);
    assert.equal(response.status, 422, JSON.stringify(response.body));
    assert.deepEqual(await f.store.read(f.child.id), f.child); assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
  });

test("admitted parent primary artifacts cannot be changed or removed, and a later blob corruption cannot pass replay", async t => {
  const f = await fixture(t), response = await f.request(f.input);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const admitted = response.body.session!, appended = admitted.artifacts.slice(f.child.artifacts.length);
  assert(appended.length > 0);
  const changed = structuredClone(admitted); changed.revision++;
  const item = changed.artifacts.find(value => value.id === appended[0].id)!;
  item.content.changedAfterAdmission = true; rehashPrimaryArtifact(item);
  await assert.rejects(f.store.commit(admitted.id, admitted.revision, changed), V4StoreIntegrityError);
  const removed = structuredClone(admitted); removed.revision++;
  removed.artifacts = removed.artifacts.filter(value => value.id !== appended.at(-1)!.id);
  await assert.rejects(f.store.commit(admitted.id, admitted.revision, removed), V4StoreIntegrityError);
  assert.deepEqual(await f.restart().read(admitted.id), admitted);
  const bytes = await fs.readFile(f.blobPath()); bytes[0] ^= 1; await fs.writeFile(f.blobPath(), bytes);
  await assert.rejects(f.projects.blobs.read(f.child.id, f.receipt), V4BlobIntegrityError);
  const replay = await f.request(f.input); assert.equal(replay.status, 422, JSON.stringify(replay.body));
  assert.deepEqual(await f.store.read(admitted.id), admitted); assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});

test("compact admission rejects any accompanying request charge, deadline extension or renewed allowance", async t => {
  const f = await fixture(t), additions = buildParentPrimaryReuseArtifacts(f.child, f.input, [f.parent], f.primary.receipts);
  for (const mutation of ["request", "deadline", "budget"] as const) {
    const changed = structuredClone(f.child); changed.revision++;
    changed.artifacts.push(...structuredClone(additions));
    if (mutation === "request") changed.totalRequests++;
    if (mutation === "deadline") changed.deadlineAt++;
    if (mutation === "budget") changed.limits.taskRequests++;
    await assert.rejects(f.store.commit(f.child.id, f.child.revision, changed), V4StoreIntegrityError);
    assert.deepEqual(await f.store.read(f.child.id), f.child);
  }
  assert.deepEqual(await f.controller.read(f.parent.id), f.parent);
});
