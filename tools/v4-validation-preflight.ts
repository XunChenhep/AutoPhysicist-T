import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { buildSourcePackage } from "../server/src/v4/sourcePackage.js";
import { manualSourceContext, intakeManualSource } from "../server/src/v4/manualSourceStages.js";
import { manualResearchProtocol } from "../server/src/v4/manualResearchProtocol.js";
import type { V4Artifact, V4ProviderRequest } from "../server/src/v4/types.js";
import { fixedManualProvider } from "../shared/model-capacity.mjs";

const root = path.resolve(process.argv[2] ?? "");
if (!root.startsWith(path.resolve("output/research-validation") + path.sep)) throw new Error("Expected validation output directory.");
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const capture = JSON.parse(await readFile(path.join(root, "2512.01836v1.capture.json"), "utf8"));
const sourcePackage = { mainSourcePath: "main.tex", claimedIdentity: { arxivId: "2512.01836", version: "v1" }, files: await Promise.all(["main.tex", "ref.bib"].map(async fileName => ({
  fileName, mediaType: "application/x-tex", contentBase64: (await readFile(path.join(root, fileName))).toString("base64"),
  claimedIdentity: { arxivId: "2512.01836", version: "v1" },
  provenance: { title: "Data-Driven Refinement of an Analytical Holographic Model for the QCD Phase Transition", sourceUrl: "https://arxiv.org/src/2512.01836v1", retrievedAt: capture.finishedAt },
}))) };
// One fixed project policy, not automatic detection of commercial capability or measured token use.
const manualProvider = fixedManualProvider("assistant-manual-validation");
const seed = await buildSourcePackage(sourcePackage);
const artifact: V4Artifact = { id: "preflight:source", stageId: "reference_intake", kind: "source", content: seed, sha256: sha(seed), author: "user_seed" };
const request: V4ProviderRequest = { stageProtocolId: "manual-research-v1", sessionId: "not-a-session-preflight", attemptId: "not-an-attempt", stageId: "reference_intake", kind: "author", modelId: manualProvider.modelId,
  manualProvider, inputFingerprint: "0".repeat(64), subject: { kind: "source_scope", artifactId: artifact.id }, artifacts: [artifact], requiredArtifactKinds: ["reference_intake"], repairIssues: [], signal: new AbortController().signal };
const context = manualSourceContext(request);
const intake = intakeManualSource(request);
request.artifacts.push({ id: "reference_intake:reference_intake", stageId: "reference_intake", kind: "reference_intake", content: intake.artifacts[0].content, sha256: sha(intake.artifacts[0].content), author: "local_mechanical" });
request.stageId = "source_resolution_digest"; request.requiredArtifactKinds = [request.stageId];
const prepared = manualResearchProtocol.prepare!(request);
const report = { type: "source_preflight_only_no_session_no_calls", manualProvider, modelCapacityStatus: "operator_declared_not_provider_measured", sourceFiles: seed.files.map(({fileName,rawBytes,rawSha256})=>({fileName,rawBytes,rawSha256})),
  chunks: context.chunks.map(({id,parts})=>({id,parts:parts.map(({path,startLine,endLine})=>({path,startLine,endLine}))})), displayCount: context.displayTemplate.length, inlineCount: context.inlineCandidates.length, firstDigestInputBytes: prepared.inputBytes,
  archiveFiguresNotSourceText: ["cscv.eps","entropy.eps","eoschi.eps","PEmu.eps","phasediagram.eps","rhochi.eps"], originalPdfCapturedSeparately: true };
await writeFile(path.join(root, "create-session.input.json"), JSON.stringify({ mode: "simulation", sourcePackage, manualProvider },null,2)+"\n",{flag:"wx"});
await writeFile(path.join(root, "source-preflight.json"), JSON.stringify(report,null,2)+"\n",{flag:"wx"});
console.log(JSON.stringify(report,null,2));
