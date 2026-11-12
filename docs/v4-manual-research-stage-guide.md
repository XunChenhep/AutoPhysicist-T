# v4 人工 API 全流程验证操作说明

本说明对应 `manual-research-v1` 的人工转交完整请求、人工提交科学 JSON 入口；原工作区还可在用户明确启动后使用真实供应商和 Auto 调度。接口接通不等于整轮正式验证已完成或论文达到期刊水准。运行时采用状态以总章、当前状态接口和本轮验收记录为准。

科学由实际作者和审阅者负责；程序检查结构、来源身份、完整性、额度、执行回执和引用依赖。结构通过不等于公式正确、数据独立、创新性成立或期刊录用。

2026-09-09 运行策略更新：新建完整研究会话以独立 `forwardRuntimePolicy` 固定 4.0.3 的版本与哈希，采用下述分级配额和必经 Final Report 规则。无该绑定的历史会话、已导出的请求及封存记录保持原规则和原哈希，不因读取、刷新或本说明更新而迁移、复活或补跑。

原工作区普通任务启动/继续或显式开启 Auto 即可执行已接受程序，不再逐次征求执行授权。每次实际 API 调用和程序执行默认 30 分钟，只能通过用户主动 +30m/+1h 加时；这不是整个任务的 30 分钟总时限，也不是 API 调用次数或本地函数求值次数配额。旧人工包有效期和阶段/任务总预算不重置。下面的旧 `approved` 执行包仅用于解释兼容入口和历史记录，不是新任务必经步骤。原网页不显示额外 Program Execution / Separate Execution Approval 面板，也不新增替代设置面板。

运行器通过 `AUTOPHYSICIST_EXECUTION_POLICY_PATH=.engine/runtime-policy.json` 提供只读实时预算，新程序定期读取 `deadlineAt`（epoch 毫秒），而不是硬编码不能加时的 600/900/1800 秒退出。已接受但未执行的旧程序可在用户明确更改运行预算后追加一次预算-only 修订：保留旧文件哈希、新文件全文、原因以及实际执行回执的双重身份绑定，不改写原包或科学方法。查看、刷新、重启和写入预算修订不启动程序；需要用户明确继续任务。

同一程序运行的子进程、分块和嵌套计算共享有效截止；不得另设“400 万次计算”等全局工作量硬停，也不能各自重新获得 30 分钟。科学方法声明的范围、收敛/精度判据、必要局部失败检测和路径、权限、输出等安全限制仍然有效。用户加时只延长同一有效操作，不增加 API 请求或程序重跑次数。

## 1. 开始前

1. 只在明确批准的新 v4 会话中验证，不继续旧 v3 科研任务，不手写正式 session 或 accepted artifact。
2. 查看 `GET /api/v4/status` 中 `manualResearch` 的启用状态、来源/响应限额及执行配置。使用本轮部署的实际数值，不把旧测试成绩视为当前运行状态。
3. 创建时提交用户明确提供的原始来源字节；单个或多个文本、TeX、PDF 均须符合上传契约。`fileName` 是虚拟相对名称，不是任意服务器路径。创建入口只收主要 Source；文献、数据通过后续显式证据入口加入。
   来源包可附带 `role:"supporting"` 的说明/元数据文件；这类文件只保留原字节、身份和目录，不自动成为已读正文、文献或科学数据。已有 source/literature/data 包格式保持兼容，公开创建入口仍不直接接纳 literature/data。已确认的 arXiv TeX 包按表示类型将 TeX/参考文献/样式文件保留为 source，其余可解码附件登记为 supporting；主要文件不能指向 supporting。若 TeX 的明确 input/include/subfile/import 依赖指向这类未读附件，机械准备会在作者调用前拒绝，不能借分类漏掉真实公式。宏和动态路径不展开、不保证依赖完整；真正混合 TeX/PDF 的 primary 包仍受原有保护。纯文本主要来源仍可显式上传。
   本地 Source receipt 的 `externalFetchPerformed:false` 仅表示该准备步骤没有联网；更早的来源下载是否实际发生，以 `acquisitionReceipt.http` 的完整观察记录及 `liveRetrievalPerformed` 为准，不能解释成整个任务从未获取过来源。
4. 明确 `manualProvider.modelId`；容量由项目固定为 `contextTokens=1000000`、`maxOutputTokens=384000`、`safetyTokens=32000`，不再要求开局手填。1M 是总窗口，完整输出预留后的输入预算为 584000 tokens；这不是实测供应商能力。旧小容量会话需要在安全暂停点明确采用固定容量策略并追加回执，不能改写历史请求、增加调用额度或刷新期限；容量采用不等于绑定新的前向运行策略。完整输入仍装不下时，不截成前几页或冒称完整读取：新 4.0.3 会话记录容量和未读事实，降低交付目标，继续仍适用的环节并进入 Final Report；报告 API 也不可用时在该阶段本地事实性保底。历史无新绑定会话保留原暂停/关闭规则。
5. 准备新鲜审阅上下文。相同模型可以重新开上下文，但必须标 `fresh_context_same_model`，不能宣称独立人员或另一模型审过。

### 新绑定 4.0.3 的调用配额

每阶段首次作者生成或初次审查最多 1 次；普通科学修正最多 1 轮。仅 Research Contract、Derivation Plan、Derivation Execution、Programming Plan、Program Data Preparation、Evidence Synthesis、Manuscript Draft 七个复杂作者阶段最多 2 轮科学修正，**2 替代 1，不是 1+2，也不是必跑轮次**。只修当前尚未接受的内容，不改已冻结上游；有效的不利审查结论不是重审理由，不能反复审到通过。

每阶段另有 API 格式修复最多 1 次、安全网络/服务重试最多 2 次、材料访问最多 2 次、API 续传最多 1 次。格式问题先做本地无损处理，不补科学字段；真正 API 请求仍计数。各分项共同受每阶段 8 次、每任务 100 次限制，不能相加成独立预算池；失败或结果未知的已预约请求不退额，分块、换模型、恢复和新 requestId 不续额。未知发送先核对原回执，不盲目重发。

任务 100 次内独占预留 1 次给 Final Report 首次报告生成，非 Final Report 请求累计最多 99 次；Final Report 内其他用途也不能抢占该预留位。首次报告请求失败/未知仍消耗原额度，其他剩余额度可在本阶段 8 次及各分项内使用，但绝不追加第 101 次。额度不足就记录问题、降级前进，必须在 Final Report 保存真实正文；API 不可用时本地事实性保底，不伪造科学通过或期刊接受。上述配额按总章先用于三轮另经用户授权的试行，再按记录讨论，不自动调额或启动研究；历史无绑定会话仍使用自身固定账本。

### 请求与响应操作

以下 `:id`、`:artifactId`、`:stageId` 均替换为当前接口返回的精确值；动态路径段须 URL 编码。

| 操作 | 接口与关键约束 |
| --- | --- |
| 建立新会话 | `POST /api/v4/manual-research/sessions`；正文 `{mode:"simulation", sourcePackage:{files:[...]}, manualProvider:{...}}`。这里的 simulation 表示验证模式，并不把用户上传论文换成合成答案。 |
| 被动查看状态 | `GET /api/v4/sessions/:id`；不推进、不增加作者调用。 |
| 查看当前身份目录 | `GET /api/v4/sessions/:id/context`；只给目录不代表作者已读正文。 |
| 准备下一请求 | `POST /api/v4/sessions/:id/commands`，例如 `{requestId:"唯一操作ID",action:"continue"}`。先检查上一步已完成且无待审请求。 |
| 导出真实请求 | `GET /api/v4/sessions/:id/manual-request`；只能下载已保存的 waiting_manual 请求，不创建新调用。 |
| 提交作者响应 | `POST /api/v4/sessions/:id/manual-response`；传 `requestId/attemptId/inputFingerprint/promptSha256/response`，其中 response 是完整 JSON 文本字符串。身份值从该次导出取得，不能从旧请求复制。 |
| 添加文献/数据 | `POST /api/v4/sessions/:id/evidence`；传唯一 requestId、当前 inputFingerprint 和严格 evidence 上传对象。优先在准备作者请求之前加入。 |
| 下载确切 accepted artifact | `GET /api/v4/sessions/:id/artifacts/:artifactId`。下载不等于这些字节已进入当前模型请求。 |
| 下载 Source 原始文件 | `GET /api/v4/sessions/:id/source-files/:index`，索引以来源包目录为准。 |
| 暂停或停止 | commands 的 `pause` 保留检查点，禁止后台继续或迟到响应触发封存；显式 `stop` 在新绑定会话中只做必要取消记录和本地事实性 Final Report，不增加科研/API/程序执行。恢复前核对 activeAttemptId、状态和原请求绑定；终态不能靠恢复复活。原网页可恢复的 Stop 与这里显式结案的 commands `stop` 须区分。 |
| 终态运行记录 | `GET /api/v4/sessions/:id/report`；新绑定会话只有实际 Final Report 正文保存后才进入终态，此处返回其已保存文本，不自动赋予科学接受。历史无绑定会话仍可能只有原提前结案/技术停止控制记录。 |
| 最终交付及事实报告 | `GET /api/v4/sessions/:id/final-delivery` 或 `GET /api/v4/sessions/:id/final-delivery.txt`；区分科学报告、API 降级报告和本地事实报告。确切报告 JSON 仍从 artifact 下载入口取得；被动读取不补写报告。 |
| 已接受科学 Final Report | `GET /api/v4/sessions/:id/scientific-report`；只导出正常科学 Final Report。新绑定的本地事实报告或 API 降级报告在此返回 409，应使用最终交付或 artifact 下载，不能借接口名伪造科学接受。 |

如果已导出请求才发现缺证据，不能把本地新读的文件当作该请求已读。证据入口可在操作者明确给出当前 `replaceWaitingAttemptId` 时废止该待答请求并重新准备；旧请求的预约、外部用量未知状态和共享访问额度保留。旧回答随后不能提交。普通刷新、改 requestId、下载或重启都不更新科学/格式额度。

人工转交不让应用自动调用付费 API。`usage` 若填，只能标操作者报告的输入/输出 token 数；输入 UTF-8 字节上界不等于真实 token 数或收费，不能由本地等待时间推导供应商耗时。

## 2. 每次作者响应前的反查

依次检查导出中的 `REQUEST_BINDING`、`READ_MANIFEST`、`OMITTED_IDENTITIES_NOT_READ`、完整材料块和 `RESPONSE_STRUCTURE`。

- 只把实际进入请求的完整正文或明确的等价文本表示计入已读。目录、摘要、原始二进制、PDF 提取文本和 PDF 像素不是同一种访问层级。
- 从当前 schema 填写字段、枚举、ID 数组和明确的空数组。不要把 schema 描述文字当科学答案，不要省略未知项，不要让本地补上缺失的科学解释。
- 将每个决定性 `evidenceArtifactId/evidenceIds` 反查到当前 READ_MANIFEST，再反查到 accepted artifact 的确切 SHA。外部正文 locator 使用记录内现有 JSON pointer（如 `/text`）；“第 3 节”“式 (8)”可写在解释里，但不能冒充不存在的 JSON 路径。
- Source Formula Ledger 的全部显示式、行内式、量、约束及已登记表格行分别保留 ID。后续 Source dependency closure 逐条分类，不把“全部登记”写成“全部科学通过”。
- 程序按本阶段声明的决定性引用形成完整上下文。历史阅读列表或机械来源 ID 不自动要求每一站复制全部历史；但明确科学证据引用的依赖不能只剩元数据。
- 最后核对 `disposition` 与科学状态：失败、阻断或证据不足不能伪装成正常科学通过或论文候选；新策略的降级前进只表示继续适用工作和报告交付，不是失败阶段通过。无需计算也不能拿缺数据充数。

正常科学接受点是完整的当前阶段 JSON；Research Contract 的三个部分原子接受。已接受的上游科学内容不可修改。如果当前结论已无法维持，应在额度内修正当前尚未接受的响应，或如实记录失效/撤回及交付降级，继续仍适用的工作并到 Final Report，而不是中途直接结案、回跳修改目标或调低科学成功阈值。

## 3. 25 个阶段的作者边界

每站完整字段来自该次请求模板，不以本表替代真实 schema。新绑定会话必须实际到达 Final Report，但不强迫所有科学阶段都执行或通过。遇到问题先记录并降低交付目标，继续仍适用的环节；缺少前置条件的环节标为未执行及其原因，不虚构产物。Calculation-Need 的真正无需计算才可使用原有无计算前向跳过；缺证据、选题前失败或计算阻断不能冒充无需计算。尚未形成目标/合同也须在 Final Report 如实记录，不能为报告补造它们。

| 阶段 | 必须回答的核心问题与验收边界 |
| --- | --- |
| Reference Intake | 本地机械登记原始文件/提取边界，无作者调用、无科学理解或检索结论。 |
| Source Resolution / Source Digest | 完整来源表达了什么，哪些条件、校准、推断和上下文仍未知？不能把 PDF 提取文本标成原始 TeX 或视觉核验。 |
| Source Formula Ledger | 对每个真实公式/符号/约束保真登记，解释可执行性与缺失项；保留原式，不本地改写科学内容。校准不明确不强迫虚构拟合组。 |
| Literature Survey | 实际提供的文献和检索收据支持什么？无实时检索必须明确；无候选不等于经过检索确认的零命中。 |
| Idea Generation | 严格五个候选，每项有问题、创新命题、前提、方法、证据需求、成功条件和失败后果。 |
| Novelty Context Check | 逐一覆盖这五项的最邻近工作、重叠、剩余差异和风险。摘要不能升级成已读全文。 |
| Idea Selection / Confirmation | 只选择同一冻结板的一项，或组合两至三项；明确各组成部分的必要贡献，不挑第四项，不重新纳入被硬排除项。 |
| Research Contract | `target + targetNovelty + claimEvidenceContract` 同时完整。针对组合后的确切目标重新判断差异，不能借用单项候选的结论。冻结问题、模型、范围、假设与阈值，登记声明、证据义务及创新/最低贡献依赖。 |
| Data-Need Check | 每个义务映射为已供来源、独立数据、未来推导、未来计算或未解决项；缺数据不等于不需要数据。 |
| Data Contract | 每个 D-ID 有独立来源身份、访问级别、数量/单位/误差/范围及验收条件；拟合与留出明确独立性要求，理论全文不冒充数值载荷。 |
| Data Auto Acquisition | 这里只依据实际上传或执行回执记录 supplied/unavailable/not_attempted；阶段名不表示应用已经自动联网下载。 |
| Data Intake Validation | 对实际 D-ID 逐项验证值、误差、归一化、范围和独立性。缺中央留出数据不能写成可选 partial；相同数据和相同 selector 不能同时充当独立 fit/holdout。 |
| Derivation Plan | 先核查可能推翻中央前提的条件，再安排稳定步骤 ID、源条目依赖和可检验的成功/失败条件。计划不等于执行。 |
| Derivation Execution | 提供完整逐步代数、约定、原文采用/独立推导/条件结论区别，覆盖全部计划及 ledger 项；未执行数值检查保持未执行。 |
| Derivation Review | 独立审正确性和对原目标的意义。正确证明原前提不成立，不能作为原目标 passed；保留证明并如实判断 invalid_premise。 |
| Calculation-Need Check | 真正需要计算、充分非数值结论、或被阻断三者分开。确切无需计算、所有计算前提已解决且完整独立推导评审通过，才能跳过四个编程阶段。仅对当前单向与 flow-hardening 双重绑定且新准备了明确能力的请求，允许将冻结合同中明确的非计算性查新比较保留为未解决义务，交给既有 Evidence Synthesis；逐项说明路线与证据，不标为贡献已支持，不豁免数值对照、缺失数据或未完成推导。旧请求仍适用原严格规则。 |
| Programming Plan | 每个计算有公式、输入、输出、独立控制、误差/收敛要求和资源边界；不调低原成功标准。 |
| Program Data Preparation | 完整代码包、明确 argv、原始输入字节绑定、输出及 smoke 检查。requirements 仅声明，不自动安装；相对路径不可越界。 |
| Program Execution | 原工作区启动/继续或显式 Auto 在确切已接受代码/输入和有效环境范围内执行，不要求第二次单独批准。作者只解读引擎真实回执；缺包或前置条件失败时先机械标记未执行并降级前进，不先尝试缺失包或预留无依据的科学请求。缺环境、未知运行或缺回执必须记录事实并按实际恢复/降级边界处理，不能造运行成功、盲目重跑或科学通过。 |
| Computation Review | 读真实输出和过程回执，核收敛、误差、独立控制和声明所需文件；exit 0 不是科学通过。二进制文件名/哈希不是已看图或已验证数值。 |
| Evidence Synthesis | 所有声明、依赖和义务逐项总结；分清原文报告、推导和真实计算。可选撤回的后果必须传播到创新/最低贡献，不能只删坏曲线。 |
| Manuscript Draft | 写完整稿件和真实参考/图表引用，仅保留已被证据支持的声明，明确所有适用范围和限制。 |
| Manuscript Review | 新上下文检查实际稿件与决定性证据，明确 blocking/major/minor；不能靠省略 findings 数组假装无问题。 |
| Journal Fit Review | 分别判断正确性、创新、证据、复现性和文献定位；不能平均分掩盖阻断，也不能高于稿件评审给出的上限。 |
| Final Report | 新绑定会话必经，并保存实际报告正文后才封存：说明原任务、实际目标或未形成目标、已做/未做工作、证据、失败与未知、资源使用和下一步。科学不足可由 API 写降级报告；API 不可用或额度耗尽时在此生成本地事实性报告，两者均不得伪装科学接受。候选仍待人工评审，不是投稿许可、已录用或 publicationReady；不能用中间终态摘要替代本阶段。 |

## 4. 科学收敛，而不是隐藏回跳

RC 中未来实验、推导、计算通常仍是 `unresolved`；这不等于失败，也不能提前写 supported。后续适当验收阶段可以追加 `scopeChanges` 的 dependency supported 事件，用真实已读证据兑现初始未决义务。原 RC 不变。

已经 invalid 的依赖不能复活；已经 withdrawn 的声明不能恢复。支持一旦被显式撤销，也不能在原会话中静默改回 supported。一个失效依赖影响哪些声明、创新性或最低贡献，必须显式传播：相关声明同步 blocked/withdrawn。仅能去掉不影响中央目标和最低贡献的可选模块；换物理模型、换中央问题、改人群/参数域来掩盖失败或降低成功阈值，属于新课题，不是“降级”。

三个科学结局与技术停止必须区分；对新绑定会话，中间阶段记录这些诊断不等于立即终态，仍须继续适用环节并在 Final Report 完成交付：

- **manuscript_candidate**：保留的中央声明及最低贡献递归依赖全部有实际证据支持，必要审阅完成、无阻断。仍需人类期刊评审。
- **evidence_insufficient**：数据、误差、独立性、全文、复现或创新证据不足；不能推出物理前提为假。
- **invalid_premise**：已有实际推导/证据支持中央前提不成立，范围与条件说清楚；不能把程序报错或缺数值当负定理。
- **technical_stop**：格式、容量、超时、外部中断或额度等工程边界，不能包装成科学结论。

每站可在自身剩余额度内使用 `retry_current` 处理尚未接受的当前响应；不得借字段暗示上游回跳。科学不足的中间诊断响应可按该次 envelope 使用 `artifacts:[]`，在 decision 中写确切理由、已有证据和未决项；不拼造看似完整而实际无效的正常科学产物。新绑定会话据此追加降级记录，不把它当作 Final Report；Final Report 自身仍须有真实正文。API 降级报告使用实际导出的 `finish_limited_report` 契约，其 `scientificAcceptance:false` 与 `publicationReady:false` 不能升格为科学或期刊通过。

## 5. 任务执行意图与真实证据

正常使用原工作区的启动/继续或显式 Auto：调度器到达 idle 的 Program Execution checkpoint 时，先核对前置条件、现有运行记录和确切程序范围，再执行或补登记原回执。任务执行意图不是对任意代码、任意新范围或未知结果重跑的授权，也不要求另开逐次批准面板。手工只发送 controller `continue` 命令不等于原工作区执行调度。

1. 核对 Workspace 中已有解释器和输出位置。`GET /api/v4/sessions/:id/execution` 查看运行历史；必要时 `POST .../execution/prepare`，正文 `{}`，检查确切代码、输入、解释器、argv、输出、限制及 `scopeSha256`。查看和 prepare 都不运行代码，不自动安装依赖。
2. 用户明确启动/继续任务或开启 Auto 后，原工作区按当前 accepted package 和输入生成精确 scope 绑定及持久运行身份；正常执行不需要再提交 `approved:true`。已有封存回执优先补登记，已有未确认运行先恢复核对，不能借新请求 ID 再跑一次。
3. 执行回执由内部桥校验日志、原始输出字节及 hash 后加入 `external_evidence`，标 `engine_observed`。普通文件上传始终是 `operator_supplied`，即使用户传入一段“执行成功” JSON 也不是引擎回执。
4. 再准备 Program Execution 作者请求，作者引用实际 receiptArtifactId，不自己写 engine-observed 字段。review 需要完整字节等价文本/结构化数值；原始二进制不被伪装成已读。

底层 `POST .../execution/run` 仍兼容历史的 `approved/scopeSha256/riskAcknowledgement` 完整包，也支持当前任务执行意图契约；两种包不能混拼。旧包的批准记录保持真实身份，但不是新工作区任务的额外必经授权。需要直接使用低层接口时以当前接口的完整字段契约为准，不把旧示例照抄成新任务步骤。

若刷新、响应中断或服务重启后“本地运行已经结束，但回执尚未进入科研证据库”，先只读运行记录找出原始 `runId`，再使用 `POST .../execution/admit`，正文只有 `{runId:"原始精确ID"}`。该动作不需要旧的原始 requestId 或新的执行批准，不启动进程、不创建运行尝试，也不接受操作者提交的 receipt 内容。

首次补登记必须找到已有封存的真实回执；内部桥重新核对回执 hash、嵌入字节和日志/输出物理文件 SHA，并要求当前科研输入指纹与原运行指纹完全相等。reserved/running、无真实回执的 control-only cancelled/unknown、漂移的输入或正在等待作者响应的状态不能靠补登记绕过。已经登记的同一不可变证据可重复调用作幂等核对，即使流程已向后推进也不覆盖原件。已有补登记动作使用这一入口；不要通过新 requestId 重跑来代替恢复。

`recover` 是显式核对/恢复运行记录，不是重跑；`cancel` 必须同时给唯一操作 requestId 和精确 runId，不猜测要杀掉的进程。执行中应保留只读记录与取消通道。对同一当前范围，正常重复“运行”操作应复用原 requestId 核对结果；只有明确的新运行选择和剩余额度才允许新尝试。无论网络错误还是不确定响应，界面都不自动重试。

本机执行是 **host_execution_not_sandboxed**：没有强隔离、没有默认联网许可，也没有自动依赖安装。代码/输入/范围变化不能复用旧 scope 或回执；必须先满足单向冻结和当前执行契约，再由明确任务继续意图绑定合法范围，不得借此改写已接受科学产物。不要把“使用 argv、不经过 shell”和“完整安全沙箱”混淆。

当前执行文件输入绑定使用原始外部证据 `/contentBase64`。若 Data Intake 已验证同一文件的完整 `/text`，且原始字节、UTF-8 文本、长度和 SHA 严格相等，可做纯机械等价绑定。不能把任意 JSON 子树、表格片段或未声明转换默默导出为新文件。拟合/留出如需独立文件，应明确上传已分割的来源并记录其拆分依据。

当前实现对 binary-only 输出的科学/视觉验证持保守态度：不能只交 PNG/NPY 文件名和 hash 就标 validated。准备脚本应同时提供声明所需的完整机器可读数值/文本；若任务核心必须另行视觉/二进制审阅，应先明确补充可验证的证据与能力，不冒称已经完成。

## 6. 安全 checkpoint 与交付

下一轮的开始条件由主代理最后验收确认，本说明本身不触发任何科研运行。每站接受后先核：实际请求数、science/format/access 分项额度、accepted artifact ID/SHA、当前 stage、是否有待答请求、以及该次结论是否允许前向。

遇到来源缺失或 scientific nonpass，先解释并保存证据边界；新绑定会话降低交付目标，继续仍适用环节并完成 Final Report，不改正式 JSON 来让流程通关。遇到展示问题，仅修展示路径并保留科学原件及原调用历史；事实性 Final Report 不要求先补造科学 JSON。已有展示服务的 GET/POST 接口在 `/api/v4/sessions/:id/presentations/:stageId`，并可下载该展示尝试的 json/tex/text/pdf/log；支持范围与可用输出以实际接口为准，不声称全部 25 站都有已验证 PDF。

安全暂停优先选“当前科学响应已接受、无运行进程、无正在写入的回执”的边界。若仍有 waiting_manual，请保留它的身份和原始请求，明确未回答，不用额外 continue 再开一份。用户暂停优先于自动前进，后台读取和迟到响应不得解除暂停或触发最终封存；明确停止也不授权额外科研，只可保存必要取消事实及本地 Final Report。最终汇报分别给出：流程实际经过的阶段、科学终点、技术问题、调用/额度、来源与证据守恒、仍未执行的工作，以及期刊潜力的限制。不要用单测数量代替这些真实证据。
