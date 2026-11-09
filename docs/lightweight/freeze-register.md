# 冻结登记（M0 建立，2026-09-24）

依据：实施计划 §1.4。机器可读版本与逐文件清单保存在被 git 忽略的 `output/lightweight-impl/M0/`：`freeze-register.json`、`frozen-server-src-v4.tsv`、`data-manifest-main-app-data-v4.tsv`、`data-manifest-isolated-app-data-v4.tsv`。M1 结束时独立重算一次，全部相符（见实施记录 M1 条）。

| 对象 | 原字节 sha256 | 换行归一 sha256（去 BOM、CRLF→LF） | 备注 |
| --- | --- | --- | --- |
| workflow-definition.json（48,582 B） | 2b2ab9a400853666… | 5d20ce7094fb34a0…（= 发布契约 workflowFingerprint） | 索引 LF、工作区 CRLF，无 eol 属性 |
| forwardWorkflow 段 | — | f5aa1bcb87b62a3aee0ac1d1bca0380eb9286b357deb60f0072b635fd78e7253 | sha256(JSON.stringify(forwardWorkflow))，即旧控制器的 V4_DEFINITION_SHA256 |
| server/src/generated/workflowDefinition.generated.ts | 59b966759ec109f2… | 同左 | |
| server/src/services/orchestrator.ts（4,659,047 B） | 18f24d6606ad335d… | 同左 | |
| server/src/v4/**（166 个文件） | 见 frozen-server-src-v4.tsv | 同表第 4 列 | 清单 sha 3ecbfa7b9dd841b5… |
| docs/autophysicist_workflow_prompts.txt | 09a7650ad4e6f62d… | 同左 | 派生文件，只作回归基线 |
| docs/v4-manual-research-protocol-catalog.txt | 794362568e06fb83… | 103cb205e8df63ae… | 派生文件；工作区为混合换行（见下） |
| app-data/v4（24,267 个文件，1,359,902,851 B） | 清单 sha 125658581575561f… | — | data-manifest-main-app-data-v4.tsv |
| output/readability-validation-20260921/app-data/v4（1,136 个文件，126,618,518 B） | 清单 sha f8ff227cb4bef428… | — | data-manifest-isolated-app-data-v4.tsv，含 9c71fb40 谱系 |

## 已知换行问题（M2 处理）

`.gitattributes` 规定 `server/src/v4/*.ts`、`tools/export-v4-manual-protocol.mjs`、`docs/v4-manual-research-protocol-catalog.txt` 为 `eol=lf`，但工作区中下列文件是 CRLF：

- server/src/v4/controller.ts、developmentResearchCase.ts、developmentSourceProbe.ts、forkedCheckpoint.ts、literatureAssessmentProtocol.ts、manualResearchProtocol.ts、originalWorkspaceRuntime.ts、sessionStore.ts、types.ts、workspaceToolContext.ts
- tools/export-v4-manual-protocol.mjs

目录按 CRLF 字节计算了这些文件的 sha 并逐字嵌入，因此目录本身是混合换行。提交会把它们规范化为 LF，干净克隆中 `check:prompts` 将判定目录过期。处理办法：M2 首个仓库改动为单独提交，只做“按 .gitattributes 转 LF + 重新生成目录”，并证明上表的换行归一 sha 全部不变，同时更新原字节 sha。这是换行规范化，不改变任何冻结对象的内容。

## 共享工具的改动（不属冻结对象）

`tools/live-api-relay.mjs`、`tools/live-relay-response.mjs`、`tools/manual-driver-guard.mjs` 不在本登记内，也不在计划 §1.4 的冻结对象中；它们属于计划第 7 节开头所说“共享工具的改动须所有者明确同意”。~~M2–M8.1 各停点把关时以 `git diff --quiet HEAD` 核对三者未改。~~〔2026-09-27 审查后更正：以 `git diff --quiet HEAD` 单列核对这三个文件，是从 M8 停点起（M8、M8.1 的把关表）；M2–M7 的把关只列冻结路径，没有单列它们。三者自基线 6a5fd20 起在 M8.1 提交 `b11df76` 之前没有任何提交（`git log 6a5fd20..b11df76 -- <三个文件>` 为空），所以实质未改。〕

- 2026-09-26 所有者同意结束原因旁路（计划第 7 节第 6 行；交接 `codex-handoff-2026-09-26.md` 第 5 节）。2026-09-27 M8 后遗留清扫 relay-bypass 批据此改了 `tools/live-api-relay.mjs` 与 `tools/live-relay-response.mjs`，只加 opt-in 开关（`AP_LIVE_RELAY_FINISH_REASON_SIDECAR` / `--finish-reason-sidecar`，默认关闭）与旁路标记的读取、归档（`blind-procedure.md` 第 5 节）。此后把关不再以“两个中继文件 diff 为 0”核对。
- 把关（2026-09-27 审查后修订）：三个文件的换行归一 sha256（去 BOM、CRLF→LF）必须与下表所列的获准版本相同，由 `tools/tests/shared-tools-approved.test.mjs`（`npm run check:runtime-policy`）核对。任何改动都使它失败，不论改动是否已提交。所有者同意的改动，连同这次同意，在下表更新 sha256；未获同意的改动不得更新下表。开关默认关闭、关闭时完成体与此前逐字节相同，另由 `tools/tests/live-relay-response.test.mjs`（同在 `check:runtime-policy`）与 `server/tests/v4HumanRelayUsage.test.ts`（server 旧套件）核对。
  - 更正：此前这里写的是核对“开关默认关闭，关闭时完成体、`/__status` 与日志与此前逐字节相同”，依据 `tools/tests/live-relay-response.test.mjs` 与 `server/tests/v4HumanRelayUsage.test.ts`。这两个测试只把完成体钉死（与写死的字面量逐字节比较）；对 `/__status` 只核对没有旁路字段，对日志只核对不提旁路，`v4HumanRelayUsage` 只对源码做几条正则检查。关闭路径上 `/__status` 或日志的其他改动、中继文件的其他改动，它们都发现不了：审查在草稿区给中继的副本加了一个 `/__status` 字段、两行日志并改写一条报错，runtime-policy 与 `v4HumanRelayUsage` 照样全部通过。
  - 开关关闭时 `/__status` 与日志与改前相同，是审查时的一次性核验：两名核查者各以 HEAD 版与工作树的中继，在开关关闭、outbox 中放了合法旁路标记时对照，id、时间、端口与根路径归一化后，响应体、两次 `/__status`、日志与 done/outbox 的文件清单都相同。此后由上面的 sha 核对守住。
  - 本清扫后续的修复若再改这两个中继文件（仍只限获准的旁路），同时更新下表；协调者提交后可在下表另记获准提交号。

| 文件 | 获准版本的换行归一 sha256 | 获准依据 |
| --- | --- | --- |
| `tools/live-api-relay.mjs` | ca6f8c432a976ad6ba07d4538e72544ee5abfe0217846b41744c5349ed055807 | 2026-11-03 用户“先修复发现的问题”及此前任务内有界技术救助授权内，M345 仅隔离候选：现有失败通道传递精确绑定的 cooperative 无答复终态；普通／Native／UNKNOWN 路径不变，恢复由应用独立校验与原预算决定；旧版本保留下方历史 |
| `tools/live-relay-response.mjs` | 58dfef3ae573721a6d0b3bd679fd820e5f82ab267e5f5fe0555ab02514b2ae40 | 同上；2026-09-27 审查后第 3 块改旁路开关的命令行解析（裸写的开关后跟不是选项的参数时拒绝启动，例如 `--finish-reason-sidecar off`），仍属获准的旁路；此前的获准版本为 a9b0e912…b9bd |
| `tools/manual-driver-guard.mjs` | 3824d43153432e5e78c86559f0fe36e54d356168494899eee0e10687c7d0d0ee | 未改，即基线 6a5fd20 的内容 |

- 主实例的中继进程不因此重启（计划第 7 节第 7 行）；它不设这个变量，行为与 M0 相同。
- 2026-10-15 M135 候选新增严格绑定、共享发布 claim 的技术失败通知，经现有 error 通道保持 unknown、不自动重发；这不是旧旁路授权的扩展，也不重启或修改旧实例。此前 relay 获准归一 SHA 为 `a4e930646bf2f1bf819b64807900b79aa5ca87a7b4383c0e0af179fb80ca7037`，依据仍为 2026-09-26 所有者同意结束原因旁路、2026-09-27 relay-bypass 批实现。
- 2026-10-16 M140 候选在用户“通用交付链也一起完善”及“继续，完整验收通过后按计划做 checkpoint 分段验证。只改通用流程，不动本轮生成结果，不调用真实 DeepSeek”的本轮范围内，保留原严格正常／失败认证，另以审计拒绝的单次请求、claim、launch、completion 和拒绝记录精确绑定 UNKNOWN 终态。共享中继仅将已校验 sidecar 的 UNKNOWN 种类送入原技术错误响应，以及时结束等待；普通回答与旧 failure 响应不变，不改旧实例或旧结果。改动前的 M135 获准归一 SHA `bce7883a37d1c2a12edbf949a9ead86bb2692deafd31e0ce60fc7db7ae30996e` 留在此历史；新哈希仍由原共享工具测试逐字核对，未关闭或放宽该测试。候选完整验收及后续实际 checkpoint 必须分别完成，不能由本登记追认。

- 2026-11-03 M345：在本轮“先修复发现的问题”的授权范围内，修补已识别的协作作者容量错误未到达应用的问题。共享 relay 只转交已验证、独占发布且无已接受／部分／已发布答复的技术终态证据；不写作者答案、不做重试决策、不声称零处理或零费用。旧 Native 与 UNKNOWN 失败仍不自动重发；既有正常完成体和旁路默认不变。M140 的原获准归一 SHA `5f38b693b0ff8a5454262eed3c80a30a23e2ebb8bb749eaab1ce034b3c38b368` 保留在此。仅新隔离候选接受本轮完整验收，主仓库、运行中的旧实例和原失败记录不改；本登记不代表已部署、科研通过或 Native 资格。原共享工具哈希断言原样保留。

## 核对方式

M2 起由 `test:lightweight` 中的冻结测试在每个停点核对；数据根只做 (path,size,sha256) 清单比对，任何实例或脚本不以原件为数据根。

M2 起的机器可读登记已入库：`docs/lightweight/freeze-register.json`（由 M0 的 `freeze-register.json` 与 `output/lightweight-impl/M2/frozen-server-src-v4-after-eol.tsv` 的换行归一 sha 列生成；含 forwardWorkflow 段 hash、server/src/v4 的 166 个文件、两份旧提示目录与两个数据根的清单 sha）。`server/tests/lightweight/freeze.test.ts` 按它逐文件比对换行归一 sha，并核对 server/src/v4 的文件集合不增不减。`docs/v4-manual-research-protocol-catalog.txt` 在 3c0cffb（换行规范化并重新生成）后的值为 3eccf1a3…，登记中注明了 M0 旧值。

原字节：由于 core.autocrlf=true，同一内容在不同检出下可能是 LF 或 CRLF，原字节 sha 不能单独作为登记值。冻结测试因此核对：原字节恰为已登记内容的 LF 形式或 CRLF 形式（出现 BOM、单独 CR 或混合换行即失败）；workflow-definition.json 的原字节 sha 必须是 M0 的 2b2ab9a4…（CRLF 形式）或其 LF 形式。登记的关键值（全部 171 个文件的汇总 sha、forwardWorkflow 段 hash、文件数、workflow-definition.json 的换行归一 sha）钉在测试中；证据目录存在时，另与 M0 登记和 M0 的 server/src/v4 清单逐项核对。重新生成登记不能让改动过的冻结对象通过测试。

数据根的清单比对不在快速层内，在停点运行 `node tools/lightweight/verify-frozen-data.mjs --out <证据>.json` 重算：先核对 M0 清单本身的 sha 与登记一致，再逐文件比较 (path,size,sha256)。同一工具的 `--v5 <v5 仓库>` 选项对实施计划 §1.6 所列 v5 取件源文件做 sha 快照。
