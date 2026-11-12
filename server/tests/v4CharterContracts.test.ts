import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { WORKSPACE_ACQUISITION_ENABLED, WORKSPACE_ACQUISITION_FIXED_MESSAGE } from "../../shared/workspace-acquisition-policy.mjs";

// Document-only contracts. No controller, storage, model, route, or service is
// executed here. Passing these tests does not certify v4 runtime adoption.
// Since 2026-09-24 the governing charter is the lightweight forward charter; the
// clauses below describe the archived v4 forward charter and the legacy
// server/src/v4 controller it still explains.
const repoRoot = path.resolve(import.meta.dirname, "../..");
const governingCharterPath = path.join(repoRoot, "docs/autophysicist-design-charter.md");
const forwardCharterArchivePath = path.join(repoRoot, "docs/archive/autophysicist-design-charter-v4-forward-2026-09-23.md");
const charter = fs.readFileSync(forwardCharterArchivePath, "utf8");
const archivePath = path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md");

// A checkout archive is the immutable original RAW bytes. A source-only package
// has the already-defined exact LF representation. A recomputable manifest digest
// establishes internal integrity, NOT publisher identity or an official signature.
const forwardArchiveRelative = "docs/archive/autophysicist-design-charter-v4-forward-2026-09-23.md";
type ByteIdentity = Readonly<{ bytes: number; sha256: string }>;
const forwardArchiveRaw: ByteIdentity = Object.freeze({
  bytes: 157629, sha256: "5d2b7cbf61d47828cd293a38d16fe9a533e332d6e3ed4cfbc9e5c9f89b51c673",
});
const forwardArchivePackage: ByteIdentity = Object.freeze({
  bytes: 156977, sha256: "60929014bd5072d7e2b6390b8a4631d5c65a43a90ddf2ff09676a1ed921069cc",
});
const digest = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
function assertExactArchiveBytes(bytes: Uint8Array, expected: ByteIdentity): void {
  assert.equal(bytes.byteLength, expected.bytes, "ARCHIVE_EXACT_BYTES");
  assert.equal(digest(bytes), expected.sha256, "ARCHIVE_EXACT_SHA256");
}
type ManifestStatus = { isFile(): boolean; isSymbolicLink(): boolean };
type PackageMetadata = Readonly<{ kind: "absent" } | { kind: "present"; value: unknown }>;
function sourcePackageManifest(
  stat: () => ManifestStatus = () => fs.lstatSync(path.join(repoRoot, "release-package-manifest.json")),
  read: () => Buffer = () => fs.readFileSync(path.join(repoRoot, "release-package-manifest.json")),
): PackageMetadata {
  let status: ManifestStatus;
  try { status = stat(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "absent" }; throw error; }
  assert.ok(status.isFile() && !status.isSymbolicLink(), "PACKAGE_MANIFEST_REGULAR");
  // A present but unreadable, vanished, invalid-UTF8 or malformed manifest fails.
  // No catch/fallback after existence is established; no BOM stripping.
  return { kind: "present", value: JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(read())) as unknown };
}
function knownPackageArchiveIdentity(value: unknown): ByteIdentity {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), "PACKAGE_MANIFEST_OBJECT");
  const manifest = value as Record<string, unknown>;
  assert.equal(manifest.schemaVersion, "autophysicist-source-package-v1", "PACKAGE_MANIFEST_SCHEMA");
  assert.equal(manifest.sourceOnly, true, "PACKAGE_MANIFEST_SOURCE_ONLY");
  assert.equal(manifest.excludedPrivateRuntimePaths, true, "PACKAGE_MANIFEST_PRIVATE_SCOPE");
  assert.match(String(manifest.releaseFingerprint), /^[a-f0-9]{64}$/, "PACKAGE_MANIFEST_RELEASE");
  const { manifestSha256, ...body } = manifest;
  assert.match(String(manifestSha256), /^[a-f0-9]{64}$/, "PACKAGE_MANIFEST_DIGEST");
  assert.equal(digest(JSON.stringify(body)), manifestSha256, "PACKAGE_MANIFEST_BODY_DIGEST");
  assert.ok(Array.isArray(manifest.entries), "PACKAGE_MANIFEST_ENTRIES");
  const entries = manifest.entries as Array<Record<string, unknown>>;
  assert.ok(entries.every(entry => entry !== null && typeof entry === "object"
    && typeof entry.file === "string" && !entry.file.startsWith("/") && !/[\\:]/.test(entry.file)
    && [...entry.file].every(character => character.charCodeAt(0) >= 32)
    && entry.file.split("/").every(part => part && part !== "." && part !== "..")
    && Number.isSafeInteger(entry.byteLength) && Number(entry.byteLength) >= 0
    && typeof entry.sha256 === "string" && /^[a-f0-9]{64}$/.test(entry.sha256)), "PACKAGE_MANIFEST_ENTRY_SHAPE");
  assert.equal(new Set(entries.map(entry => entry.file)).size, entries.length, "PACKAGE_MANIFEST_DUPLICATE_ENTRY");
  const matching = entries.filter(entry => entry.file === forwardArchiveRelative);
  assert.equal(matching.length, 1, "PACKAGE_ARCHIVE_ENTRY_UNIQUE");
  assert.deepEqual({ bytes: matching[0].byteLength, sha256: matching[0].sha256 },
    forwardArchivePackage, "PACKAGE_ARCHIVE_KNOWN_IDENTITY");
  return forwardArchivePackage;
}
function archiveRepresentationIdentity(metadata: PackageMetadata): ByteIdentity {
  return metadata.kind === "absent" ? forwardArchiveRaw : knownPackageArchiveIdentity(metadata.value);
}

test("governing charter retains original RAW archive or exact known LF package representation, not source authentication", () => {
  const governing = fs.readFileSync(governingCharterPath, "utf8");
  assert.match(governing, /文档身份：AP-CHARTER-V4-LIGHTWEIGHT/);
  assert.match(governing, /docs\/archive\/autophysicist-design-charter-v4-forward-2026-09-23\.md/);
  const archived = fs.readFileSync(forwardCharterArchivePath);
  const manifest = sourcePackageManifest();
  assertExactArchiveBytes(archived, archiveRepresentationIdentity(manifest));
});

test("archive package metadata is strict integrity evidence and never authorizes a new archive identity", () => {
  const withBodyDigest = (body: Record<string, unknown>): Record<string, unknown> =>
    ({ ...body, manifestSha256: digest(JSON.stringify(body)) });
  const body = (): Record<string, unknown> => ({
    schemaVersion: "autophysicist-source-package-v1", releaseFingerprint: "1".repeat(64),
    sourceOnly: true, excludedPrivateRuntimePaths: true,
    entries: [{ file: forwardArchiveRelative, byteLength: forwardArchivePackage.bytes, sha256: forwardArchivePackage.sha256 }],
  });
  assert.deepEqual(knownPackageArchiveIdentity(withBodyDigest(body())), forwardArchivePackage);
  assert.throws(() => knownPackageArchiveIdentity(null), /PACKAGE_MANIFEST_OBJECT/);
  const badDigest = withBodyDigest(body()); badDigest.manifestSha256 = "0".repeat(64);
  assert.throws(() => knownPackageArchiveIdentity(badDigest), /PACKAGE_MANIFEST_BODY_DIGEST/);
  const absent = body(); absent.entries = [];
  assert.throws(() => knownPackageArchiveIdentity(withBodyDigest(absent)), /PACKAGE_ARCHIVE_ENTRY_UNIQUE/);
  const duplicate = body(); const duplicateRows = duplicate.entries as Array<Record<string, unknown>>;
  duplicateRows.push({ ...duplicateRows[0] });
  assert.throws(() => knownPackageArchiveIdentity(withBodyDigest(duplicate)), /PACKAGE_MANIFEST_DUPLICATE_ENTRY/);
  const changed = body(); (changed.entries as Array<Record<string, unknown>>)[0].sha256 = "2".repeat(64);
  // Even a fully recomputed internal digest cannot bless altered archive bytes.
  assert.throws(() => knownPackageArchiveIdentity(withBodyDigest(changed)), /PACKAGE_ARCHIVE_KNOWN_IDENTITY/);
  const notPackage = body(); notPackage.sourceOnly = false;
  assert.throws(() => knownPackageArchiveIdentity(withBodyDigest(notPackage)), /PACKAGE_MANIFEST_SOURCE_ONLY/);
  for (const control of [0, 31]) {
    const invalidPath = body();
    (invalidPath.entries as Array<Record<string, unknown>>)[0].file = forwardArchiveRelative + String.fromCharCode(control);
    assert.throws(() => knownPackageArchiveIdentity(withBodyDigest(invalidPath)), /PACKAGE_MANIFEST_ENTRY_SHAPE/);
  }
});

test("only ENOENT permits original-RAW mode; present bad manifest never falls back", () => {
  let reads = 0;
  const absent = () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); };
  assert.deepEqual(sourcePackageManifest(absent, () => { reads++; return Buffer.alloc(0); }), { kind: "absent" });
  assert.equal(reads, 0);
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.throws(() => sourcePackageManifest(() => { throw denied; }), error => error === denied);
  const ordinary = () => ({ isFile: () => true, isSymbolicLink: () => false }) as ManifestStatus;
  for (const presentJson of ["null", '{"kind":"absent"}']) {
    const observed = sourcePackageManifest(ordinary, () => Buffer.from(presentJson));
    assert.equal(observed.kind, "present");
    // Exercise the SAME reader -> selector path as the actual archive test.
    assert.throws(() => archiveRepresentationIdentity(observed), /PACKAGE_MANIFEST_/);
  }
  for (const raw of [Buffer.from("{"), Buffer.from([0xff]), Buffer.from("\uFEFF{}")])
    assert.throws(() => sourcePackageManifest(ordinary, () => raw));
  const vanished = Object.assign(new Error("vanished after stat"), { code: "ENOENT" });
  assert.throws(() => sourcePackageManifest(ordinary, () => { throw vanished; }), error => error === vanished);
  assert.throws(() => sourcePackageManifest(() => ({ isFile: () => true, isSymbolicLink: () => true }) as ManifestStatus), /PACKAGE_MANIFEST_REGULAR/);
});

test("exact byte identity rejects changed text, BOM and mixed EOL rather than normalizing them", () => {
  const canonical = Buffer.from("fixed archive\nsecond line\n", "utf8");
  const expected = { bytes: canonical.length, sha256: digest(canonical) };
  assertExactArchiveBytes(canonical, expected);
  for (const modified of [
    Buffer.from("fixed archive\nSecond line\n", "utf8"),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), canonical]),
    Buffer.from("fixed archive\r\nsecond line\n", "utf8"),
    Buffer.from("fixed archive\r\nsecond line\r\n", "utf8"),
  ]) assert.throws(() => assertExactArchiveBytes(modified, expected), /ARCHIVE_EXACT/);
});
const clauseHeaders = [...charter.matchAll(/^### [^\n]*\b(V4-[A-Z]+-\d{3})\b[^\n]*$/gm)];

function clause(id: string): string {
  const matches = clauseHeaders.filter(match => match[1] === id);
  assert.equal(matches.length, 1, `exactly one stable design clause ${id}`);
  const start = matches[0].index + matches[0][0].length;
  const remainder = charter.slice(start);
  const nextHeading = /^#{1,3} /m.exec(remainder);
  return remainder.slice(0, nextHeading?.index ?? remainder.length);
}

test("v4 design declaration: stable clauses explicitly retain pending runtime adoption", () => {
  assert.match(charter, /文档身份：AP-CHARTER-V4/);
  for (const id of [
    "V4-STATUS-001", "V4-AUTH-001", "V4-EVIDENCE-001", "V4-FLOW-001", "V4-RETRY-001",
    "V4-SCOPE-001", "V4-END-001", "V4-IDEA-001", "V4-CALL-001", "V4-CONTEXT-001",
    "V4-STATE-001", "V4-SAFETY-001", "V4-VERIFY-001",
  ]) assert.ok(clause(id).trim(), `${id} has a nonempty declaration`);
  const status = clause("V4-STATUS-001");
  assert.match(status, /runtime adoption: pending/);
  assert.match(status, /关闭全部非 v4 科研接口/);
  assert.match(status, /旧回跳控制路由和旧自动心跳已删除/);
  assert.match(status, /代码入口隔离不等于真实论文全流程验收/);
  assert.match(status, /不得把受控人工 API 验证称为已完成正式科学运行验收/);
  assert.match(status, /不直接将 v3 会话装入 v4 继续跑/);
  assert.match(status, /workflow-definition\.json/);
});

test("v4 original controls identify actual bounded transport without claiming scientific readiness", () => {
  assert.match(clause("V4-STATUS-001"), /runtime adoption: pending/);
  const appPath = path.join(repoRoot, "src/App.tsx");
  const appSource = fs.readFileSync(appPath, "utf8");
  const appFile = ts.createSourceFile(appPath, appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const notices: ts.JsxElement[] = [];
  function visit(node: ts.Node): void {
    if (ts.isJsxElement(node)) {
      const adoption = node.openingElement.attributes.properties.find(attribute =>
        ts.isJsxAttribute(attribute) && attribute.name.getText(appFile) === "data-workflow-adoption");
      if (adoption && ts.isJsxAttribute(adoption)) {
        assert.ok(adoption.initializer && ts.isStringLiteral(adoption.initializer));
        assert.equal(adoption.initializer.text, "v4-original-controls");
        notices.push(node);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(appFile);
  assert.equal(notices.length, 1, "one explicit original-controls capability notice in the page source");
  const notice = notices[0].getText(appFile);
  assert.match(notice, /Runs successive workflow stages automatically when enabled/);
  // Acquisition is a fixed operational capability, no longer a user-facing toggle
  // or a second explanation in the original Auto Research notice.
  assert.equal(WORKSPACE_ACQUISITION_ENABLED, true);
  assert.match(WORKSPACE_ACQUISITION_FIXED_MESSAGE, /within the recorded stage and retrieval allowances/);
  assert.match(WORKSPACE_ACQUISITION_FIXED_MESSAGE, /only when research explicitly requests it/);
  assert.match(WORKSPACE_ACQUISITION_FIXED_MESSAGE, /No request was dispatched and no research record was changed/);
  assert.doesNotMatch(notice, /External acquisition|public literature/);
  assert.doesNotMatch(notice, /Fixed API capacity|Explicit search|Manual API/);
  const capabilityDoc = fs.readFileSync(path.join(repoRoot, "docs/v4-release-capability-matrix.md"), "utf8");
  assert.match(capabilityDoc, /not.*scientific readiness|not publication approval/);
  assert.match(appSource, /configureWorkspaceTransport\(originalWorkspaceFetch\)/);
  const html = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
  const titles = [...html.matchAll(/<title>([^<]+)<\/title>/g)];
  assert.equal(titles.length, 1);
  assert.equal(titles[0][1], "AutoPhysicist");
  assert.match(html, /<html lang="en">/);
});

test("v4 design declaration: the inherited v3 charter remains byte-bound to the source-copy receipt", () => {
  const archive = fs.readFileSync(archivePath);
  const manifest = JSON.parse(fs.readFileSync(
    path.join(repoRoot, "docs/v4-source-copy-manifest-2026-09-08.json"), "utf8",
  )) as { files: Array<{ path: string; bytes: number; sha256: string }> };
  const original = manifest.files.filter(entry => entry.path === "docs/autophysicist-design-charter.md");
  assert.equal(original.length, 1, "one original charter identity in the source-only copy receipt");
  assert.equal(archive.length, original[0].bytes);
  assert.equal(createHash("sha256").update(archive).digest("hex"), original[0].sha256);
  assert.match(clause("V4-STATUS-001"), /archive\/autophysicist-design-charter-v3-2\.0\.md/);
  assert.match(clause("V4-STATUS-001"), /只解释旧代码，不继续授权 v4 新设计/);
});

test("v4 design declaration: inherited implementation assertions explicitly name archived v3 compatibility", () => {
  const inheritedFiles = [
    "attachmentPolicy", "backHalfSameCallDedupe", "computationReviewTransport", "derivationPlanSinglePass",
    "literatureSetTransport", "localFirstReportLatexDefault", "localReportLatexRenderers", "noveltyRetrievalDedup",
    "researchContractInputConvergence", "researchContractLedgerIndexAndDegradedMarker", "sourceExcerptWindows",
    "stageRerunFuseAccounting", "theoryAddendumInputProjection", "workflowArchitectureContracts",
  ];
  for (const name of inheritedFiles) {
    const file = path.join(repoRoot, "server/tests", `${name}.test.ts`);
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, /(?:docs\/archive\/|"docs",\s*"archive",\s*")autophysicist-design-charter-v3-2\.0\.md/,
      `${name} explicitly reads the docs/archive authority`);
    assert.doesNotMatch(source, /["'](?:docs\/)?autophysicist-design-charter\.md["']/,
      `${name} cannot pin inherited implementation language to the current v4 charter`);
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    let inheritedAssertions = 0;
    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node) && node.expression.getText(sourceFile) === "test" && node.arguments.length > 1) {
        const body = node.arguments[node.arguments.length - 1].getText(sourceFile);
        if (/\b(?:charterText|designCharterText|charter)\b/.test(body)) {
          inheritedAssertions++;
          const title = node.arguments[0];
          assert.ok(ts.isStringLiteral(title), `${name} uses an explicit compatibility test title`);
          assert.match(title.text, /^inherited v3 compatibility:/);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
    assert.ok(inheritedAssertions > 0, `${name} retains its charter assertions rather than removing them`);
  }
});

test("v4 design declaration: forward-only progress does not reinterpret blocked work as an unnecessary branch", () => {
  const flow = clause("V4-FLOW-001");
  assert.match(flow, /取消自动跨阶段回跳/);
  assert.match(flow, /不保留绕过新控制器的手动上游重跑入口/);
  assert.match(flow, /已接受的上游产物冻结/);
  assert.match(flow, /“被阻断而无法计算”不能冒充“不需要计算”/);
  assert.match(flow, /提出下一轮任务/);
  assert.match(flow, /失效依据及依赖它的主张不能继续作为有效证据/);
});

test("v4 design declaration: trial retry budgets bind seven complex stages, shared caps, and an exclusive Final Report reservation", () => {
  const retry = clause("V4-RETRY-001");
  assert.match(retry, /不得重写已接受上游、换中心问题或放宽预承诺标准/);
  assert.match(retry, /科学修正、结构修复、网络\/服务重试、材料访问\/续传/);
  assert.match(retry, /备用模型及嵌套调用全部计数/);
  assert.match(retry, /4\.0\.3 试行设计配额/);
  assert.match(retry, /分级及预留规则仅用于显式绑定 4\.0\.3 的新完整研究会话，不能声称已作用于历史无绑定会话/);
  const budgetRows = [...retry.matchAll(/^\| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)];
  const trialLimit = (name: string): number => {
    const rows = budgetRows.filter(row => row[1].trim() === name);
    assert.equal(rows.length, 1, `one trial budget for ${name}`);
    const value = /\d+/.exec(rows[0][2]);
    assert.ok(value, `${name} has an explicit numeric limit`);
    const limit = Number(value[0]);
    assert.ok(Number.isSafeInteger(limit) && limit > 0, `${name} is finite and positive`);
    return limit;
  };
  for (const [name, expected] of [
    ["首次科学生成或初次审查", 1], ["普通阶段科学修正", 1], ["指定复杂作者阶段科学修正", 2],
    ["API 格式修复", 1], ["网络/服务重试", 2], ["补充材料访问", 2], ["API 续传", 1],
    ["阶段全部 provider 请求", 8], ["任务全部 provider 请求", 100],
  ] as const) assert.equal(trialLimit(name), expected, `${name} has the exact user-confirmed trial limit`);
  const complexStages = [...retry.matchAll(/^\| ([^|\r\n]+) \| `([a-z_]+)` \|$/gm)]
    .map(row => [row[1].trim(), row[2]]);
  assert.deepEqual(complexStages, [
    ["Research Contract", "research_target_contract"], ["Derivation Plan", "derivation_plan"],
    ["Derivation Execution", "derivation_execution"], ["Programming Plan", "programming_plan"],
    ["Program Data Preparation", "program_data_preparation"], ["Evidence Synthesis", "evidence_synthesis"],
    ["Manuscript Draft", "manuscript_draft"],
  ], "exactly seven named complex author stages, with no inferred stage-group expansion");
  assert.match(retry, /替代普通 1 轮，不是 1\+2/);
  assert.match(retry, /分项额度与总额度同时约束，不是可以相加使用的独立预算池/);
  assert.match(retry, /已耗尽单阶段 8 次，就不能再补足修正轮数/);
  assert.match(retry, /子步骤、分块、备用模型、重启、换请求 ID 不产生新额度/);
  assert.match(retry, /失败、结果未知及“没有实际修改”的已发送请求不退还额度/);
  assert.match(retry, /不把一轮\/两轮变成固定流程/);
  assert.match(retry, /有效的不利结论本身不是重审理由，不能反复换模型或审到通过/);
  assert.match(retry, /网络重试不得用于掩盖科学不通过、格式错误或上下文超限/);
  assert.match(retry, /不能盲目再次发送可能已完成的请求/);
  assert.match(retry, /非 Final Report 阶段累计最多使用 99 次/);
  assert.match(retry, /独占预留 1 次给 Final Report 的首次报告生成，不是第 101 次/);
  assert.match(retry, /Final Report 内非首次报告生成的请求，不得占用独占预留位/);
  assert.match(retry, /首次报告请求实际发送即消耗预留位，失败或结果未知也不返还、不重新预留/);
  assert.match(retry, /其他剩余额度仍可用于合法修正\/恢复/);
  assert.match(retry, /本地事实性 Final Report，不能为完成报告追加第 101 次请求/);
  assert.match(retry, /不为消耗预留位而发请求/);
  assert.match(retry, /后续经用户授权的 \*\*三轮测试\*\*/);
  assert.match(retry, /三轮后依据记录讨论是否调整/);
  assert.match(retry, /不自动加额，也不因本章更新立即启动三轮任务/);
  assert.match(retry, /重复点击、刷新、重启、轮询、换 API 模型和超时恢复不重置预算/);
  assert.match(retry, /未知用量不能当真实费用为零/);
});

test("v4 design declaration: scope reduction never silently changes the central model or evidentiary standard", () => {
  const scope = clause("V4-SCOPE-001");
  assert.match(scope, /范围收敛由 API 明确声明保留、撤回、阻断的主张/);
  assert.match(scope, /不得改变作用量、核心模型、中心问题或检验标准却沿用原目标身份/);
  assert.match(scope, /不得事后放宽显著性、精度、拟合范围或验收阈值/);
  assert.match(scope, /核心目标改变需要新任务\/新目标及新证据绑定/);
  assert.match(scope, /不改写冻结的 Research Contract/);
});

test("v4 design declaration: every delivery reaches Final Report while technical fallback never invents scientific acceptance", () => {
  const ending = clause("V4-END-001");
  const outcomeRows = [...ending.matchAll(/^\| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)]
    .map(row => row[1].trim()).filter(value => value !== "Final Report 交付类型" && !/^-+$/.test(value));
  assert.deepEqual(outcomeRows, ["论文候选稿", "有限或证据不足的研究报告", "核心前提不成立的研究报告", "技术事实或未完成报告"]);
  assert.match(ending, /充分验证且有新增贡献的负结果/);
  assert.match(ending, /禁止在中间阶段因证据不足、前提失败或技术问题直接结案/);
  assert.match(ending, /Final Report 是必经的正式阶段，不是可选附件/);
  assert.match(ending, /同一个 Final Report 阶段的不同交付/);
  assert.match(ending, /不能自动判成证据不足、前提不成立或有效负结果/);
  assert.match(ending, /未获得有效科学结论/);
  assert.match(ending, /API 不可用、写作及有界修复失败或没有相关剩余额度时/);
  assert.match(ending, /仍须进入 Final Report，由本地模板生成明确标记的事实性最终报告/);
  assert.match(ending, /不能为凑齐阶段而伪造通过、强做无依据计算或编造论文/);
  assert.match(ending, /不新增科学解释、主张保留判断或创新性认证/);
  assert.match(ending, /事实性保底完成不等于 API 科学报告已接受、科学审查通过或达到 journal level/);
  assert.match(ending, /正式排版失败时保留可读纯文本/);
  assert.match(ending, /所有正文及证据引用先持久保存，再记录 Final Report 已完成并提交整轮终态/);
  assert.match(ending, /不能先关闭任务再把报告当可选导出/);
  assert.match(ending, /不能为了写报告本地补造合同/);
  assert.match(ending, /不追写旧封存任务/);
  assert.match(ending, /用户明确暂停、停止或撤销权限时，立即停止相关操作/);
  assert.match(ending, /不因“必经 Final Report”自动继续研究、追加 API 调用或重跑程序/);
  assert.match(ending, /无法完成时如实保持可恢复故障\/中断状态，不能虚报完成/);
  assert.match(ending, /终态不可再写，重复继续返回同一结果/);
  assert.match(ending, /再研究使用显式新任务/);
});

test("v4 design declaration: five candidates and a minimal two-or-three combination do not force a viable target", () => {
  const idea = clause("V4-IDEA-001");
  assert.match(idea, /严格 5 项/);
  assert.match(idea, /不同且结构完整/);
  assert.match(idea, /组合 \*\*2–3 项\*\*/);
  assert.match(idea, /不能本地凑数、复制候选或编造创新性/);
  assert.match(idea, /同一个可检验问题，分别保留风险/);
  assert.match(idea, /Research Contract 激活前做精确目标的有界查新/);
  assert.match(idea, /无可行目标时记录原因并降低交付目标/);
  assert.match(idea, /后续缺少目标依据的科学步骤标为未执行，仍进入 Final Report/);
  assert.match(idea, /可以给出下一轮建议，但不能中途结案或自动重开无限五项板/);
  assert.match(idea, /五项属于同一个冻结候选板/);
  assert.match(idea, /不能混入其他板、创造第六项、嵌套组合/);
});

test("v4 design declaration: scientific authorship, exact evidence, and low-call presentation stay distinct", () => {
  assert.match(clause("V4-AUTH-001"), /拿不到有效科学决定时记录技术失败、未知和未执行原因/);
  assert.match(clause("V4-AUTH-001"), /转入 Final Report 的事实性保底交付/);
  assert.match(clause("V4-AUTH-001"), /不能在中间阶段直接封存整轮/);
  assert.match(clause("V4-AUTH-001"), /不能自动生成通过、负结果或“核心前提不成立”/);
  assert.match(clause("V4-EVIDENCE-001"), /失败、未执行、跳过、未知不能冒充通过/);
  assert.match(clause("V4-EVIDENCE-001"), /决定性证据必须实际进入有效上下文/);
  assert.match(clause("V4-CALL-001"), /先接受科学 JSON，再本地模板生成报告\/PDF/);
  assert.match(clause("V4-CALL-001"), /失败不重做科学内容，不扣科学修正额度/);
  assert.match(clause("V4-CALL-001"), /科学 JSON 前置只适用于科学产物及其派生展示/);
  assert.match(clause("V4-CALL-001"), /不得阻断 V4-END-001 的 Final Report 事实性保底/);
  assert.match(clause("V4-CALL-001"), /没有有效科学 JSON 时，直接以真实任务、已有原件、操作记录和未知项生成明确标记的最终报告/);
  assert.match(clause("V4-CALL-001"), /不补造科学 JSON，也不把本地报告冒充 API 科学产物/);
  assert.match(clause("V4-CONTEXT-001"), /总上下文 1,000,000 tokens、最大输出 384,000 tokens、安全预留 32,000 tokens/);
  assert.match(clause("V4-CONTEXT-001"), /固定应用配置不是证明任意供应商实际具有这种能力/);
  assert.match(clause("V4-CONTEXT-001"), /不能静默截断、换模型、增大容量或伪造成功/);
  assert.match(clause("V4-CONTEXT-001"), /原开局声明、历史输入\/响应、科学产物、计数和截止时间不变/);
  assert.match(clause("V4-CONTEXT-001"), /原始响应先存后解析/);
  assert.match(clause("V4-CONTEXT-001"), /科学输入或合同改变不能误用缓存/);
});

test("v4 design declaration: state and task intent remain binding without per-run approval; manual and autonomous scientific acceptance are separate", () => {
  assert.match(clause("V4-STATE-001"), /手动、Auto、API、恢复使用同一串行推进入口/);
  assert.match(clause("V4-STATE-001"), /过时响应不能覆盖新尝试/);
  assert.match(clause("V4-SAFETY-001"), /Auto 默认关闭/);
  assert.match(clause("V4-SAFETY-001"), /用户明确启动、继续任务或开启 Auto/);
  assert.match(clause("V4-SAFETY-001"), /不再要求每个 Program Execution 单独获得用户批准/);
  assert.match(clause("V4-SAFETY-001"), /普通询问、打开网页、查看记录、刷新和服务重启不构成运行意图/);
  assert.match(clause("V4-SAFETY-001"), /取消逐次确认不取消执行前的包完整性、代码\/输入哈希、路径与任务绑定、输出约束、计时、停止及防重复运行检查/);
  assert.match(clause("V4-SAFETY-001"), /当前运行器不是强安全沙箱/);
  assert.doesNotMatch(clause("V4-SAFETY-001"), /执行 API 新写 Python 仍须用户明确批准/);
  assert.match(clause("V4-SAFETY-001"), /不得自动复制旧任务和凭据/);
  const verification = clause("V4-VERIFY-001");
  assert.match(verification, /旧测试通过仅证明继承基线没坏，不证明单向控制器上线/);
  assert.match(verification, /开发者代填的演示不计作真实 API 自主运行成功/);
  assert.match(verification, /人工 API 验证入口与真实 API 自主运行分别验收/);
  assert.match(verification, /单向控制器和科学管线通过对应工程验收后/);
  assert.match(verification, /多论文、真实模型、无需开发者救场及成本有效性仍须独立实测/);
});
