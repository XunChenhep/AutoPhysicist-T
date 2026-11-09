import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4WorkspaceProjects, type V4WorkspaceProject, type V4WorkspaceRetrievalClaim } from "../src/v4/workspaceProjects.js";
import { buildRetrievalGrant, selectRetrievalFunding, validRetrievalGrant, type RetrievalGrantInput } from "../src/v4/retrievalIncrementLedger.js";
import { projectWorkspaceRetrievalBudget, validWorkspaceRetrievalBudget, validSessionRetrievalBudget, workspaceRetrievalBudgetFields, workspaceRetrievalBudgetInstructions,
  workspaceRetrievalRemaining } from "../src/v4/workspaceRetrievalBudget.js";
import type { V4PendingWorkspaceTool } from "../src/v4/types.js";
import { DATA_SOURCE_DISCOVERY_BINDING } from "../src/v4/dataSourceDiscoveryPolicy.js";
import { RETRIEVAL_INCREMENT_BINDING } from "../src/v4/retrievalIncrementPolicy.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-retrieval-increments-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-retrieval-increments-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const projects = new V4WorkspaceProjects(path.join(root, "projects")), initial = await projects.create(path.join(root, "workspace"));
  const receipt = await projects.blobs.put(initial.id, Buffer.from("synthetic saved original result"));
  const project = await projects.update(initial.id, initial.revision, next => {
    next.retrievalClaims = Array.from({ length: 4 }, (_, index) => ({ id: `original-${index}`, state: "recorded", receipt }));
  });
  return { projects, project };
}
function input(project: V4WorkspaceProject, changes: Partial<RetrievalGrantInput> = {}): RetrievalGrantInput {
  return { expectedRevision: 7, expectedProjectRevision: project.revision, requestId: "explicit-grant-1", operations: 2,
    purpose: "Find the independently specified N4 scientific object", stageIds: ["data_contract"], tools: ["literature_search"], ...changes };
}
async function grant(projects: V4WorkspaceProjects, project: V4WorkspaceProject, changes: Partial<RetrievalGrantInput> = {}) {
  const body = input(project, changes), entry = buildRetrievalGrant(project, { id: project.id, revision: 7 }, body, 100)!;
  assert(entry);
  return { body, entry, project: await projects.update(project.id, project.revision, next => { (next.retrievalGrants ??= []).push(entry); }) };
}
function claim(grantId: string, sequence: number, stageId = "data_contract", tool: V4PendingWorkspaceTool["tool"] = "literature_search"): V4WorkspaceRetrievalClaim {
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", attemptId: `attempt-${sequence}`, responseSha256: digest(`response-${sequence}`),
    stageId, inputFingerprint: digest("fingerprint"), policyArtifactId: "policy", policySha256: digest("policy"), tool,
    queries: [{ id: "Q1", provider: "arxiv", query: tool === "literature_search" ? "exact synthetic query" : "0812.0792v2" }] };
  return { id: `tool:${digest(`${pending.attemptId}\0${pending.responseSha256}`)}`, state: "claimed", grantId, workspaceTool: pending,
    sourceScopeSha256: digest("source"), checkpointFingerprint: digest("checkpoint") };
}

test("explicit grant is idempotent before stale revision checks and original four claims remain exact", async t => {
  const f = await fixture(t), before = structuredClone(f.project.retrievalClaims), g = await grant(f.projects, f.project);
  assert(validRetrievalGrant(g.entry));
  assert.equal(buildRetrievalGrant(g.project, { id: g.project.id, revision: 12 }, g.body, 500), null);
  assert.throws(() => buildRetrievalGrant(g.project, { id: g.project.id, revision: 7 }, { ...g.body, operations: 3 }, 100), /different immutable request/);
  assert.throws(() => buildRetrievalGrant(g.project, { id: g.project.id, revision: 7 }, { ...g.body, requestId: "new-stale" }, 100), /revisions changed/);
  assert.deepEqual((await f.projects.read(g.project.id))!.retrievalClaims, before);
  const budget = projectWorkspaceRetrievalBudget(g.project);
  assert.deepEqual({ limit: budget.limit, used: budget.used, remaining: budget.remaining }, { limit: 4, used: 4, remaining: 0 });
  assert.equal(workspaceRetrievalRemaining(budget, "data_contract", "literature_search"), 2);
  assert.equal(workspaceRetrievalRemaining(budget, "data_auto_acquisition", "arxiv_full_text"), 0);
  assert.equal(workspaceRetrievalRemaining(budget, "data_contract", "arxiv_full_text"), 0);
  assert.deepEqual(selectRetrievalFunding(g.project, "data_contract", "literature_search"), { grantId: g.entry.id });
  assert.equal(selectRetrievalFunding(g.project, "literature_survey", "literature_search"), null);
});

test("grant admission rejects missing, forged, oversized and unsupported requests without changing the ledger", async t => {
  const f = await fixture(t), body = input(f.project);
  for (const value of [{ ...body, operations: 0 }, { ...body, operations: 5 }, { ...body, purpose: " " }, { ...body, requestId: "" },
    { ...body, stageIds: ["literature_survey"] }, { ...body, tools: ["arxiv_full_text"] }, { ...body, stageIds: ["data_contract", "data_contract"] },
    { ...body, grantedBy: "the user" }, { ...body, expectedProjectRevision: -1 }])
    assert.throws(() => buildRetrievalGrant(f.project, { id: f.project.id, revision: 7 }, value, 100), /explicit retrieval grant/);
  assert.deepEqual(await f.projects.read(f.project.id), f.project);
});

test("durable claimed, failed and unknown retrievals all consume grants; no outcome refunds the original budget", async t => {
  const f = await fixture(t), g = await grant(f.projects, f.project);
  let current = await f.projects.update(g.project.id, g.project.revision, next => { next.retrievalClaims!.push(claim(g.entry.id, 1)); });
  assert.equal(workspaceRetrievalRemaining(projectWorkspaceRetrievalBudget(current), "data_contract", "literature_search"), 1);
  const failed = await f.projects.blobs.put(current.id, Buffer.from(JSON.stringify({ outcome: "failed" })));
  current = await f.projects.update(current.id, current.revision, next => {
    const last = next.retrievalClaims!.at(-1)!; last.state = "recorded"; last.receipt = failed;
    next.retrievalClaims!.push(claim(g.entry.id, 2));
  });
  assert.equal(selectRetrievalFunding(current, "data_contract", "literature_search"), null);
  const unknown = await f.projects.blobs.put(current.id, Buffer.from(JSON.stringify({ outcome: "outcome_unknown" })));
  current = await f.projects.update(current.id, current.revision, next => { const last = next.retrievalClaims!.at(-1)!; last.state = "recorded"; last.receipt = unknown; });
  const saved = await new V4WorkspaceProjects(f.projects.rootPath).read(current.id);
  assert.deepEqual(saved, current); assert.equal(saved!.retrievalClaims!.length, 6);
  assert.equal(projectWorkspaceRetrievalBudget(saved!).increments!.grants[0].remaining, 0);
  await assert.rejects(f.projects.update(current.id, current.revision, next => { next.retrievalClaims!.push(claim(g.entry.id, 3)); }), /exceed/);
  await assert.rejects(f.projects.update(current.id, current.revision, next => { next.retrievalClaims!.pop(); }), /immutable/);
  await assert.rejects(f.projects.update(current.id, current.revision, next => { delete next.retrievalClaims!.at(-1)!.grantId; }), /original four/);
});

test("claim scope, grant provenance and immutable grant prefixes are enforced by the project journal", async t => {
  const f = await fixture(t), g = await grant(f.projects, f.project);
  await assert.rejects(f.projects.update(g.project.id, g.project.revision, next => { next.retrievalClaims!.push(claim(g.entry.id, 1, "data_auto_acquisition", "arxiv_full_text")); }), /scope/);
  await assert.rejects(f.projects.update(g.project.id, g.project.revision, next => { next.retrievalGrants = []; }), /immutable/);
  await assert.rejects(f.projects.update(g.project.id, g.project.revision, next => { next.retrievalGrants![0].grantedAt++; }), /immutable/);
  const other = await f.projects.create(path.join(f.projects.rootPath, "other-workspace"));
  const otherGrant = buildRetrievalGrant(other, { id: other.id, revision: 7 }, input(other), 100)!;
  await assert.rejects(f.projects.update(g.project.id, g.project.revision, next => { next.retrievalGrants!.push(otherGrant); }), /receiving project/);
});

test("sibling forks inherit charged claims and historical grants without multiplying unspent increments", async t => {
  const f = await fixture(t), g = await grant(f.projects, f.project);
  const used = await f.projects.update(g.project.id, g.project.revision, next => { next.retrievalClaims!.push(claim(g.entry.id, 1)); });
  const children = await Promise.all([`v4-${randomUUID()}`, `v4-${randomUUID()}`].map(id => f.projects.createLinked(used, id)));
  for (const child of children) {
    assert.deepEqual(child.retrievalClaims, used.retrievalClaims); assert.deepEqual(child.retrievalGrants, used.retrievalGrants);
    const budget = projectWorkspaceRetrievalBudget(child);
    assert.equal(budget.increments!.grants[0].remaining, 1); assert.equal(budget.increments!.grants[0].spendable, false);
    assert.equal(workspaceRetrievalRemaining(budget, "data_contract", "literature_search"), 0);
    await assert.rejects(f.projects.update(child.id, child.revision, next => { next.retrievalClaims!.push(claim(g.entry.id, 2)); }), /inherited retrieval grant/);
  }
  const fresh = await grant(f.projects, children[0], { operations: 1 });
  assert.notEqual(fresh.entry.id, g.entry.id);
  assert.deepEqual(selectRetrievalFunding(fresh.project, "data_contract", "literature_search"), { grantId: fresh.entry.id });
  assert.equal(selectRetrievalFunding((await f.projects.read(children[1].id))!, "data_contract", "literature_search"), null);
  assert.deepEqual(await f.projects.read(used.id), used);
});

test("snapshots preserve legacy shape and deeply isolate nested grants with strict policy and ownership arithmetic", async t => {
  const f = await fixture(t);
  assert.deepEqual(projectWorkspaceRetrievalBudget(f.project), { limit: 4, used: 4, remaining: 0 });
  const g = await grant(f.projects, f.project), budget = projectWorkspaceRetrievalBudget(g.project);
  assert(validWorkspaceRetrievalBudget(budget));
  const copied = workspaceRetrievalBudgetFields({ workspaceRetrievalBudget: budget }).workspaceRetrievalBudget!;
  copied.increments!.grants[0].stageIds.push("changed");
  assert.deepEqual(budget.increments!.grants[0].stageIds, ["data_contract"]);
  assert.equal(validWorkspaceRetrievalBudget(copied), false);
  for (const mutate of [
    (value: typeof budget) => { value.increments!.policy.sha256 = "f".repeat(64); },
    (value: typeof budget) => { value.increments!.grants[0].spendable = false; },
    (value: typeof budget) => { value.increments!.grants[0].remaining++; },
  ]) { const bad = structuredClone(budget); mutate(bad); assert.equal(validWorkspaceRetrievalBudget(bad), false); }
  assert.match(workspaceRetrievalBudgetInstructions({ workspaceRetrievalBudget: budget, stageId: "data_contract" }).join("\n"), /original four-operation allowance/);
  const exhausted = { limit: 4, used: 4, remaining: 0 };
  assert.match(workspaceRetrievalBudgetInstructions({ workspaceRetrievalBudget: exhausted, stageId: "data_contract" }).join("\n"), /no new retrieval tool is offered/);
  assert.match(workspaceRetrievalBudgetInstructions({ workspaceRetrievalBudget: exhausted, stageId: "data_contract",
    dataSourceDiscoveryPolicy: DATA_SOURCE_DISCOVERY_BINDING }).join("\n"), /pending without HTTP dispatch/);
  assert.match(workspaceRetrievalBudgetInstructions({ workspaceRetrievalBudget: exhausted, stageId: "data_contract",
    dataSourceDiscoveryPolicy: DATA_SOURCE_DISCOVERY_BINDING }, false).join("\n"), /no new retrieval tool is offered/);
});

test("one combined grant funds only the policy's exact pairs and the grant ledger has a hard bound", async t => {
  const f = await fixture(t);
  let current = (await grant(f.projects, f.project, { stageIds: ["data_contract", "data_auto_acquisition"], tools: ["literature_search", "arxiv_full_text"] })).project;
  const budget = projectWorkspaceRetrievalBudget(current);
  assert.equal(workspaceRetrievalRemaining(budget, "data_contract", "literature_search"), 2);
  assert.equal(workspaceRetrievalRemaining(budget, "data_auto_acquisition", "arxiv_full_text"), 2);
  assert.equal(workspaceRetrievalRemaining(budget, "data_contract", "arxiv_full_text"), 0);
  assert.equal(workspaceRetrievalRemaining(budget, "data_auto_acquisition", "literature_search"), 0);
  for (let index = 2; index <= 16; index++) current = (await grant(f.projects, current, { requestId: `explicit-grant-${index}`, operations: 1 })).project;
  assert.throws(() => buildRetrievalGrant(current, { id: current.id, revision: 7 }, input(current, { requestId: "too-many" }), 100), /ledger is full/);
  assert.equal((await f.projects.read(current.id))!.retrievalGrants!.length, 16);
});

test("session-bound snapshots reject foreign owners and policy absence while preserving direct inherited attempt history", async t => {
  const f = await fixture(t), g = await grant(f.projects, f.project), budget = projectWorkspaceRetrievalBudget(g.project);
  const session = { id: g.project.id, retrievalIncrementPolicy: RETRIEVAL_INCREMENT_BINDING };
  assert(validSessionRetrievalBudget(budget, session));
  assert(validSessionRetrievalBudget(budget, session, 0));
  assert.equal(validSessionRetrievalBudget(budget, { id: g.project.id }), false);
  assert.equal(validSessionRetrievalBudget(budget, { ...session, retrievalIncrementPolicy: { ...RETRIEVAL_INCREMENT_BINDING, sha256: "f".repeat(64) } }), false);
  const child = { id: `v4-${randomUUID()}`, retrievalIncrementPolicy: RETRIEVAL_INCREMENT_BINDING,
    linkedContinuation: { sourceSessionId: g.project.id, inheritedAttemptCount: 2 } };
  assert.equal(validSessionRetrievalBudget(budget, child), false, "An ingress snapshot cannot borrow its parent's funding.");
  assert(validSessionRetrievalBudget(budget, child, 0));
  assert(validSessionRetrievalBudget(budget, child, 1));
  assert.equal(validSessionRetrievalBudget(budget, child, 2), false, "A new child attempt must use the child project snapshot.");
  assert.equal(validSessionRetrievalBudget(budget, { ...child, linkedContinuation: { ...child.linkedContinuation, sourceSessionId: `v4-${randomUUID()}` } }, 0), false);
  assert.equal(validSessionRetrievalBudget(budget, child, -1), false);
  assert(validSessionRetrievalBudget(undefined, { id: child.id }));
  assert(validSessionRetrievalBudget({ limit: 4, used: 4, remaining: 0 }, { id: child.id }));
});
