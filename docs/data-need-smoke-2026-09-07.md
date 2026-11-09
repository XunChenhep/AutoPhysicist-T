# Data-Need Check 烟雾测试与安全交接（2026-09-07）

## 完成范围

本轮在 `E:\示例\autophysicist_v3` 继续现有任务，Codex 通过本地 `codex-live` 中继充当 API。只推进到 **Data-Need Check 完成**，没有执行 Data Contract、数据获取、数据验收、推导或计算。

- 会话：`430226d3-f6a0-4cb1-a41c-58cb42426603`。
- 当前题目：Identifiability of dense-matter continuations from baryon fluctuations。
- 选题 ID：`36d12602-cb9f-41db-99d0-a1f358caed60`。
- 完成运行：`198768b0-aba8-40dc-a4bc-23ab5ab82495`，完成于 `2026-09-07T16:43:43.060Z`。
- `workflow.stage=data_need_check`，生成状态 `completed`，自动研究关闭。
- 数据就绪结论为 `blocked_needs_api_acquisition`，推荐下一步 `Data Contract`。这是“需要后续获取”的真实状态，不是本阶段执行失败，也不是已经获取失败。

## 本轮发现与修复

### 1. 文献候选编号缺少准确的下游身份映射

最初的 Data-Need 请求包含完整 Target、Claim-Evidence、当前 Novelty、Source Ledger 和机械 Manifest 投影，但继承的候选文献编号没有完整的已接受文献目录作解释。模型可能凭记忆猜编号，或误把会话引用数组的位置当成原候选编号。

已新增 `server/src/services/literatureCandidateIdentityContext.ts`，只从已接受 Literature Survey 的 `referenceInventory` 生成书目身份投影：

- 保留全部原始行、顺序、候选编号和原样标识，不重编号、不按本地科学判断筛选。
- 保留明确提供的版本；未指定版本保持未知，不自动解释为最新版。
- 绑定原始文件路径、字节数与 SHA-256；缺失或重复身份明确报告。
- 不传入摘要、历史新颖性判断等非身份字段，不把书目信息当作已获取的正文、公式或数值数据。

修复后真实请求包含完整 **202 行**目录；58/59/60/62 的身份和三个方法文献的 v1 版本均核对通过。原有五个证据块的完整文本与哈希全部保持不变。实际请求审计 **14/14** 通过，证明的是模型收到的消息，不是事后向审计脚本补入本地文件。

### 2. Data-Need 的显式上游建议曾被继续按钮忽略

旧的手动与自动续跑分支可能把 API 推荐的 Research Contract / Idea Generation 当成普通 Data Contract 续跑。新增共享路由判断，供引擎、完成提示、导航和输入框共用：

- 显式的上游建议不再被静默替换为 Data Contract。
- 非空输入不能直接推荐 Derivation Plan，即便输入已经 available，也需保留 Data Contract 和 Data Intake Validation 的交接。
- 对矛盾的旧响应，不改写科学内容，不替 API 选择前进方向。
- 本轮只实现上游建议的**安全停留**：关闭自动执行、保留原判决与既有额度，不调用额外 API，不伪装成科学 gate 或自动回跳已经完成。

**尚待用户确认的策略：** Data-Need 当前不是独立返修 gate。已提出“单独增加 1 轮自动回跳，用完后保留风险继续或由用户明确追加”的建议，但本轮未获得该选择，未新增计数器、未借用 Data Contract 额度。当前实际结果推荐 Data Contract，所以这项待定策略不影响本次正常前向交接；不能据此宣称所有 Data-Need 自动回跳已实现。

主要代码：`shared/data-need-routing.mjs`、`server/src/services/dataNeedCheck.ts`、`server/src/services/orchestrator.ts`、`server/src/services/workflowNavigatorProjection.ts`、`src/App.tsx`。架构说明和提示词导出同步更新。

### 3. 保留历史响应，不迁就旧的错误测试预期

第一轮全量测试为 1763/1764。唯一失败是旧归档测试仍预期“有输入却推荐 Derivation Plan”合法。已修改测试精确断言当前规则应拒绝它，同时保留原 API 对象、原始文件字节、回填幂等性和其他数据阶段检查。没有修改归档科学内容、放宽验证器或跳过测试。

## 实际科研产物

12 项 Research Contract 证据义务完整分为：2 项已有书面/元数据依据、3 项待获取义务、7 项未来推导/计算/审查产物。3 项待获取义务拆为 6 个独立登记输入：

| 输入 | 作用 | 当前状态 |
| --- | --- | --- |
| D1 | 候选 58 的 EOS 校准数值数据，绑定 E-CAL | 待获取、待验收 |
| D2 | 候选 59 的低密度涨落校准数值数据，绑定 E-CAL | 待获取、待验收 |
| D3 | 更高阶累积量的独立留出数据，绑定 E-HOLD；候选 60/62 是替代发现路线 | 待获取，独立性未成立 |
| D4 | `2312.09689v1` 方法正文与公式依据，绑定 E-THEORY | 待获取、逐式核验 |
| D5 | `2603.20482v1` 方法正文与公式依据，绑定 E-THEORY | 待获取、逐式核验 |
| D6 | `2505.04569v1` 重建方法与适用条件，绑定 E-THEORY | 待获取、逐式核验 |

E-NOV 与 E-SOURCE 仅作为已有的元数据/源文书面依据；E-DER、E-FAMILY、E-TRUST、E-RUN、E-REVIEW、E-ROUND、E-PROP 保持为未来产物，不会错误送去“获取计算结果”。全部 8 个源参数与 18 个校准溯源限制保留；历史 V-QCD 比较没有扩张成新中央任务，已关闭的旧 Novelty 事项没有变成新 D-ID。

本轮未获得真实数值表、协方差、方法公式或独立验证结果。期刊级潜力仍是有条件的：需要真实独立的校准/留出材料、非挑选性的模型族区分能力、有物理影响的可信域限制和可复现计算。不能因为结构验证通过就宣称达到 journal level，也不能自动降级为纯诊断性短文。

## 调用与成本边界

初次请求 `1788771179306` 因发现身份交接缺口，通过正式停止入口在**模型响应前**中止。修复并重载后，新请求 `1788771179307` 一次响应通过，无格式返修，无科学返修；报告由本地确定性渲染生成，没有额外 LaTeX 模型响应。

中继已服务计数从 29 到 30，无当前待答请求。应表述为“1 次有效响应，另有 1 次未响应中止”，不能把两次请求尝试隐去。

本轮是本地代理 API 测试，没有调用收费模型。新请求消息合计 **453,365 字符 / 453,606 UTF-8 字节**，比修复前增加 98,136 字节；其中完整身份目录为 96,702 字节。调用次数少不等于上下文小。本轮没有证明弱 API 的容量、账单或真实耗时表现；后续应按真实模型上下文上限进行实测，不能以删掉科学依据换取低成本。

## 验收与 PDF

- 第二轮 `npm run verify` 退出码 0：服务端 **1764/1764**，0 失败、0 跳过；运行时策略 12/12，启动检查 1/1；依赖、lint、前后端类型检查、提示词/文档一致性、前后端构建均通过。
- `git diff --check` 通过；已有其他开发者改动保留，没有重置、清理或提交整个工作区。
- 完成边界的第二次只读审计 **38/38** 通过；目录 49/49 条目与内容对象一致，本轮请求已完成归档，无待处理请求。首次审计的三项边界误报保留在原报告中，修正说明见下文。
- 正式 PDF 共 **10 页**；147/147 个接受的字符串字段完整进入 TeX；检测无越界、缺字候选、空页候选、黑块候选或数学呈现告警。
- `eq:mu` 保留原样，没有变成 `eq:μ`。10 页已全部逐页目视检查；主审另复核第 1、2、5、8 页的参数、长标签、留出数据和方法版本显示，未发现阻断性排版问题。
- PDF 为结构化阶段报告，不是排版完成的投稿论文。长溯源标签仍较密集；不因此删去溯源或额外调用模型重写科研结论。
- JSON SHA-256：`da8b15597091a1e11866862d290311840ef90318aa3da744b4100a522ed82ab8`。
- PDF SHA-256：`14c3a7c79c1829630415c956612d114e536aaaf9ac569583e7083303bebcf886`；只读检查不改正式文件。

## 可恢复边界与证据路径

任务仍停在 Data-Need Check，自动研究关闭，无 Data Contract / Acquisition 产物。既有科学 gate 额度保持原值：Novelty 1/1，其余各 gate 0/1；目标、Research Contract 和当前 Novelty 绑定没有因本次推进而改写。

历史基线共 227 文件；当前会话、产物分类清单、Artifact Store 目录属于本次实际推进会更新的三份精确控制元数据，另外 **224 个旧文件**按原 SHA-256 保护。目录须另验其内容对象一致性；基线只有目录哈希，没有旧目录全文，不能声称所有旧目录字段逐字不变。其他 8 个会话 JSON 保持不变。中继 outbox 中原有 14 份 8 月旧响应与本轮无关，保留不清理，也不把它们当成本轮待答请求。

证据文件均相对于项目根：

- `.runtime/data-need-smoke-20260907/before-session.json`：推进前原会话。
- `.runtime/data-need-smoke-20260907/verify-final-1.log`、`verify-final-2.log`：首次失败及最终通过，不覆盖失败证据。
- `.runtime/data-need-smoke-20260907/request-context-audit.json`：真实请求身份与完整性审计。
- `.runtime/data-need-smoke-20260907/checkpoint-audit.json`：首次只读审计；其中目录更新与历史 outbox 被过宽边界误报，须连同第二版审计阅读，不能隐藏初次结果。
- `.runtime/data-need-smoke-20260907/checkpoint-audit-2.json`：修正审计边界后的 38/38 完成报告，逐项列出目录来源与历史中继残留，不修改原科研文件或历史基线。
- `.runtime/data-need-smoke-20260907/pdf-qa/accepted-1/qa.json`、`accepted-field-audit.json`：10 页渲染与字段保真记录；自动结果不能替代逐页视觉判断。
- `.runtime/data-need-smoke-20260907/pdf-qa/accepted-1/visual-review.md`：10 页实际逐页目视记录；自动 QA 中的 `visualReviewCompleted:false` 没有被冒充成自动视觉验收。
- `research-workspace/autophysicist-output/430226d3-f6a0-4cb1-a41c-58cb42426603/data-need-check/`：程序正式生成的 JSON、TeX、PDF。

用户确认后，正常下一步是 **Data Contract**，先把上述 6 项输入转成精确获取与验收契约。本轮没有执行该步骤。
