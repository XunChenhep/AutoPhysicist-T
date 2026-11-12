/** Synthetic immutable receipts only. No real paper, provider, filesystem journal or scientific verdict. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { retrievalOperationalFacts, renderRetrievalOperationalFactsAppendix } from "../src/v4/retrievalOperationalFacts.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { validatedReadingNotes } from "../src/v4/fullTextReading.js";
import { localFinalReportContent, prepareLimitedFinalReport } from "../src/v4/forwardCompletion.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import type { V4Artifact, V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { fixture, admitted, engine, hash, rehash, rec, type Fixture } from "./helpers/v4FullTextResourceFixture.js";

function compactObservations(f: Fixture) {
  rec(rec(f.root.content.record).unadmittedRetrieval).acquisitionOutcomes = f.storedOutcome.retrievalResult.receipt.observations.map(({ acquisitionReceipt, ...observation }) => ({
    ...observation, httpStatuses: acquisitionReceipt?.http.observations.map(item => item.httpStatus).filter(item => item !== null) ?? [],
  }));
  rehash(f.root);
}

test("mixed acquisition remains one retained unread paper and one unavailable paper despite aggregate context failure", async () => {
  const f = await fixture({ unavailableSecond: true, contributionStage: "evidence_synthesis", textChars: 20_000 });
  compactObservations(f); const { resources } = admitted(f);
  const before = structuredClone(f.session.artifacts), calls = f.calls();
  const facts = retrievalOperationalFacts(f.session.artifacts), operation = facts.operations[0];
  assert.equal(facts.operations.length, 1); assert.deepEqual(facts.excludedArtifactIds, []);
  assert.equal(operation.recordedToolOutcome, "failed");
  assert.equal(operation.contextNonAdmissionReason, "complete_followup_context_exceeds_fixed_capacity");
  assert.equal(operation.resultAdmission, "complete_result_not_admitted");
  assert.equal(operation.storage.status, "immutable_outcome_blob_reference_recorded");
  assert.deepEqual(operation.storage.outcomeBlob, f.blobRef);
  assert.equal(operation.storage.serializedResultBytes, f.storedOutcome.contextNonAdmission.resultBytes);
  assert.equal(operation.queries[0].acquisitionStatus, "acquired");
  assert.equal(operation.queries[0].sourceAdmission, "resource_descriptor_recorded");
  assert.deepEqual(operation.queries[0].sourceArtifactIds, [resources[0].id]);
  assert.equal(operation.queries[0].readingStatus, "available_not_read");
  assert.equal(operation.queries[0].decodedPrimaryTextBytes, f.storedOutcome.retrievalResult.receipt.observations[0].decodedTextBytes);
  assert.equal(operation.queries[0].completeProjectionTextBytes, f.storedOutcome.retrievalResult.evidenceRecords[0].textBytes);
  assert(operation.storage.serializedResultBytes! > operation.queries[0].completeProjectionTextBytes!);
  assert(f.blobRef.byteLength > operation.storage.serializedResultBytes!);
  assert.equal(operation.queries[1].acquisitionStatus, "unavailable");
  assert(operation.queries[1].httpStatuses.includes(404), "Fixture is 404; never relabel it as the live task's 429.");
  assert.equal(operation.queries[1].sourceAdmission, "not_established");
  assert.equal(operation.queries[1].readingStatus, "not_established");
  assert.equal(facts.scientificAssessment, "not_performed");
  assert.deepEqual(retrievalOperationalFacts(f.session.artifacts), facts);
  assert.deepEqual(f.session.artifacts, before); assert.equal(f.calls(), calls);
  assert(!JSON.stringify(facts).includes("contentBase64")); assert(!JSON.stringify(facts).includes("SUPPORTING_INVENTORY_ONLY"));
});

test("retained-but-unadmitted acquisition is not lost, while missing metadata and prose codes remain unknown", async () => {
  const f = await fixture({ unavailableSecond: true });
  compactObservations(f);
  const observations = rec(rec(f.root.content.record).unadmittedRetrieval).acquisitionOutcomes as Array<Record<string, unknown>>;
  observations[1].issues = ["Recorded explanatory prose mentions HTTP 429; this is not a structured status field."];
  delete observations[1].httpStatuses; rehash(f.root);
  const operation = retrievalOperationalFacts(f.session.artifacts).operations[0];
  assert.equal(operation.queries[0].acquisitionStatus, "acquired");
  assert.equal(operation.queries[0].sourceAdmission, "not_established");
  assert.equal(operation.queries[0].readingStatus, "not_established");
  assert.equal(operation.queries[0].completeProjectionTextBytes, null);
  assert.equal(operation.queries[1].acquisitionStatus, "unavailable");
  assert.deepEqual(operation.queries[1].httpStatuses, []);
  observations[1].httpStatuses = [429]; rehash(f.root);
  assert.deepEqual(retrievalOperationalFacts(f.session.artifacts).operations[0].queries[1].httpStatuses, [429]);
  delete rec(rec(f.root.content.record).unadmittedRetrieval).acquisitionOutcomes; rehash(f.root);
  const missing = retrievalOperationalFacts(f.session.artifacts).operations[0];
  assert.equal(missing.queries[0].acquisitionStatus, "not_established");
  assert.equal(missing.queries[1].acquisitionStatus, "not_established");
  assert.equal(missing.storage.status, "immutable_outcome_blob_reference_recorded");
});

test("hash/provenance/duplicate corruption cannot manufacture retained, admitted or read operational facts", async () => {
  const f = await fixture({ count: 1 }); compactObservations(f); const { library } = admitted(f);
  const changed = structuredClone(f.session.artifacts);
  rec(changed.find(item => item.id === library.id)!.content.record).readingStatus = "read";
  assert.equal(retrievalOperationalFacts(changed).operations[0].queries[0].sourceAdmission, "not_established");
  for (const mutation of [
    (values: V4Artifact[]) => { values.find(item => item.id === f.root.id)!.author = "externally_supplied"; },
    (values: V4Artifact[]) => { rec(values.find(item => item.id === f.root.id)!.content.record).error = "changed without immutable rehash"; },
    (values: V4Artifact[]) => { values.push(structuredClone(values.find(item => item.id === f.root.id)!)); },
    (values: V4Artifact[]) => { rec(values.find(item => item.id === f.policy.id)!.content.record).enabled = false; },
  ]) {
    const values = structuredClone(f.session.artifacts); mutation(values);
    const facts = retrievalOperationalFacts(values);
    assert.equal(facts.operations.length, 0); assert.deepEqual(facts.excludedArtifactIds, [f.root.id]);
  }
});

test("a complete bound reading note changes only reading coverage, never acquisition, admission or scientific acceptance", async () => {
  const f = await fixture({ count: 1, contributionStage: "evidence_synthesis" }); compactObservations(f); admitted(f);
  const resource = validatedFullTextResources(f.session.artifacts)[0]; assert(resource);
  const coverage = resource.files.map(file => ({ fileName: file.fileName, sha256: acquisitionHash(file.text), bytes: Buffer.byteLength(file.text), utf16Length: file.text.length }));
  const file = resource.files[0];
  const content = { schemaVersion: "v4-full-text-reading-result-v1", inputFingerprint: "b".repeat(64),
    notes: [{ resourceArtifactId: resource.artifact.id, coverage, status: "read_with_limitations", comparison: "Synthetic exact identity comparison only.",
      unitsAndConventions: "Synthetic fixture, no scientific finding.", limitations: ["No real paper or visual inspection."],
      evidenceQuotes: [{ fileName: file.fileName, text: file.text, start: 0, end: file.text.length }] }],
    readingBinding: { attemptId: "synthetic-reading", inputFingerprint: "b".repeat(64), promptSha256: "c".repeat(64),
      resources: [{ resourceArtifactId: resource.artifact.id, resourceSha256: resource.artifact.sha256, files: coverage }] } };
  const note: V4Artifact = { id: "reading:synthetic-reading", kind: "full_text_reading_note", stageId: "evidence_synthesis",
    author: "externally_supplied", content, sha256: hash(content) };
  f.session.artifacts.push(note);
  assert.equal(validatedReadingNotes(f.session.artifacts).length, 1);
  const facts = retrievalOperationalFacts(f.session.artifacts), query = facts.operations[0].queries[0];
  assert.equal(query.readingStatus, "complete_reading_note_recorded");
  assert.deepEqual(query.readingNotes, [{ artifactId: note.id, status: "read_with_limitations" }]);
  assert.equal(query.sourceAdmission, "resource_descriptor_recorded"); assert.equal(query.acquisitionStatus, "acquired");
  assert.equal(facts.scientificAssessment, "not_performed");
  content.notes[0].coverage.pop(); rehash(note);
  assert.equal(retrievalOperationalFacts(f.session.artifacts).operations[0].queries[0].readingStatus, "available_not_read");
});

test("direct complete sources are distinct from descriptors and do not invent an absent reading history", async () => {
  const f = await fixture({ count: 1 });
  const result = f.storedOutcome.retrievalResult, binding = { ...rec(rec(f.root.content.record).workspaceToolBinding), outcome: "completed" };
  f.root.content.record = { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }; rehash(f.root);
  const source = engine("external:direct-source", { ...result.evidenceRecords[0], workspaceToolBinding: binding }); f.session.artifacts.push(source);
  const operation = retrievalOperationalFacts(f.session.artifacts).operations[0];
  assert.equal(operation.resultAdmission, "complete_result_recorded");
  assert.equal(operation.storage.status, "result_embedded_in_receipt");
  assert.equal(operation.queries[0].sourceAdmission, "complete_source_recorded");
  assert.equal(operation.queries[0].readingStatus, "not_established");
  assert.equal(operation.queries[0].completeProjectionTextBytes, result.evidenceRecords[0].textBytes);
  assert.deepEqual(operation.queries[0].sourceArtifactIds, [source.id]);
});

test("engine appendix preserves per-query operational differences and separates package bytes from text and tokens", async () => {
  const f = await fixture({ unavailableSecond: true }); compactObservations(f); admitted(f);
  const facts = retrievalOperationalFacts(f.session.artifacts), appendix = renderRetrievalOperationalFactsAppendix(facts);
  assert.match(appendix, /ENGINE RETRIEVAL OPERATIONS APPENDIX — NOT A SCIENTIFIC ASSESSMENT/);
  assert.match(appendix, /requested 2501\.00001; resolved 2501\.00001v3; acquisition=acquired/);
  assert.match(appendix, /requested 2501\.00002v1; resolved 2501\.00002v1; acquisition=unavailable/);
  assert.match(appendix, /reading=available_not_read/);
  assert.match(appendix, /package sizes are not paper-text sizes/);
  assert.match(appendix, /not token counts/);
  assert.match(appendix, /not a fresh disk-integrity check/);
  assert.equal(renderRetrievalOperationalFactsAppendix(retrievalOperationalFacts([])), "");
});

test("only new-policy limited prompts and local final reports gain operational facts; API response schema and legacy bytes stay intact", async () => {
  const f = await fixture({ unavailableSecond: true }); compactObservations(f); admitted(f);
  const protocol = { id: "manual-research-v1", definitionSha256: "d".repeat(64) } as V4StageProtocol;
  const request: V4ProviderRequest = { stageProtocolId: protocol.id, sessionId: f.session.id, attemptId: "synthetic-final", stageId: "final_report",
    kind: "author", modelId: "synthetic-only", inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: f.source.id },
    artifacts: f.session.artifacts, requiredArtifactKinds: ["final_report"], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("synthetic-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING,
    forwardCompletion: { outcome: "technical_stop", issues: [{ stageId: "evidence_synthesis", kind: "technical_stop", reason: "Synthetic context failure only.", decisionAttemptId: null }] } };
  const original = JSON.stringify(request), legacy = prepareLimitedFinalReport(request, protocol), legacyReport = localFinalReportContent(f.session);
  assert(!legacy.prompt.includes("ENGINE_RETRIEVAL_OPERATIONAL_FACTS_NOT_SCIENTIFIC_READING"));
  assert(!String(legacyReport.report).includes("ENGINE RETRIEVAL OPERATIONS APPENDIX"));
  const current = prepareLimitedFinalReport({ ...request, stageContinuityPolicy: STAGE_CONTINUITY_BINDING }, protocol);
  const facts = retrievalOperationalFacts(f.session.artifacts);
  assert.deepEqual(readResearchPromptSection(current.prompt, "ENGINE_RETRIEVAL_OPERATIONAL_FACTS_NOT_SCIENTIFIC_READING"), facts);
  assert.deepEqual(current.responseTemplate, legacy.responseTemplate, "No new API-authored scientific or envelope fields.");
  assert.deepEqual(current.readArtifactIds, legacy.readArtifactIds, "An operational projection reads no additional source text.");
  assert.equal(current.promptSha256, acquisitionHash(current.prompt));
  assert.equal(current.inputBytes, Buffer.byteLength(current.prompt));
  const currentReport = localFinalReportContent({ ...f.session, stageContinuityPolicy: STAGE_CONTINUITY_BINDING });
  assert.equal(currentReport.report, `${legacyReport.report}\n${renderRetrievalOperationalFactsAppendix(facts)}`);
  assert.deepEqual({ ...currentReport, report: legacyReport.report }, legacyReport, "Only the new local engine report text gains an appendix.");
  assert.equal(JSON.stringify(request), original);
  assert.deepEqual(prepareLimitedFinalReport(request, protocol), legacy, "No historical migration on read.");
  assert.deepEqual(localFinalReportContent(f.session), legacyReport);
  assert.throws(() => localFinalReportContent({ ...f.session, stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING, sha256: "0".repeat(64) } }), /Unknown stage continuity policy/);
});

test("terminal publication preserves authored Final Report, binds a separate mechanical appendix once, and never supplements historical reports", async t => {
  let ioCalls = 0;
  const forbidden = async () => { ioCalls++; throw new Error("Pure terminal publication fixture forbids storage and provider I/O."); };
  const controller = new V4Controller({ now: () => 1000,
    store: { rootPath: "pure-terminal-fixture-no-directory", create: forbidden, read: forbidden, commit: forbidden } as V4Store,
    provider: { mode: "simulation", complete: forbidden } });
  t.after(() => { controller.dispose(); assert.equal(ioCalls, 0); });
  const terminalize = Reflect.get(controller, "terminalize") as (session: V4Session, kind: "technical_stop", reason: string) => void;
  for (const mode of ["authored", "local", "historical"] as const) {
    const f = await fixture({ unavailableSecond: true, contributionStage: "evidence_synthesis" }); compactObservations(f); admitted(f);
    const session = { ...f.session, stageId: "final_report", status: "paused", activeAttemptId: null, activeCommandKey: null,
      terminal: null, lastObservedAt: 0, totalRequests: 1, commands: [], manualProvider: fixedManualProvider("synthetic-terminal-only"),
      forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING,
      ...(mode === "historical" ? {} : { stageContinuityPolicy: STAGE_CONTINUITY_BINDING }),
      stages: Object.fromEntries(V4_STAGE_IDS.map(id => [id, { status: id === "final_report" ? "accepted" : "not_executed", reason: "Synthetic fixture only.",
        requests: 0, calls: { author: 0, format_repair: 0, scientific_repair: 0, artifact_access: 0, transport_retry: 0 }, acceptedArtifactIds: [] }])) } as unknown as V4Session;
    const content = mode === "local" ? localFinalReportContent(session) : { report: "Exact API-authored scientific body. No engine text in this authored artifact.", publicationReady: false };
    const report: V4Artifact = { id: "final_report:final_report", kind: "final_report", stageId: "final_report", content, sha256: hash(content),
      author: mode === "local" ? "local_mechanical" : "externally_supplied" };
    session.artifacts.push(report); session.stages.final_report.acceptedArtifactIds.push(report.id);
    const originalReport = structuredClone(report), originals = structuredClone(session.artifacts), expectedFacts = retrievalOperationalFacts(session.artifacts);
    const appendix = renderRetrievalOperationalFactsAppendix(expectedFacts); assert(appendix);
    terminalize.call(controller, session, "technical_stop", "Synthetic final publication only.");
    assert.equal(session.status, "terminal"); assert.deepEqual(report, originalReport);
    assert.deepEqual(session.artifacts.slice(0, originals.length), originals, "All accepted and acquired artifacts remain byte/hash identical.");
    const mechanical = session.artifacts.filter(item => item.kind === "retrieval_operational_facts");
    if (mode === "historical") {
      assert.deepEqual(mechanical, []); assert.equal(session.terminal!.reportText, content.report);
      assert.equal(session.artifacts.length, originals.length);
    } else {
      assert.equal(mechanical.length, 1); assert.equal(mechanical[0].id, "final_report:retrieval_operational_facts");
      assert.equal(mechanical[0].author, "local_mechanical"); assert.equal(mechanical[0].sha256, hash(mechanical[0].content));
      assert.deepEqual(mechanical[0].content.facts, expectedFacts); assert.equal(mechanical[0].content.scientificAcceptance, false);
      assert.equal(mechanical[0].content.report, appendix);
      assert.equal(session.terminal!.reportText, mode === "local" ? content.report : `${content.report}\n\n${appendix}`);
      assert.equal(session.terminal!.reportText.split("ENGINE RETRIEVAL OPERATIONS APPENDIX — NOT A SCIENTIFIC ASSESSMENT").length - 1, 1);
    }
    const terminalSnapshot = structuredClone(session);
    terminalize.call(controller, session, "technical_stop", "Repeated terminalization must be an exact no-op.");
    assert.deepEqual(session, terminalSnapshot, "No second appendix, rewritten report, extra artifact or altered closure.");
  }
});
