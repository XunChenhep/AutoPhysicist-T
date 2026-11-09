# Calculation-Need Check 推进与流程修复记录

状态截点：真实 DER→Research Contract 的无有效改动恢复已修复并经实际重启、显式选择 1 验证；Calculation-Need Check 于 **2026-09-07 23:37:11.970Z 完成**，科学判断为 `blocked_return_to_derivation`。当前停在 `calculation_need_check`、自动研究关闭，没有执行该检查提出的回跳，也未进入 Programming Plan。最近完整验证为 verify-11；最终 6 页 PDF 视觉核验及完成检查点的保护审计已通过。用户指定推进边界已完成，原目标科学阻断仍然保留。文内 Z 时间均为 UTC。

## 范围

- 工作目录：`E:\示例\autophysicist_v3`。
- 本轮会话：`430226d3-f6a0-4cb1-a41c-58cb42426603`。
- 选题：Identifiability of dense-matter continuations from baryon fluctuations。
- Codex 通过 `codex-live` 充当 API；流程动作走正式入口，自动研究保持关闭。
- 用户指定终点是完成 Calculation-Need Check；不得进入 Programming Plan 或数值执行。非通过的检查也是有效检查结果，不可为了前进伪造通过。
- 保留其他八个会话、用户/Claude 既有未提交修改、原始论文、采集原件和历史证据。没有提交、重置或清理仓库。

## 已确认的工程修复

1. **Data-Need Check 独立返修额度**：一次自动科学返修；只有实际有效的权威产物变更及匹配回执才扣额。传输失败、无改动和重复回执不扣额；额度耗尽后显式继续保留失败结论与限制，显式 rerun 才开启额外返修。自动回跳、耗尽与额外返修分支目前只有隔离测试证据；本会话真实 DNC 按 API 推荐正常进入 Data Contract，实际消耗为 0，没有误扣，没有实际运行 DNC 耗尽场景。正常进入数据合同不等于数据已可用或科学通过。
2. **源包文本表示完整性**：`.text` 等真实文本成员不再因扩展名过滤丢失；保留原件、成员边界、哈希和未解码成员说明。D2 的实际数值表因此能够进入读取，而不是被误判为科学缺失。
3. **采集历史与复用**：新尝试写独立目录；同会话、同需求、同准确 URL 且原件大小/哈希验证通过才复用；旧的失败候选不会冒充新候选成功。实际换源已验证：五份旧材料的原件、文本及完整 manifest 条目保持一致，只新增 D3 原始包及其文本；旧 D3 保留。历史 HTTP 诊断不冒充本次网络请求。
4. **完整正文可访问性**：只对当前规范输入中的、经过真实首尾窗口与完整对象哈希核验的正文建立本次调用访问视图；不放开全部历史材料。实际 DIV 请求已成功读到 D5/D6 完整正文，不再被自身的历史分类拦截。
5. **无有效改动恢复**：DIV→同选题 Research Contract 已经过真实重启后选择 1，恢复原非通过上下文并进入 Plan；DER→同选题 RC 经本轮实际存储反例修复后，也已真实重启、显式恢复原失败 Review 并进入 Calc。恢复依赖包哈希、原始权威、文件、源和设置，不伪造通过、回执或扣额，不回滚执行 epoch 和预算。DIV→Data Auto Acquisition 的同类受限出口保留隔离测试覆盖，不将实际候选轮换等同于该出口已经实跑。DER 的 9330 失败与后续 9331 成功均保留，严格的双阶段投影绑定见下文。
6. **PDF 表达**：已修复普通语句和数学边界、长定位符与代码字段的处理。Data Contract 新增经过样本检验的本地优先排版；复杂 TeX 仍走实际 API 排版，不以扩大本地准入掩盖问题。Derivation Review 的旧本地排版暴露出新的原始数学漏识别，已完成通用边界修复与本轮明确记录的 presentation-only 展示维护；科学 JSON 和原 API 绑定未重写，详见下文。

## 实际阶段与回跳记录

| 阶段 | 运行 | 结果 |
| --- | --- | --- |
| Data Contract | `27b8c6ac-1a77-4808-9bd7-5a01e6fb346f` | 完成；六项需求在该阶段尚待材料化，合同完成不等于数据已验证 |
| 首次 Data Auto Acquisition | `023bf81b-d7ba-46dc-92ab-352daea30a32` | 六个准确版本原始源包保存成功；不等于数值输入通过 |
| 初次 Data Intake Validation | `09d6f55c-6790-4870-b331-b0a4f7e6f84e` | 完成；五项有条件可用，D3 未解决；请求一次换源 |
| 有界候选换源 | `11efb477-93d4-45ea-a368-e322c404082b` | 完成；D3 改选契约内 `2202.09184v2`，其他五项复用，轮换 1/1、DIV 科学返修 0 |
| 换源后 Data Intake Validation | `dd4ebdbe-4a5e-4e17-8c34-9f2891797511` | 完成；22 个实际精确读取成功，其中 16 个与前次逐字节相同；D3 仍阻断，正式路由 Research Contract |
| DIV→Research Contract | `61e47fa1-f0ae-45c2-897a-b4b54e654c3a` | 如实返回 unchanged；仅 1 次 JSON 回复，无 LaTeX 调用、无新合同或扣额；其后实际重启并显式恢复成功 |
| 重启后显式恢复 → Derivation Plan | `e6d2ae51-e61a-4f21-aa48-fa2ed8804d61` | 实际重启后选择 1 成功恢复；Plan 完成，10 个步骤，原 DIV 失败及额度完整保留 |
| Derivation Execution | `a64f2196-af2f-4ff5-8b95-5233e7a75fa9` | 22:20:16.448Z 正式完成；科学回复 9326、实际 LaTeX 回复 9327；72 页完整排版和视觉验证通过 |
| Derivation Review | `7f77aa62-be25-4ab9-86d2-e52a6d6b8816` | 22:27:56.552Z 正式完成；9329 科学回复为 needs_revision，路由 research_target_contract；首次采用本地排版，无额外 LaTeX 请求 |
| DER→Research Contract 首次尝试 | `049e6eeb-2a5a-4c23-9659-4f6f0431d908` | 23:03:08.796Z 启动、23:06:45.602Z 停止；真实请求 9330 仅返回一次 unchanged JSON，未扣额；当时因存储投影缺口拒绝建立恢复标记，未到 Calc，失败历史保留 |
| 修复后 DER→Research Contract 重试 | `9c58ad85-85ed-4bd5-ac69-4d6645094669` | 23:23:41.606Z 启动、23:24:23.092Z 正确 typed 暂停；实际 9331 再次如实返回 unchanged，建立绑定当前 run/packet 的持久化显式选择，不产生新合同、回执或扣额 |
| 重启后显式恢复 → Calculation-Need Check | `04f00987-c333-4af7-bcae-21b15820f23d` | 后端 44404→32284 实际安全重启后选择 1；23:32:38.293Z 开始，23:37:11.970Z 完成，实际 9332 一次 JSON、无额外 LaTeX；结果 blocked_return_to_derivation，未执行其后回跳或编程 |

初次 DIV 前的 `1e9b4136-5903-4b8f-9963-d2821f49d985` 因工程访问缺口被正式停止，未提交其规划回复、未扣科学返修额度。修复并重启后从同一已完成采集边界重新验证。

初次 DIV 的最终科学 JSON SHA-256 为 `c590528b2ca7ee1b6ef2b17e4ef3c3b6dc715ce20a97fe831de863b5593ad2bb`；API 双产物绑定中的科学 JSON SHA-256 为 `a8f9bd32f306d01ddfb44901568a92487bff76fba427fbd3466a0c95532876e6`。差异是引擎生成的 `createdAt`，不是科学内容变更。正式 PDF 的 15 页渲染图与审阅版本逐页相同，全部 245 个标量字段保留，六条引用显示公式未改写。

## 目前科学限制

- D1 的 55 行 EOS 表和 D2 的 21 行绝对重子涨落表已实际读取，原有误差、归一化和来源限制保留。多列、多插值点与不同文章不代表独立观测；共同协方差与重复系综信息仍不足。
- D3 两个源包均已检查。新增 `2202.09184v2` 的 53 个成员与重解码文本一致，主文 1128 行完整读取；主文给出作者数据 DOI，但包内未取得目标高阶涨落的实际值/误差数组。其 χ4 continuum 与 χ6 的 Nt=8 spline 不能混同；正文明确复用/扩展既有 dataset，文章不同不证明独立验证。下载成功不等于 D3 科学可用。
- D4–D6 仅接受准确版本的文字/公式引用忠实性；是否适用于当前模型由推导与审查负责，不能搬入别人的拟合结果、阈值或协方差。
- 共同势与 Maxwell 一致性的障碍已不只是独立预审意见：正式 Derivation Execution 给出了有明确条件的否定性推导，正式 Review 保留了这些条件并判定原目标需要返修。在共同作用量、固定有限参数、指定 UV 连通域及中性态覆盖等书面假设下，所需非空有限参数模型族存在障碍；不能把该结论推广成所有模型的普遍不可能性。没有私自替换作用量、改成另一套固定势数值模型，或把诊断性结论直接包装为原定期刊目标成功。
- 当前是两项独立科学阻断：**原目标所需非空共同作用量模型族未成立，以及 D3 缺少符合契约的高阶数值/误差与独立性证据**。即使后续允许带限制推进检查，两项失败也必须继续携带；不能凭恢复状态或额度耗尽将其提升为期刊 ready。
- 正确的负面推导、流程跑通、PDF 编译成功和软件测试通过，均不能代替原定中央物理结论或证明已经具备期刊发表水平。

## 验证历史与当前工程状态

所有日志保留在 `.runtime/calculation-need-smoke-20260907/`。验证历史按发生次序记录，不能把早期“待验证”描述当成当前状态：

| 验证 | 结果与边界 |
| --- | --- |
| verify-5 | 提示目录导出不同步导致失败；保留旧日志，不算通过 |
| verify-6 | server 1887/1887、runtime 12/12、startup 1/1，检查与前后端构建通过；随后在九个会话无活动运行、relay 空时安全加载后端 PID 17248 |
| verify-7 | server 1956/1956、runtime 12/12、startup 1/1，检查及构建通过；恢复补丁独立复审无明确 P0/P1，随后安全加载 PID 33860 并完成真实 DIV→RC 重启恢复 |
| verify-8 | server 1957/1957、runtime 12/12、startup 1/1，检查及构建通过；修正文案区分“安排自动尝试 1/1”和“实际消耗有效返修 0/1”，不改变科学计数、路由或历史消息 |
| verify-9 | server 1965/1966，1 项失败：旧 Literature 原文标题的字面 caret 被新的数学残留检查误拒。失败定位 `server/tests/localReportLatexRenderers.test.ts:306`；保留该失败日志，不掩盖为通过 |
| verify-10 | server **1967/1967**、runtime **12/12**、startup **1/1**，检查与前后端构建全部通过；已包含上述字面标题回归修复。随后真实 9330 暴露了隔离测试未覆盖的 DER 存储投影缺口，不能用这次通过抵消实跑失败 |
| verify-11 | server **1972/1972**、runtime **12/12**、startup **1/1**，零失败、取消或跳过，检查及前后端构建全部通过；包含严格双阶段恢复投影、旧快照兼容和真实 Storage 生命周期回归。之后安全加载后端 PID 44404，完成 9331 typed 暂停，再真实重启为 PID 32284 后显式恢复 |

DER 恢复缺口发生在真实请求 9330 后：同一 Target 接受身份下，存储层单调合并保留了既有 `continuedValidationGateIds=[data_intake_validation]`，而恢复快照比较使用裸 reset 的空列表投影。程序如实报告 `Derivation Review recovery authority changed outside this packet's exact RC invalidation`，没有越过检查。此前测试截断了真实 retry/start/存储往返，未覆盖这个差异；失败没有被当作科学内容需要改写，也没有扣额。

修复没有取消存储层的历史防擦除逻辑。新快照使用 `reset-and-persisted-v1`，同时绑定即时 `route_reset` 和经过真实 `mergeMonotonicWorkflowCounters` 后的 `persisted` 投影：即时路由检查只接受前者，读盘、typed 暂停和显式继续只接受后者；缺失或畸形的新版本字段不能退化成旧版。旧快照保持字节不变，兼容必须先确认当前 continued 列表与原快照列表**逐项、顺序完全相同**，再仅在内存副本中逆投影到已知 reset 规则（保留 Novelty 例外），并精确匹配旧 SHA。任意增删、重排、源文件或权威漂移仍拒绝；该修复也覆盖 DIV v2 的同类潜在风险，没有放宽科学身份或恢复权限。

新增定向回归 **143/143** 通过，包含真实隔离 Storage、生产 RC retry/recoverKnown/start、typed catch、fresh Storage 重读和显式恢复/保存；最终 Calc 派发在该隔离用例中仅作观察，不冒充完整科学预检。verify-11 后，9331 真实重新调用一次 JSON 才建立合法标记；没有从 9330 的历史错误字符串伪造 marker，也没有改写旧快照。新增一次实际调用应计入本轮成本。

随后后端 PID **44404→32284** 安全重启，暂停会话重启前后 SHA-256 都为 `c39a01ba4721f1df2aac2f5a196a23acc0728f152722c5d39dfa0708605f0867`。正式入口显式选择 1（请求 `codex-calculation-smoke-d8718cec-bd92-486e-be83-e2649f2e7890`）后才恢复原 Target/CEC、数据、完整选定 Plan/Derivation 和失败 Review，23:32:38.293Z 开始实际 Calc；该恢复包与历史记录变为 superseded，无 receipt，原 DIV/DER 非通过结论与风险保留。Calc 已于 23:37:11.970Z 完成但不通过，尚未执行其建议回跳。

23:35:08.519Z 的独立只读恢复审计 `actual-der-nochange-continuation-audit-2335.json` 为 **17/17** 通过：**55/55** 快照文件未变、**47** 项计数/epoch 均不下降，`programExecutionEpoch=8`，恢复采集次数下限为 2、轮换为 1。科学 gate 仅 Novelty 保留此前消耗 1，其余为 0，DER 的旧独立计数也为 0；这是有效返修消耗未增加，不是额度已经耗尽。并行保护观察 `final-calculation-protection-observation-2333.json` 核对其他八个会话原样。两份观察发生在 Calc 运行中，只证明该恢复截点，不替代完成后的最终审计。

## 正式产物与保真证据

换源采集正式 PDF 为 15 页，SHA-256 `d71bf544ab4ba259da8db20e66fe0590ea8743563e22aff71604ae1aaaa21e6d`。正式正文与已核验的 API 序列化正文一致；9 页像素相同，另外 6 页因引擎下划线换行规则重排，已逐页目视通过。不可把这 6 页差异说成仅 PDF 元数据不同。

换源后 DIV 正式 PDF 为 17 页，SHA-256 `b955b15af8ea521bfb638e07e186b3d3b850ddd342fc33560a639ba60c8eadef`。17 页与审阅版本逐像素相同；257 个标量、18 个不同校准来源标记及六条显示公式均核验保留。正式 JSON SHA-256 `769cb6b8bf99002922f43ac905e79e30d245117deabccdb3cf53b102d2016411`；与 accepted artifact 的差异仅为引擎 added createdAt 及省略空 reacquisitionRequests 数组。

本轮 DIV→RC，以及 DER→RC 的 9330、9331 两次尝试，均未改动原科学合同。缺失数据、误差及独立性不能靠改写为 planned 解决，也不能捏造协方差或把 CL3 降为可选；返回的旧科学字段仅是冻结基线，不是新可行合同。第一次 DIV→RC 的真实 typed unchanged 后，正式入口显式 1 于 21:20:32.645Z 生效，原合同/数据恢复，21:20:33.751Z 才开始 Plan。该恢复包为 superseded、无 receipt，DIV 仍为 blocked，预算不变；在该成功恢复截点，采集 2 次/换源 1 次没有被清零。DER→RC 则先经历 9330 的真实工程阻断，修复后通过 9331、实际重启与明确继续完成恢复；两次历史不能混称为首次即成功。

DER→同选题 RC 的早期隔离生产路径测试覆盖了 reset 清除 Plan/Derivation/Review、真实 Review writer 路由别名、合法无数据交接路径和漂移拒绝；当时后端相关 248/248、界面相关 204/204 通过。9330 提供了这些隔离场景未覆盖的存储归一化反例；新增真实 Storage 生命周期回归及 verify-11 已补上该机械边界，9331 后的正式链进一步验证了真实重启恢复。以上工程通过不改写原 Review 的 needs_revision。

实际只读保护审计见 scratch `actual-div-rc-continuation-audit.md`：240 个早期路径中 237 个完全相同，三处变化是当前会话/分类/目录索引；240 份 before 备份全保留，其他 8 个会话完全相同。修复快照中 46 个文件及四份上传源文件全部原样，原始科学/数据绑定仅新增风险记录，不回滚执行 epoch。此范围不意味着后来正常生成的 DAA/DIV 从未更新。

Plan 正式 PDF 共 7 页，SHA-256 `3fdea7ce5e77ed25d8b9f5cb2bd6d4a61af32aaacd605936da18587acdabf086`，7/7 页与完整目视检查版逐像素相同。正式 JSON SHA-256 `4e060dde70b7c8584d61a81bfd79f5bc9905eb04627e330ce9d1f3622622c403`；6 个字段、42 个标量与 accepted artifact 相同。22 个数学片段逐字保留，八参数完整；这里只引用既有 18 标签义务，不假称 Plan 本身逐个重印标签。

Derivation Execution 已正式完成。17 段主推导、31 条方程、81 个约定锁（含全部 75 个原公式）、126 项源依赖、10 个计划覆盖项及 18 个校准来源标记全部保留。9326 科学响应、9327 accepted artifact、正式 JSON 及会话内 artifactJson 深度相等；873 个字符串完整。正式 PDF 共 **72 页**，SHA-256 `b7382950d0c0cf989f076356c53fc9773d576c8b921f1f5ace2feafa47e1aaf7`，72/72 页与全页人工审阅稿逐像素一致。正式 TeX SHA-256 `bc01cf8a2897c61785473c52d1f9072f2ab2f566abc5869591f22f73ccfccfbc`；正式 JSON SHA-256 `1b64008886936b9f42490fe8a82208cc5fff8c4a40da7d0eecbbd7c1157516fa`。完整对比收据为 `pdf-qa/derivation-9327-formal-equality-1/formal-comparison.json`，其 SHA-256 为 `23dec5398acb676f882efb04898aa28e8e9802bcab4b8530a1c19286f129b0c3`。没有执行科学数值/CAS 程序，也没有生成物理结果图、拟合、误差阈值或独立验证。

Derivation Review 科学回复 **9329** 已正式接受：14 个科学顶层键逐项与正式 JSON 相等，含 14 项 checks、15 项 load-bearing audit、110 个字符串及 16 个布尔值；`status=needs_revision`、`repairRoute=research_target_contract`、`blockingFailure=true` 均保留。accepted artifact SHA-256 为 `0017ac58f60f05fd482b0829e7dc047ef6d61f014c192a0a2411090da85cb980`，正式科学 JSON SHA-256 为 `4a853d598db5d50d86d3f8e58b3ab06ead4788beea106a5db0b79c890139ede2`。引擎附加身份/状态字段不算科学改写。

Review 首次采用现有 generic local renderer，**没有实际 LaTeX 请求 9330**。旧 9 页 PDF 虽然字段齐全、无越界，但逐页 QA 确认 `chi6`、`partial_x`、`T^(nu-4)` 等仍存在原始文字与数学混排问题；不能以字段包含测试或编译成功代替公式保真。旧稿 QA 位于 `pdf-qa/derivation-review-9329-formal-1/visual-review.md`。

主代理于 23:02:15.223Z 执行明确记录的 **presentation-only** 维护，仅提升 TeX、render.tex、PDF 三个展示文件。新正式 PDF 为 **11 页**，SHA-256 `e5f6ea536d29f1a1624aa6027d4df1fea0ced37bebd623038aee5e40d84e5a93`；新两份 TeX 的 SHA-256 均为 `e8f4b69aca2e08fa915ce1eede5f019c56d02c519fb9a603887f96cc868a7fee`。双编译零 overfull/underfull/缺字，11 页逐页视觉通过，110/110 字符串和全部布尔值保留；数学与 `equations[11]` 等字面定位符分别保护。

旧 JSON/TeX/render.tex/PDF 完整备份在 `derivation-review-presentation-repair/before/`；不可变 accepted envelope、dual binding 和实际 9329 响应原样保留并记录哈希，没有覆盖旧 API 历史。正式维护收据为会话产物目录 `derivation-review/presentation-repair.json`；预览及字段收据在 `derivation-review-presentation-repair/`，视觉记录在 `pdf-qa/derivation-review-presentation-repair-1/visual-review.md`。维护未改科学 JSON、会话或预算，未增加供应商调用记录。**真正的请求 9330 是后续 Research Contract unchanged JSON，不是这次排版修复。**

上述未写绝对路径的 QA/收据位置均相对于 `.runtime/calculation-need-smoke-20260907/`，明确标为会话产物的位置则在 `research-workspace/autophysicist-output/430226d3-f6a0-4cb1-a41c-58cb42426603/`。

## Calculation-Need 最终产物

实际请求/响应 `1788771179332` 已归档到 relay 的 done；仅一次科学 JSON 回复，采用已有本地确定性排版，没有额外科学规划或 LaTeX 调用。正式报告位于 `E:\示例\autophysicist_v3\research-workspace\autophysicist-output\430226d3-f6a0-4cb1-a41c-58cb42426603\calculation-need-check\`。

- `calculation-need-check.pdf`：6 页、59,729 字节，SHA-256 `dcccf2fbb33b7771d37e477a818e8d73f0c41671f570686110c53ee0a2e59ecd`。
- `calculation-need-check.json`：17,920 字节，SHA-256 `d6903bfa4bf095953e815e9fe3ee891d534740808c9bab168b7e2856840ed5fe`；与会话内当前检查对象完全相同。
- 接受的科学体 SHA-256 `6830d34df486162081c3865c8d2d5fba64f8be13af021ea8364a4ef452603709`；实际 9332、不可变 accepted artifact、正式文件的 **12 项科学字段完全相同**，仅正式文件增加 9 项身份/时间/来源字段。
- 47 个字符串、1 个布尔值及 28 处显式数学片段全部保留。6/6 页逐页视觉检查通过，主代理另检查了公式集中的第 4 页和完整路由解释的第 6 页。未发现裁剪、重叠、缺字或数学边界失真。视觉收据为 `pdf-qa/calculation-need-9332-formal-1/visual-review.md`，SHA-256 `ea5730435101bec1cf40edc6db8325a8f225cd73e290d008273f8d817f6d2b80`。

LaTeX 的三个哈希域不同且已通过生产纯字符串函数逐字复现：sidecar 绑定的是原始本地渲染串（18,749 字节，`38cc5c2ca29d7dd5f228eb118b2d7772c552d601a1c6cf59ae69ec29fde7778f`）；正式 TeX 增加既有 753 字节标题样式前导和一个末尾换行（19,503 字节，`626971aae297cdfef8cf2a18070d8d914425e99fb092490236947424f1e990bd`）；编译输入在三个长标识符中增加七个无字形 `\allowbreak{}` 命令、无末尾换行（19,593 字节，`488c71a97daa0e6190b9391b91dfe486ac2ce162358ee83a781b625ee4cc3990`）。六项比对全部通过；科学正文和本地排版说明未改，不能把不同哈希说成文件本来相同，也没有重写历史 sidecar。

这里另发现一个**未在本截点扩修的潜在流程风险**：Calc 生成函数没有将 `latexTransport` 标记带到正式 PDF 写入器，虽本轮只增加上述标识符换行且无额外调用，未来编译失败时仍可能误走 API 排版返修分支。不能从本轮编译成功推断该失败路径已安全；后续应补标记传递及编译失败时零额外 API 的回归。它不改变当前已通过的正文/公式保真和完成边界。

结论为 **计算尚未就绪**，不是无需计算即可发表。`requiredCalculations` 和 `assumptionClasses` 为空，明确表示缺少可执行的物理比较对象；没有生成数值结果、编程任务或诊断性替代论文。`scopeReconciliation.noveltyRefreshRequired=true` 记录现有工作与原定结果包的差异，不表示已经批准新目标。

当前 Calculation-Need schema 的结构化返回入口只有 **Derivation Plan / Data Intake Validation**，不能直接填 Research Contract。本次按方程归属选择 Derivation Plan 作为现有入口，同时完整保留最新 Review 指出的 **Research Contract 根因**；报告明确重复 Plan 并不能解决原前提。没有执行这条后续路由。该入口限制是下一轮需要完善的流程设计，不把自然语言解释冒充已实现直接 RC 回跳。

## 最终安全检查点

主代理于 23:39:53.685Z 重新运行只读 `audit-final-calculation-protection.mjs --require-calculation-checkpoint`，保护核验及 **15/15** 完成边界检查全部通过：

- Calc 是 completed，不只是 entered；自动研究关闭，无活动返修、程序执行、Programming Plan 或 Final Report。
- 原 Target/CEC、数据、完整 Plan/Derivation、失败 Review 已恢复；55 份 DER 快照文件、46 份先前 DIV 保护文件、4 份上传源文件及最初 6 份采集原件不变，旧 D3 仍保留。
- 其他 8 个会话完全相同；早期 227/240 路径清单只有当前会话及两个引擎索引的预期变化；240 份 before 备份全部原样。
- DIV/DER 原失败结论和两次显式继续限制均携带；返修包 superseded、无 receipt，没有误扣。Novelty 历史消耗为 1，DNC/DIV/DER/Calc 等其余科学 gate 为 0；采集次数 2、轮换 1、执行 epoch 8，均未倒退。
- relay 无待回复请求；没有创建或回复 9333。完成会话另作字节相同备份：`completed-calculation-checkpoint-session.json`，没有覆盖运行会话或历史。

工程完成与科学结果分开：本轮没有实际消耗 DNC 或 DER 的全部科学额度，耗尽/额外返修场景依赖隔离回归，不能声称所有回跳组合都已实跑。此轮是 Codex 充当 API 的执行测试，不是弱供应商模型独立运行的验收。

最终独立收据同时确认保护 10/10、完成边界 15/15、恢复 17/17。以下文件均位于本轮 scratch，保留完整条目而不只保存结论：

| 收据 | SHA-256 |
| --- | --- |
| `final-calculation-protection-receipt.json` | `4d602af6339ba08f982c6014ee35d7a9a945d63dfc7890cc162492b23f2a5b73` |
| `actual-der-nochange-continuation-final.json` | `ac5fc42a0093d5f25897cfad675d7539f407dbbbd717d04b662b6126e74bbdd6` |
| `relay-request-cost-audit-through-9332-final.json` | `c6e58a66ef1c27bc81b917a15e1d698bf1976c7fc42c462f9c4b7e7863f2f4e5` |
| `final-calculation-binding-and-transport-receipt.json` | `1779dc1fd1ff11c85f89250f217963046227c839c68e2027fa56221a1beccafc` |

## 调用成本边界

以不可变起始检查点 2026-09-07 14:14:34.276Z 至实际请求 9332 为范围，本轮共 **27 个请求：25 个已回答、2 个未回答即中止**（9306、9312）。25 个回答包括 **13 次科学 JSON、5 次上下文规划、7 次 LaTeX**。其中 9321、9330、9331 是三次真实 unchanged 合同回复，不是三次有效科学返修；9331 是修复真实工程缺口后额外产生的一次调用。

Calc 本阶段只有一次 JSON 调用，输入为 **662,933 个字符 / 663,358 UTF-8 字节**；本轮最大单次输入仍是 Review 9329 的 **905,213 个字符 / 905,666 UTF-8 字节**。这是请求各条消息正文只计算一次的长度，不是 token 数，也没有把 relay 的展示回显重复计入。少调用不代表小上下文或低费用；不能据此宣称很弱的 API 已能低成本稳定完成。

relay 的 usage=0 是本地模拟记录，不是供应商真实计费。没有账单、真实 tokenizer、缓存/推理费用或供应商耗时证据；请求排队到手工回复之间还包含源文阅读、科学判断、代码修复和 PDF 检查，不能当成真实 API 延迟。构建、测试、下载、未提交草稿及本地渲染重试不混入模型调用次数。

## 下一轮建议（尚未执行）

1. 先在 Research Contract 处理共同作用量模型族和 D3 独立证据两项根因，再决定是否保留或更换目标；不建议直接编程。新的作用量/目标必须重新绑定查新与 Claim-Evidence，不能靠删去 CL3 或宣布负结果必可发表来通过。
2. 先补 Calc 的本地排版标记传递及失败路径回归；再完善对 Research Contract 的直接根因路由及对应的失效、快照、重启和无改动继续语义，避免经由 Plan 产生无效循环。不能只扩充一个枚举值而不补恢复保障。这两项均未在本次已完成边界之后继续修改。
3. 在不丢失权威覆盖的前提下减少重复大上下文：复用准确版本与读取回执，按依赖读取完整相关章节，分块时保留覆盖清单；不得机械截断前 N 项或以不可读取的本地路径代替内容。再用真实弱 API 单独测试请求大小、重试数和成本。
4. 保留这个已完成检查点。下一次经用户要求再推进，不启动自动研究或任何数值执行。
