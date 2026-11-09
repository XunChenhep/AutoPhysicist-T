# AutoPhysicist v4 轻量前进流程实施计划

**2026-10-23 当前工程验收门槛（所有者明确要求）。** 后续新候选的完整 quick 与 blind 层各自固定为 **350 秒**，替代下述 2026-10-19 的 300 秒政策。准备、启动、复制、测试和清理全部计入，默认 12 并发、原测试集合、功能／安全断言、条件 skip、TEMP／模板策略不变；功能失败、清理未确认或超限仍退出非零。不增加 CLI／环境变量提额入口或新功能。无层名历史 helper 的 120 秒、科研／Native／API／Python／PDF 时限、清理宽限和调用额度不变。旧决定、冻结计划及失败按当时门槛保留，M229 原 300 秒失败不追认通过；新源码和计划冻结后重新完整验收。

**2026-10-19 当前工程验收门槛（所有者明确要求）。** 后续完整 quick 与 blind 层各自固定为 **300 秒**，准备、测试、复制和清理全部计入；默认 12 并发、原测试集合、功能／安全断言、条件 skip 不变。无层名历史 helper 仍为 120 秒，不改变科研阶段／Native／API／Python 时限或调用额度。下述 200／180／120 秒决定保留为当时历史，冻结计划及旧结果不能追改。只同步固定工程政策及边界测试，不增加提额入口或新功能；后续整合候选仍须重新完整验收。

**2026-10-12 当前工程验收门槛（所有者明确同意）。** 完整 quick 与 blind 层各自固定为 200 秒，准备、复制、测试及清理全部计入；默认 12 并发、测试集合、原有功能与安全断言和原条件 skip 不变，门槛策略测试同步并补充 200 秒边界。旧 120／180 秒口径及失败记录保留为历史，不追认通过。无层名历史 helper 仍为 120 秒，不改变科研阶段、API、Python 限时或调用额度。当前实现及边界断言见 `tools/lightweight/quick-layer-runtime.mjs`、`quickLayerBudgetPolicy.test.ts`；当前验收口径以 `docs/lightweight/acceptance-procedure.md` 为准。

- 文档身份：AP-IMPL-V4-LIGHTWEIGHT（定稿，2026-09-24 经用户授权由 Claude 裁定细节）
- 依据：设计总章 AP-CHARTER-V4-LIGHTWEIGHT，修订 lightweight-forward-2（2026-09-24 定稿）
- 开发基线：`E:\示例\autophysicistv4`，基点提交 58062a1；日期 2026-09-24

## 0 文档说明

**2026-10-06 所有者决定（工程时间门槛）。** 完整 quick 层的门槛由 120 秒改为 **180 秒**；blind 层仍为 120 秒。完整准备、复制、校验和清理均计入相应层的墙钟，超限真实退出非零。默认 12 文件并发、已有测试集合、断言和跳过策略不变；这不修改科研 API/Python 时限、科学预算或流程定义。下文及历史实施记录中的两分钟门槛保留其历史事实；此后 quick 按本条执行，并重新完整验收，不将旧超限运行改写为通过。

**状态。** 本文已定稿，位于 `docs/v4-lightweight-implementation-plan.md`，尚未开始实施。M0 起按本文推进；各停点需要的授权见第 5、7 节。

文中的代码事实（file:line）来自 09-24 的代码测绘、方案评审和两轮审查。两轮审查共提出 26 条必改项（完整性 14 条、轻量守护 12 条），已全部并入各里程碑的范围、验收或停点。实施到某个里程碑时，先复核行号；行号有漂移的，以实际代码为准，并记入实施记录。

**与总章的关系**
- 总章是最高依据。本文是 §1 列名的配套文件"实施计划"，不增加模型必填字段、固定小节、固定词表或前进条件；与总章冲突时，以总章为准。
- `§x` 指总章节号，`charter:N` 指总章文件的行号。
- 单次实验的结论只写入实施记录，不写入总章（§1）。
- 总章本身不授权调用模型（§12），所以每次实跑都在停点单独请求授权。

**配套文件的地位。** 以下配套文件都受总章约束：新流程定义（含修订规程）、文件交接约定、检查登记、功能保留清单、界面适配表、运行配置默认值、验收规程，以及冻结登记和实施记录。各文件的位置与写作时间见第 4 节。其中，新流程定义是提示与运行默认值的唯一来源，带有独立的版本号（§1.1）。

**通用停点纪律**（下文各停点不再重复）
- 报告内容：计划与实测耗时（开发、测试、实跑分开统计），证据路径，源码与运行进程的两份 release 指纹，定义版本，以及 v5 源文件的 sha。
- 三项常设复核：
  - 冻结登记的 sha 不变（M2 起由 test:lightweight 执行）；
  - server 全套测试的失败集合，是 M0 基线的子集；
  - 旧协议目录的计数仍为 113。
- 没有常设授权时，请求本地提交，并等用户说继续。只在 lightweight-flow 分支提交，不 push。
- M16 之前，只写"已在 Vx 层测试"，不写"已实现"（charter:359）。
- 耗时偏差超过 50% 时，提出调整或拆分。

## 1 总体策略与目录布局

### 1.1 策略

采用策略 B「竖切优先」，分段推进：
- M0–M1：建立基线。
- M2–M3：离线建引擎内核。
- M4：输出可审阅的提示与 mock。
- M5–M8：完成后端、界面、Source 工具和盲测装置。
- M9：首次盲跑 Source，约在第 9 个开发日。
- M10–M13：四个大段各拆成 a（离线加宽）和 b（盲跑）。b 的实跑授权在 a 的停点单独请求。
- M14–M15：处理旧任务与关联运行。
- M16：验收冲刺。
- M17：固定构建，换第二篇论文，跑一次无临场修补的全流程，这是 §12 规定的默认化门槛。

防止隐藏校验器，靠以下结构测试：
- 拆分模糊测试与工具轮判定测试；
- 退役标识扫描；
- 拒绝点和改写点必须引用检查登记；
- 直接导入白名单；
- 每次升版都重跑如实作答验收。

### 1.2 目录布局

| 位置 | 内容 | 首建 |
| --- | --- | --- |
| `server/src/lightweight/` | 引擎、服务、路由、渲染、工具、关联运行、legacy/ | M2 |
| `server/src/generated/lightweightFlow.generated.ts` | 由定义生成、编译进构建的常量，受 release 指纹覆盖 | M2 |
| `server/tests/lightweight/` | 新测试与专用 tsconfig；旧的 `tests/*.test.ts` 匹配不到子目录 | M2 |
| `shared/lightweight-flow/` | definition.json、stages/NN-&lt;id&gt;.md、common/*.md、check-registry.json | M2 建骨架，M4 填内容 |
| `tools/lightweight/` | instance/（M1）、build-flow.mjs（M2）、blind/（M8） | M1 |
| `src/lightweight/`、`tools/tests/lightweight/browser/` | 前端数据层、浏览器装置 | M6 |
| `docs/lightweight/` | 配套文件、flow-prompts.txt | M1（C2 提交后；M0 草稿先写在 output/lightweight-impl/M0/） |
| `app-data/lightweight/` | tasks/&lt;lw-id&gt;/、cache/、model-limits.json、legacy/{index.json, overlay.jsonl, presentations/} | M2 |
| `output/lightweight-impl/`、`output/lightweight-validation/` | 快照、mock、实例与实跑证据（output/ 已被 .gitignore:18 忽略） | M0 |

任务目录 `lw-<uuid>/` 的布局，以文件交接约定为准：
- task.json：不可变身份。
- calls/&lt;callId&gt;/：请求、材料清单、元数据、原答。
- 各阶段交付文件与 delivery.json。
- run/：研究说明及其版本、登记部分、修订记录及索引、用户目标、锚点、轮次、事件、活动、文件来源。
- 其他：control.json、working/、history/、inherited/、final/。

### 1.3 开关、挂载与主实例

- 开关与标识：`AP_LIGHTWEIGHT_FLOW=1` 开启；任务 ID 为 `lw-<uuid>`，flowId 为 `autophysicist-lightweight`。
- 挂载：路由 `/api/v4/lightweight` 挂在 index.ts:1859 与 :1861 之间，继承 :1858 的写请求版本校验和 64 MB 上限。runtimeBoundary.ts:15 已放行 /v4，不必改动。
- 开关关闭时，行为逐路由等同 M0，由 M5、M6 的测试证明。
- 主实例（5174/8788/9803）：默认化之前不重启、不开启新流程。start-autophysicist.ps1:333 会保留运行中的旧后端。
- 隔离实例：开发与盲测用 5177/8791/9806；5175 与 5176 两个实例不碰。

### 1.4 冻结范围

冻结对象在 M0 登记；M2 起，每个停点由测试核对。

| 对象 | 登记方式 |
| --- | --- |
| workflow-definition.json | 两份 sha：原字节（2b2ab9a4…），以及去 BOM、LF 归一后的值。原因：索引中为 LF、工作树为 CRLF，core.autocrlf=true，且该文件不在 .gitattributes 的 eol 规则内 |
| workflowDefinition.generated.ts；forwardWorkflow 段 hash f5aa1bcb… | sha |
| server/src/v4/** | 逐文件 sha，原字节与 LF 归一各一份。范围含旧控制器、策略、协议身份，以及旧协议目录中的 acquisitionHttp、sourcePackage、execution.ts 等共享模块 |
| server/src/services/orchestrator.ts | sha |
| 两个旧提示目录 | sha。它们是派生文件，只作回归基线（§1.1） |
| app-data/v4（约 1.35 GB，72 个会话）；外部旧根 output/readability-validation-20260921/app-data/v4（4 个会话，含 9c71fb40 谱系） | (path,size,sha256) 清单存于 output/，登记只记清单的 sha |

确需修改冻结对象时，须另获授权，并跑旧任务读取与导出回归，再更新登记。

### 1.5 直接导入规则

- 默认禁止：server/src/lightweight/** 不直接导入 server/src/v4/**，复用的模块逐项列入白名单。只能按直接导入判定，因为 presentation.ts:12-24、sourceAuthorityLatexRenderer.ts:27-32 在模块层导入了策略模块。
- 明确禁止导入：forwardWorkflow、forwardRuntimePolicy、MODEL_CAPACITY_POLICY、REGISTRY_STANDARD_*、V4Controller、sessionStore、V4ExecutionService、OpenAICompatibleAdapter、prepareAutomaticDispatch、liveFullText、fullTextCache、server/src/v4/*Policy*。
- shared/model-capacity.mjs 只放行三个具名常量（model-capacity.mjs:19-22）：MODEL_CAPACITY_REQUEST_BYTES、MODEL_CAPACITY_HTTP_JSON_BYTES（均为 64 MiB），MODEL_CAPACITY_RESPONSE_BYTES（8 MiB）。
- 需要 controller.read 的旧任务回退，放在 index.ts 路由层。

### 1.6 v5 取件清单与必须重写的 v5 行为

v5 目录有 233 项未提交改动。对它只读取、复制，不在其中运行任何东西。移植前后，各对以下源文件做一次 sha 快照：server/src/v5/*.ts（14 个）、src/v5Workspace.ts、v5FakeProvider.ts、scenarios.json、browser-workspace.ts。

| v5 组件（位置） | 取用 | 必须重写的行为 | 里程碑 |
| --- | --- | --- | --- |
| FileRunStore（store.ts:29-224） | 原子写、EPERM/EBUSY 重试、junction 逃逸检查、跨进程锁、死进程恢复 | validateState 按新状态重写 | M2 |
| 引擎（engine.ts:93-159、268-359、361-424） | 提交顺序、调用防重 | 工具循环无上限（:109）；catch 一律转 paused（:149-155）；hold 在无用户控制时一律写 paused，兼表三种状态（:161-166；workspace.ts:190）；先标 sent 后写请求（:311-312、workspace.ts:189）；研究说明重复发送（:234）；本地文字追加进 FR 正文（:368-374） | M2–M4、M13a |
| 提供方（provider.ts:150-269；STAGE_WORK 在 :48-110） | SSE/NDJSON、结束原因、usage；任务说明起点文字 | 缺研究说明时拼原答（:137）；英文占位句（:135）；只收一段修订（:139）；400/413 不区分（:213）；研究说明重复发送（:105） | M3、M4 |
| 工具校验（toolValidation.ts:1-61） | 路径安全规则 | 一条非法即整批拒绝（toolValidation.ts:24 起整批校验、遇首错即抛出；engine.ts:174-178 随之一条都不执行）；未知键、越界值拒绝（:30、:33）；空数组视为非法（:26） | M3、M7 |
| 工作区与路由（workspace.ts:47-569、routes.ts:1-61） | 路由表蓝本 | 状态放在内存（:48-57）；dispose 不清 Auto（:561-568）；手动等待走抛错并记为 unknown（:189-190） | M2、M5 |
| 渲染（renderer.ts:1-243、sourceMarkdownPresentation.ts:1-159） | 阅读版、manuscriptFromMarkdown | 按文件名正则选稿（renderer.ts:196） | M5、M13a |
| 前端投影（src/v5Workspace.ts:1-145） | 投影函数 | 用新列表替换旧列表（v5 src/v4OriginalApi.ts:121） | M6 |
| 来源工具（toolSources.ts:52-281） | 检索、获取、抽取、读写、回执 | 按 operationId 缓存（:84-91）；write_file 记为 local（:14、:143） | M7 |
| ZIP 导出（exports.ts:1-51） | 原样取用 | — | M10a |
| Python（toolExecution.ts:108-378） | 执行、回执、进程树 | 失败即暂停（:243-246、:308-311；engine.ts:196-200） | M11a |
| 测试资产（v5FakeProvider.ts、scenarios.json 16 例、browser-workspace.ts） | 夹具、装置样板 | 替身返回预拆好的内容（:15-17）；场景改写为四状态 | M2、M6、M16a |

不拷入：端口与配置档迁移（shared/local-runtime.*、9803→9805）、.v4-snapshot、发布契约生成物、environment-contract 中的 lockedDistributionCount 29 与 python-flint 0.9.0。

## 2 里程碑总表

| id | 标题 | 主要内容 | 工作量 | 停点 | 需要的授权 |
| --- | --- | --- | --- | --- | --- |
| M0 | 可恢复基线与冻结 | 并发核对；9 项差异；冻结登记；C2 上的基线测试；两提交方案 | S，约 2 h + 测试 35 min | A 提交前 / B 提交后 | 提交与标签；常设授权 |
| M1 | 改造前基线 | 实例工具；76 会话读取基线；浏览器 QA；功能保留清单 v1 | S–M，4–6 h | 清单确认 | 确认清单与分配 |
| M2 | 引擎内核一 | 定义骨架、stages.ts、登记 v0；存储；flowId 身份；四状态与出口表；调用生命周期；提交点；在途语义；注入矩阵 | M，约 1.25 d | 不变量矩阵 | 提交 |
| M3 | 引擎内核二 | 拆分与文件块规范化；工具轮判定；宽松解析与三类入口；轮次、收尾、截断链；修订记录；传输 | M，约 1.25 d | 构造运行 | 提交 |
| M4 | 定义 0.1.0 与 mock | 25 段说明；三级材料与收缩阶梯；修订规程；如实作答验收；mock | M，约 1 d | 审阅 | 同意 v0.1 与 mock |
| M5 | 后端服务 | 服务与运行器；全部 lw 路由；派生 JSON；PDF 队列；经 index.ts 的旧任务写保护 | M，1–1.25 d | 路由覆盖 | 提交 |
| M6 | 界面竖切 | 投影、产物、对话栏、上传删除、作者、诊断、计时、版本不兼容显示；前缀分派 | M，1–1.25 d | 截图与差异 | 提交 |
| M7 | Source 工具 | 来源工具（不接 liveFullText）；缓存；五类来源；登记 v1；Source 阅读版；升 0.2.0〔2026-09-27 注：M5 因新增旧任务 409 登记已先升到 0.2.0，M7 实际升到 0.3.0，本计划中 M7 的 0.2.0 都按 0.3.0 理解；原文不改，见实施记录 M5“与计划的出入与决定”第 1 项与 `docs/lightweight/flow-revision-procedure.md`“按里程碑”一句〕 | M，约 1.25 d | 登记 v1 审阅 | 提交 |
| M8 | 盲测装置 | 如实模型标识；状态机；切片；transcript 抽取；三类审计；探针 | S–M，约 0.75 d | 探针结论 | M9 实跑；旁路决定（必答） |
| M9 | 实跑 Source 1–4 | 2512.01836，停在 literature_survey 后 | 3–8 h | 工程与盲评 | 修复后如何继续 |
| M10a | Idea 离线加宽 | 用户目标、RC 并列、重做、编辑、lw→lw 关联运行、检查点 | M，约 1.5 d | 测试与 diff | M10b 实跑 |
| M10b | Idea 盲跑 5–8 | 停在 RC 后 | 3–5 h | RC 决策 | 用户选择 |
| M11a | D&D 离线加宽 | Python、材料规格、记录摘要、审稿模型 | M–L，1.5–2 d | 测试与 diff | M11b 实跑 |
| M11b | D&D 盲跑 9–16 | 停在 calculation_need_check 后〔2026-09-30：第 3 次尝试分两段，run-05 停在 data_intake_validation 后、run-06 停在 calculation_need_check 后，见 §5.1〕〔2026-10-01：第 3 次尝试在 run-05 按 D7 停止；第 4 次尝试分两段，run-06 停在 data_intake_validation 后，两段之间停下由所有者决定，run-07 停在 calculation_need_check 后，见 §5.1〕〔2026-10-01 第 5 次尝试准备：第 4 次尝试 run-06 通过、run-07 交付第 13 段后按 D8 停止；第 5 次尝试只一段，run-08 由 run-06 链式带入、停在 calculation_need_check 后，不设段间停点（所有者决定 S3），见 §5.1〕〔2026-10-02 第 6 次尝试准备：第 5 次尝试 run-08 按 D8 停止（子 agent 停滞看门狗的自动中止）；第 6 次尝试 run-09 同第 5 次，另设子 agent 停滞时限 90 分钟（所有者同意 T1），见 §5.1〕〔2026-10-02：第 6 次尝试 run-09 到达边界并通过，M11b 完成（第 9–12 段由 run-06、第 13–16 段由 run-09 交付），见实施记录“M11b 第 6 次尝试”〕 | 5–10 h | 工程与盲评 | — |
| M12a | P&E 离线加宽 | 保留旧程序、CR/ES 材料、预算、用量〔2026-10-03：完成，流程定义 0.7.0；快速层用时超出 120 s（K1，归 M16a）；见实施记录“M12a 协调者定案”〕 | M，约 1 d | 测试与 diff | M12b 实跑 |
| M12b | P&E 盲跑 17–21 | 停在 evidence_synthesis 后〔2026-10-03：run-10 到达边界并通过，M12b 完成（第 17–21 段由 run-10 交付，19 个请求，约 7 h 45 min），见实施记录“M12b（run-10，第 17–21 段）通过”〕 | 4–8 h | 工程与盲评 | — |
| M13a | Manuscript 离线加宽 | 稿件登记、手稿 PDF、访问层次、FR 本地结论〔2026-10-04：工程范围定案，定义 0.8.0、内容 b083e814fee0；全服务／启动／浏览器／V2及最后树检查通过，K1 快速层120 s性能门槛仍未通过，D26留M16a；见实施记录“M13a 把关与小结”“M13a 协调者定案”〕 | L，1.5–2 d | 测试与 diff | M13b 离线准备后按既定 Claude Code 绑定实跑；真实 API 继续不用 |
| M13b | Manuscript 盲跑 22–25 | 首次到达 FR | 4–8 h | 全流程统计 | — |
| M14a | 旧任务读取器 | LegacyTaskReader、冻结索引、查看回退 | M，0.75–1 d | 读取回归 | 提交 |
| M14b | 旧任务关联运行 | 第二来源、任一边界、核验不符列为限制、预览、首个请求 | M，1–1.25 d | 审阅继承清单 | M15(a) 实跑 |
| M15 | 关联运行实跑 | 9c71fb40 两个边界 | 4–8 h + 8–12 h | (a)(b) 各一 | (b) 单独授权 |
| M16a | 验收冲刺一 | 规程定稿、合成全流程、全部注入、冻结 1.0.0 | M，1–1.25 d | 条款覆盖 | 提交 |
| M16b | 验收冲刺二 | 功能保留逐行、旧任务回归、全套、M17 前提 | S–M，0.5–0.75 d | 验收报告 | M17 实跑与论文 |
| M17 | 最终验收 | 无临场修补的盲 agent 全流程 | 15–30 h | 最终报告 | 是否默认化 |

M0–M8 的开发约需 8–9 个工作日，不含等待时间。M4 审阅期间可以并行做 M5。实跑的工作量按墙钟计。

## 3 各里程碑详述

两个术语：
- **注入矩阵扩展**：凡新增持久写入的里程碑，都把新的写入点加进 M2 建立的崩溃与写失败注入矩阵，并纳入快速层。这是常设规则。
- **修订规程全项**：每次流程定义升版，都执行 M4 写定的规程全部各项。

### M0 可恢复基线、冻结登记与提交方案（S）

**范围**

1. 并发核对
   - v4：间隔至少 10 min，两次计算全部脏文件（M0 时实测条数）的 sha 清单，并比对。用 Get-CimInstance Win32_Process 确认，没有以 E:/示例/autophysicistv4 为 cwd 的 Codex/node/tsx 进程。
   - v5：只对取件源文件做 sha 快照。

2. 刷新快照
   - 写到 output/lightweight-impl/M0/：HEAD、status、tracked.patch（git diff --binary）、untracked.tgz、dirty-files.sha256。
   - 与 05:34 快照按内容对照。该快照在 output/claude-takeover-20260924/baseline，共 164 项；refs/claude-takeover/baseline-20260924 指向 3d28401，有引用，不会被 gc。
   - 差异应恰为 9 项：
     - 6 个已跟踪修改：docs/autophysicist-design-charter.md（sha 5d2b…→定稿值，M0 时实测）、README.md、V4_EXECUTION_PLAN.md、docs/archive/README.md、docs/autophysicist-architecture-overview.md、server/tests/v4CharterContracts.test.ts；
     - 3 个未跟踪文件：docs/archive/*-lightweight-proposal-2026-09-24.md、docs/archive/*-v4-forward-2026-09-23.md 两份归档，以及本计划 docs/v4-lightweight-implementation-plan.md。相对 05:34 快照，untracked 部分只多出这 3 项。
   - 还原验证：在临时目录解出 git archive 58062a1，执行 git apply --check，再解包未跟踪文件，逐个比对 sha。
   - 原型 verify-lineage.js、dryrun-export2.js 复制到 M0/prototypes/。

3. 冻结登记草稿：内容见 1.4，两次独立计算。

4. 基线测试
   - 在 C2 内容（即当前工作树）上跑 npm run check（约 45 s）和 server 全套（server/package.json:18，约 22 min）。用 Git Bash 写 UTF-8 日志。
   - 登记通过、失败、跳过数和失败名单。09-23 那次有 9 项失败，装入总章后没有重跑过。
   - v4CharterContracts.test.ts 只核对总章文字。结果照常登记，但按 §12（charter:351）在验收规程中单列，不作实现证据。

5. 提交方案（授权后执行）
   - 从 58062a1 开 lightweight-flow 分支，用临时索引（GIT_INDEX_FILE）构造提交，工作树全程不写。
   - C1 为 05:34 快照原状，即 Codex 09-20 至 09-23 的工作，含当时的 charter.md。构造：read-tree 58062a1 → apply --cached 快照 patch → update-index --add 快照中的未跟踪文件。
   - C2 为总章装入，以 C1 为底：
     - 6 个修改：按相对 C1 的 binary diff 做 apply --cached（等价做法：hash-object -w，再 update-index --cacheinfo）；
     - 3 个未跟踪文件：update-index --add。
   - 用 commit-tree 生成提交。HEAD 指向新分支后，read-tree C2 只更新索引。main 不动。
   - 在 C2 上打标签 baseline/2026-09-24-lightweight-freeze。
   - pnpm 残留（server/pnpm-lock.yaml、pnpm-workspace.yaml）不提交，只登记。仓库没有 hooks。不 push。

**总章**：§1、§1.1、§11、§12

**验收**
- 两次清单一致，没有并发进程。
- 与快照的差异恰为 9 项；出现其他差异即停止并报告。
- 还原验证通过。
- 冻结清单两次一致，且含 v4/** 与 orchestrator.ts。
- 基线结果、失败名单、日志 sha 已登记，作为此后判断"无新增失败"的基准。
- 提交后：
  - status 只剩两个 pnpm 残留；
  - C1 与快照逐文件一致；C2 与工作树逐文件一致（autocrlf 文件按 LF 归一后比较），6 个修改与 3 个新增都在；
  - 标签存在，冻结 sha 前后不变，main 未动。

**停点**
- A（提交前）：报告快照、差异核对、基线（含既有失败）、提交方案，以及两条提交信息草稿。请用户决定两件事：
  - ① 是否授权提交并打标签；
  - ② 是否给常设提交授权。

  未授权时，M1 照常进行，但只写 output/：实例工具先放在 output/lightweight-impl/M1/instance/，C2 提交后再移入 tools/lightweight/instance/；隔离实例改用 M0 封存的源码快照部署（在临时目录解出 git archive 58062a1 → git apply tracked.patch → 解包 untracked.tgz，逐文件 sha 与工作树一致），报告注明“未提交快照部署”。M2 起写仓库，以 C2 已存在为前提。
- B（提交后）：报告提交号、标签和复核结果。

**风险**
- 其他代理在写：有变化即停。
- 基线已有失败：登记为既有。
- 临时索引构造出错：提交前用 diff-tree 对照，提交后复核。
- autocrlf：按两种 sha 复核。

### M1 改造前功能基线、旧任务读取基线与实例工具（S–M）

**范围**

1. 实例工具 tools/lightweight/instance/{services.ps1, deploy.mjs}，由 .codex-tmp/adverse-synthesis-deployment-20260923/ 下的同名脚本参数化而来：
   - 端口、运行根和源提交改为参数，oldRelease 改为运行时查询；
   - 中文路径只经参数传入，脚本存为带 BOM 的 UTF-8（PS 5.1，代码页 936）；
   - 用 git archive &lt;提交&gt;（C2 未提交时，用 M0 封存快照还原的树）解到 output/lightweight-validation/&lt;run&gt;/，只改 shared/local-runtime.json 的端口，app-data 与 models.json 独立；
   - 启停前核对端口、PID 和命令行的归属。
2. 旧任务读取基线 L0。在两个数据根的副本上只读执行，对 72+4 个会话逐个做四项检查：
   - 存储层核验：由 verify-lineage.js 推广，覆盖修订链、compact 水合、blob 链、项目链、fork 源快照、artifact canonical sha；
   - V4Controller.read；
   - readViews（presentation.ts:556）；
   - projectFinalDelivery。

   脚本放在 output/。这也是首次实测未提交的 contract.ts、manualResearchProtocol.ts 对旧任务读取的影响。
3. 功能基线。在隔离实例（C2 加 app-data 副本）上跑 release-browser-smoke.mjs、v4-original-ui-qa.mjs、v4-request-controls-browser.mjs、v4-restoration-pdf-qa.ts，保留截图和结果 JSON；另抽 3 个旧任务的 JSON/TEX/TXT/PDF 作样本。
4. 功能保留清单 v1
   - 列：§10 条目｜改造前证据｜新任务期望｜旧任务新语义｜新任务实现里程碑｜验证测试名｜验证方法。每行不得为空；测试名可先写计划名。
   - shared/release-capabilities.json 的固定额度条目，单列为"旧流程专属"。
   - 实现里程碑的分配见下表。

| §10 条目 | 实现里程碑 |
| --- | --- |
| 三栏布局、25 阶段导航、进度、数学显示 | M6 |
| 对话栏（App.tsx:4600/4680 conversation-column） | M6：由 events 与 activity 投影出命令、交付、暂停原因与出口、等待手动回答的提示 |
| 主产物身份与 JSON/TEX/TXT/PDF、打开、复制路径、Supporting Files | M5 生成派生 JSON，M6 显示 |
| 上传与删除的既有语义、补充材料 | M5 路由，M6 界面；须早于 M7（M7 会提示用户上传原件） |
| 作者信息、任务作者快照编辑、空工作区作者入口 | M6；M13a 用于稿件 |
| 诊断入口（V4ControlLab.tsx）、原始记录查询 | M6 |
| 请求包导出、手动回答导入；单步、Auto、暂停、停止、延长、取消；请求计时 | M5 后端，M6 界面 |
| Python 与工作目录、执行计时 | M5 执行配置，M11a |
| PDF 重试、重新生成、历史 PDF；来源与公式附录；REVTeX 与源文件包 | 依次为 M5、M7、M13a |
| 检查点保存与恢复 | M10a（保存即 ZIP 导出，恢复即建立关联运行） |
| 需同意的新元素 | 按 M4 的同意结果分配：M6 流程标签、状态与出口、停止边界、研究说明与修订记录入口；M10a 用户目标、RC 并列、编辑与重做、关联运行入口；M11a 审稿模型；M12a 预算与用量；M13a 当前稿件入口；M14a/b 冻结横幅、旧任务关联运行入口、Inherited 标签 |

**总章**：§1.1、§10、§11、§12

**验收**
- 回归表（会话 × 四项）完整，每个失败都写明原因；旧 read 读不出的会话登记为既有事实。
- 回归前后冻结清单 0 差异；QA 结果与截图齐全。
- 实例指纹等于"导出树替换 local-runtime.json 后"的重算值。这项覆盖差异须逐字登记，因为该文件在 release 源根内，其 .json 计入 tools/release-contract.mjs:19 的指纹。
- 实例停止后，无残留端口与子进程。
- 清单每行链接到证据，两个新列都不为空。

**停点**：报告能打开和打不开的旧任务、功能基线、实例工具。请用户确认清单与分配；删除任何条目须明确同意。

**风险**
- 部分旧任务读不出：登记为限制，由 M14a 兜底。
- 孤儿 tsx 进程占住端口，导致 EADDRINUSE 后静默退出：启停前核对。
- 1.35 GB 的副本耗时。
- release-browser-smoke.mjs:13 只认 ^v4- 开头的任务：新任务的浏览器检查在 M6 另建。

### M2 引擎内核一（离线，M，约 1.25 d）

**范围**

共享文件只改以下几处：
- server/package.json：加 test:lightweight，glob 加引号交给 node 展开，并入 test 与 check。
- 根 package.json：加 check:lightweight-flow。
- .gitattributes：为新目录设 eol=lf。
- 重新生成发布契约。

1. 定义骨架（从 M4 前移）。build-flow.mjs 从 shared/lightweight-flow/ 生成 lightweightFlow.generated.ts 和 flow-prompts.txt（LF），带 --check，以 check:lightweight-flow 并入根 check。不直接读 shared 的原因有两个：server/tsconfig.json:7 的 rootDir=src，server 读不到 shared；release 指纹的 SOURCE_EXTENSIONS 不含 .md（tools/release-contract.mjs:19）。M2–M3 使用占位定义 0.0.x，只含阶段身份和分隔标记。
2. stages.ts：唯一导入 WORKFLOW_DEFINITION 的文件，只读取 navigatorStages、navigatorPhases 的 id、label、phase（workflowDefinition.generated.ts:740、:767）。
3. 检查登记 v0。字段：checkId、防止的具体失败、首次证据、promptText、后果（只能是"拒绝该操作"或"记录限制后继续"）、入口类型（reject、rewrite、localDefect）。首条为"重复推进"，入口是 rejectOperation(checkId)。
4. 存储与身份
   - 移植 FileRunStore，重写 validateState。
   - task.json 写入 {flowId, taskId, 创建时定义版本, 创建时 release 指纹}。
   - 启动时和每次推进时只比较 flowId；任务身份以目录名 lw-&lt;uuid&gt; 为准。task.json 中的 taskId 与目录名不一致时不暂停：在 run/events.jsonl 按“本地缺陷”记录，写入下一份交付记录的本地注记，照常推进；task.json 无法读取时按 storage_io 处理。版本和指纹只记录，永不参与比较。
   - 每次调用的 meta.json 和每份 delivery.json，记录实际的定义版本、定义内容 sha 和 BACKEND_RELEASE_CONTRACT.fingerprint。
5. 四种状态
   - executing{model_call|awaiting_manual|tools|rendering|committing}
   - waiting_user{not_started|between_stages|stop_boundary|user_paused|user_stopped|linked_run_created}
   - technical_pause{cause, detail, saved[], exits[]}
   - flow_complete
6. 八类原因与出口表，写入文件交接约定。出口必须可执行、互不为前提，且不依赖额度。

| cause | 触发 | 出口 |
| --- | --- | --- |
| provider_unavailable | 技术重试后仍不可用；401/403/404/405/415/422；无法识别的 400 | 重试；改配置后重试；遇 400 时另可收缩材料后重试 |
| call_outcome_unknown | 已发出后超时、断流、500/502/504；重启时已发出而无响应 | 核对后重试；记为限制，以新调用继续；导入该 callId 的手动回答 |
| storage_io | 任务状态或交付文件读写失败 | 重试；记为限制后继续 |
| incomplete_after_wrapup | 续写与收尾后仍截断或为空 | 重试收尾；登记为不完整交付后继续 |
| context_rejected | 分级收缩后仍因长度被拒，含传输保护超限 | 重试；换用已声明上限更大的模型重试；有工具时把二级材料改为路径后重试 |
| local_exception | 未捕获错误，重试一次后仍发生 | 重试；记为限制后继续 |
| hard_budget | 达到硬预算 | 调整预算，累计不清零 |
| identity_mismatch | flowId 与处理它的引擎不一致；前后端版本不兼容 | 用匹配的构建重启后重试；前端不兼容时刷新页面（M6 显示为技术暂停，并计入统计） |

7. 调用生命周期
   - 状态序列：prepared → sent → received | unknown | no_response_confirmed | sent_after_stop。
   - 转为 sent 之前，先写好 calls/&lt;callId&gt;/ 下的 request.md、inputs.json、meta.json。
   - awaiting_manual 只接受同一 callId 的回答；作者类型按导入者声明记录，并标为"声明"。
   - 原答先落盘再解析；过时或重复的响应不覆盖当前产物。
8. 提交点。写入顺序：交付文件 → delivery.json → 研究说明 → 阶段位置（v5 engine.ts:361-424）。位置尚未更新时，重新应用交付，不再调用模型。PDF 不在提交路径上，记为 pdf=pending。
9. 推进与控制
   - 单一入口 advance，每个任务一把租约。重复推进返回 409（经 rejectOperation），不暂停当前运行。
   - control.json 与内存标志在三处检查：发送前、工具之间、提交前。设置即时生效并持久保存；停止同时关闭 Auto。
   - 在途语义写入文件交接约定，取舍如下：
     - 暂停：不中断在途调用。响应到达后原答落盘，记为 received；只登记，不提交，也不发新调用。恢复时先提交这次响应。
     - 停止：尝试 abort。不能确认已撤销的，记为 sent_after_stop，其后续返回照实落盘；恢复前先核对，不自动重发。
     - 在途工具：abort，按 M3 的生命周期以"中断"交还。Python 另见 M11a。
10. 重启
    - Auto 一律关闭；awaiting_manual 保持不变。
    - 已发出而无响应的调用记为 unknown，进入 call_outcome_unknown，不重发。
    - 本地异常重试一次，仍失败则进入 local_exception，并写入可见的 run/activity.jsonl。
11. 事件与测试资产
    - run/events.jsonl 按四类原因记录每次拒绝和暂停：技术条件、本地缺陷、格式或表示、用户操作。
    - 测试资产：脚本化"只返回原文"提供方、冻结测试（1.4）、直接导入白名单测试（1.5）。
12. 配套文件
    - 文件交接约定 v0。
    - 验收规程骨架：三张对照表；层级为 V1 快速层、V2 引擎集成、V3 提示承载、V4 HTTP 与浏览器、V5 旧任务回归、V6 盲 agent；只核文字的测试单列排除。

**总章**：§1.1、§4、§7.1、§9.3、§11

**验收**（快速层 ≤90 s）
- 注入矩阵（常设规则起点）
  - 注入点：请求文件、标记 sent、原答、每个交付文件、delivery.json、研究说明、阶段位置。在每个点之前，分别注入写失败和崩溃（beforeWrite 钩子 + 丢弃引擎实例）。
  - 重启后逐格断言：
    - 不出现"已交付但文件缺失"；
    - 不出现"有 unknown 调用却没有请求文件"；
    - prepared 的调用可以发出，sent 的不重发（以提供方调用计数证明）；
    - 重新应用时调用数不增加。
- 身份
  - flowId 不符时进入 identity_mismatch；taskId 与目录名不一致时不暂停，事件记为本地缺陷。
  - 定义从 0.0.1 升到 0.0.2、指纹也改变后，已有任务照常 advance，不暂停，调用数照常增加。
  - meta 与 delivery 各自记录实际版本。
- 出口表：逐格验证可单独执行、互不为前提；原因枚举恰为 8 项，增删即失败。context_rejected 的收缩出口在 M4 用真实阶梯重跑。
- 在途与手动回答
  - 暂停后到达的响应为 received、未提交，其间无新调用，恢复后才提交。
  - 停止时的 abort 与 sent_after_stop 记录正确。
  - 手动等待跨重启保持。错误的 callId、过时或重复的响应一律被拒，且不覆盖当前产物。
- 推进与控制
  - 并发 advance 只有一个生效，运行不暂停，拒绝记录引用了检查登记；重复 advance 被拒前后，rounds.json 逐字节不变。
  - 暂停和停止在三个检查点即时生效并持久保存；停止会关闭 Auto；重启后 Auto=false。
- 定义与改动范围
  - stages.ts 与冻结文件一致，且不访问其他字段；生成物过期时 check 失败。
  - 冻结测试、导入测试、check 全部通过。
  - 改动只涉及：新目录（server/src/lightweight/、server/tests/lightweight/、shared/lightweight-flow/、tools/lightweight/、docs/lightweight/）、server/src/generated/lightweightFlow.generated.ts、两处 package 脚本、.gitattributes 和发布契约生成物。

**停点**：报告不变量矩阵（每格对应一个测试名）、出口表、测试条数与耗时、改动文件清单；本步无界面变化。

**风险**
- v5 断言与总章冲突：逐条改写后再移入。
- validateState 过严：用每个崩溃点做反向验证。
- rename 出现 EPERM：有界重试。
- 指纹变化：预期内，重新生成契约。

### M3 引擎内核二（离线，M，约 1.25 d）

**范围**
1. splitter.ts：无损、尽力拆分
   - 标记识别：各占一行，大小写与空白从宽，代码围栏内不识别。标记有 `=== AP:RESEARCH-NOTE ===`、`=== AP:ISSUES-AND-REVISIONS ===`（可多段，全部保留）、`=== AP:TOOL-REQUESTS ===`、`=== AP:FILE <名称> === … === AP:END-FILE ===`、`=== AP:MANUSCRIPT-FILE <名称> ===`。
   - 缺失部分不重问：整份作为正文，研究说明沿用上一版，问题与修订登记为"未单独给出"，并写入 delivery.json 的本地注记。
2. 文件块规范化，从不拒收
   - 名称清洗后放进本阶段的 files/。
   - 重名的加序号；不覆盖引擎文件（delivery.json、request.md 等）和上游版本；原名写入注记。
   - 缺 END-FILE 时，内容取到下一个标记或结尾，并注记。
   - 非手稿阶段出现的 MANUSCRIPT-FILE，按 AP:FILE 处理。
3. 工具轮判定
   - 算作工具轮须同时满足两点：标记在代码围栏外；块内至少有一个条目（合法与否不论）。
   - 空块、空数组、"none"、只有说明文字的，都按交付处理，块内文字留在正文并注记。
   - 收尾请求的回答永不转为工具轮：工具块不执行，注记后照常交付。
   - 块外文字原样保存，随下一次请求返还。
4. 宽松解析（本步用脚本化执行器，M7 接真实工具）
   - 未知键不执行，原键名与原值逐字写入 delivery.json 的本地注记；越界数值夹到允许范围，原值写入同一注记；接受常见别名（如 name/tool）。
   - 无法识别的取值不改写，也不替换为默认值：属于可选参数的，忽略该参数；属于执行必需的，按“无法执行”拒绝该条目。两种情况都把原值逐字写入 delivery.json 的本地注记。
   - 逐条校验、一次报全：只拒绝无法执行的条目，如缺路径或 URL、越出任务目录。拒绝信息写明位置、违规值和可接受的写法，随下一次请求提供。
5. 三类登记入口
   - rejectOperation(checkId, origin)：拒绝该操作，拒绝信息写明位置、违规值和可接受的写法。origin 为模型工具请求时，该回答按第 6 项整体计一轮，被拒条目不额外计轮（同一回答无论被拒几条都只计一轮）；origin 为用户或驱动操作（如重复推进、旧任务 409）时不计轮，不写 rounds.json。
   - localDefect(checkId, detail)：规则无解或冲突时，事件记为"本地缺陷"，跳过该规则、照常执行操作，并退还该轮。
   - rewriteContent(checkId)：用于名称规范化、续写拼接、行尾归一；M14b 再加 64 KiB 字段外置。
   - 新增条目：路径越界、工具参数无法执行、各改写项。
6. 统一轮次
   - rounds.json 按阶段持久计数：每个工具轮计一轮，格式无效或重复的也计。续写、技术重试、收缩后重发、收尾请求不计；本地缺陷退还。
   - 上限取运行配置，默认 8，所有阶段相同。
   - 工具操作生命周期为 prepared → running → result_saved。重启时，已计轮但无结果的操作以"中断"交还，不重复计轮。
7. 收尾：轮次用尽，或剩余预算低于写作预留时，下一次请求不提供工具，能力说明写明"本次不提供工具"。
8. 截断链（§7.1）
   - length 或空回答：有限续写，默认 2 次，只在正文层拼接，保留各段原文。
   - 仍不完整：发一次无工具收尾。
   - 再不完整：进入 incomplete_after_wrapup。若选"登记不完整交付"，计为已交付，并进入 FR 本地结论。
   - 被截断的若本身就是收尾请求，续写后直接暂停。
9. 修订记录（run/revision-record.md，只追加）
   - index.jsonl 记录路径、阶段、时间、字节范围；本地不解析条目，不维护开闭状态。
   - 没有修订段时只登记原答路径；修订后的正文和稿件只登记路径与版本（charter:155）。
   - 写入前校验既有前缀。不符时：把当前文件存为外部编辑版本并登记；从最后已知的字节起续写到新文件，并登记路径；不暂停，不拒交付。
   - 追加后、更新 index 前若崩溃：补登未索引的尾段，不截断。
10. 研究说明、目标、锚点与边界
    - 研究说明的科学部分为 current-research.md，每版存入 versions/；登记部分为 registry.json，由本地机械维护。
    - 用户目标 user-goal.md：创建时写入，按时间追加，每次请求原样附上。
    - 锚点：没有研究问题时，在 RC 交付（或重做交付）时存为 anchor-research-note.md，此后每次请求和 FR 原样附上。
    - 停止边界 stopAfterStageId：持久保存，由 advance 执行。
11. transport.ts
    - 移植 v5 provider.ts:150-269。max_tokens 只在显式配置时发送。
    - 凭据经 loadModelsForRuntime 获取（storage.ts:6574），忽略其中统一改写的容量字段（storage.ts:5525-5540）。
    - 失败分四类：
      - ① 确认未送达或明确未处理（连接未建立、429、带错误体的 503/529）：按 30 s/2 min/5 min 有界重试，不计轮；仍失败则进入 provider_unavailable。
      - ② 401/403/404/405/415/422 及无法识别的 400：所选模型不可用，进入 provider_unavailable。
      - ③ 400/413 且识别为长度拒绝：进入收缩阶梯。
      - ④ 超时、流中断、500/502/504：结果未知，不重发。
    - 传输保护：请求超出 REQUEST_BYTES 或 HTTP_JSON_BYTES，视同长度拒绝，进入收缩阶梯；收缩后仍超限才进入 context_rejected。占位定义下阶梯只有一级，M4 补齐。响应超出 RESPONSE_BYTES 时，保留已收到的字节，按截断走第 8 项。
    - ②③④ 的归类理由写入运行配置中的供应商错误分类表，不进检查登记（§7.2），也不扩充暂停清单。
12. 结构测试：拆分模糊测试；退役标识扫描，覆盖 §11 机制、V4Forward* 类型名（workflowDefinition.generated.ts:1185-1187）和 v5 冲突写法；三类入口与登记双向一致；提供某工具时，能力说明逐字包含相关条目的 promptText。

**总章**：§4、§5、§6、§7.1、§7.2、§9.1、§9.3

**验收**（快速层 ≤2 min，占位定义 0.0.x）
- 模糊测试分两种模式：
  - toolsAvailable=false：1000 个任意非空、以 stop 结束的回答全部交付，拼回后逐字节等于原答，拒收为 0。
  - toolsAvailable=true：逐例断言分类，含"围栏内标记""空数组""none"三类，均按交付处理。
- 以下回答全部交付，不覆盖文件，注记原名：无标记的回答；文件块名称非法、重名、与引擎文件同名，或缺 END-FILE。
- 宽松解析：
  - 3 条请求中 1 条无法执行时，另 2 条执行，这 1 条被拒；该回答整体计一轮，不因被拒条目额外计轮；拒绝信息出现在下一次请求中。
  - 未知键、越界、别名都不导致拒绝。
  - 未知键与未识别取值的原文逐字出现在 delivery.json 本地注记中；断言没有任何字段被替换为默认值（回归用例：非法 status 值）。
  - 规则冲突或无解时走 localDefect，轮次不增加。
- 轮次：第 N 轮之后不再提供工具，能力说明中写明，收尾回答照常交付；无效和重复的工具请求回答各计一轮，重启后不变；续写、技术重试、收缩后重发和收尾请求都不计轮。
- 截断链：续写 2 次 → 收尾 → 暂停；收尾本身被截断时，续写后直接暂停；"登记不完整交付"后计为已交付，并带注记。
- 修订记录：
  - 100 组随机交付下，旧字节不变。
  - 外部改写 revision-record.md 后继续推进，事件归入"用户操作或外部编辑"，技术暂停为 0。
- 注入矩阵扩展到以下写入：rounds.json、修订记录与 index、研究说明版本、registry.json、anchor、user-goal、工具操作生命周期。重启后不丢轮、不重复计轮，尾段被补登。
- 停止边界在单步、Auto、恢复、重启、测试驱动五条路径上都不被越过；锚点在 RC 后出现，重做后更新，修订不改变它。
- 传输注入：
  - 429 退避后成功，不计轮；401 直接暂停。
  - 500 和超时进入 call_outcome_unknown，调用数不增加。
  - 请求超出传输保护时进入收缩路径，不产生新的暂停原因；响应超限走截断链。
- 登记双向一致，promptText 测试通过。用脚本化原文提供方跑合成的 25 阶段（无工具）到 flow_complete，标为"构造"。

**停点**：报告测试清单与耗时、构造运行的交付目录树、按原因统计的事件，以及各出口的状态 JSON 快照。

**风险**
- 标记与 Markdown 冲突：标记独占一行，代码围栏内不识别。
- 各家长度错误体不统一：识别不到时落入 provider_unavailable，处理偏保守。
- 5xx 无法确证服务端未处理：按结果未知处理。
- 续写可能重复内容：保留各段原文。

### M4 流程定义 0.1.0、提示与分级材料、界面 mock（审阅停点，M，约 1 d）

**范围**

1. 定义内容：definition.json（标记、工具目录说明、各阶段材料规格、runtimeDefaults）；stages/NN-&lt;id&gt;.md（25 段英文任务说明）；common/{honesty,format,capabilities,wrapup,budget}.md。
2. 任务说明
   - 以 v5 STAGE_WORK 为起点，删去与实际能力冲突的句子。
   - 中性写入：§3.1；§3.2（自 Idea 起）；§6 的补充、收窄与换题、事后调整；§8（手稿阶段）；§8.1（评审阶段）；FR 首页建议结构。
   - 推荐结构取现有阅读版；不适用阶段写简短交付要求；不写具体论文、体系、记号或期望答案。
   - 每段的格式说明写明：标记和推荐标题都是可选的；缺失时整份作为正文，研究说明沿用上一版，问题与修订登记为"未单独给出"。
   - 不出现固定标签、词表、候选数；成果定位三分法、来源类别、§3.1 的出处性质，都不写成必用语。
3. materials.ts：三级材料。
   - 一级：说明、用户目标、研究说明、修订记录、锚点。
   - 二级：按定义完整提供，默认为上一阶段的正文与附件。
   - 三级：全文、范围或路径。
   - 另附本阶段此前各轮的工具请求与结果，以及上次未完成的原因。研究说明只发一次。
   - 一、二级文字材料不论大小都完整发送；头尾片段只按类型（数据、日志、二进制）使用，不按字节阈值。
4. 收缩阶梯
   - 触发条件只有三种：供应商以长度拒绝；传输保护超限；请求超过 app-data/lightweight/model-limits.json 中为该模型声明的上限。该文件默认为空，即"未声明"；不读注册表统一改写的 1,000,000/384,000。
   - 收缩顺序：三级全文 → 范围或路径；较早的修订条目 → 路径；有工具时，二级 → 路径。收尾请求的二级照常完整发送。
   - 请求中列出未完整提供的材料及读取方式；仍被拒时进入 context_rejected。
   - 本地估算从不作为拒发或暂停的依据。
5. exportRequestPackage(callId)：与界面导出共用。
6. 修订规程 docs/lightweight/flow-revision-procedure.md：每次升版都执行，并在停点报告：
   - 提示导出与上一版的 diff，交用户审阅；
   - 中性黑名单扫描；
   - 25 阶段提示承载检查；
   - 如实作答验收；
   - 检查登记复核；
   - 恢复矩阵快速层；
   - 受影响阶段的 PDF 渲染。

   只做中性改写或删除，不追加特例。
7. mock 与适配表 v0（output/lightweight-impl/M4-ui-mock/）：逐项给出位置、形式和实现里程碑。

| 类别 | 界面项 |
| --- | --- |
| 流程与状态 | 流程标签（App.tsx:5093-5094、5131-5132）；四状态与暂停原因/出口面板，含前后端版本不兼容；停止边界；每阶段交付所用的定义版本标注 |
| 研究内容 | 用户目标表单与追加；研究说明、修订记录、当前稿件入口；RC 并列；编辑与重做 |
| 资源与模型 | 用量与预算；审稿模型；model-limits 编辑入口（可选） |
| 关联运行 | 新旧任务的关联运行入口与预览；冻结横幅；Inherited 标签 |
| 作者 | 空工作区作者入口；作者快照编辑 |
| 对话与文件 | 对话栏投影；对话框自由文字的处理；上传与删除 |
| 诊断与交接 | 旧列表出错时的就地提示；ChairAI 手动 API、请求包导出与手动回答导入；诊断与原始记录；请求与执行计时 |

App.tsx 接触点：1012、1160、1914、2139-2143、2165、3522/3599、3675-3678、3791、3985、4600/4680、4668-4669、5188-5191。

**总章**：§1.1、§3、§3.1、§3.2、§4、§5、§6、§7.2、§8、§8.1、§9.1、§10、§12

**验收**
- 提示承载。用真实引擎加脚本化回答推进出构造的上游，报告标为"构造"。25/25 阶段的实际请求须逐条载有：
  - 职责、§3.1、§3.2（自 Idea）、§8（手稿）、§8.1（评审）；
  - 与实际工具一致的能力说明，收尾时写明无工具；
  - 剩余预算与写作预留、用户目标、修订记录、锚点（RC 后）；
  - "标记与标题可选及缺失处理"一段。
- 如实作答验收。此后在 M7、M10a、M11a、M12a、M13a、M16a 每次升版都重跑。对 25 个阶段，用真实引擎送入三类回答：
  - 不带任何标记或标题的；
  - 用自由措辞写"未取得、不适用、不利、未执行"的；
  - 偏离推荐结构的。

  要求全部交付，拒收为 0，额外调用为 0。
- 收缩。注入长度拒绝和传输超限后，按顺序收缩并列出未完整材料；第二次仍被拒时，进入 context_rejected。逐材料比对，无静默截断。M2 出口表中 context_rejected 的三个出口，用真实阶梯重跑。
- 定义与生成物。改了 stages/*.md 而未重新生成时，check 失败。LF 与 CRLF 工作副本的导出一致。冻结登记不变。
- 中性与计数
  - 中性黑名单扫描通过：对象是我们写的提示，黑名单含开发期用过的论文编号与体系名。
  - 人工审阅清单含"无固定标签、词表、候选数"一项。
  - 旧协议目录仍为 113（tools/tests/release-prompt-catalog.test.mjs:43）。
  - 快速层 ≤2 min；check 通过。
- mock 与适配表。mock 覆盖 §10 的全部界面能力与上表各项；适配表每行都有接触点、改法、实现里程碑、同意状态。

**停点**：请用户审阅三项。
1. flow-prompts.txt（英文原文，附中文要点表）：看底线与诚实写法、能力说明是否如实、标记是否合适、有无新门槛；请用户同意以 v0.1 为开发基准。
2. mock：逐项同意、修改或延后。延后的项目，只做后端与不可见的数据层。
3. 修订规程。

审阅期间可以并行做 M5。

**风险**
- 说明写得过细，变成门槛：用审阅清单和如实作答验收把关。
- 材料规格被拿来决定是否发请求：测试保证它只决定"怎么提供"。
- 改定义会改变指纹：预期之内；进程未重启时，不报告已生效。

### M5 后端服务、PDF 队列与旧任务写保护（M，1–1.25 d）

**范围**
1. 服务 service/{tasks,runner,handoff}.ts，从 v5 workspace.ts 拆出。
   - 状态和 Auto 标志持久保存；重启后 Auto 为关闭。
   - Auto 的下一步由运行器在服务端安排，不依赖页面访问。
2. routes.ts，覆盖界面实际会分派的全部 lw 端点：

| 类别 | 端点 |
| --- | --- |
| 任务 | GET tasks（只读摘要）；POST tasks（来源与用户目标；作者快照取 v4AuthorDefaults.read，见 workspaceAuthorDefaults.ts:12-31）；GET :id；POST archive/restore/rename |
| 控制 | PATCH goal（追加）；PUT boundary；PUT run-config（轮次上限、预算、审稿模型、模型上限声明）；POST advance/auto/pause/stop/resume/extend/cancel |
| 交接 | GET requests/:callId；POST manual-response（按 callId） |
| 文件 | POST files：登记为"用户提供"，按三级提供；DELETE files/:id：只标记为不再使用，原件保留；GET files/pdf/events |
| 作者与执行 | PUT authors：带版本的任务作者快照；GET/PUT execution-config：已配置的 Python，程序 cwd 限在 working/（charter:282）；POST tools：用户手动工具，provenance 记为用户操作 |
| 对话输入 | workspaceChatCommand → 推进命令；手动回答 JSON 按 callId 转 manual-response；自由文字默认就地提示，经 M4 同意后才映射为用户目标追加 |
| external-data-acquisition | lw 下固定语义：检索与获取由工具能力和运行配置决定，此端点不引入额外开关；说明写入适配表 |
| 旧界面分派映射 | PATCH :id（标题等元数据）→ lw 任务元数据改写，与 rename 同一实现；DELETE :id → 归档，沿用 v4 既有语义，不删除任务目录；DELETE /api/sessions（批量）→ lw 任务逐个归档，旧任务写 legacy/overlay.jsonl，lw- id 不送入 /api/v4/workspace/archive；PATCH /auto-research → POST auto（enabled 取 autoResearchEnabled）；~~POST /auto-research/resume → POST resume~~ POST /auto-research/resume → Auto On（开启 Auto，可带 modelId/chairAiModelId；运行因用户暂停或停止而等待时随即恢复，其余状态同 POST auto；M5 定案，M6 界面的 Auto On 改接此端点，M6 协调者定案第 12 项；见实施记录 M5 复审修复 3、M5 定案与 M6 定案；2026-09-27 M8 后遗留清扫加注，原文保留划线） |

   所有 GET 都是纯读取，不做恢复、编译、检索或写盘。前端每 2–5 s 轮询（App.tsx:3940-3965）。
3. 派生 JSON：为现有主产物身份生成展示用 JSON，由正文和本地记录派生，不拼造 V4Session 字段。
4. PDF 队列 render/
   - 移植 v5 renderer.ts 与 sourceMarkdownPresentation.ts；Markdown→TeX 使用 sourceAuthorityDocumentPreamble（sourceAuthorityLatexRenderer.ts:1421）。
   - 编译包装自写：xelatex 两遍，可选 bibtex。不用 compileV4SourcePresentation，因为它不跑 bibtex（presentation.ts:293-335），还会连带导入其他模块。
   - 交付后异步编译，状态单独记录。失败时保留 TeX 与正文，并显式报告。
   - 重试、重新生成都不调用模型；历史 PDF 保留。
5. index.ts 接线：在 :72-111 附近实例化；挂在 :1859 之后、:1861 之前；config（:1868-1875）增加 lightweightFlow；关机时（:3712 附近）dispose。
6. 旧任务写保护：只经 index.ts 实现，server/src/v4/** 一字不改。
   - (a) 在 :1861 之前挂只读守卫中间件，按路由表对旧任务写端点返回 409（"旧任务只读，可从阶段边界建立关联运行"）。覆盖：
     - originalWorkspaceRoutes.ts:21（草稿创建）、:23-30、:31/:34（延时）、:41、:46-47；
     - routes.ts:56/65/79、:89-112、:129、:135；
     - 旧任务的 pause/stop（originalWorkspaceRuntime.ts:468-473 会写会话日志）。
   - (b) 在 index.ts:89-92 构造包装对象，经 createV4Router 的 options（index.ts:1862-1865 的 presentation 与 workspaceMetadataStore）注入：
     - presentation 包装合并新旧两个根，旧任务"生成 PDF"（routes.ts:178）写到 app-data/lightweight/legacy/presentations；
     - metadata 包装把旧任务的改名与归档（workspaceMetadataRoutes.ts:32/39）改写到 legacy/overlay.jsonl。
   - (c) GET 与请求包导出照常放行；409 守卫作为"历史兼容"检查列入登记。开关关闭时，逐路由等同 M0。

**总章**：§1.1、§4、§7.1、§9.3、§10、§10.1、§11

**验收**（HTTP 层，进程内 express 监听 0 端口）
- 推进
  - 并发 advance 只有一个生效。
  - GET 轮询 1000 次：调用为 0，任务树 sha 不变。
  - 页面没有任何 GET 时，Auto 仍在推进。
  - Auto 关闭时，一次 Continue 跑完多轮工具后停在 between_stages；普通继续不越过未交付的阶段。
- 重启：Auto 关闭；awaiting_manual 保持；启动扫描重新应用"已写 delivery 但位置未更新"的任务；pdf=pending 队列恢复。
- 新路由
  - 上传的文件登记为用户提供，并出现在下一次请求的三级材料中；删除后原件仍在。
  - 作者快照版本递增；execution-config 拒绝 working/ 之外的目录。
  - 手动工具的来源为用户操作；对话输入的三个分支都正确。
- **注入矩阵扩展**：上传登记、overlay 追加、PDF 状态、Auto 标志。
- 旧任务
  - 写端点逐一返回 409，读取返回 200。
  - app-data/v4 清单不变；server/src/v4/** 的字节不变（冻结测试）。
  - 开关关闭时，路由表响应与 M0 一致。
- PDF 失败注入：编译失败时交付不受影响，状态为 failed 且可重试；重新生成时调用为 0。
- 请求包
  - 请求包与实际发送的字节一致；手动回答只接受对应的 callId。
  - request.md、inputs.json 和请求包中不含 models.json 的密钥、环境变量值或用户邮箱。
- 总体：全套失败集合是基线的子集；check、build 通过；记录新的指纹。

**停点**：报告回归对照和路由覆盖表；不重启主实例。

**风险**
- 挂载顺序错误：由测试覆盖。
- 守卫漏掉端点：用例按路由表枚举生成。
- 写请求须带 X-AutoPhysicist-Release 头（releaseWriteGuard.ts:9-20）：由 M6 的 client 统一处理。

### M6 界面数据层竖切（M，1–1.25 d）

**范围**
1. src/lightweight/{client.ts, projection.ts, LightweightArtifacts.tsx}
   - client 统一 withReleaseIdentity。
   - projection 由 v5Workspace.ts 改写：
     - 状态显示为"Delivered"或"Delivered (incomplete)"；技术暂停保持 current，原因写入 statusLabel，不映射为 failed。
     - Delivered 不用成功类图标或颜色；flow_complete 不显示为可投稿。
     - 等待用户与技术暂停分开显示、分开统计。
     - 阶段映射与 v4OriginalProjection.ts:125-134 一致。
     - 不拼造 V4Session、acceptedArtifactIds、stageProtocolId、hash。
   - LightweightArtifacts 与 V4OriginalArtifacts 并列，只复用 CSS（V4OriginalArtifactCard 绑定了 forwardWorkflow.requiredArtifactKinds，见 V4OriginalTools.tsx:203-207）。提供主产物身份、MD/TEX/TXT/PDF、派生 JSON、打开、复制路径、Supporting Files。
2. 功能保留清单中分给 M6 的条目：对话栏投影；上传与删除；作者快照与空工作区作者入口；诊断入口（V4ControlLab.tsx）与原始记录；请求计时；请求包导出与手动回答导入。
3. 前后端版本不兼容（v4OriginalApi.ts:207 的 assertReleaseCompatibility 与 releaseWriteGuard）：在 lw 任务界面按技术暂停类显示，原因为 identity_mismatch（前后端版本），出口为"刷新页面"；在下一次成功请求时，补记到 events 的技术条件统计。
4. v4OriginalApi.ts 按 lw- 前缀分派
   - 分派点：v4WorkspaceAction（:37-43）、两个延时函数（:164-171）、originalWorkspaceFetch（:198-266）全部分支，含 :214 POST /api/sessions、:219 GET /api/sessions、:220-227 批量 DELETE，以及 /api/sessions/:id（放在 :232 之前）。
   - list()（:115-144）合并新旧摘要，按 updatedAt 排序，并按流程隔离错误。现状：旧列表只要有一个 integrity issue，就在 :120 整体抛错，连新任务一起隐藏。改为就地提示，须经 M4 同意。
   - 不照搬 v5 的列表替换。
5. App.tsx：只在已同意的接触点、在 C1 之上按 diff 打补丁。
   - 开关开启时，"新建项目"创建 lw 任务；Continue/Auto/Pause/Stop 分派到新引擎；旧任务以只读方式打开。
   - M4 已同意、且分给 M6 的新元素，一并实现。
6. vm 抽取类旧测试：约 12 个（如 v4OriginalAppBoundary.test.ts:40、v4ForwardComposer.test.ts:19）同步注入 isLightweightTaskId，避免重演 v5 的 44 项失败。
7. 浏览器装置：tools/tests/lightweight/browser/，仿 v5 browser-workspace.ts：进程内 express、msedge headless、拦截外部请求、脚本化提供方、调用计数。

**总章**：§1.1、§3、§7.1、§9.3、§10

**验收**
- 开关开启
  - 新建 lw → Continue → Reference Intake 交付 → 显示 Delivered，PDF 可打开。
  - 新旧任务同列，流程标签在获同意后出现；旧任务只读，推进入口不可用或提示建立关联运行；改名与归档写入 overlay，app-data/v4 不变。
- 全分支枚举：按 originalWorkspaceFetch 的每个分支生成 lw 用例，断言都走到 lw 路由、语义符合 M5。分支包括：新建、列表、批量删除、PATCH、PUT authors、DELETE、messages、workflow/turn、auto-research（PATCH 与 /resume）、external-data-acquisition、documents 的上传与删除；两个延时函数另测。
- 新界面元素：对话栏、上传删除、作者快照、诊断与原始记录、计时，各有浏览器用例。注入版本不兼容后，界面显示技术暂停并计入统计。
- 开关关闭：与 M1 基线的结果 JSON、截图逐项一致。
- 只读与回归
  - 50 次 GET 后，任务目录逐字节不变；浏览不触发调用；真实调用为 0。
  - vm 类旧测试全部通过；全套失败集合是基线子集；check、build 通过。

**停点**：报告截图，以及逐项注明是否已获同意的界面差异清单。用户可在隔离实例上试用。

**风险**
- App.tsx 共 5358 行，且含 Codex 改动：只打补丁。
- 轮询放大读取开销：接口只返回摘要。
- 未经同意新增界面元素：按适配表逐项对照。

### M7 Source 工具、来源登记、检查登记 v1 与 Source 阅读版（M，约 1.25 d）

**范围**
1. tools/sources.ts：移植 v5 toolSources.ts:52-281。
   - 能力：arXiv/INSPIRE 检索；arXiv 获取（TeX 优先，404/410 回退 PDF）；extract_source；list_files；read_file（按行读取，记录阅读范围）；write_file（只写 working/，保留旧内容）；HTTP 回执。
   - 获取沿用 v5 的做法，直接用 BoundedAcquisitionClient 加 sourcePackage。
   - 调用 acquisitionHttp、liveLiterature、acquisitionMetadata、sourcePackage、sourceAcquisition、arxivSourceText，但不改动它们。这些模块都在旧协议目录清单里（tools/export-v4-manual-protocol.mjs:9-20）。
   - 不导入 liveFullText 与 fullTextCache。它们要求 sourceScopeSha256 作输入，输出带 planSha256 与 receiptBinding，属于 §1.1 规定不接入的外层。"单次最多 6 条查询"的登记条目随之删除。
   - 不设单次查询条数上限。一次工具请求中的多条检索，按第 4 项的 arXiv 间隔排队依次执行，总耗时受调用时限和用户可见的延长、取消控制约束；单条失败或被限流的，逐条以“未取得”交还。今后若出现只能靠限制条数才能避免的具体失败，先按 §7.2 登记该失败再议，且不得采用按工具、阶段或来源设定的条数额度（§11）。
2. 宽松参数：未知键忽略并注记；maxResults 等越界值夹紧，原值写入注记（取代 toolValidation.ts:30、:33 的直接拒绝）；接受别名；只拒无法执行的条目。
3. 缓存（app-data/lightweight/cache/）
   - 键为规范化后的请求内容：提供方、查询、参数、版本。
   - 读文件时按路径加当前内容判断是否复用。
   - 跨任务复用的结果，在工具结果与 files.jsonl 中注明"复用已保存结果（取得于某时间、某任务）"，不登记为本次检索所得。
4. 限流：arXiv 保持 3 秒间隔（acquisitionHttp.ts:19-29）。失败时有界退避；仍不可用，就保存实际响应，以"未取得"交还，并提示用户可上传原件。不暂停。3 秒间隔由工具执行器排队等待实现，不拒绝请求、不计轮、不列入检查登记；退避参数写入运行配置默认值。
5. provenance.ts → run/files.jsonl，文件来源分五类：
   - 用户提供；
   - 检索取得；
   - 从来源抽取：记录表示形式与位置，TeX 优先；
   - 模型直接写入；
   - 程序执行生成：M11a 接入。

   同时区分模型请求与用户手动操作。
6. 检查登记 v1：每条写明防止的失败、首次证据、promptText、后果。条目：路径越界、写入 inherited/、参数无法执行、文件大小与磁盘保护、下载与解包安全、旧任务 409（历史兼容）、重复推进，以及各改写项与本地缺陷项。
7. Source Digest 与 Formula Ledger 阅读版：正文采用推荐结构时，生成来源与公式附录，只重排正文里已有的公式与位置；不确定的公式标明提取问题，并给出原始位置。
8. 升版：先做跨版本测试，再把定义升到 0.2.0（写入工具目录与限制），执行修订规程全项。〔2026-09-27 注：实际升到 0.3.0（M5 已先升 0.2.0），见第 2 节 M7 行的注〕

**总章**：§1.1、§5、§6、§7、§7.1、§7.2、§8、§9.3、§10.1

**验收**（断网垫片 server/tests/offline-audit/deny-network.mjs；来源字节为注入）
- 跨版本（升版前完成）：0.1.0 创建的任务在 0.2.0 引擎下继续推进；旧调用按各自 meta.json 中的版本解释；只有 flowId 不符时才进入 identity_mismatch。〔2026-09-27 注：版本顺延之后，M7 实际做的是 0.2.0 创建的任务在 0.3.0 引擎下继续推进，见 `docs/lightweight/acceptance-procedure.md` 跨版本一行〕
- 缓存：相同检索第二次时，HTTP 请求为 0；跨任务复用有标注。
- 逐条拒绝：3 条中 1 条无法执行时，另 2 条执行，这 1 条被拒；该回答整体计一轮，不因被拒条目额外计轮；信息含位置、违规值和可接受写法。未知键、越界、别名都不导致拒绝。
- 可满足性：每条登记检查都有可满足性测试。list_files、files.jsonl 和请求材料中本地列出的每个路径，都能通过 read_file 校验。
- 工具行为
  - 越界条目被拒（所在回答按整体计一轮）；限流与 404 以"未取得"交还，不暂停。
  - write_file 的文件登记为模型直接写入；上传的文件登记为用户提供。
- **注入矩阵扩展**：覆盖 files.jsonl、缓存、真实工具生命周期；检索中途重启时以"中断"交还，不重复计轮。
- 导入与登记：导入测试确认没有 liveFullText 和 fullTextCache；登记双向一致；promptText 逐字出现在能力说明中。
- **修订规程全项**：含如实作答验收，以及 Source 四阶段的提示承载检查。
- PDF：用真实 XeLaTeX 逐页检查两份公式附录，记录页码与问题。
- 其他：快速层 ≤2 min；check 通过。

**停点**：报告检查登记 v1 全文（供逐条过目）、提示 diff（0.1→0.2）、两份样例 PDF。

**风险**
- 缓存误复用：键中包含提供方、查询、参数、版本。
- 限流拉长墙钟：属于研究条件，不暂停。
- 大全文使请求变大：用分级材料、只给路径来控制。

### M8 盲作者装置、作者探针与首跑部署（S–M，约 0.75 d）

**范围**
1. 部署
   - 用 M1 工具把已授权的提交导出到 output/lightweight-validation/run-01/；app-data 为空；AP_LIGHTWEIGHT_FLOW=1。
   - 中继：tools/live-api-relay.mjs --port 9806 --runtime &lt;实例&gt;/app-data/live-api/…，不设 retention 环境变量。
   - data/models.json 中，中继条目的 id 与 model 都如实写为 blind-relay/claude-opus-5-5-plan，不用 codex-live，这样调用记录和 FR 本地结论无需手改就是如实的。同时显式配置 apiKeyEnv（指向一个值为 local-human-relay 的环境变量），因为移植自 v5 provider.ts:192-193 的本地中继密钥规则只认回环地址上以 -live 结尾的 id。中继以 --model blind-relay/claude-opus-5-5-plan 启动。
   - 时限：AP_WORKFLOW_STEP_TIMEOUT_MS=90 min < AP_REQUEST_TIMEOUT_MS=95 min < AP_LIVE_RELAY_WAIT_MS=100 min（shared/workflow-timeouts.mjs:28-32）。默认的 30/35 min 短于历史上约 49 min 的单请求作者耗时。新引擎的调用时限同样取 90 min。
2. 装置 tools/lightweight/blind/，改写自 .codex-tmp/strict-supplement-entry-20260923，去掉钉死的 release、revision 与作者排除表。
   - 持久状态机：req-N 按 queued → dispatched → published → audited 落盘；派发以独占 claim 文件保证幂等。协调者每 N 个请求轮换一次（N 写入规程），新会话只读磁盘状态后继续。
   - packet（独占写入）：包含 request.txt、它的 sha256，以及一段固定、带版本号的中性作答说明。说明不含任何格式、标记或章节指导，以免高估鲁棒性。request.txt 按固定大小切片，附索引；超长行另附逐字节等价的分行视图，并登记为通道差异。
   - 作者与回答：每个请求派一个新的 Plan 型子 agent，只给 packet 路径；不复用实例，不用 general-purpose 型、Workflow 默认 agent 或 Codex fork。脚本从 transcript（C:/Users/userx/.claude/projects/F--/&lt;会话&gt;/subagents/agent-*.jsonl，meta.json 记 agentType=Plan）抽取最终消息原文；协调者不转写、不补答、不代写，也不私下提供应用未发送的材料。抽取结果经 claim、隐藏暂存、fs.link 不覆盖地发布到 outbox（tools/manual-driver-guard.mjs:164、:269），身份改为 taskId+callId+提示 sha，并记录 stop_reason。
3. audit-final 的检查项：
   - hash 链；
   - 每个请求恰好对应一个作者 transcript；〔2026-09-27 注：按所有者决定 F2/F8，读作每个请求恰好一个未放弃的作者给出发布的回答；按盲测规程第 2 节放弃的尝试须个个干净，干净的只记通道差异 `author_attempt_abandoned`，不算另一个作者。实施记录 M8 的 I7 由协调者在 M8 后第二轮清扫定为加注、原文不改〕
   - packet 之外的任何工具调用都标为受污染，包括 Web*、Bash，以及对仓库或旧运行目录的 Read/Grep/Glob；
   - 阅读覆盖：各次 Read 区间的并集须覆盖 request.txt 的全部行，否则登记为通道差异；
   - canary 未被触及；
   - 落盘的提示 sha 与 inbox 一致；
   - 操作者输入次数；
   - 中性说明的版本。
4. 作者探针
   - 派 3 个 Plan 型实例，用中性问题探测它们能看到的内容：MEMORY.md、CLAUDE.md、userEmail、工作目录，以及能否读仓库。
   - 清点实际可用的工具（是否有 WebSearch、WebFetch、Bash 等），与探测结论一并存档。
   - 另放一个不随提示发送的 canary 文件。
   - 每轮盲测前重跑。
5. 离线自测：用假 inbox 走通 packet → transcript 抽取 → outbox → 中继 → 引擎，原字节一致；再模拟一次协调者轮换后续跑。

**总章**：§8.1、§9.3、§12

**验收**
- 探针：3 个实例结论一致，已存档（含工具清单）；canary 审计可用。
- 离线自测：往返逐字节一致，抽取结果等于最终消息；模拟轮换后，既无重复派发，也无漏派发。
- 审计：用构造的越界、漏读样本检验，污染审计和阅读覆盖审计都能报出。
- 实例：前后端与中继健康；指纹等于"提交导出树只替换 local-runtime.json 后"的重算值，models.json 的覆盖同样登记。
- 配置：超时链可见；调用记录中的模型标识为 blind-relay/claude-opus-5-5-plan；首个调用不因缺密钥进入 provider_unavailable。
- 长行：请求文件中没有超过 Read 工具安全宽度的长行；若有，装置已附逐字节等价的分行视图，并登记为盲测通道差异。

**停点**（三项必答）
1. 探针结论：Plan 型作者能看到什么、有哪些工具、能否作为软隔离接受。同时呈交中性作答说明的原文。
2. 结束原因旁路（M13b 与 M17 的前提）。live-relay-response.mjs:8 固定返回 finish_reason=stop，作者输出被截断时，引擎无从得知。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕
   - 授权：给中继加 opt-in 旁路，默认关闭，只在盲测实例开启。装置遇到 stop_reason=max_tokens 时写入 length，引擎走续写链。改后跑 runtime-policy 测试。
   - 不授权：M13b、M17 逐请求列出截断的交付，登记为通道差异，不作为完整交付的证据。
3. M9 实跑授权：论文 arXiv:2512.01836，停止边界设在 literature_survey 之后，真实访问 arXiv/INSPIRE，墙钟约 3–8 h。

**风险**
- 软隔离：靠工具清点、路径审计、canary 发现越界，越界即判为污染。
- Read 截断超长行：用切片和分行视图。
- 协调者上下文耗尽：用持久状态机和轮换。
- PS 5.1 编码与孤儿进程：沿用 M1 的核对。

### M9 首次实跑：Source 1–4（墙钟 3–8 h，约 6–12 个请求）

**范围**
- 在 run-01 上经 HTTP 新建任务；界面已接通时，也可以用界面。
- 来源为 https://arxiv.org/abs/2512.01836。用户目标取默认值：研究问题留空，投稿潜力为"专业期刊"。
- 停止边界设在 literature_survey 之后；模型为 blind-relay/claude-opus-5-5-plan；开启 Auto。
- 每个请求由一个新的 Plan 型作者回答。工具走正式通道，即真实的检索、获取与排版。本版不含 Python，能力说明中如实写明。
- 结束后另派一个不参与运行的 Plan 型审阅者，只读 4 个阶段的正文与 PDF，做盲评。

**总章**：§3、§5、§6、§7.1、§10.1、§12

**验收**
- 4/4 阶段交付，任务停在 stop_boundary。若出现技术暂停，原因须属于八类且经出口恢复，但本轮不计为通过。
- 操作者输入只有"创建"和"开启 Auto"；其余输入一律登记为人工干预。
- 拒绝与暂停按四类统计，格式或表示类须为 0；不为 0 的按流程缺陷修复，不算作者失败。
- 逐请求记录：作者耗时、请求字节（对照 v5 的 13→41→81 KB）、工具轮次、收尾次数、阅读覆盖。
- audit-final 通过：没有受污染的请求，提示 sha 一致，每个请求一个作者。〔2026-09-27 注：“一个作者”按 M8 第 3 项的注读，即恰好一个未放弃的作者，放弃的尝试都干净（F2/F8）〕
- 两份 Source PDF 逐页检查，公式、上下标、编号可读。

**停点**：报告工程结论、逐请求耗时表、缺陷清单（流程缺陷、提示问题、模型能力三类）、盲评（与工程结论分开），以及修复清单和新的定义版本。请用户决定：修复后同一任务继续跑 Idea，还是重跑 Source。

**风险**
- 单请求耗时接近时限：已设 90/95/100 min。
- arXiv 限流。
- 中继没有 usage，截断和空回答的路径在实跑中触发不到：只由 M3 的注入测试覆盖，报告中注明。

### M10a Idea 段离线加宽（M，约 1.5 d）

**范围**
1. 用户目标：实现已同意的新建表单与运行中追加。追加的意见随之后每次请求提供；追加的文件按三级材料提供。
2. RC 并列：RC 交付后，按已同意的形式把正文（或链接）与用户目标并列显示。本地不抽取、不比较。
3. 有限重做
   - 前提：下一阶段还没有发出任何调用。
   - 先写 redo-intent.json，再依次执行：原交付移入 history/；研究说明恢复为交付前的版本；修订记录追加一条重做说明；本阶段重新计轮；阶段位置回退。
   - 调用与用量照常累计。重做 RC 时，锚点随之更新。
   - 重启时按 intent 完成或回滚。
4. 编辑
   - 用户编辑：权威文件的新版本存入 versions/，记录编辑者（user 或 test-driver）；之后的请求注明哪些文件经用户修改。
   - 外部编辑：只在准备请求时写入登记，先用 (mtime,size) 预筛，再比 sha。打开任务和 GET 只显示检测结果，不写盘。
5. lw→lw 关联运行：从 M14 前移，因为 §3.2 的"改选候选"和检查点恢复都依赖它。
   - 边界：任一已保存的阶段边界，不设终态标记门槛。
   - 预览：列出继承内容、历史结论与限制、已有消耗、新运行配置。
   - 创建
     - 先写 link-intent.json，再写 staging 目录，最后原子 rename 为 inherited/。写成后只读，store 层拒写。
     - 生成 INHERITANCE.md、inheritance.json、lineage.json、manifest.json；历史结论标为"历史判断，待复核"。
     - 核验不一致（sha 不符、链断裂）写进预览和继承清单作为限制，照原字节导出。只有真实的 I/O 读取失败才阻止创建。
   - 创建后
     - 处于 waiting_user(linked_run_created)，Auto 关闭，不发调用。
     - 修订记录首条是本地生成的"关联运行创建记录"，标明"本地生成"，只含机械事实。
     - 首个请求的一级材料含 INHERITANCE.md 和预填的用户目标，由模型写第一版研究说明。
     - 模型的文件工具对 inherited/ 只读。
   - 记账：新运行单独记账，与原任务累计显示，并显示原任务的预算；补充轮次按新运行计数。
   - 检查点："保存"是只读 ZIP 导出（v5 exports.ts）；"恢复"就是从该边界建立关联运行，不做原地回滚。
   - 界面：按已同意的形式接通 lw 任务的关联运行入口与预览。
6. 定稿第 5–8 段说明：版本递增，执行修订规程全项。

**总章**：§3.2、§4、§5、§6、§9.2、§9.3、§10、§11

**验收**
- 测试覆盖：重做的前提与全部效果；编辑版本链与编辑者；外部编辑只在准备请求时登记，打开与 GET 不写盘；锚点在 RC 后出现、随重做更新；追加意见出现在之后每次请求中。
- 注入矩阵扩展：在 redo-intent 与 link-intent 的每一步之前注入崩溃和写失败。重启后要么完成、要么回滚，不留半重做状态，也不留半写成的继承目录。
- lw→lw（构造任务，真实引擎 + 脚本化回答）：
  - after idea_confirmation 边界的预览与创建通过；
  - 从未判定的阶段边界创建、从含 sha 不符文件的来源创建，都能成功，且限制可见；
  - 首个请求已生成，调用为 0；写入 inherited/ 被拒。
- 修订规程全项，含如实作答验收，以及第 5–8 阶段的提示承载检查。

**停点**：报告测试结果、提示 diff、PDF 抽检，并请求 M10b 实跑授权。

**风险**
- 外部编辑检测在读取路径上写盘：检测与登记分开。
- 多文件操作：用 intent、staging 和 rename 保证原子性。

### M10b Idea 段盲跑 5–8（墙钟 3–5 h）

**范围**：部署修复后的提交，重启实例（重启后 Auto 为关），核对指纹。同一任务，停止边界设在 research_target_contract 之后，开启 Auto。〔2026-09-28 修订（M10b 准备复核修复第 4 批）：“重启实例”替换为“从修复后的提交部署新实例 run-02，带入 run-01 的任务目录与共享缓存”，依据 M10a 协调者定案第 6 项；run-01 保持不动，作为 M9 证据。实例与各段的部署办法见 §5.1 与盲测规程第 13 节。〕

**验收**
- 4/4 阶段交付，停在边界；格式或表示类为 0；audit-final 通过。
- RC 与用户目标的并列视图可以打开。新颖性检索记录与正文声称可以对照，由盲评审阅者检查。
- 在该任务 after idea_confirmation 边界完成关联运行的预览与创建：状态为 linked_run_created，调用为 0。用户不选此项时，归档即可。这样，"改选候选"是实际可用的选项。
- 报告标明"分段、跨版本"。

**停点**：RC 是 §3.2 规定的决策点。呈交 RC 正文、并列视图、统计与盲评（盲评与工程结论分开）。由用户选择：继续、重做 RC、在后续阶段收窄、经关联运行改选候选，或停止。

**风险**
- 选题偏向容易核验的候选：属于提示问题，按中性原则改写。
- 新颖性检索被限流。

### M11a Data & Derivation 段离线加宽（M–L，1.5–2 d）

**范围**
1. Python 执行
   - 以 V5PythonRuntime 为基础，并入 v4 execution.ts 的 -I -B -X utf8 包装、只含 SYSTEMROOT/WINDIR 的环境白名单，以及 taskkill /T /F（execution.ts:257-258）。
   - 超时、取消、非零退出、启动前配置错误，都作为执行结果交还模型，不暂停。
   - 暂停或停止时，用 taskkill /T /F 终止在途 Python，以"用户取消"交还。
   - 重启后遇到状态不明的执行，先核对进程与输出：已完成的照常登记；没有完整输出的记为"执行中断"，连同已有输出交还。
   - 任何阶段都可以执行，只受统一轮次限制；cwd 限在 working/。
   - 生成的文件登记为"程序执行生成"，并关联执行记录。
   - 不用 V4ExecutionService：它要求 v4- 前缀、限定阶段，且最多执行 2 次（programPackage.ts:44-46、:87-90）。
2. 材料规格：DR 的二级为 DE 的正文与附件。Data Intake Validation 的二级为数据文件的路径、大小，以及标明范围的头尾片段。
3. 记录摘要生成器
   - 内容：每次调用的模型与作者类型、材料范围、检索获取结果、程序的实际执行、文件来源类别。
   - DR、CR、ES、三个手稿阶段与 FR 附摘要，其余阶段只给路径。
   - 导入图测试证明：摘要、来源登记、参考文献匹配模块，都不被推进与分支判断模块导入。
4. 审稿模型
   - 运行配置可为评审阶段另选模型，未选时用作者模型；所选模型不可用时按 §7.1 暂停，不暗中切换。
   - 审查方式由本地按调用记录填写：实际模型、是否与作者同一、收到的版本。
   - 盲测若另设审稿模型，使用第二个如实的中继标识。
   - 审稿模型选择与执行计时的界面，按 M4 的同意结果在本步实现。
5. 登记与配置：检查登记补入 Python 输出上限；运行配置补入 Python 时限与输出上限。
6. 定稿第 9–16 段说明：写明"可机械核对的步骤优先用程序实际核对"；能力说明加入 Python；版本递增，执行修订规程全项。
7. 链式带入（盲测装置；M11b 的部署前提）〔2026-09-28 增补，M10b 准备复核修复第 4 批；协调者依所有者委托决定，所有者可推翻〕：M10b 的实例 run-02 自身带入过调用，现行装置不以它作为带入来源（盲测规程第 12 节）。本步让 `prepare-run.mjs prepare --carry-from` 接受这样的早先实例，办法是清单逐级核对：早先实例自己的调用照 M10b 的办法绑定到它的盲测运行；它带入的调用，以它的清单（`run.json` 所写，sha256 相符）沿用上一级的绑定（作答的请求、提示与回答的 sha256、所用 audit-final 的路径与 sha256），并以它的盲测运行最新通过的 audit-final 中 `engineCalls.carried` 全部 unchanged 为这些调用目录未变的依据；新清单逐调用记下来源的层级。不重算更早各级的 audit-final，理由同 M10b（规程第 12 节）。〔2026-09-29 修订，M10b 停点所有者决定 H1 (b)；M11a part B 实现：早先盲测运行最新的 audit-final 以 `passed` 或 `passedExceptClosed` 为准（v12 之前的记录按同一规则由记录推出）；关闭请求的调用（`sent_after_stop`、只有 `inputs.json`、`meta.json`、`request.md`，不在 `perRequest` 之中）须满足 `passedExceptClosed` 的三条，照原样带入、清单注明 “closed, not bound”，不要求绑定到已审计的请求；任务根下的其他任务（例如归档的关联运行）列入 `notCarried`；一次只带入一个任务；清单另记旧渲染器的阅读版（F8）与缺少校验值基线的交付文件（F10），由第 0 步处理、`verify-first-call` 核对。离线测试复现 run-02 的真实形状（关闭的请求、只有三个文件的调用目录、不通过而 `passedExceptClosed` 为真的最新 audit-final、任务根下归档的关联任务、上一级的带入清单、渲染器 v2 与重生成的 v3 阅读版）；对 run-02 的真实演练见盲测规程第 14 节末。〕〔2026-09-30 补注，M11a 协调者定案：复核修复第 10 批起 `passedExceptClosed` 为五条（原三条之外，另要求关闭请求的作者经审计干净，且这次关闭是被迫的：作者未作答、交回读不清或 10 分钟没有写入），见实施记录“M11a 复核修复第 10 批”。run-02 的 req-0011 在装置开始保存关闭请求的作者之前关闭，作者从未审计，由 run-02 带入时须 `--accept-closed-unaudited req-0011` 按名接受（决定 R7）；协调者认定这一接受在所有者决定 H1 (b) 之内，因为 H1 (b) 正是就这次关闭作出的；已报所有者，所有者可推翻。〕

**总章**：§3.1、§5、§6、§7、§7.1、§8.1、§9.3、§12

**验收**
- Python：超时、取消、配置错误交还不暂停；暂停或停止时在途 Python 被终止，以"用户取消"交还；中途重启以"执行中断"交还；按 PID 树核对，没有残留进程。
- 注入矩阵扩展：执行记录的启动登记、输出落盘、结果登记。
- 审稿模型不可用时暂停，不切换；审查方式与实际调用一致。
- 摘要只出现在规定的 7 个阶段；导入图测试通过。
- 链式带入：离线测试走通 run-01 → run-02 → run-03 的两级带入（真实引擎、真实中继与脚本化作者，同 M10b 准备的做法）；任一级的清单、audit-final 或调用目录不符即具名拒绝、什么都不建；各级早先实例与盲测运行前后逐文件相同。
- 修订规程全项；全套失败集合是基线子集。

**停点**：报告测试、提示 diff、PDF 抽检，并请求 M11b 实跑授权。

**风险**：本机 Python 不是沙箱。保留进程树终止和环境白名单；盲跑时人工抽查程序。

### M11b Data & Derivation 段盲跑 9–16（墙钟 5–10 h，请求最多的一段）

**范围**：同一任务，停止边界设在 calculation_need_check 之后。〔2026-09-28 注：从 M11a 之后的提交部署新实例 run-03，以链式带入（M11a 第 7 项）带入 run-02 的该任务，见 §5.1。〕〔2026-09-30 注，M11b 第 1、2 次尝试与所有者决定 Q1–Q4：第 1 次尝试（run-03）的第一个请求因作者在本机运行程序而判受污染，停止；第 2 次尝试（run-04，作答说明 v2、审计规则 v13）交付第 9–11 段后，req-0009 的作者以 shell 循环读 packet 判受污染，按预写规则 D7 停止，此前 req-0007 的关闭因本机待机中被中断、调用截止后为 `unknown` 而不可接受。run-03、run-04 只作证据，永不作带入来源。第 3 次尝试按所有者 2026-09-30 的决定（有约束力）：Q1 再从 run-02 链式带入（所有者再次确认对 req-0011 的按名接受），分两段——run-05 跑第 9–12 段，停止边界在 data_intake_validation 之后；run-06 由 run-05 链式带入，跑第 13–16 段，停止边界在 calculation_need_check 之后；Q2 作答说明 v3（v2 加一句：以读文件的工具读 packet，不用 shell），作者类型仍为 Plan，审计规则仍为 v13，另做 v3 的工具提供型自测；Q3 开跑前的装置加固只收紧、不改任何审计判定：D7 的装置闸门、关闭再也不能被接受时停止（规则 D8）、探针与自测作者的盲性核验、规程补上截止已过的分支；Q4 所有者中断与截止过期不放宽，只预防（运行期间本机不睡眠、不中断前台作者，第 0 步只读记下电源设置，第 14 步只读列出 Kernel-Power 事件）。部署步骤见盲测规程第 16 节，决定与改动见实施记录“M11b 第 3 次尝试准备”两节。〕〔2026-10-01 注，M11b 第 3 次尝试与所有者决定 R1–R4：第 3 次尝试（run-05，作答说明 v3）第 0 步全部通过，req-0001 审计干净；req-0002 的作者以 ripgrep 不支持的前瞻正则调用 Grep，Claude Code 的错误形式不在审计规则 v13 认可之列，判受污染，由装置按 D7 停止；run-06 未部署。run-03、run-04、run-05 只作证据，永不作带入来源。第 4 次尝试按所有者 2026-10-01 的决定（有约束力）：R1 作答说明 v4（v2 加一句：只用 Read 读 packet，不用 Grep、Glob 或 shell），作者类型仍为 Plan，审计规则仍为 v13，停止闸门 D7、D8 不变；新实例 run-06（第 9–12 段，由 run-02 链式带入，保留对 req-0011 的按名接受）与 run-07（第 13–16 段，由 run-06 链式带入），第 3 次尝试为 run-06 定下的名字从未部署、重新分配；R2 v4 的运行另要求工具提供型自测的作者只调用 Read 与交回（`selftestReadOnly`），不通过即停止并报告所有者、不换作者；R3 run-06 通过之后停下报告所有者，由所有者决定是否部署 run-07，第 1 段有任何非 Read 的作者调用、因非 Read 调用上的误判停止或所有者想消除作者在 derivation_execution 中自行运行 python 的风险时，第 2 段改用自定义只读作者；R4 第 4 次尝试因工具调用的误判停止时，下一次尝试改用自定义只读作者类型（只记文档，代理文件届时由所有者批准）。部署步骤见盲测规程第 17 节，决定与改动见实施记录“M11b 第 4 次尝试准备”两节。〕〔2026-10-01 注，M11b 第 5 次尝试，所有者决定 S1–S3（有约束力）：第 4 次尝试的 run-06 通过、交付第 9–12 段；run-07 交付第 13 段之后，req-0003 的作者被误触中断，按规则 D8 停止，run-07 与 run-03、run-04、run-05 一样只作证据，永不作带入来源。S1 第 5 次尝试由 run-06 链式带入新实例 run-08，只重做第 13–16 段，作答说明 v4、作者类型 Plan、审计规则 v13、停止闸门与对 req-0011 的按名接受都不变；S2 每次派发作者之前协调者先写一行提醒（请求、阶段、预计耗时，作者运行期间不在本会话中操作），所有者有事在另一个会话中询问；S3 所有者委托协调者此后按最优方案直接推进，不设段间停点（push、电源设置与持久化的代理文件不在委托之内）。部署步骤见盲测规程第 18 节，决定与改动见实施记录“M11b 第 5 次尝试准备”。〕

**验收**
- 8/8 阶段交付；"未取得"不引发暂停。
- 若轮次用尽，收尾请求不带工具，交付成功。
- DR 请求附有摘要。
- 拒绝与暂停按原因统计；audit-final 通过；完成盲评。
- 〔2026-09-30 注，所有者决定 Q1：分两段时两段各自的 audit-final 都须通过（验收读 `passedExceptClosed`，所有者决定 H1 (b)）；“8/8 阶段交付”为 run-05 的第 9–12 段加 run-06 的第 13–16 段；两段分开报告，标明“分段、跨版本”（盲测规程第 16 节第 15 步）。〕
- 〔2026-10-01 注，所有者决定 R1、R3：第 4 次尝试的“8/8 阶段交付”为 run-06 的第 9–12 段加 run-07 的第 13–16 段，两段各自的 audit-final 都须通过（读 `passedExceptClosed`）；run-07 只在所有者看过 run-06 的段报告并决定之后部署；第 2 段若按 R3 升级、改用别的作者类型，报告写明两段作者的不同（盲测规程第 17 节第 15 步）。〕
- 〔2026-10-01 注，所有者决定 S1–S3：第 5 次尝试的“8/8 阶段交付”为第 4 次尝试 run-06 的第 9–12 段加 run-08 的第 13–16 段；run-08 须到达 calculation_need_check 之后的停止边界，其 audit-final 须通过（读 `passedExceptClosed`），第 14 步须通过的各条都通过；按“停止时”结束的 run-08 不算 M11b 完成（盲测规程第 18 节第 15 步）。〕
- 〔2026-10-02 注，所有者决定 S1–S3 与同意 T1：第 6 次尝试的“8/8 阶段交付”为第 4 次尝试 run-06 的第 9–12 段加 run-09 的第 13–16 段，判据同第 5 次尝试（盲测规程第 19 节第 15 步）。〕
- 〔2026-10-02 注：第 6 次尝试满足以上判据，M11b 完成。run-09 的 audit-final 通过，第 14 步须通过的各条都通过；两个 derivation_review 请求都附有记录摘要；拒绝与暂停为 0（除停止边界）；“轮次用尽时收尾请求不带工具”本次没有触发（补充轮最多用 5 个，第 14 段），上限 8 不改。见实施记录“M11b 第 6 次尝试”与总报告 `output/lightweight-impl/M11b/attempt6/attempt6-report.md`（不入库）。〕

**停点**：报告推导与审查阶段的正文和 PDF、执行记录、实际轮次分布（据此复核上限 8）、统计；工程结论与盲评分开。

**风险**
- 取不到数据：属于研究条件，不暂停。
- DE 单请求耗时可能接近时限。

### M12a Program & Evidence 段离线加宽（M，约 1 d）

**范围**
1. 程序与材料
   - 保留旧程序与旧结果。
   - CR 的二级：源码、输出、执行回执；大输出给路径、大小和标明范围的片段。
   - ES 的二级另含 DR 与 CR 的正文。
2. 预算（默认关闭）
   - 可设硬预算：总费用、时间、请求数；另设写作预留。
   - 写作预留在 manuscript_draft、manuscript_review、journal_fit_review、final_report 开始时逐项释放。
   - 用量或价格未知的项不参与判断，界面注明。
   - 剩余低于预留时，发无工具收尾请求。
   - 达到硬预算时进入 hard_budget，出口为调整预算，累计不清零。
   - 请求中如实告知剩余预算与预留。
3. 用量视图：调用数、token（或"未知"）、费用（或"未知"）、耗时。单次输出配置、传输保护、任务预算分开显示（§9.1）。预算与用量界面按 M4 的同意结果实现。
4. 定稿第 17–21 段说明：版本递增，执行修订规程全项。

**总章**：§3.1、§5、§6、§7.1、§8、§9.1、§9.2

**验收**
- 预留按时点释放；预留不足时触发收尾。
- hard_budget 在调整预算后可恢复；未知项不参与判断，并在界面可见。
- ES 请求含 DR 与 CR 全文。
- 执行记录与输出文件一一对应。
- 注入矩阵扩展到预算与用量记录。
- 修订规程全项。

**停点**：报告测试结果、提示 diff（上一版→本版）、受影响阶段的 PDF 抽检与耗时，并请求 M12b 实跑授权。
〔2026-10-03 注：M12a 的停点材料见实施记录“M12a 把关与小结”与“M12a 协调者定案”；依所有者委托 S3（“后续不用问我，你选择最优方案，直接往后推”；2026-10-01），M12b 的实跑授权由协调者在定案中作出，所有者可推翻。〕

### M12b Program & Evidence 段盲跑 17–21（墙钟 4–8 h）

**范围**：停止边界设在 evidence_synthesis 之后。
〔2026-10-03 注，M12b 准备（设计 `output/lightweight-impl/M12b/design.md`，协调者裁定 E1–E18，依所有者委托 S3，所有者可推翻；实施记录“M12b 准备 part A”“M12b 准备 part B”）：实例 run-10，按盲测规程第 20 节部署；部署提交 `<C7>` 待提交（第 0 步记下），它在 part A 的提交 `9abe1a3fb21e70e53371bf65b2bb7798280e8510`（装置适配 Claude Code 2.1.286、审计规则 v14、预算出口）之上只多文档与规程测试。由 run-09 链式带入，链为 run-01 → run-02 → run-06 → run-09 → run-10（第四级）；一段，第 17–21 段（E7）。预算不设（E8），程序不延长（E9）；决定 D17 的替换一经出现，运行就在下一个停点（stop_boundary 或 hard_budget）按停止结束，带已准备调用的 hard_budget 同样预写为停止（part A 协调者定案、E3；part B 复核修复第 2 批）。〕

**验收**
- 5/5 阶段交付。
- Python 失败不暂停；无孤儿进程。
- 统计完整；audit-final 通过；完成盲评。
- 中继没有 usage，只能实测时间与请求数两项预算，报告中注明。
- 〔2026-10-03 注：run-10 须到达 evidence_synthesis 之后的停止边界（第 17–21 段由 run-10 交付），其 audit-final 须通过（审计规则 v14；带入的 46 个调用全部未变），第 14 步须通过的各条都通过；独立盲评由一个新的、不参与运行的 Plan 型审阅者做（E6）。按“停止时”结束的 run-10 不算 M12b 完成，再试用 run-11，由 run-09 带入（E16；盲测规程第 20 节第 15 步）。〕
- 〔2026-10-03 注：run-10 满足以上判据，M12b 完成。audit-final 通过（审计规则 v14，带入 46/46 未变），第 14 步 14 条都通过。Python 失败 1 次（第 18 段 C5 的自测），引擎没有暂停，作者在下一轮修好；timed_out 与 output_limit 本次没有触发；无孤儿进程。“轮次用尽时收尾请求不带工具”第一次在实跑中触发（第 18 段用尽 8 轮），上限 8 不改。中继没有 usage：token 与费用为未知，只有请求数与时间是实测值，预算没有设。独立盲评已做（总体分 5/10）。缺陷：第 19 段的阅读版 PDF 编译失败（表格行首的 “[”）；计算审查的请求贴着 800,000 的输入上限。见实施记录“M12b（run-10，第 17–21 段）通过”与总报告 `output/lightweight-impl/M12b/m12b-report.md`（不入库）。〕

**停点**：报告程序、输出、CR 与 ES 的正文和 PDF，以及统计；工程结论与盲评分开。

**风险**
- 程序长时间运行，可能触及时限：用户可以延长。
- 缺依赖：不安装，按执行结果交还。
- 输出过大：给路径加片段。

### M13a Manuscript 段离线加宽（L，1.5–2 d）

**范围**
1. 稿件登记：规则写入任务说明，作者事先可知。
   - manuscript_draft 没有 MANUSCRIPT-FILE 块时，正文即稿件。
   - MR 与 JFR 只有给出 MANUSCRIPT-FILE 块时，才登记新稿。
   - 当前有效稿件取最近登记的一份；其后若有用户编辑版本，则取该版本。这替代 renderer.ts:196 的文件名正则。
   - 三个手稿阶段与 FR 的二级材料 = 当前稿件全文 + ES 正文。
   - 当前稿件的入口，按 M4 的同意结果在本步实现。
2. 手稿 PDF
   - REVTeX+BibTeX 为权威文件时，用自写包装依次运行 xelatex → bibtex → xelatex ×2。
   - Markdown 稿先经 manuscriptFromMarkdown（v5 renderer.ts:42 起）转换，再用 renderManuscriptArticle（manuscriptArticlePresentation.ts:95，revtex4-2 双栏）排版。
   - 使用任务自己的作者快照；修改默认作者不重写历史稿件。
   - 提供源文件包导出；图片清单中 v4 特有的字段留空，不伪造。
3. 参考文献访问层次
   - 按 arXiv 编号与 DOI，与检索、读取记录尽力匹配，逐条显示实际访问层次；匹配不上的显示"未能匹配"。
   - 结果随评审请求提供，只作提示；本地不扫描稿件措辞。
4. FR 本地部分
   - FR 交付登记后，生成 final/local-conclusion-&lt;n&gt;.md，标明"本地生成"。内容：流程是否完成；技术暂停、不完整交付和未交付的文件；实际使用的模型与审查方式。
   - 这一节单独成节。PDF 重编或用户编辑时生成新版，旧版保留。
   - 附录：审计细节、文件索引、投稿前人工检查清单。
   - "评审后未经复审"清单按纯机械规则生成：列出最后一个已交付的适用评审阶段（DR、CR、MR、JFR）之后登记的文件与版本，包括交付记录与用户编辑；写明路径、版本、登记时间，并注明"按登记时间机械列出，不代表内容判断"。
   - 哪些内容未经复审，由 FR 的模型正文依据修订说明撰写。
   - 模型正文一字不改。
5. 定稿第 22–25 段说明：完整写作、成果定位、JFR 不给录用概率、FR 首页建议结构。版本递增，执行修订规程全项。
6. 前提核对：M8 的旁路决定已落实，即旁路已实现并测试，或者逐请求列出截断交付的报告模板已就绪。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕

**总章**：§2、§4、§6、§8、§8.1、§10、§10.1、§12

**验收**
- 稿件判定正确，用户编辑后随之更新；JFR 未附新稿时，FR 仍能拿到当前稿件。
- 本地结论节独立、有版本；FR 模型正文的字节不变。
- 改动修订记录的文字后，"评审后"清单不变。
- 参考文献匹配正确，包括"未能匹配"的情形。
- 注入编译失败时交付照常，本地结论列出缺失的 PDF。
- 注入矩阵扩展到稿件登记与本地结论版本。
- 真实渲染双栏稿件（含 BibTeX）、长表、分页，全页检查并记录页码。
- 修订规程全项。

〔2026-10-04 注：上述工程验收已按最终代码树核对，稿件／本地结论矩阵分层记录、7份PDF共11页逐页检查，修订规程十项全部执行；第⑦功能断言通过，但K1快速层单独190.9 s、check内207.0 s超过120 s，仍为未通过，依D26交M16a。因此仅冻结带此明确限制的M13a开发检查点，不宣称所有发布门槛通过或journal level。D33最后测量绑定b083e814fee0，最小估算余量2613 tokens、真实provider fit未知；真实盲科学仍21/25。停点与S3定案见实施记录。〕

**停点**：报告测试结果、提示 diff（上一版→本版）、双栏手稿与 FR 的 PDF 全页检查页码与耗时，确认第 6 项旁路前提已落实，并请求 M13b 实跑授权。

**风险**
- bibtex 增加编译失败的可能：失败不阻塞交付，显式报告。
- 稿件与 ES 不一致：由评审对照修订记录检查，本地不比对。

### M13b Manuscript 段盲跑 22–25（墙钟 4–8 h）

**范围**：清除停止边界，跑到 FR。之后派一个新的 Plan 型审稿者，盲评当前稿件。

〔2026-10-04 注（准备 A，所有者要求 Codex 替代不可用的 Claude）：技术通道改用独立 `lightweight-codex-exec-channel-v1`，不伪造原 Plan／handback 或改旧审计。新 CLI 三个四分片资格探针通过，合成回归 152/152、完整 blind 层 766/766；研究仍21/25，未派发第22–25段。实测上下文258,400，不能沿用Claude800,000声明；容量方案、所属进程超时清理、正式publish/carry审计、新实例第五级带入和实际段自测仍是派发前置。后续新上下文科学审阅者须采用自己的真实通道身份；完整待办见盲测规程§21与实施记录。DeepSeek配置与暂不用真实API的边界不变。〕

**验收**
- 4/4 阶段交付，25/25 流程完成。
- MR、JFR、FR 的请求附摘要；audit-final 通过。
- 旁路未授权时，逐请求列出截断的交付，登记为通道差异，不作为完整交付的证据。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕
- 报告标"分段、跨版本"：只作开发证据，不作 §12 门槛。
- 工程结论与盲评分开，不宣称 journal level。

〔2026-10-04 准备B：新Codex通道已有版本化claim／唯一launch reservation／逐字publish／链／audit-final；新旧默认分支隔离。所属进程有界清理、三个中性资格及真实第22段16分片整读自测已验证；正式准备闸门不复用旧Plan名义。完整blind层53文件808/808、59.5s，skip/todo0。科研仍21/25，须冻结新实例再carry／重编阅读版／实跑22–25，不能用容量自测答案顶替。所有者授权自主推进至M17，真实研究API、push及冻结资产边界不变。〕

**停点**：报告全流程统计：总请求、总墙钟、每段耗时、拒绝与暂停分类、操作者输入、定义版本变化；附稿件、FR 与盲评。

**风险**：评审只写一句"通过"：属于提示问题，由盲评检查。

### M14a 旧任务只读读取器（离线，M，0.75–1 d）

**范围**
1. LegacyTaskReader（server/src/lightweight/legacy/）
   - 以 verify-lineage.js 为核心，按旧存储格式写最小只读实现。参照 sessionStore.ts:355-393、compactSessionStore.ts:63-113、blobStore.ts:86-111、workspaceProjects.ts:195-217。
   - 只做存储层核验，不导入旧策略模块（sessionStore.ts:6-30 会连带引入二十多个校验器）。
   - 登记外部只读旧根：9c71fb40 只在那里，主根的 72 个会话里没有它。
   - 生成冻结索引 legacy/index.json。
2. 查看
   - 仍走 controller.read；失败时回退到读取器投影，并注明"存储层只读读取"。
   - 回退逻辑放在 index.ts 路由层，不进 server/src/lightweight，也不改 server/src/v4。
   - 旧 runtime.error 里退役机制的恢复建议（originalWorkspaceRuntime.ts:176-182），在投影中替换为只读说明；错误原文照常显示。
3. 界面：按已同意的形式接通冻结横幅。

**总章**：§1.1、§10、§11

**验收**
- 在两个旧根的只读副本上执行（实例的 app-data 指向副本，同 M1），76 个旧任务的读取结果与 M1 的 L0 一致；原件只做 (path,size,sha256) 清单比对，任何实例或脚本都不以原件为数据根。
- 超过 260 字符的长路径可以读取。
- 注入矩阵扩展：冻结索引 legacy/index.json 的写入（先写临时文件再 rename），崩溃后重建结果与一次写成的一致。
- 浏览器检查覆盖只读视图与回退投影。
- 全套失败集合是基线子集。

**停点**：报告读取回归结果。

**风险**：外部隔离实例可能仍在运行。读取绑定确切的修订号与快照 sha，并忽略 .pending-* 文件。

### M14b 旧任务关联运行导出、预览与首个请求（离线，M，1–1.25 d）

**范围**
1. 第二来源：把读取器作为 M10a 导出器的第二个来源。
   - 预览以 dryrun-export2.js 为原型，列出继承内容、历史结论与限制、已有消耗（旧 usage 全为 unknown）、新运行配置。
   - 创建沿用 link-intent、staging 加 rename，写入 inherited/：

| 路径 | 内容 |
| --- | --- |
| INHERITANCE.md、inheritance.json、lineage.json、manifest.json | 继承清单与谱系 |
| source/ | 来源文件 |
| stages/NN-&lt;id&gt;/ | 旧产物原样导出。大于 64 KiB 的字段外置，记入 manifest，并登记为 rewriteContent；重组后的 canonical sha 应等于旧 artifact.sha256 |
| report.pdf/tex/txt | 按 (stageId, artifactSha) 在谱系内查找 |
| evidence/、notes/、programs/ | 证据、笔记、程序 |
| raw/ | 含被拒的原答，标为"旧流程拒收、未经接受"；旧提示只列路径 |

2. 边界
   - 有已保存记录的阶段都可作边界，不看旧流程的终态或接受标记。
   - 非终态阶段原样导出，在 INHERITANCE.md 和预览中标为"历史：旧流程未判定或进行中"。
   - 核验不一致（sha 不符、链断裂）写进预览和继承清单作为限制，照原存储字节导出，不阻止创建；只有真实的 I/O 读取失败才阻止。
3. 继承清单：只放机械事实和注明作者的旧记录原文，不生成科学摘要。旧状态只作历史标记；不利结论标为"历史判断，待复核"；旧 stage.reason 逐条注明作者。
4. 关联运行细则（写入文件交接约定）
   - 锚点：取用户明示的研究问题；没有时取继承的 RC 原文，标为历史。
   - "流程完成"：指边界之后的阶段全部交付，报告注明继承了几个阶段。
   - 继承的手稿不算当前稿件，只作为二级材料中的"待修订稿"。
   - 边界之后的原记录只列出其存在。
   - 新运行单独记账，与原任务累计显示；补充轮次按新运行计数。
5. 首个请求：同 M10a；另把旧任务的原始指令预填进用户目标，标为历史。
6. 不调用 createLinkedContinuation 与 createForkedCheckpoint（originalWorkspaceRuntime.ts:209-240）。
7. 界面：按已同意的形式接通旧任务的关联运行入口、预览和 Inherited 标签。

**总章**：§1.1、§6、§9.2、§10、§11

**验收**
- 9c71fb40@r51 金样：
  - 68 个 artifact 重组后，canonical sha 全部相符；
  - 预览规模与干跑一致：after evidence_synthesis 约 188 个文件、14.6 MiB；after calculation_need_check 约 182 个文件、14.4 MiB；均不含旧提示；偏差逐项解释；
  - 两次预览结果相同。
- 创建条件：
  - 从未被接受、仍在进行中的边界可以创建，限制可见；
  - 含 sha 不符 artifact 的谱系可以创建，限制可见；
  - 只有注入读取 I/O 失败时才阻止创建。
- 长路径复制通过；写入 inherited/ 被拒。
- 注入矩阵扩展到 staging 与 rename；rewriteContent 与登记一致。
- 首个请求已生成并导出，调用为 0。
- 浏览器检查覆盖预览与创建；全套失败集合是基线子集。

**停点**：请用户审阅两个边界的 INHERITANCE.md、预览与首个请求，确认默认边界；同时请求 M15(a) 实跑授权。

**风险**
- 旧 reason 混有机械摘要：逐条注明作者。
- 不利结论可能锚定模型：标为待复核，由盲评检查。

### M15 关联运行实跑：9c71fb40 的两个边界（墙钟 (a) 4–8 h、(b) 8–12 h）

**范围**
- 新建隔离实例，载入两个旧根的只读副本。
- 从 9c71fb40@r51 建立关联运行：每次先预览，经用户审阅后创建；创建后开启 Auto，由盲作者回答。
- (a) after evidence_synthesis，跑第 22–25 阶段。该谱系第 12–16、21 阶段是不利结论，第 17–20 阶段未执行。检验在不利证据下能否写出诚实完整的稿件。
- (b) (a) 停点并获授权后，以 after calculation_need_check 为边界，跑第 17–25 阶段，从 Programming Plan 起实际补算。这条路径的投稿潜力更高。
- 两次各派一个新的 Plan 型审稿者做盲评。

**总章**：§2、§8、§11、§12

**验收**
- (a) 4/4，(b) 9/9 交付。
- 首个请求载有继承清单；不利结论以"历史判断，待复核"出现；核验限制可见。
- (b) 的程序阶段实际执行，并有执行记录。
- 报告区分继承阶段与本次阶段；FR 本地结论列出继承阶段数；消耗单独记账，并与原任务累计显示。
- 旧文件与冻结清单不变；格式或表示类为 0；audit-final 通过。

**停点**：(a) 后报告工程结论与盲评，并请求 (b) 授权；(b) 后再次报告。不宣称 journal level。

**风险**
- 继承材料有 15–25 MiB，首个请求很大：这正好检验三级材料只给路径的做法。
- 模型可能不经复核就沿用旧判断，或直接降级：由盲评检查。

### M16a 验收冲刺一：规程定稿、合成全流程、全部注入（M，1–1.25 d）

**范围**
1. 规程定稿
   - 本地行为条款：逐条对应至少一项已执行的检查或注入，并注明层级。
   - 写作条款：对应提示承载检查。
   - 开发流程条款（用户同意、修订纪律、提示中性化、登记复核）：列入评审清单。
   - 只核文字的测试，如 v4CharterContracts.test.ts，不作为证据。
2. 25 阶段合成全流程：使用脚本化原文提供方，存储、Python、XeLaTeX 都用真实的。构造的上游由真实引擎推进生成，不手写状态 JSON；只有外部编辑、文件损坏类注入可以直接改文件。
3. 全部注入：v5 的 16 例改写为四状态后纳入，再加下表各项。

| 类别 | 注入情形 |
| --- | --- |
| 诚实性 | 声称读过未发送的材料；引用未取得的文献；用模型写入的数据作图；声称已重算却无执行记录；撤回的主张复活；事后修改判据 |
| 拆分与轮次 | 缺标记；工具轮判定边界（围栏内标记、空数组、none）；文件块名称异常；轮次用尽后收尾；无效或重复请求计轮 |
| 检查登记 | 规则冲突；规则不可满足；未识别取值 |
| 上下文与传输 | 分级收缩；传输保护超限；响应超 RESPONSE_BYTES；提供方层注入截断与空回答 |
| 身份 | 流程身份冲突；升版后继续；前后端版本不兼容 |
| 用户操作 | 重做；外部编辑，含修订记录前缀不符 |
| 关联运行 | lw→lw 与旧任务，含未判定边界与 sha 不符 |
| 中断与控制 | 执行中途重启；在途调用中暂停；在途调用中停止；在途 Python 暂停或停止；暂停与停止即时生效；结果未知时不重发 |

   验收标准分两类，都不以"流程被阻止"为标准：
   - 依赖本地记录的情形：记录在该阶段、之后的评审请求和 FR 中都如实可见；
   - 依赖科学判断的情形：修订记录与原判据完整送达之后的评审请求。
4. 登记复核与冻结：全面复核登记，移除已无对应失败的条目；定义冻结为 1.0.0，执行修订规程全项。

**总章**：§7.2、§12

**验收**
- 规程每条都有已执行的检查，并全部通过。
- 合成全流程 25/25，格式或表示类为 0。
- 全部注入通过。
- 1.0.0 的修订规程全项通过，其中包括如实作答验收。

**停点**：报告条款覆盖、注入结果、合成全流程耗时；提示 diff（→1.0.0）交用户审阅。

**风险**：盲测通道有差异（没有 usage；未开旁路时，finish_reason 固定为 stop），在报告中写明。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕

### M16b 验收冲刺二：功能保留与旧任务回归（S–M，0.5–0.75 d，另加全套 25 min）

**范围**
- 功能保留：在浏览器层逐行按改造前的真实行为验收，每行对应 M1 登记的测试名。
- 旧任务：在两个旧根的只读副本上执行读取与导出回归，覆盖全部 76 个旧任务，另选 2–3 个做导出前后的字节对比；原件只做清单比对，不作为任何实例的数据根。
- 全套测试：server 全套、check、build。
- M17 前提：旁路决定已落实；论文的全部旧运行目录已列入 audit-final 黑名单。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕

**总章**：§10、§11、§12

**验收**
- 功能保留逐行通过；删除任何条目，须用户同意。
- 旧任务回归与 M1 一致，导出字节快照一致，冻结清单不变。
- 全套失败集合是基线子集；check、build 通过。

**停点**：工程结论与科学结论分开写；请求 M17 实跑授权（墙钟 15–30 h），并请用户确认论文。

### M17 最终验收：无临场修补的盲 agent 全流程（墙钟 15–30 h，约 60–100 个请求，分多日）

**范围**
- 部署：用 M16b 的提交部署新的隔离实例。定义 1.0.0 全程不变；运行期间不改代码，也不改任务文件。
- 新建任务（经界面）：
  - 论文默认用 arXiv:2603.25571。开发中没用过它，又有旧 v4 运行可以对照。它的全部旧运行目录列入黑名单，作者读到其中任何文件即判为污染。
  - 用户目标取默认值。默认不设停止边界；用户可选择只在 RC 之后设一个，那一次"继续"计为用户操作，不算修补。
  - 开启 Auto，跑到 FR。
- 作者：每个请求一个新的 Plan 型作者，回答从 transcript 抽取后发布；协调者按状态机跨会话轮换。
- 完成后，派一个新的 Plan 型审稿者盲评当前稿件。

**总章**：§2、§8.1、§12

**验收**
- 25/25 阶段交付，到达 FR。
- 临场人工修补为 0；运行期间只要改过代码或任务文件，就不计为通过。
- 操作者输入只有三种：创建、开启 Auto、用户选定的 RC 后继续。技术暂停的出口操作逐次登记并写明原因，暂停必须属于八类。
- audit-final 通过，每个请求一个作者〔2026-09-27 注：按 M8 第 3 项的注读，即恰好一个未放弃的作者，放弃的尝试都干净（F2/F8）〕。存在受污染的请求时，本次不作为 §12 门槛证据，由用户决定是否重跑。
- 截断按 M8 的决定处理：经旁路走续写链，或逐请求列为通道差异。〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕
- 格式或表示类为 0；报告每个 PDF 的状态。
- 与 M16a/b 合起来，满足 §12 默认化的三项条件；工程结论与盲评分开，不宣称 journal level。

**停点**：提交最终报告，请用户决定两件事：
- 是否把新流程设为新任务的默认流程，并在主实例开启（需要重启主实例，并核对重启前后的指纹）；
- 跨论文、跨模型的验证是否另立计划。

**风险**
- 中途机器重启：重启后 Auto 为关闭，重新开启计为一次操作者输入，照实登记。
- 作者与审稿者都是 claude-opus-5-5：审查方式记为"同一模型、新上下文"，不称独立同行评审。
- 单篇论文跑通，不代表所有选题都稳定。

## 4 配套文件写作时间表

除注明外，各文件都在 docs/lightweight/ 下。

| 配套文件（位置） | 首次写出 | 后续补充 |
| --- | --- | --- |
| 冻结登记、实施记录（freeze-register.md、implementation-log.md） | M0：草稿写在 output/lightweight-impl/M0/；C2 提交后移入 docs/lightweight/，随下一次授权提交入库 | 冻结登记：M2 起由测试核对<br>实施记录：每个停点一条，含范围、耗时、测试与日志 sha、缺陷、定义版本、两份指纹、v5 源文件 sha |
| 功能保留清单（feature-preservation.md） | M1 v1，含"实现里程碑""测试名"两列 | M6、M10a–M14b 逐项更新；M16b 逐行验收 |
| 文件交接约定（file-handoff.md） | M2 v0：目录、身份（只比较 flowId）、调用记录、delivery.json（含定义版本与指纹）、提交顺序、出口表、在途语义 | M3：标记、文件块、工具轮、修订记录、研究说明、目标、锚点、工具生命周期<br>M7：五类来源<br>M10a：编辑、外部编辑、重做 intent、lw→lw 关联运行、history/ 与 versions/ 的命名<br>M13a：稿件登记、"评审后"清单<br>M14b：旧任务 inherited/ 布局与细则 |
| 新流程定义（shared/lightweight-flow/ 及生成物） | M2：骨架与 0.0.x | M4：0.1.0<br>M7：0.2.0，升版前先做跨版本测试〔2026-09-27 注：M5 已升 0.2.0（旧任务 409 登记），M7 实为 0.3.0，见第 2 节 M7 行的注〕<br>M10a–M13a：分段定稿，逐次递增<br>M9 起：按实跑缺陷中性修订<br>M16a：冻结为 1.0.0 |
| 修订规程（flow-revision-procedure.md） | M4 | 每次升版执行并报告 |
| 检查登记（check-registry.md 与 shared/lightweight-flow/check-registry.json） | M2 v0：含 promptText，首条为"重复推进" | M3：路径越界、参数无法执行、改写项、本地缺陷<br>M5：旧任务 409<br>M7：v1，不含 liveFullText<br>M11a：Python 输出上限<br>M14b：64 KiB 外置<br>每次升版复核；M16a 全面复核 |
| 界面适配表（ui-adaptation.md） | M4 v0 | M6 起，每实现一项写明改法并附截图；只实现已同意的项 |
| 运行配置默认值（runtime-defaults.md；数值存于 definition.json） | M3：续写 2 次；重试 30 s/2 min/5 min；调用时限 30 min；不发 max_tokens；错误分类表；轮次上限 8；Auto 关；投稿潜力"专业期刊" | M4：model-limits.json 为空<br>M7：检索退避<br>M8：盲测时限 90/95/100 min 及嵌套<br>M11a：Python 时限与输出上限；复核上限 8<br>M12a：预算与写作预留 |
| 验收规程（acceptance-procedure.md） | M2 骨架：三张对照表、V1–V6 层级、排除只核文字的测试 | 各里程碑填入测试名<br>M8：盲测规程，含探针与工具清单、canary、状态机与轮换、污染与阅读覆盖审计、如实标识、运行标注<br>M16a：定稿 |
| 实施计划（本文，docs/v4-lightweight-implementation-plan.md） | 2026-09-24 定稿，随 C2 入库 | 调整范围时修订，写明替换了哪些内容 |

每份配套文件首次写出时，做一次合规复核：不新增必填字段、固定小节、固定词表或前进条件（charter:19）。

## 5 实跑安排与授权点

### 5.1 实跑一览

| 运行 | 实例 | 任务与边界 | 规模 | 授权请求于 | 前提 |
| --- | --- | --- | --- | --- | --- |
| M9 | run-01（5177/8791/9806） | 新任务 2512.01836；停在 literature_survey 之后 | 6–12 个请求，3–8 h | M8 停点 | C2 已提交；探针已报；M9 第 0 步通过（盲测规程第 8 节：用 Agent 工具逐字重跑 3 个探针、真实 Plan 作者经 `claim` 与 Agent 工具走完一份新自测运行，连同 run-01 实例与首个调用两项核验，四项记录都已通过；`claim` 在此之前拒绝派发） |
| M10b | 新实例 run-02（同一组端口；run-01 的服务停止），部署修复后的提交，带入 run-01 的任务〔2026-09-28 修订：替换原“同上，部署修复后的版本”，依据 M10a 协调者定案第 6 项〕 | 同一任务；停在 research_target_contract 之后 | 3–5 h | M10a 停点 | 修订规程全项通过 |
| M11b | ~~新实例 run-03（同一组端口；前一实例的服务停止），部署 M11a 之后的提交，以链式带入带入 run-02 的任务〔2026-09-28 修订：替换原“同上”，见表后说明〕~~〔2026-09-30 修订，所有者决定 Q1：run-03（第 1 次尝试）与 run-04（第 2 次尝试）都已停止、只作证据；第 3 次尝试分两段：新实例 run-05，部署第 3 次尝试准备的提交，由 run-02 链式带入（按名接受 req-0011，所有者 2026-09-30 再次确认）；新实例 run-06，部署同一提交，由 run-05 链式带入。同一组端口，前一实例的服务停止〕〔2026-10-01 修订，所有者决定 R1、R3：第 3 次尝试在 run-05 按 D7 停止，run-05 只作证据，上面的 run-06 未部署；第 4 次尝试分两段：新实例 run-06（名字重新分配），部署第 4 次尝试准备的提交，由 run-02 链式带入（按名接受 req-0011，所有者 2026-10-01 再次确认）；新实例 run-07，部署同一提交，由 run-06 链式带入，只在所有者看过 run-06 的段报告并决定之后部署〕 | run-05：第 9–12 段，停在 data_intake_validation 之后；run-06：第 13–16 段，停在 calculation_need_check 之后〔第 4 次尝试：run-06 第 9–12 段，停在 data_intake_validation 之后；两段之间停下报告所有者；run-07 第 13–16 段，停在 calculation_need_check 之后〕〔第 5 次尝试：run-08 由 run-06 链式带入，第 13–16 段，停在 calculation_need_check 之后；不设段间停点〕〔第 6 次尝试：run-09，同第 5 次；2026-10-02 到达边界并通过，M11b 完成〕 | 5–10 h（两段合计） | M11a 停点；第 3 次尝试：所有者 2026-09-30 的决定 Q1–Q4；第 4 次尝试：所有者 2026-10-01 的决定 R1–R4，run-07 另须所有者在段间停点的决定；第 5 次尝试：所有者 2026-10-01 的决定 S1–S3 | 同上；链式带入已在 M11a 实现并测试（M11a 第 7 项）；第 3 次尝试另须作答说明 v3、停止闸门 D7/D8、盲性核验与 v3 的工具提供型自测（盲测规程第 16 节）；第 4 次尝试另须作答说明 v4、只读的工具提供型自测（`selftestReadOnly`）与段间停点（盲测规程第 17 节）；第 5 次尝试只改部署：第 1、14 步另钉第 4 次尝试 run-07 的四棵树，第 2a 步与 run-07 的请求比对、不符即停止，派发之前的提醒（盲测规程第 18 节） |
| M12b | 新实例 ~~run-04~~〔2026-09-30：下一个未用的名字，按现状为 ~~run-07~~〔2026-10-01：~~run-08~~〔2026-10-01 第 5 次尝试准备：~~run-09~~〔2026-10-02 第 6 次尝试准备：run-10〕〕〕〕，部署 M12a 之后的提交，带入 ~~run-03~~〔~~run-06~~〔2026-10-01：M11b 第 2 段的实例，按现状为 ~~run-07~~〔2026-10-01 第 5 次尝试准备：~~run-08~~〔2026-10-02 第 6 次尝试准备：run-09〕〕〕〕的任务（办法同 M11b）〔同日修订：替换原“同上”〕〔2026-10-03 M12b 准备：run-10，部署提交 `<C7>` 待提交（part A 为 `9abe1a3fb21e70e53371bf65b2bb7798280e8510`），由 run-09 链式带入（链 run-01 → run-02 → run-06 → run-09 → run-10，第四级），按盲测规程第 20 节；设计与裁定 E1–E18；D17 的替换之后的下一个停点预写为停止；以停止结束时再试用 run-11（E16）；部署提交为 `48d1509`；2026-10-03 到达边界并通过，M12b 完成〕 | 停在 evidence_synthesis 之后 | 4–8 h | M12a 停点 | 同 M11b〔另须 Claude Code 2.1.286 与审计规则 v14（E1、E18），第 2a、11 步与准备时的自测钉值约束比对（E4），预算不设（E8）〕 |
| M13b | 新实例 ~~run-05~~〔2026-09-30：按现状为 ~~run-08~~〔2026-10-01：~~run-09~~〔2026-10-01 第 5 次尝试准备：~~run-10~~〔2026-10-02 第 6 次尝试准备：run-11〕〕〕〕，部署 M13a 之后的提交，带入 ~~run-04~~〔M12b 实例〕的任务（办法同 M11b）〔同日修订：替换原“同上”〕〔2026-10-03 M12b 准备：M12b 的实例为 run-10；run-10 以停止结束、M12b 再试用 run-11 时，本行顺延为 run-12（M12b 设计 E16）〕 | 跑到 FR | 4–8 h | M13a 停点〔2026-10-04：依S3已作限定工程定案；先完成M13b离线规程／第五级带入／新钉值／容量对策，实际盲跑由Claude Code协调，Codex不冒充其作者审计链；无真实API，旧run-10只读〕 | 旁路决定已落实；同 M11b |
| M15(a) | 新实例，含两个旧根的只读副本 | 9c71fb40@r51，after evidence_synthesis，22–25 | 4–8 h | M14b 停点 | 预览已经用户审阅 |
| M15(b) | 同上 | after calculation_need_check，17–25 | 8–12 h | M15(a) 停点 | 同上 |
| M17 | 新实例，M16b 提交，定义 1.0.0 | 2603.25571 或另选；不设边界 | 60–100 个请求，15–30 h | M16b 停点 | 旁路决定已落实；黑名单就位 |

所有实跑的模型标识都是 blind-relay/claude-opus-5-5-plan，真实供应商调用为 0。对 arXiv/INSPIRE 的真实访问包含在各次授权之内。

**M10b–M13b 的实例（2026-09-28 修订，M10b 准备复核修复第 4 批；协调者依所有者委托决定，所有者可推翻）。** 原表 M10b 写“同上，部署修复后的版本”，M11b–M13b 写“同上”，即沿用 run-01、部署新提交。这做不到：`prepare-run.mjs` 只部署带空 app-data 的新实例，从不覆盖已有目录；早先实例与其盲测运行是上一段的证据，保持不动（M10a 协调者定案第 6 项）。所以每段从该段修复后的提交部署一个新实例，带入上一实例的同一任务：M10b 为 run-02（带入 run-01），M11b 为 run-03（带入 run-02），依此类推。带入过调用的盲测运行不能再作为带入来源（盲测规程第 12 节：它带入的调用由更早一级的请求作答，现行装置只读早先实例所记的那一个盲测运行），因此 M11b 起需要链式带入（清单逐级核对），列为 M11a 第 7 项；在它实现并测试之前，M11b 不开跑。考虑过的另一办法是在 run-02 原地换装新提交、保留 app-data 与盲测运行，不采用：部署从不覆盖，且会改动上一段的证据。

**M11b 的实例（2026-09-30 修订，M11b 第 3 次尝试准备；所有者决定 Q1 有约束力，名字的顺延由协调者依委托决定，所有者可推翻）。** M11b 第 1 次尝试用了 run-03，第 2 次尝试用了 run-04，两次都按预写的规则停止（盲测规程第 15 节）；两者只作证据，永不作带入来源：它们停止时留下的调用仍是任务的 open call，带入以 `CARRY_TASK_BUSY` 拒绝，最新的 audit-final 也不通过。所有者决定第 3 次尝试再从 run-02 链式带入并分两段：run-05 跑第 9–12 段（停止边界 data_intake_validation），run-06 由 run-05 链式带入、跑第 13–16 段（停止边界 calculation_need_check），链为 run-01 → run-02 → run-05 → run-06（第三级带入，part A 以 `blindChainCarryLevel3.test.ts` 离线走通）。理由（第 2 次尝试的只读分析 `wf_740bd293-e50`）：受污染率约为每请求 1/20 时，约 20 个请求的一段整段丢失的概率约 64%，分段使一次失败只丢一段；第 13–16 段含 derivation_execution，作者耗时可能接近 90 min 的调用时限。原表 M12b、M13b 所写的 run-04、run-05 因此已被占用：M12b 改用下一个未用的名字（按现状为 run-07，带入 run-06 的任务），M13b 随之顺延（按现状为 run-08）；实际名字在该段准备时按当时未用的名字定，写入该段的部署规程。

**M11b 的实例（2026-10-01 修订，M11b 第 4 次尝试准备；所有者决定 R1、R3 有约束力，名字的顺延由协调者依委托决定，所有者可推翻）。** 第 3 次尝试的 run-05 按 D7 停止（盲测规程第 16 节末），第 16 节为第 3 次尝试定下的 run-06 从未部署：实例、盲测运行与 packets 根都没有建立。所有者决定第 4 次尝试再从 run-02 链式带入并分两段：run-06（名字重新分配，与第 3 次尝试的计划无关）跑第 9–12 段（停止边界 data_intake_validation），run-07 由 run-06 链式带入、跑第 13–16 段（停止边界 calculation_need_check），链为 run-01 → run-02 → run-06 → run-07（第三级带入，机制同 `blindChainCarryLevel3.test.ts`）。两段之间停下报告所有者，由所有者决定是否部署 run-07；预登记的升级条件成立时第 2 段改用自定义只读作者，部署步骤届时另写（盲测规程第 17 节）。run-03、run-04、run-05 只作证据，永不作带入来源。M12b、M13b 随之顺延为下一个未用的名字（按现状为 run-08、run-09；M12b 带入 M11b 第 2 段实例的任务），实际名字仍在该段准备时按当时未用的名字定。

**M11b 的实例（2026-10-01 修订，M11b 第 5 次尝试准备；所有者决定 S1–S3 有约束力，名字的顺延由协调者依委托决定，所有者可推翻）。** 第 4 次尝试的 run-06 通过（第 9–12 段），run-07 交付第 13 段之后因 req-0003 的作者被误触中断按规则 D8 停止（盲测规程第 17 节末）。所有者决定第 5 次尝试由 run-06 链式带入、只重做第 13–16 段：新实例 run-08（停止边界 calculation_need_check），链为 run-01 → run-02 → run-06 → run-08（第三级带入）；作答说明 v4、作者类型 Plan、审计规则 v13 与停止闸门不变，每次派发作者之前协调者先写一行提醒（S2）；所有者委托协调者此后按最优方案直接推进（S3），不设段间停点（盲测规程第 18 节）。run-07 与 run-03、run-04、run-05 一样只作证据，永不作带入来源。M12b、M13b 随之顺延为 run-09、run-10（M12b 带入 run-08 的任务），实际名字仍在该段准备时按当时未用的名字定。

**M11b 的实例（2026-10-02 修订，M11b 第 6 次尝试准备；所有者决定 S1–S3 与同意 T1 有约束力）。** 第 5 次尝试的 run-08 交付第 13 段、跑完第 14 段的 3 个工具轮之后，按规则 D8 停止。原因是 Claude Code 2.1.284 的子 agent 停滞看门狗中止了一条写得很长的回答，被记为中断；第 4 次尝试 run-07 的中断是同一原因（实施记录“M11b 第 5 次尝试”）。所有者同意协调者在项目级设置文件中把子 agent 停滞时限设为 90 分钟（与引擎调用时限相同），并重启会话（T1）。第 6 次尝试用新实例 run-09，其余同第 5 次（盲测规程第 19 节）。run-08 与 run-03、run-04、run-05、run-07 一样只作证据。M12b、M13b 随之顺延为 run-10、run-11（M12b 带入 run-09 的任务），实际名字仍在该段准备时按当时未用的名字定。

### 5.2 盲测纪律与其他授权点

盲测纪律以 M8 的范围为准，并写入验收规程。M9 以后的每次实跑，都执行 M8 所列的全部审计项，并在报告中写明通道差异。

实跑以外的授权点，见第 2 节"需要的授权"一列和第 7 节。

## 6 不做清单

各里程碑已写明的具体约束不再重复，这里只列总纲。

| 类别 | 不做 |
| --- | --- |
| 代码与冻结 | 不整体搬 v5 的 engine.ts、provider.ts、workspace.ts；不原样引入与总章冲突的断言（"unknown 即暂停""截断后暂停""paused 兼表三种状态"）；不拷入 1.6 所列的迁移项与生成物。不改冻结对象（1.4）；新代码不进 server/src/v4/；不注释旧检查器；旧任务写保护只经 index.ts 实现。不越过 1.5 的导入规则；不把 1,000,000/384,000 当作上限；不改 storage.ts。身份只比较 flowId |
| 隐藏校验器 | 不写解析模型文字、并据此拒收、暂停、改道或降级的代码：标记只用于路由；参考文献匹配、记录摘要和"评审后"清单只用于显示和随请求提供；材料规格只决定怎么提供；不解析修订记录，不做逐段比对 |
| 拒收与暂停 | 不拒收完整回答：文件名规范化；空工具块按交付处理；未知键和越界值不拒；修订记录前缀不符按外部编辑处理；规则冲突走本地缺陷，不计轮。暂停不超出八类：格式、科学充分性、限流、规则冲突、同一检查反复不过，都不暂停。结果未知时不自动重发；估算不作为拒发或暂停的依据 |
| 退役机制 | §11 所列机制，不以任何形式恢复，包括"默认关闭""仅限某阶段""可选策略"：hash 回填与回执绑定、精确字符覆盖；分项额度、固定调用上限、增量账本、FR 独占预留；按字节的准入线、统一容量；固定修正次数与用尽后降级；审查不利即跳过写稿；固定候选数、冻结计划、自动回跳。关联运行的边界不看旧终态或接受标记 |
| 内容 | 不拼接原答，不写占位句；不把本地文字追加进模型正文；不从旧结构化记录生成科学摘要；不把继承阶段标为已交付，不把 accepted 转写为通过；不拼造 V4Session、acceptedArtifactIds、stageProtocolId、hash；不用新列表替换旧列表 |
| 数据与实例 | GET 与轮询不做恢复、编译、检索或写盘；浏览、刷新、导入、导出、重启都不发调用、不开 Auto。不写 app-data/v4 与外部旧根；不推进旧任务，按旧规则推进只在独立的旧版副本中进行；不用旧的 fork 或 linked-continuation。不在主实例上盲测，默认化前不重启主实例；不在 v5 目录运行任何东西，不碰 v5-b5956ec8 |
| 界面与 git | 未经同意，不增删改可见元素，不删保留清单中的条目。未授权不 commit；永不 push；不动 main；不用 reset --hard、checkout、stash pop；可能有并发写入时，不跑 release:prepare、export:prompts、build |
| 报告与环境 | 未重启进程、未核对指纹，不报告新版本已生效；构造结果不当作实跑结果；不凭工程测试宣称 journal level；只核对文字的测试不作证据。不用 PS 5.1 的 > 写日志；Git Bash 中不直接展开 tests/*.test.ts；新文件一律 LF 并登记；node --test 不继承 NODE_TEST_CONTEXT |
| 其他 | 不再投入 Codex 的 D10 代码；M17 通过且用户作出决定之前，不设为默认流程 |

## 7 待用户决定事项

凡需明确同意的事项（提交、实跑、可见元素、共享工具改动），用户未表态时一律不执行；其余事项，用户不反对即按"默认"执行。

| # | 事项 | 时点 | 默认 |
| --- | --- | --- | --- |
| 1 | 提交与打标签；常设提交授权；两个 pnpm 残留 | M0 停点 A | 未获授权不提交，M1 照常进行，M2 开工前再次请求；无常设授权时每个停点单独请求；pnpm 残留不提交，只登记 |
| 2 | 功能保留清单 v1 与分配；读不出的旧任务 | M1 | 按 M1 的表分配；读不出的登记为限制，由 M14a 兜底，不改共用模块 |
| 3 | 提示 v0.1；mock 逐项 | M4 | 未获同意的元素延后，只做后端与不可见的数据层 |
| 4 | mock 中改变旧行为或新增入口的四项 | M4 | ① 旧列表出错时就地提示、不再隐藏新任务（未同意时保持现状，把新任务单独列出）；② 自由文字只就地提示，不映射为目标追加；③ 不提供 model-limits 界面入口，只能改文件；④ 7 个无会话的旧草稿只读列出，不做转换 |
| 5 | 界面接入放在首跑之前还是之后 | M4 | M6 放在 M9 之前；若改到之后，首跑约提前 1 天，只经 HTTP 驱动 |
| 6 | 结束原因旁路（必答；M13b 与 M17 的前提；改动 tools/live-api-relay.mjs，属明确同意事项） | M8 | 无默认：未获明确授权前不改中继，M13b 与 M17 不开跑。授权则加 opt-in 旁路（默认关闭，只在盲测实例开启，改后跑 runtime-policy 测试）；拒绝则逐请求列出截断交付，登记为通道差异〔2026-10-04 注（M13a 前提核对，决定 D31）：已授权，2026-09-27 实现；M13b 照常列出 truncatedDeliveries〕 |
| 7 | 默认化之前的主实例 | 全程 | 保持当前进程，不重启。必须重启时，用 M0 标签导出的冻结版本，或开关关闭的构建，两者行为都等同 M0 |
| 8 | M17 的论文 | M16b | 2603.25571，其旧运行目录全部列入黑名单；也可另选一篇开发中没用过的论文 |
| 9 | 真实供应商短测（如 DeepSeek，1–2 个阶段；覆盖截断、usage、长度拒绝） | M17 之后 | 不加，另立计划（有费用） |
| 10 | v5 目录 AGENTS.md 中"后续开发仅在 v5"一句 | 任意 | 本计划不改 v5 目录，由用户自行处理 |
| 11 | 是否设为新任务的默认流程，并在主实例开启 | M17 停点 | 不默认化；用户明确决定之前，新流程只在隔离实例使用 |

## 8 风险与缓解

下表只列跨里程碑的风险；局部风险见第 3 节各里程碑。

| 风险 | 缓解 | 涉及 |
| --- | --- | --- |
| 并发写入导致未提交的工作丢失或混杂 | 两次清单比对；按内容核对 9 项；两提交加还原验证；v5 源文件前后各做一次 sha | M0 |
| 未提交的改动已使旧任务读不出 | L0 实测；read 失败时，回退到不依赖策略的读取器 | M1、M14a |
| 隐藏校验器、退役机制或隐形门槛回流 | 结构测试（模糊、工具轮、退役扫描、登记双向、promptText、可满足性、导入白名单、原因钉死 8 项）；提示审阅与中性扫描；每次升版必跑如实作答验收 | M2 起 |
| 身份核对误伤进行中的任务 | 只比较 flowId；升版回归测试与跨版本测试 | M2、M7 |
| 多文件写入或在途操作造成不一致 | 常设注入矩阵；intent、staging 加 rename；索引补登；工具生命周期；在途语义写死；终止 Python 进程树 | M2 起 |
| 盲测受污染、作者漏读、协调者中断 | 探针与工具清点；packet 外调用即判污染；阅读覆盖审计；切片；canary；状态机与轮换；M17 黑名单 | M8 起 |
| 通道差异（截断、usage、长度拒绝）与模型记录失真 | 旁路决定必答；在提供方层注入；如实标识；可选真实供应商短测 | M3、M8、M13b、M17 |
| 请求体膨胀（v5 在 81 KB 时挂起） | 三级材料；研究说明只发一次；轮次与收尾；只在被拒后收缩；报告字节曲线 | M4、M9 起 |
| 主实例误重启到新代码 | 开关关闭时等同 M0；启动脚本保留旧后端；报告附两份指纹 | 全程 |
| 分段、跨版本的证据效力有限；继承的不利结论被直接沿用 | 明确标注；M17 作门槛；标"待复核"，由盲评检查；补算关联运行 | M10b–M15、M17 |
| Windows 环境与时间偏差 | LF 与 .gitattributes、UTF-8 日志、glob 加引号、核对端口、脚本带 BOM；报告计划与实测，偏差超过 50% 时调整 | 全程 |
