import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import { V4Controller } from "../src/v4/controller.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import {
  V4PresentationService, V4PresentationInputError, V4PresentationNotFoundError,
  V4PresentationConflictError, V4PresentationIntegrityError, V4_PRESENTATION_NOTICE,
  V4_PRESENTATION_RENDERER_VERSION,
  type V4PresentationCompiler, type V4PresentationReceipt,
} from "../src/v4/presentation.js";

// Fake PDF bytes test publication mechanics only, never PDF appearance or scientific quality.
const fakePdf = Buffer.from(`%PDF-1.7\n% INJECTED TEST BYTES, NOT A VISUAL QA ARTIFACT\n${" ".repeat(600)}\n%%EOF\n`);
const digestStage = "source_resolution_digest";
const ledgerStage = "source_formula_ledger";
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

async function fixture(t: TestContext, compiler: V4PresentationCompiler = async () => ({ pdf: fakePdf, log: "Two injected passes completed." }), now?: () => number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-presentation-"));
  const store = new V4SessionStore(path.join(root, "science"));
  let scienceSends = 0;
  const controller = new V4Controller({ store, provider: { mode: "simulation", complete: async request => {
    scienceSends++;
    const result = mockStageSuccess(request);
    if (request.stageId === digestStage) result.artifacts[0].content = {
      status: "complete", conciseSummary: String.raw`Offline \(G_5\), eq:mu; cost \$5. 中文 unchanged in JSON.`,
      sourceClaims: [String.raw`No claimed scientific validation: $\phi^{\prime}=0$.`],
      limitationsAndUnknowns: [String.raw`[calibration-authority:c1:p:objectiveFunction] \input{not-a-file} is literal.`],
    };
    if (request.stageId === ledgerStage) result.artifacts[0].content = {
      status: "complete", equations: [{ id: "chunk_001:eq:mu", environmentKind: "equation", sourceExactTex: String.raw`S=\int d^5x\,\sqrt{-g}\label{eq:mu}`, symbols: [] }],
      parametersAndQuantities: [{ id: "chunk_001:P1", symbol: "G_5", valueOrExpression: "GeV^{-2}" }],
    };
    return JSON.stringify(result);
  } } });
  let session = await controller.create({ seed: { simulation: true, source: "isolated tests, no real paper" } });
  for (let index = 0; index < 3; index++) session = await controller.command(session.id, { requestId: `accept-source-${index}`, action: "continue" });
  const before = JSON.stringify(await store.read(session.id));
  const presentationRoot = path.join(root, "presentation");
  const services: V4PresentationService[] = [];
  const make = (nextCompiler = compiler, stageProtocolId?: string) => {
    const service = new V4PresentationService({ rootPath: presentationRoot, readSession: async id => {
      const saved = await store.read(id);
      // Only label routing is varied; the scientific fixture stays immutable.
      return saved && stageProtocolId ? { ...saved, stageProtocolId } : saved;
    }, compiler: nextCompiler, ...(now ? { now } : {}) });
    services.push(service); return service;
  };
  const service = make();
  t.after(async () => {
    for (const instance of services) instance.dispose();
    controller.dispose();
    assert.equal(JSON.stringify(await store.read(session.id)), before, "presentation never commits the scientific session or changes its budget");
    assert.equal(scienceSends, 3, "presentation never invokes a scientific provider");
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith("ap-v4-presentation-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  const directory = (receipt: V4PresentationReceipt) => path.join(presentationRoot, session.id, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  return { root, store, session, before, presentationRoot, service, make, directory };
}

test("v4 presentation: reads are passive, unaccepted stages and legacy identities are rejected", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "mock" }; });
  assert.deepEqual(await f.service.read(f.session.id, digestStage), []);
  await assert.rejects(fs.stat(f.presentationRoot), { code: "ENOENT" });
  await assert.rejects(f.service.render("../../old", digestStage, { requestId: "bad" }), V4PresentationInputError);
  await assert.rejects(f.service.read(f.session.id, "literature_survey"), V4PresentationNotFoundError);
  await assert.rejects(f.service.read(f.session.id, "unregistered_stage"), V4PresentationInputError);
  await assert.rejects(f.service.read("v4-no-such-session", digestStage), V4PresentationNotFoundError);
  assert.equal(compiles, 0);
});

test("v4 presentation: accepted Source JSON and all fixed files bind independently without scientific mutation", async t => {
  const f = await fixture(t);
  for (const stageId of [digestStage, ledgerStage]) {
    const receipt = await f.service.render(f.session.id, stageId, { requestId: `render-${stageId}` });
    assert.equal(receipt.status, "succeeded");
    assert.equal(receipt.attemptNumber, 1);
    const artifact = f.session.artifacts.find(item => item.stageId === stageId)!;
    assert.equal(receipt.authoritySha256, artifact.sha256);
    assert(receipt.warnings.some(warning => warning.includes("Unicode")));
    const json = await f.service.readFile(f.session.id, stageId, receipt.attemptId, "json");
    assert.deepEqual(JSON.parse(json.bytes.toString("utf8")), artifact.content);
    assert.equal(receipt.files.json?.sha256, sha(json.bytes));
    assert.notEqual(receipt.files.json?.sha256, artifact.sha256, "canonical-content and formatted file-byte hashes are distinct domains");
    const tex = (await f.service.readFile(f.session.id, stageId, receipt.attemptId, "tex")).bytes.toString("utf8");
    const text = (await f.service.readFile(f.session.id, stageId, receipt.attemptId, "text")).bytes.toString("utf8");
    assert(tex.includes(V4_PRESENTATION_NOTICE)); assert(text.includes(V4_PRESENTATION_NOTICE));
    assert(tex.includes("\\usepackage{needspace}"));
    const headings = tex.match(/^\\(?:sub)?section\*\{/gm) ?? [];
    assert.equal(tex.match(/^\\Needspace\{[58]\\baselineskip\}/gm)?.length, headings.length, "every reader heading reserves following content space");
    if (stageId === ledgerStage) assert(tex.includes("\\Needspace{8\\baselineskip}\n\\section*{Equations}"));
    const previews = tex.match(/Whitelisted display preview \(non-authoritative\):/g) ?? [];
    assert.equal(tex.match(/^\\Needspace\{6\\baselineskip\}/gm)?.length ?? 0, previews.length, "preview labels reserve space for their formula");
    assert.equal(tex.match(/non-authoritative\):\}\\par\\nopagebreak/g)?.length ?? 0, previews.length);
    assert(text.endsWith(json.bytes.toString("utf8")), "lossless text carries every accepted JSON field");
    assert.equal(tex.match(/\\begin\{document\}/g)?.length, 1);
    assert(!tex.includes(String.raw`\input{not-a-file}`));
    if (stageId === ledgerStage) { assert(tex.includes(String.raw`\int d^5x`)); assert(!tex.includes("d^{5x}")); }
    for (const kind of ["json", "tex", "text", "pdf", "log"] as const) {
      const file = await f.service.readFile(f.session.id, stageId, receipt.attemptId, kind);
      assert.equal(sha(file.bytes), receipt.files[kind]?.sha256); assert.equal(file.bytes.length, receipt.files[kind]?.byteLength);
    }
  }
});

test("v4 presentation: request replay survives reconstruction, conflicts on payload, and success cannot be overwritten", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "mock" }; });
  const command = { requestId: "stable-render-id" };
  const first = await f.service.render(f.session.id, digestStage, command);
  f.service.dispose();
  const restarted = f.make();
  assert.deepEqual(await restarted.render(f.session.id, digestStage, command), first);
  await assert.rejects(restarted.render(f.session.id, digestStage, { ...command, retry: true }), V4PresentationConflictError);
  await assert.rejects(restarted.render(f.session.id, ledgerStage, command), V4PresentationConflictError);
  await assert.rejects(restarted.render(f.session.id, digestStage, { requestId: "new-after-success", retry: true }), V4PresentationConflictError);
  assert.equal(compiles, 1);
  assert.deepEqual(await restarted.read(f.session.id, digestStage), [first]);
});

async function historicalRendererFixture(f: Awaited<ReturnType<typeof fixture>>, receipt: V4PresentationReceipt, previousRenderer: string) {
  const old = structuredClone(receipt);
  old.rendererVersion = previousRenderer;
  old.payloadSha256 = sha(JSON.stringify({ sessionId: old.sessionId, stageId: old.stageId,
    authoritySha256: old.authoritySha256, rendererVersion: previousRenderer, retry: false }));
  const oldDirectory = f.directory(old);
  await fs.mkdir(path.dirname(oldDirectory));
  // An explicit historical-version fixture, wholly inside this test's root.
  await fs.rename(f.directory(receipt), oldDirectory);
  await fs.writeFile(path.join(oldDirectory, "manifest.json"), JSON.stringify(old));
  const claimPath = path.join(f.presentationRoot, f.session.id, "claims", "claim-1.json");
  const claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  claim.receipt.rendererVersion = old.rendererVersion;
  claim.receipt.payloadSha256 = old.payloadSha256;
  claim.sha256 = sha(JSON.stringify(claim.receipt));
  await fs.writeFile(claimPath, JSON.stringify(claim));
  return old;
}

for (const previousRenderer of ["v4-source-presentation-v1-local_deterministic_json_to_tex-v3", "v4-source-presentation-v2-local_deterministic_json_to_tex-v4", "v4-source-presentation-v3-local_deterministic_json_to_tex-v4", "v4-source-presentation-v4-local_deterministic_json_to_tex-v4", "v4-source-presentation-v4-local_deterministic_json_to_tex-v5", "v4-research-presentation-v5-local_deterministic_json_to_tex-v5", "v4-research-presentation-v5-local_deterministic_json_to_tex-v6", "v4-research-presentation-v5-local_deterministic_json_to_tex-v7", "v4-research-presentation-v5-local_deterministic_json_to_tex-v8", "v4-research-presentation-v5-local_deterministic_json_to_tex-v9", "v4-research-presentation-v5-local_deterministic_json_to_tex-v10"]) {
test(`v4 presentation: ${previousRenderer} remains readable and permits only explicit append-only renderer upgrades`, async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, digestStage, { requestId: "old-wrapper-fixture" });
  const old = await historicalRendererFixture(f, receipt, previousRenderer);
  const oldDirectory = f.directory(old);
  const oldJson = await fs.readFile(path.join(oldDirectory, "accepted.json"));
  const oldPdf = await fs.readFile(path.join(oldDirectory, "report.pdf"));
  const oldManifest = await fs.readFile(path.join(oldDirectory, "manifest.json"));
  assert.deepEqual(await f.make().read(f.session.id, digestStage), [old]);
  assert.deepEqual((await f.make().readFile(f.session.id, digestStage, old.attemptId, "json")).bytes, oldJson);
  await assert.rejects(f.make().render(f.session.id, digestStage, { requestId: "not-an-explicit-upgrade" }), /explicit retry:true/);
  assert.equal((await f.service.read(f.session.id, digestStage))[0].attemptNumber, 1);
  const upgraded = await f.make().render(f.session.id, digestStage, { requestId: "explicit-new-renderer", retry: true });
  assert.equal(upgraded.status, "succeeded");
  assert.equal(upgraded.attemptNumber, 2, "renderer upgrades share the original authority attempt budget");
  assert.notEqual(upgraded.rendererVersion, old.rendererVersion);
  assert.notEqual(upgraded.attemptId, old.attemptId);
  assert.deepEqual(await f.service.read(f.session.id, digestStage), [old, upgraded]);
  for (const [name, bytes] of [["accepted.json", oldJson], ["report.pdf", oldPdf], ["manifest.json", oldManifest]] as const) {
    assert.deepEqual(await fs.readFile(path.join(oldDirectory, name)), bytes, `historical ${name} remains byte-identical`);
  }
  await assert.rejects(f.make().render(f.session.id, digestStage, { requestId: "same-version-again", retry: true }), /successful immutable.*this renderer/);
});
}

test("v4 presentation: native routes load a v6 Ledger journal before explicitly creating and verifying the current renderer", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "Injected compiler; no TeX process or network." }; });
  const receipt = await f.service.render(f.session.id, ledgerStage, { requestId: "historical-v6-ledger" });
  const old = await historicalRendererFixture(f, receipt, "v4-research-presentation-v5-local_deterministic_json_to_tex-v6");
  const journalPath = path.join(f.presentationRoot, f.session.id, "claims", "claim-1.json");
  const saved = new Map<string, Buffer>();
  for (const filename of [journalPath, ...Object.values(old.files).map(file => path.join(f.directory(old), file.name)), path.join(f.directory(old), "manifest.json")]) {
    saved.set(filename, await fs.readFile(filename));
  }
  f.service.dispose();
  const restarted = f.make(undefined, "manual-research-v1");
  // The actual Express handlers and real presentation/renderer/loader run in
  // process, wholly in this test's root. No listener or live POST is used.
  const router = createV4Router({} as V4Controller, { presentation: restarted });
  const invoke = async (method: "get" | "post", routePath: string, extra: Record<string, string> = {}, body?: unknown): Promise<unknown> => {
    const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
    assert.ok(layer?.route);
    const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
    return await new Promise((resolve, reject) => {
      const response = { json: resolve, setHeader: () => undefined };
      handler({ params: { id: f.session.id, stageId: ledgerStage, ...extra }, query: {}, body } as unknown as Request,
        response as unknown as Response, reject);
    });
  };
  const route = "/sessions/:id/presentations/:stageId";
  assert.deepEqual(await invoke("get", route), [{ ...old, isCurrentRecipe: false }]);
  await assert.rejects(invoke("post", route, {}, { requestId: "implicit-upgrade" }), /explicit retry:true/);
  const current = await invoke("post", route, {}, { requestId: "explicit-current-renderer-upgrade", retry: true }) as V4PresentationReceipt;
  assert.notEqual(current.rendererVersion, old.rendererVersion);
  assert.equal(current.rendererVersion, V4_PRESENTATION_RENDERER_VERSION);
  assert.equal(current.status, "succeeded"); assert.equal(current.attemptNumber, 2);
  assert.equal(current.authoritySha256, old.authoritySha256);
  assert.deepEqual(await invoke("get", route), [{ ...old, isCurrentRecipe: false }, current]);
  for (const entry of [old, current]) for (const kind of ["json", "tex", "text", "pdf", "log"] as const) {
    const location = await invoke("get", `${route}/:attemptId/:kind/location`, { attemptId: entry.attemptId, kind }) as { absolutePath: string; sha256: string; byteLength: number };
    const bytes = (await restarted.readFile(f.session.id, ledgerStage, entry.attemptId, kind)).bytes;
    assert.equal(location.absolutePath, path.join(f.directory(entry), entry.files[kind]!.name));
    assert.equal(sha(bytes), location.sha256); assert.equal(bytes.length, location.byteLength);
    if (kind === "json") assert.deepEqual(JSON.parse(bytes.toString("utf8")), f.session.artifacts.find(item => item.stageId === ledgerStage)!.content);
  }
  const tex = (await restarted.readFile(f.session.id, ledgerStage, current.attemptId, "tex")).bytes.toString("utf8");
  assert.ok(tex.includes("\\newcommand{\\APSourceParameterValue}"), "the v7 renderer recipe reaches the native report");
  assert.ok(tex.includes("VALIDATION ONLY")); assert.ok(!tex.includes("SIMULATION ONLY"));
  assert.equal(compiles, 2);
  // All session claims are validated even when requesting another stage.
  const digest = await invoke("post", route, { stageId: digestStage }, { requestId: "new-stage-after-v6-history" }) as V4PresentationReceipt;
  assert.equal(digest.status, "succeeded"); assert.equal(digest.rendererVersion, V4_PRESENTATION_RENDERER_VERSION);
  assert.equal(digest.attemptNumber, 1); assert.equal(compiles, 3);
  for (const [filename, bytes] of saved) assert.deepEqual(await fs.readFile(filename), bytes, "upgrade never rewrites any historical input, output, manifest or claim");
});

test("v4 presentation: unknown and unshipped renderer recipes still fail closed before a new compile", async t => {
  for (const renderer of [
    "v4-research-presentation-v5-local_deterministic_json_to_tex-v999",
    "v4-research-presentation-v999-local_deterministic_json_to_tex-v7",
    "v4-source-presentation-v1-local_deterministic_json_to_tex-v7",
  ]) await t.test(renderer, async subtest => {
    let compiles = 0;
    const f = await fixture(subtest, async () => { compiles++; return { pdf: fakePdf, log: "Injected fixture only." }; });
    const receipt = await f.service.render(f.session.id, ledgerStage, { requestId: "unknown-recipe-fixture" });
    const unknown = await historicalRendererFixture(f, receipt, renderer);
    const restarted = f.make();
    await assert.rejects(restarted.read(f.session.id, ledgerStage), /Invalid or unsupported presentation identity/);
    await assert.rejects(restarted.readFileLocation(f.session.id, ledgerStage, unknown.attemptId, "json"), V4PresentationIntegrityError);
    await assert.rejects(restarted.render(f.session.id, ledgerStage, { requestId: "must-not-compile", retry: true }), V4PresentationIntegrityError);
    assert.equal(compiles, 1, "an unsupported history is not bypassed to create a new request");
  });
});

test("v4 presentation: upgrades from historical success retain the three-attempt authority budget", async t => {
  const f = await fixture(t);
  const first = await f.service.render(f.session.id, digestStage, { requestId: "historical-success" });
  await historicalRendererFixture(f, first, "v4-source-presentation-v3-local_deterministic_json_to_tex-v4");
  const failing = f.make(async () => ({ log: "injected upgraded renderer failure" }));
  for (const attemptNumber of [2, 3]) {
    const receipt = await failing.render(f.session.id, digestStage, { requestId: `upgraded-failure-${attemptNumber}`, retry: true });
    assert.equal(receipt.status, "failed"); assert.equal(receipt.attemptNumber, attemptNumber);
  }
  await assert.rejects(f.make().render(f.session.id, digestStage, { requestId: "fourth-across-renderers", retry: true }), /three local presentation attempts/);
});

test("v4 presentation: validation profiles label supplied author content separately from Source Lab mock science", async t => {
  for (const [protocol, profile] of [
    ["manual-research-v1", "Research workflow"], ["user-provided-source-v1", "Source validation"],
    ["source-literature-offline-v1", "mock"], ["future-validation-profile", "generic"],
  ]) {
    await t.test(protocol, async subtest => {
      const f = await fixture(subtest);
      const service = f.make(undefined, protocol);
      const receipt = await service.render(f.session.id, digestStage, { requestId: `label-${protocol}` });
      const tex = (await service.readFile(f.session.id, digestStage, receipt.attemptId, "tex")).bytes.toString("utf8");
      const text = (await service.readFile(f.session.id, digestStage, receipt.attemptId, "text")).bytes.toString("utf8");
      const json = (await service.readFile(f.session.id, digestStage, receipt.attemptId, "json")).bytes;
      assert(text.endsWith(json.toString("utf8")));
      assert(tex.includes("not a research paper or scientific acceptance"));
      if (profile === "mock") {
        assert(tex.includes(V4_PRESENTATION_NOTICE));
        assert(receipt.warnings.some(warning => warning.includes("accepted mock science")));
      } else {
        assert(tex.includes("VALIDATION ONLY")); assert(text.includes("VALIDATION ONLY"));
        assert(!tex.includes("SIMULATION ONLY")); assert(!tex.includes("model-authored JSON"));
        assert(receipt.warnings.every(warning => !warning.includes("mock science")));
        if (profile !== "generic") {
          assert(tex.includes(profile));
          assert(receipt.warnings.some(warning => warning.includes("supplied material")));
        }
      }
    });
  }
});

test("v4 presentation: independent instances racing one request compile only once and reject concurrent new requests", { timeout: 10_000 }, async t => {
  const entered = deferred<void>(); const release = deferred<void>(); let compiles = 0;
  const f = await fixture(t, async () => { compiles++; entered.resolve(); await release.promise; return { pdf: fakePdf, log: "mock" }; });
  const second = f.make();
  const runs = [f.service, second].map(service => service.render(f.session.id, digestStage, { requestId: "same-parallel-request" }));
  const settled = Promise.allSettled(runs);
  try {
    await Promise.race([entered.promise, settled.then(() => { throw new Error("No compiler reached its barrier."); })]);
    assert.equal(compiles, 1);
    await assert.rejects(second.render(f.session.id, digestStage, { requestId: "different-parallel-request", retry: true }), V4PresentationConflictError);
  } finally { release.resolve(); await settled; }
  const outcomes = await settled;
  assert(outcomes.every(item => item.status === "fulfilled"));
  assert.equal(compiles, 1);
  assert.equal((await second.read(f.session.id, digestStage)).length, 1);
});

test("v4 presentation: compiler failure retains originals and requires a new explicit bounded retry", async t => {
  const f = await fixture(t, async () => { throw new Error("injected offline compiler failure"); });
  const failed = await f.service.render(f.session.id, digestStage, { requestId: "failure-1" });
  assert.equal(failed.status, "failed"); assert(failed.error); assert(!failed.files.pdf);
  for (const kind of ["json", "tex", "text", "log"] as const) assert((await f.service.readFile(f.session.id, digestStage, failed.attemptId, kind)).bytes.length > 0);
  assert.match((await f.service.readFile(f.session.id, digestStage, failed.attemptId, "log")).bytes.toString(), /injected offline/);
  await assert.rejects(f.service.render(f.session.id, digestStage, { requestId: "implicit-retry" }), V4PresentationConflictError);
  const retry = await f.make(async () => ({ pdf: fakePdf, log: "mock retry" })).render(f.session.id, digestStage, { requestId: "explicit-retry", retry: true });
  assert.equal(retry.status, "succeeded"); assert.equal(retry.attemptNumber, 2); assert.notEqual(retry.attemptId, failed.attemptId);
  assert.deepEqual((await f.service.read(f.session.id, digestStage))[0], failed);
});

test("v4 presentation: all failed local attempts count and restart never resets the three-attempt allowance", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { log: "not available" }; });
  for (let index = 0; index < 3; index++) {
    const result = await f.make().render(f.session.id, ledgerStage, { requestId: `failed-${index}`, retry: index > 0 });
    assert.equal(result.status, "failed"); assert.equal(result.attemptNumber, index + 1);
  }
  await assert.rejects(f.make().render(f.session.id, ledgerStage, { requestId: "fourth", retry: true }), /three local/);
  assert.equal(compiles, 3); assert.equal((await f.service.read(f.session.id, ledgerStage)).length, 3);
});

test("v4 presentation: dispose releases a pending attempt but late compiler success cannot publish it", { timeout: 10_000 }, async t => {
  const entered = deferred<void>(); const release = deferred<void>(); let compiles = 0;
  const f = await fixture(t, async () => { compiles++; entered.resolve(); await release.promise; return { pdf: fakePdf, log: "late success" }; });
  const running = f.service.render(f.session.id, digestStage, { requestId: "dispose-during-render" });
  const settled = running.then(value => ({ value }), error => ({ error }));
  try {
    await Promise.race([entered.promise, settled.then(() => { throw new Error("No compiler reached its barrier."); })]);
    f.service.dispose();
    const pending = await running;
    assert.equal(pending.status, "pending");
    const restarted = f.make(async () => { compiles++; return { pdf: fakePdf, log: "explicit recovery" }; });
    assert.deepEqual(await restarted.read(f.session.id, digestStage), [pending]);
    assert.equal(compiles, 1);
    await assert.rejects(f.service.render(f.session.id, digestStage, { requestId: "disposed" }), /disposed/);
    await assert.rejects(restarted.render(f.session.id, digestStage, { requestId: "must-be-explicit" }), /retry:true/);
    const repaired = await restarted.render(f.session.id, digestStage, { requestId: "explicit-after-dispose", retry: true });
    assert.equal(repaired.attemptNumber, 2); assert.equal(repaired.status, "succeeded");
    release.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await restarted.read(f.session.id, digestStage), [pending, repaired]);
    await assert.rejects(restarted.readFile(f.session.id, digestStage, pending.attemptId, "pdf"), V4PresentationNotFoundError);
  } finally { release.resolve(); await settled; }
});

test("v4 presentation: missing glyphs and timeout fail while overfull boxes stay explicit warnings", async t => {
  for (const [name, log, timedOut, expected] of [["glyph", "Missing character: There is no x in font y", false, "failed"], ["timeout", "timed out", true, "failed"], ["width", "Overfull \\hbox (4pt too wide)", false, "succeeded"]] as const) {
    await t.test(name, async subtest => {
      const f = await fixture(subtest, async () => ({ pdf: fakePdf, log, timedOut }));
      const receipt = await f.service.render(f.session.id, digestStage, { requestId: name });
      assert.equal(receipt.status, expected);
      if (name === "width") assert(receipt.warnings.some(warning => warning.includes("overfull-box")));
      else assert(receipt.error);
    });
  }
});

test("v4 presentation: slow reservation past the fixed deadline must not start a compiler", async t => {
  let clockReads = 0; let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "must not start" }; }, () => clockReads++ === 0 ? 1_000_000 : 1_120_001);
  const receipt = await f.service.render(f.session.id, digestStage, { requestId: "expired-before-compile" });
  assert.equal(compiles, 0); assert.equal(receipt.status, "failed"); assert.equal(receipt.attemptNumber, 1);
  assert.match((await f.service.readFile(f.session.id, digestStage, receipt.attemptId, "log")).bytes.toString(), /not started.*clock\/deadline/);
});

test("v4 presentation: modified bytes and manifest paths fail closed instead of exposing arbitrary files", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, digestStage, { requestId: "tamper-fixture" });
  const directory = f.directory(receipt);
  await fs.appendFile(path.join(directory, "accepted.json"), " "); // Explicit integrity-negative fixture.
  await assert.rejects(f.service.readFile(f.session.id, digestStage, receipt.attemptId, "json"), V4PresentationIntegrityError);
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, receipt.attemptId, "json"), V4PresentationIntegrityError);
  const manifest = { ...receipt, files: { ...receipt.files, tex: { ...receipt.files.tex!, name: "../../outside" } } };
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest)); // Deliberate corrupted manifest.
  await assert.rejects(f.service.read(f.session.id, digestStage), V4PresentationIntegrityError);
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, receipt.attemptId, "tex"), V4PresentationIntegrityError);
  await assert.rejects(f.service.readFile(f.session.id, digestStage, "../../other", "pdf"), V4PresentationInputError);
});

test("v4 presentation: Copy Path resolves only existing immutable files and leaves science, manifests, and bytes untouched", async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, "attempt-00000000-0000-4000-8000-000000000000", "json"), V4PresentationNotFoundError);
  await assert.rejects(fs.stat(f.presentationRoot), { code: "ENOENT" });
  const receipt = await f.service.render(f.session.id, digestStage, { requestId: "copy-path-fixture" });
  const directory = f.directory(receipt), manifestPath = path.join(directory, "manifest.json");
  const manifestBefore = await fs.readFile(manifestPath);
  const journalPath = path.join(f.presentationRoot, f.session.id, "claims", "claim-1.json");
  const journalBefore = await fs.readFile(journalPath);
  for (const kind of ["json", "tex", "text", "pdf", "log"] as const) {
    const location = await f.service.readFileLocation(f.session.id, digestStage, receipt.attemptId, kind);
    const expected = path.join(directory, receipt.files[kind]!.name);
    assert.deepEqual(location, { sessionId: f.session.id, stageId: digestStage, artifactId: receipt.artifactId,
      authoritySha256: receipt.authoritySha256, rendererVersion: receipt.rendererVersion, attemptId: receipt.attemptId,
      kind, absolutePath: expected, sha256: receipt.files[kind]!.sha256, byteLength: receipt.files[kind]!.byteLength });
    assert.ok(path.isAbsolute(location.absolutePath));
    const copiedBytes = await fs.readFile(location.absolutePath);
    assert.deepEqual(copiedBytes, (await f.service.readFile(f.session.id, digestStage, receipt.attemptId, kind)).bytes);
    assert.equal(sha(copiedBytes), location.sha256);
  }
  await assert.rejects(f.service.readFileLocation(f.session.id, ledgerStage, receipt.attemptId, "json"), V4PresentationNotFoundError);
  await assert.rejects(f.service.readFileLocation("v4-other-session", digestStage, receipt.attemptId, "json"), V4PresentationNotFoundError);
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, "../../elsewhere", "json"), V4PresentationInputError);
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, receipt.attemptId, "../../outside" as "json"), V4PresentationInputError);
  assert.deepEqual(await fs.readFile(manifestPath), manifestBefore);
  assert.deepEqual(await fs.readFile(journalPath), journalBefore);
  assert.deepEqual(await f.service.read(f.session.id, digestStage), [receipt]);
});

test("v4 presentation: linked output directories are rejected before compilation", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "mock" }; });
  const outside = path.join(f.root, "not-presentation"); await fs.mkdir(outside);
  await fs.symlink(outside, f.presentationRoot, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(f.service.render(f.session.id, digestStage, { requestId: "linked-root" }), V4PresentationIntegrityError);
  assert.equal(compiles, 0); assert.deepEqual(await fs.readdir(outside), []);
});

test("v4 presentation: Copy Path rejects a linked directory even when its target contains matching file bytes", async t => {
  const f = await fixture(t);
  const receipt = await f.service.render(f.session.id, digestStage, { requestId: "copy-path-linked-fixture" });
  const outside = path.join(f.root, "relocated-presentations");
  assert.equal(path.dirname(outside), f.root);
  assert.equal(path.dirname(f.presentationRoot), f.root);
  await fs.rename(f.presentationRoot, outside);
  await fs.symlink(outside, f.presentationRoot, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(f.service.readFileLocation(f.session.id, digestStage, receipt.attemptId, "pdf"), V4PresentationIntegrityError);
});

test("v4 presentation: claim publication failure never launches a compiler", async t => {
  let compiles = 0;
  const f = await fixture(t, async () => { compiles++; return { pdf: fakePdf, log: "mock" }; });
  const link = fs.link.bind(fs);
  let injected = false;
  t.mock.method(fs, "link", async (source: string, destination: string) => {
    if (destination.includes(`${path.sep}claims${path.sep}`)) { injected = true; throw Object.assign(new Error("injected claim publication failure"), { code: "EIO" }); }
    return link(source, destination);
  });
  await assert.rejects(f.service.render(f.session.id, ledgerStage, { requestId: "claim-write-fails" }), /injected claim/);
  assert(injected); assert.equal(compiles, 0); assert.deepEqual(await f.service.read(f.session.id, ledgerStage), []);
});
