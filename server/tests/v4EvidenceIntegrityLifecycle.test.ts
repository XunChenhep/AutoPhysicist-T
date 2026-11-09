/** Synthetic policy/state tests only. No real scientific session, network or model is used. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { EVIDENCE_INTEGRITY_BINDING, hasEvidenceIntegrityPolicy, validEvidenceIntegrityPolicy } from "../src/v4/evidenceIntegrityPolicy.js";
import { recordedScientificStatus, renderRecordedScientificStatus, structuredScientificClosureReason, recordedStatusInstructions } from "../src/v4/recordedScientificStatus.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import type { V4Artifact, V4Session, V4StageResult } from "../src/v4/types.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-integrity-lifecycle-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let calls = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", complete: async () => { calls++; throw new Error("No scientific dispatch in lifecycle tests."); },
  } });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^ap-v4-integrity-lifecycle-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const session = await controller.create({ stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-policy-test"), seed: { synthetic: true, purpose: "Policy mechanics only." } });
  return { root, store, controller, session, calls: () => calls };
}

test("new complete sessions bind evidence integrity once; creation sends no model calls", async t => {
  const f = await fixture(t);
  assert.deepEqual(f.session.evidenceIntegrityPolicy, EVIDENCE_INTEGRITY_BINDING);
  assert.equal(f.session.totalRequests, 0);
  assert.deepEqual((await new V4SessionStore(path.join(f.root, "sessions")).read(f.session.id))?.evidenceIntegrityPolicy, EVIDENCE_INTEGRITY_BINDING);
  assert.equal(f.calls(), 0);
});

test("unknown bindings are rejected; historical absence remains a valid, distinct fingerprint", async t => {
  const f = await fixture(t);
  assert(validEvidenceIntegrityPolicy(undefined)); assert(!hasEvidenceIntegrityPolicy({}));
  for (const bad of [null, {}, [], { ...EVIDENCE_INTEGRITY_BINDING, version: "unknown" }, { ...EVIDENCE_INTEGRITY_BINDING, extra: true }]) {
    assert(!validEvidenceIntegrityPolicy(bad));
    assert.throws(() => hasEvidenceIntegrityPolicy({ evidenceIntegrityPolicy: bad }), /Unknown evidence integrity/);
  }
  const historical = structuredClone(f.session); delete historical.evidenceIntegrityPolicy;
  assert.notEqual(fingerprintForSession(historical), fingerprintForSession(f.session));
  historical.id += "-historical"; await f.store.create(historical);
  assert.deepEqual(await f.controller.read(historical.id), historical);
  assert.equal(f.calls(), 0);
});

test("restart and commits cannot add, remove or alter creation-only policy or reset budgets", async t => {
  const f = await fixture(t);
  const old = structuredClone(f.session); old.id += "-old"; delete old.evidenceIntegrityPolicy; await f.store.create(old);
  for (const initial of [f.session, old]) {
    const next = structuredClone(initial); next.revision++;
    if (next.evidenceIntegrityPolicy) delete next.evidenceIntegrityPolicy;
    else next.evidenceIntegrityPolicy = { ...EVIDENCE_INTEGRITY_BINDING };
    await assert.rejects(f.store.commit(initial.id, initial.revision, next), /creation-only and immutable/);
    assert.deepEqual(await f.store.read(initial.id), initial);
  }
  const corrupt = { ...structuredClone(f.session), revision: 1, evidenceIntegrityPolicy: { ...EVIDENCE_INTEGRITY_BINDING, sha256: "0".repeat(64) } };
  await assert.rejects(f.store.commit(f.session.id, 0, corrupt), /Invalid evidence integrity/);
  assert.equal(f.calls(), 0);
});

function synthesis(): V4Artifact {
  const content = { summary: "Synthetic explanation says C3 supported, intentionally inconsistent with the structured labels.",
    claimAssessments: [{ claimId: "C1", status: "supported" }, { claimId: "C2", status: "insufficient" }, { claimId: "C3", status: "withdrawn" }],
    dependencyAssessments: [{ dependencyId: "D-COMP", status: "supported" }, { dependencyId: "D-NOV", status: "unresolved" }, { dependencyId: "D-DATA", status: "invalid" }],
    contributionStatus: "insufficient" };
  return { id: "evidence_synthesis:evidence_synthesis", stageId: "evidence_synthesis", kind: "evidence_synthesis", author: "externally_supplied",
    content, sha256: executionHash(executionCanonical(content)) };
}
function result(source: V4Artifact): V4StageResult {
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: source.stageId, disposition: "close_evidence_insufficient",
    artifacts: [{ kind: source.kind, content: source.content }], decision: { summary: String(source.content.summary), evidenceIds: [], readArtifactIds: [],
      unresolvedIssues: ["Synthetic missing comparator."], blockingIssues: [], reviewStatus: "complete", remainingClaims: "insufficient", remainingContribution: "insufficient" } };
}

test("formal closure copies C3 withdrawn from structured assessment, preserving contrary author bytes", async t => {
  const f = await fixture(t), source = synthesis(), response = result(source);
  const state: V4Session = { ...f.session, stageId: "evidence_synthesis", artifacts: [...f.session.artifacts, source] };
  const before = JSON.stringify({ state, response });
  const reason = structuredScientificClosureReason(state, response);
  assert.match(reason, /C3=withdrawn/); assert.match(reason, /D-DATA=invalid/); assert.match(reason, /Contribution=insufficient/);
  assert(!reason.includes("C3 supported")); assert(reason.includes(source.sha256));
  assert.equal(JSON.stringify({ state, response }), before);
  const old = structuredClone(state); delete old.evidenceIntegrityPolicy;
  assert.equal(structuredScientificClosureReason(old, response), response.decision.summary);
});

test("status projection refuses corrupt, ambiguous or unaccepted authority and produces no assessment when absent", () => {
  const source = synthesis(), facts = recordedScientificStatus([source]); assert(facts);
  assert.equal(facts.scientificAcceptance, false);
  assert.match(renderRecordedScientificStatus(facts), /Claim C3: withdrawn/);
  assert.match(renderRecordedScientificStatus(facts), /NOT A NEW SCIENTIFIC ASSESSMENT/);
  assert(recordedStatusInstructions([source]));
  assert.equal(recordedScientificStatus([]), null);
  assert.throws(() => recordedScientificStatus([{ ...source, sha256: "0".repeat(64) }]), /identity/);
  assert.throws(() => recordedScientificStatus([source, source]), /Ambiguous/);
  assert.throws(() => recordedScientificStatus([{ ...source, author: "local_mechanical" }]), /identity/);
});
