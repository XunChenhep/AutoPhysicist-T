# Literature 到 Research Contract 实跑记录（已完成并安全停止）

任务：`430226d3-f6a0-4cb1-a41c-58cb42426603`。沿用已接受的 Source 和 Literature，不新建科研会话。Codex 经本地 `codex-live` relay 充当 API；自动推进关闭，终点为 Target Definition 与 Claim-Evidence Contract 均真正完成，不进入 Data-Need Check。

最终完成时间：2026-09-07 13:40:59.632 UTC。`stage=claim_evidence_contract`，run `471aea31-6f3b-4403-beda-0cbfb7acc170` 为 `completed`，summary 为 `Research Contract completed.`。以下早期验证与阻塞记录保留为历史，最终验收见文末。

## 已确认的工程问题

### 运行环境与准备环境不一致

启动器准备项目根 `.venv`，实际科研会话的工作区为 `research-workspace`。Python 解析原先只查后者的环境，然后选系统 `py`；实际选中的系统解释器只有 pip，导致 Idea 提示错误地限制本项目可用科学计算能力。

修复保留显式覆盖和工作区环境优先级，再查项目已准备的环境，最后才回退系统 Python。源码运行时探测与实际导入均证实选择项目环境，含 NumPy 2.4.6、SciPy 1.18.0、Matplotlib 3.11.1；修后实请求 9286 也列出 47 个发行包。不安装新依赖，不修改用户模型设置。

同时准确区分完整持久日志与 UI 的 4000 字符尾部、可恢复工作流与不可自动恢复的数值进程、默认可延长执行时限与不同执行路径的静默监测、内建检索渠道与显式公共 URL，并移除与未实现图形数字化能力冲突的提示。

### 合法否定句被误判为全文查新依赖

请求 `req-1788771179286` 的 API 回答为合法 JSON，标准 `artifactJson` 内严格 5 个完整候选；逐项 `collectUsableIdeaDraftIssues` 全为空，身份与依赖一致。整板边界规则却对第 4 项的 “no full-text novelty closure is required” 以及第 5 项的方法获取语句和随后否定语句报错，共 4 个字段（含 LaTeX companion）。

这些内容是在明确拒绝全文查新依赖，并非要求读全文后才判创新。程序误发请求 9287，且只要求修 strict JSON，没有提供真正的整板边界诊断。该无效返修已安全取消，科学回跳计数未增加。修复覆盖独立否定句和并列否定（must not A or require B），并保留 until、but、分号后真实正向依赖的拒绝。原始 9286 与 9289 响应不改字节即可通过回归；真实 9290 仅由 API 把并列否定拆句保持语义，未改变科学判断。返修提示现在包含实际字段问题，不再把所有错误说成 JSON 语法错误。

### 公式定位符的呈现失真

旧 Idea Report 的 `eq:mu` 被通用数学识别改成 `eq:μ`。最小通用修复保护 `eq:/fig:/tab:/sec:` 独立标签，再进行数学识别。隔离重渲染验证 57/57 字段、11 页完整；仅 5 处 eq 标签和 5 处 tab 标签的安全包装不同，其他 TeX 字节不变，普通数学正常。原科学 JSON 和正式旧报告未手改；后续 Selection 自然用修复后的 renderer 生成新版。

### 工程检查（第一轮完整通过）

首轮全量验证为 1642/1643，架构测试指出新增耗尽防循环分支绕过共享清理 helper；已改为调用 helper，未放宽断言。再次 export/sync/verify 全通过：server 1653/1653、startup 1/1、runtime policy 12/12、类型/lint/文档/提示检查和前后端构建通过。证据 `verify-final.log`。在查新完成且全部会话无运行操作的 checkpoint 装入新编译版，backend PID 12264；没有重启进行中的 API 请求。

### 查新和选择进展

新严格五候选及初步报告完成。查新 9292：10 查询、20 provider 调用、166 去重组/168 provider records；两组各 83 完整筛查，有审计 ID 回执。0 provider failure，10 页截断，结果尾部和 retention cap 丢弃集未筛查。所有风险按元数据层级保留；3 reserve constituent-eligible，2 companion-only，不强行 standalone advance。

选择 9294 提出最小 1+2 组合：累积量辨识/所需精度图，加上决定该信号是否可信的重建误差边界，其他候选不叠加。一次真实机械返修 9295 是 rankedIdeas 的可行性字段按 schema 要 string 而 API 返回完整对象；API 仅转为无损叙述文本继续，科学结论未变化。兼容完整结构化可行性对象的最小流程修复与回归已完成，原 9294 完整响应不修改即可通过；空值、缺失依赖与畸形对象仍拒绝。

### 全不可立题且耗尽额度的循环（独立回归）

静态审计发现：全部候选仅能作 companion 或被 hard-exclude 时，耗尽分支本地选择排名首项，却没有合法 Selection contract；继续又回 Idea Generation。正常的 `reserve` 或 `standalone_insufficient` 若仍有 `constituent_eligible` 权威，并不属于这一极端情形。

最小防循环修复删除本地强选；无合法目标时保留完整失败五板、裁决、耗尽额度和操作员 checkpoint，不让 continue、retry、Auto resume 再隐式生成新板。已完成 Repair Receipt 仍优先交还原 gate 重审，合法可组合候选仍走 API Selection。新增 10 项独立回归和相关 144 项回归通过。诊断结案或全诊断流程是单独的待定契约选择，目前未宣称已实现。

### 专项目标被成功截页误强制返修

Target 首版 9296/9297 完成后，组合按真实路线进入专项 Novelty，而非跳过查新进入 CEC。9298 的 4 个 API 短查询全部执行；9299 manifest 为 40 去重记录、0 failure、4 success/configured_single_page 截页、54 retention-cap omissions、narrower requery 4/4 executed、contractualCoverageComplete=true。

旧代码却只要 requiredUnresolvedSearchGaps 非空就禁止专项 advance，其中包括必须披露的成功截页 marker。这把总章有界查新变成隐式穷尽要求。API 9299/9300 遵照当时实际提示保留 reserve，未伪造通过；生成真实 repair packet `novelty-context-check-5f4e71f7-20c4-41f0-bbd6-ef7b117cb4ed`，待 Target 修复和 receipt 后才扣科学额度。最小分层修复已完成：成功截页仍必须披露，但不单独阻断；真实失败/未完成契约/缺必要图检索等保留原约束，未知或计数无法证实的 marker 不获放行，高邻近风险不降级。205 项相关验证通过。

Target 9297 修复还区分了 graph.currentStatus=planned（契约承诺后续执行）与 authorityStatus=unresolved/requires_external_data（科学证据未取得）。所有失败条件和 fragile 判断不变，未把待验证项目写成 available。另将误列在 critical-path 未解集合中的 TH1 正确纳入图路径。9299 的 source identity metadata closure 漏 anchor，9300 由 API 添加真实注册 arxiv:2512.01836，未改科学判断。这两类真实 API 填表错误与程序误拦截分开记录。

### 第二轮完整工程通过与继续 QA

Idea Report 完整 LB 对象兼容、Target planned 语义提示及不依赖活会话的固定 renderer fixture 完成；export/sync/verify 第二轮通过：1684/1684 server、1/1 startup、12/12 runtime policy、无 skip。日志 `verify-final-2.log`。之后发现的成功截页硬门槛与三处 Target 数学呈现问题仍在修复，故此成绩不是最终全量成绩。

新的 Idea Report 15 页、Target 23 页逐字段检查，分别 225/225、438/438 字符串叶在 TeX 中；无页面越界。Target 第 9 页存在 `3mu_q`、`partial_x^n P` 和英文 possessive 被数学识别误处理的呈现问题，正在通用 renderer 层最小修复，科学 JSON 保持不动。

## 已发生的运行与调用（不是最终总计）

- 原始候选运行 `9797eaab-f05c-45ea-bf83-cd563cc1b657` 的请求 9285 在响应前安全取消，用于装入运行环境修复；未生成或修改科学产物。
- 第二次运行 `b502f67d-09b1-4c69-aff6-89c4721a08d3` 收到一份五候选响应 9286，遭上述本地误拦截；返修请求 9287 在响应前取消。
- 各次取消均通过正式 generation-run stop 路由，不杀进行中的后台计算、不直接编辑会话 JSON。现有 Source 科学产物保持不动。
- 本轮 9285–9305 共 21 个真实 relay 请求：19 个收到响应，2 个在响应前经正式路由安全取消。未调用收费模型；全程由 Codex 充当 API。该统计不包括此前 Source/Literature 轮次。所有本轮报告使用本地 presentation renderer，无额外模型 LaTeX 请求。

## 最终修复与真实回跳闭环

该阶段冻结版本 export/sync/verify 全部通过：server **1694/1694**、startup **1/1**、runtime policy **12/12**，类型、lint、文档/提示和前后端构建全部通过，无 skip。证据 `verify-final-3.log`。这是后续 PDF 修复前的历史成绩，最终交付以本文 verify5 为准。所有会话空闲、relay 无 pending 后安全加载 stable backend PID 21320；没有在运行中的请求上重启。

真实顺序如下：

1. 初版 Target → 专项 Novelty reserve，创建 packet 但额度仍为 0。
2. 继续正确回到 Target 修复，响应 9301 保留同一科学身份及原始 17 条 creation-time 查新义务；修订验收标准，明确高邻近工作的窄增量、真实覆盖边界、类内包络而非挑选曲线、拟合/留出独立性以及可信域的实质物理作用。
3. 科学响应已返回但 receipt 未提交时，原 Target 权威与额度仍不变。分离凭据 9302 使用真实不可变响应 9297/9301 的完整 UTF-8 字节 SHA-256，明确它不是最终规范化 JSON 或 PDF 的哈希，也没有内联凭据自引用。两项 issue 均被契约验收规则实质处理；不声称未来科学结果已验证。
4. Target 与 receipt 完成后，科学 `novelty_context_check` 才变为 **1/1**；原科学 signature 未变，acceptance epoch 和 artifact signature 正确更新。原始失败 verdict 与 receipt 均保留。
5. 再次继续进入原 Novelty gate 重审，而非重复 Target 或重置额度。9303 的 4 条短查询全部执行，当前 40 组完整元数据/registry 与已完全读过的前次集合逐对象精确相同；重新核对五个最强邻近摘要。manifest 仍为 0 failure、4 成功截页、54 cap omissions、契约 requery 完成。
6. API 9304 对修订的同一目标给出有条件 advance，保留 3 high 邻近风险、4 非穷尽边界、17 dispositions 和 11 current-target closures。旧 reserve 不被改写；额度保持 1/1，repair packet 由原 gate 正常关闭。
7. 继续进入 CEC；响应 9305 一次接受、无机械返修，形成 **3 项条件主张、12 项证据要求**。所有 Target 依赖均对应，S1/S2 保持 supporting，方法参考文献另设独立获取/验证路线，未当作可省略的 companion section。

这次真实实跑证明了“一次修复 → 一次扣额 → 原 gate 复审 → 正常继续到 CEC”。没有在该会话人为制造“1/1 后仍失败”的额外运行，所以不把代码回归误报成所有耗尽分支的真人实测。

## 最终权威与科学边界

只读严格 `contract-binding-audit.ps1 -RequireCompleted` **28/28 通过**，无 warning，证据 `final-cec-binding-audit.json`。六个 JSON/TeX/PDF 文件齐全；CEC 磁盘和会话中的 Target 三联绑定、原五板 Selection 权威、最新 post-Target Novelty projection 与生产入口预检均通过。自动推进关闭，无待处理 gate decision 或 active repair；再点 continue 将开始 Data-Need Check，故本轮不再执行。

- 科学身份：`researchTargetSignature_v1:e5c238407f5fd90d5e8c2c1c6401f096d4235e1b3175d6ae4e997a5b305e9c5f`。
- 新接受版本：`researchTargetAcceptance_v1:9958ef41-98a5-40a7-9019-b8f4ae2483c9`。
- Target artifact signature：`ebf5ca4c0bc874ab1f3c96c9522a5181b3f00745928bb1cd7b211ec1fd62dc6a`。
- 科学查新额度 1/1，其余科学 gate 均 0；CEC attempts 和 targetNoveltyClosureRetries 均 0。

科学评价：目标具备有条件的 specialized journal regular-article 潜力，但属于窄且脆弱的增量。2405.02394 已校准并比较高阶涨落，1009.5211/1110.6038 已比较完整模型与 Taylor/Padé；方法拼接本身不够。真正需完成的是独立信息支持的、非挑选参数族上的可辨识性与所需精度窗口，以及可信域如何改变该物理判断。数据、共同势一致性、有效信号与所有数值结果尚未得到验证；任一关键依赖失败时没有预先保证的 journal-level fallback。

独立只读复核进一步确认：三条实质验收线、全部 8 参数和 18 个 calibration-authority 标签完整，12 证据项为 2 项文档/查新可用、9 项待完成、1 项后续审查。E-THEORY 聚合引用的三篇方法文献在后续必须拆为独立 D-ID 并逐式绑定；外部 V-QCD 比较的 6 项历史缺失仅作保留边界，不得扩张为必须补做的中子星课题。两者是下一阶段消费者须兑现的约束，本轮未进入该阶段。

### 完成 checkpoint 后发现的最后一处 PDF 流程问题

CEC 初版 22 页，410/410 字符串叶在 TeX 中，但第 3 页以 `[provider-truncation:...]` 开头的数组文本被 `\\item` 误解为可选列表标签，导致左边距裁剪（测得 x0=-168.707 pt）。这说明“全部字段进入 TeX”不等于视觉保真。通用 renderer 仅对实际以方括号开头的列表正文增加空组屏障，其他项不改；相关 36/36 回归通过，随后完整 verify4 为 1697/1697。

隔离重渲染 Idea/Target/NCC/CEC 共 73 页，逐页与关键页检查完成；各自 225/225、443/443、248/248、410/410 字符串叶完整，无越界、缺字或 overfull box。严格旧稿匹配只允许 NCC/CEC 更新，每份 TeX 唯一变更是方括号屏障；主代理亲看修后 CEC P3 与 NCC P11 标签完整可见。Target 无呈现变更，故不替换；Idea 不满足旧版 renderer 精确匹配条件，故不冒险覆盖。CEC P20 中继承的非标准 `g_{mu nu}` 仍有不优美的混合显示，已记录为非阻断呈现限制，未修改科学文本。

维护脚本分 scratch prepare 与明确 digest/list 授权的 promote，锁定本会话精确文件路径，校验 accepted JSON、旧稿、session 和历史 binding，保存旧 TeX/PDF，并在任一替换校验失败时恢复。准备回执 SHA-256 为 `ebffa3f2c5c8fdc2c198b9ec89b2055234dc8eee197216834a4fe5dd52a0658d`。不改历史 dual-artifact-binding；新展示另写维护收据，不制造新科学接受版本。

### 通用 JSON 文本的 TeX 控制词保护

额外只读审计发现原短片段分支可将未知控制词直接作为数学 TeX，编译探测本身不是安全隔离。已统一短片段、显式 inline span、source-field promotion 的既有数学宏白名单检查；未知、文件访问、执行型、动态/编码控制词按安全字面显示，科学 JSON 不变。仅复用现有 Source/Literature 白名单的只读导出，未改变它们的专用科学渲染。

纯字符串/数学/定位符回归 38/38、相关渲染回归 41/41，TypeScript 与 ESLint 通过；四份实际 accepted envelope 的新渲染输出与方括号修复后的 scratch 基线逐字节一致。没有执行危险载荷，没有读取私人文件；这不是对完整 API-authored TeX 的沙箱化验收，编译器隔离策略未改。

### 最终交付版本与展示维护

最后源码冻结版 **verify5 全链通过**：server **1702/1702**、startup **1/1**、runtime policy **12/12**；类型、lint、依赖、prompts/docs 及前后端 build 均通过，无失败或跳过。完整日志 `verify-final-5.log`。编译版 orchestrator SHA-256 为 `2a6a579de63e8823e73980d689028b6166a8799b470f56c6fdf5e765d28e7064`。

主代理在完成点空闲且 relay 无 pending 后，仅提升已完整视觉核验的 NCC/CEC 两份 TeX/PDF，旧稿完整保留在 `final-pdf-qa/presentation-refresh/{ncc,cec}/old.{tex,pdf}`，可以恢复。维护收据 `promotion-receipt.json` SHA-256 为 `937bd6815edbfb24c10d083eb825ac87a9a25d613634a4e3116cbaba35cfb130`。无科学 JSON、session、历史 accepted/binding 修改，无新 API 请求、无新科学接受版本、无新额度消耗。

- 最终 Target PDF：24 页，SHA-256 `a4b42d99e798728236088a72103b397c01f1ed5dc749d536e6a7bd5b6dd7f791`（本次维护无需替换）。
- 最终 CEC PDF：22 页，SHA-256 `e6932f9eddc955ce03256b958130153fd7d064eb3fb3d37c8aeb84406f9b15ed`。
- 最终当前 NCC PDF：12 页，SHA-256 `5187b2a6c267023763e59ab3fa4036ba50f66ffaa0dcf24bf7be7da522b42e92`。

安全装入最后编译版，backend PID 21320 → 20200；后端、前端和 relay 均 ready，relay `pending=[]`、served 仍为 29（其中本轮响应 19，其余为此前轮次）。Source Digest、Ledger、Literature JSON/PDF 四个初始哈希均保持；主代理也已逐项比对其他 8 个科研会话 JSON 与本轮初始记录，全部一致。最终不再推进 Data-Need Check。

展示替换与服务加载后重新执行最终只读验收：`final-delivery-binding-audit.json` **28/28**、`final-delivery-preservation-and-echo-audit.json` **11/11** 均通过。`final-delivery-maintenance-audit.json` 确认 23 个受保护文件仅有获准的 NCC/CEC 四个展示文件变化，全部匹配已审阅版本；其余 19 个文件逐字节不变，旧稿可恢复。所有会话均无运行中的生成任务，relay 无待处理请求，Research Contract 完成 checkpoint 保持不变。

## 剩余 P1 与未宣称验收的边界

1. **弱 API / 低调用成本尚未证明**：实际 Idea Generation 请求约 100 万字符，存在可无损去重的重叠上下文。该压缩尚未实现，见 `input-size-audit.md`。本次 CEC 一次通过和本地 PDF 生成不能证明弱模型可稳定完成所有阶段。
2. **Repair Receipt 哈希域仍需工程统一**：本轮用了实际响应文件字节的分离凭据；跨阶段内联凭据的自引用和引擎自动验证 pre/post payload 的缺口保留为 P1，见 `repair-receipt-hash-audit.md`。未把代码仅校验格式/差异说成完整内容溯源验证。
3. **全部候选不可作为中央项目且额度耗尽**：已防止本地强选/隐式再生循环并保留明确 checkpoint；诊断结案还是完整诊断流程仍是未实施的产品契约，不等于正常可组合候选路径。
4. **历史 PDF 纯展示刷新入口**：本轮新增了严格、单会话、带备份/哈希回执的维护脚本，用于当前可精确核对的 NCC/CEC 显示修复；它不是通用 HTTP/UI 产品入口。已有 Idea Report 中同类紧连公式仍是旧呈现，因无法满足该脚本的旧 renderer 精确匹配规则而未覆盖。以后需完整版本化的安全刷新接口。

工作流验证 skill 用于保持原 gate/额度/精确权威边界与完整回归；PDF skill 用于逐页渲染和字段保真检查，未借排版修复重写科学 JSON。工作区此前已有大量用户/Claude 改动，均保留；本记录不是将整个 dirty diff 归为本轮修改。

## 证据

初始会话备份及路线审计：`.runtime/research-contract-smoke-20260907/`。真实请求/响应、取消记录在 `app-data/live-api/codex/done/`。正式科学产物在 `research-workspace/autophysicist-output/430226d3-f6a0-4cb1-a41c-58cb42426603/`。
