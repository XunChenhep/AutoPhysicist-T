# 流程定义修订规程（轻量前进流程）

**2026-10-23 当前工程门槛（所有者明确要求）。** 后续新候选的完整 quick 与 blind 层各自固定为 **350 秒**，替代下述 2026-10-19 的 300 秒政策。准备、启动、复制、测试和清理全部计入；默认 12 并发、原测试集合、断言、条件 skip、TEMP／模板策略不变，功能失败、清理未确认或超限仍退出非零。不新增 CLI／环境变量提额入口；无层名历史 helper 的 120 秒、科研／Native／API／Python／PDF 时限、清理宽限和调用额度不变。旧决定、冻结计划与失败按当时门槛保留，M229 原 300 秒失败不能追认通过；新源码和计划冻结后重新完整验收。

**2026-10-19 当前工程门槛（所有者明确要求）。** 完整 quick 与 blind 层各自固定为 **300 秒**，完整准备、测试和清理均计入。默认并发 12、测试集合、断言、条件 skip、TEMP／模板策略不变；功能失败及清理未确认仍非零退出。无层名历史 helper 仍为 120 秒，科研／Native／API／Python 时限和调用额度不变。以下 200／180／120 秒决定及旧记录保留为历史，不能追认通过；后续整合候选按 300 秒重新完整验收。

**2026-10-12 当前工程门槛（所有者明确同意）。** 所有者答复“按你的建议来”，将完整 quick 与 blind 层各自的工程墙钟门槛统一为 **200 秒**，替代下述历史 180 秒口径。准备、复制、测试和清理全部计入；超过 200 秒、功能失败或清理未确认仍使真实退出非零。测试集合、原有功能与安全断言、原条件 skip、默认 12 并发、TEMP／模板策略不变；仅门槛策略测试同步 200 秒边界并补充断言，不增加 CLI／环境提额入口。无层名的历史 helper 仍为 120 秒，科研阶段、API、Python 限时和调用额度不变。旧 120／180 秒失败记录保留，不能追认通过；按新政策重新完整验收。

**2026-10-10 历史工程门槛（所有者明确同意）。** 完整 quick 与 blind 层均为 180 秒，与 `acceptance-procedure.md` 及实际 runner 一致。完整准备和清理计入墙钟，超限仍使实际退出非零；默认 12 文件并发、测试集合、断言与 skip 策略不变。这不是科研 API/Python 时限或调用额度的调整。

**2026-10-06 历史工程门槛修订（所有者明确同意）。** 当时第 3 节第 7 项的完整 quick 门槛从 120 秒改为 180 秒，blind 层仍为 120 秒；后者现由上面的 2026-10-10 决定取代。历史两分钟口径及失败记录保留为历史；当前 quick 独立/完整 check 都按现行门槛重新运行并分别报墙钟。

- 文档身份：AP-FLOW-REVISION-V4-LIGHTWEIGHT，v0（M4，2026-09-24；M5 修订 2026-09-25：第 1 节升版排期、第 3 节第 7 项的并发；M7 修订 2026-09-26：适用范围含定义的 `tools`，第 3 节第 2、4、6、8 项补 M7 的做法；M7 复审第 1 批：第 5 节跨版本测试的入口；M7 复审第 2 批：第 3 节第 3 项扫描范围含引擎源码；M10a part B 修订 2026-09-28：第 3 节第 4 项补 Idea 四阶段与关联运行首个请求的提示承载，第 5 节跨版本测试补任务 M；M11a part C 修订 2026-09-29：第 3 节第 4 项补第 9–16 段的提示承载，第 5 节跨版本测试补任务 N（<private-run-id> 的形状）；M12a part D 修订 2026-10-02（定义 0.7.0）：第 3 节第 4 项补 Program 组（第 17–21 段的提示承载，`promptBearingProgram.test.ts`），第 5 项写明预算关闭，第 6 项写明硬预算属总章 §7.1 不入登记，第 7 项写明快速层超过 120 s 即本项未通过（协调者决定 D26，口径归 M16a），第 10 项补 `verify-frozen-data.mjs`；第 5 节跨版本测试补任务 O（<private-run-id> 的形状）与 (d) 按决定 D15 的改写；M13a 修订 2026-10-04（定义 0.8.0）：第 3 节第 4 项补 Manuscript 组（第 22–25 段的提示承载，`promptBearingManuscript.test.ts`），第 8 项补双栏手稿 PDF 与 FR 阅读版，第 5 节跨版本测试补任务 Q（<private-run-id> 的形状）与从 0.7.0 构建起 (d)、(f)、(i) 的读法）
- 依据：设计总章 §1、§1.1、§3.1、§7.2、§12；实施计划 M4 第 6 项、第 0 节“修订规程全项”、第 4 节（配套文件写作时间表）
- 适用范围：`shared/lightweight-flow/` 下的全部内容（`definition.json` 含 `runtimeDefaults`、`commonBlocks`、`materials`、`tools`（M7 起：工具目录与参数的允许范围）；`stages/NN-<stageId>.md`；`common/*.md`；`check-registry.json`）及其生成物（`server/src/generated/lightweightFlow.generated.ts`、`docs/lightweight/flow-prompts.txt`）

**合规复核（charter:19）。** 本规程只规定修订流程定义时开发者要做的检查与报告，不向模型增加必填字段、固定小节、固定词表或前进条件，不为模型文字编写检测器（总章 §12）。

## 1 何时执行

流程定义每次升版都执行本规程全部各项（实施计划第 0 节“修订规程全项”），并在该里程碑的停点报告。升版指 `definition.json` 的 `version` 改变；凡改动上述适用范围内任何文件（包括只改一句提示、一条检查登记的 promptText、一个材料规格或运行默认值），都必须升版，不得以同一版本号发布不同内容。按里程碑：M4 定为 0.1.0；M5 升 0.2.0（新增检查登记条目 `legacy-task-read-only`）；M7 升 0.3.0（升版前先做跨版本测试；实施计划原文写作 0.2.0，自 M5 起顺延，见实施记录 M5 条）；M10a–M13a 分段定稿并逐次递增；M9 起按实跑缺陷中性修订；M16a 冻结为 1.0.0。

版本号：只改措辞、删除句子或修正错字升修订号（x.y.Z）；新增或删除公共块、材料规格、阶段说明的职责内容、运行默认值或检查登记条目升次版本号（x.Y.0）；M16a 冻结为 1.0.0。

## 2 修订的原则

- 只做中性改写或删除，不追加特例（总章 §3.1）。因某次运行暴露的问题而修改时，用与领域无关的表述，优先改写或删除原句；不写具体论文、物理体系、记号或期望答案，不写“若遇到某某情形则……”式的补丁句。
- 不新增模型必填字段、固定小节、固定标签、固定词表或候选数；成果定位三分法、来源类别、出处性质只作可选用语（总章 §2、§3.1、§4）。
- 能力说明必须与实际能力一致：新增或移除工具、改动工具参数时，同步修改 `tools-offered` 与相关检查登记条目的 promptText；阶段任务说明不得与能力说明冲突（总章 §5）。
- 新增可能拒绝操作或改写内容的检查，先写明它防止的具体失败，再加入检查登记（总章 §7.2）；每次修订复核登记，移除已无对应失败的检查。
- 材料规格只决定“怎么提供”，从不决定是否发出请求或是否暂停（实施计划 M4 风险）。
- 修订后的提示与规则只影响之后的请求；已发出请求的 `request.md` 与记录保持原样，不为保持 hash 不变而保留已知错误（总章 §1.1）。

## 3 每次升版的步骤与检查

以下命令都在仓库根目录运行（Git Bash；日志一律用 UTF-8 写入 `output/<private-development-records>/`，不用 PowerShell 5.1 的 `>` 写日志）。

| # | 步骤 | 命令或做法 | 通过标准 | 报告内容 |
| --- | --- | --- | --- | --- |
| 1 | 生成与一致性 | `node tools/lightweight/build-flow.mjs`，然后 `npm run check:lightweight-flow`（含生成物一致性与第 3 项扫描） | 生成物与定义一致；改了 `stages/*.md` 或 `common/*.md` 而未重新生成时 check 失败；LF 与 CRLF 工作副本的导出一致 | 新旧版本号与内容 sha（`flow-prompts.txt` 头部的 `contentSha256`） |
| 2 | 提示导出的 diff | `git diff <上一版的提交> -- docs/lightweight/flow-prompts.txt > output/<private-development-records>/`；首版（0.1.0）交全文。M7 起工具目录在导出中（“Tools”一节）；0.3.0 之前它在代码中、不在导出里，所以 M7 另交请求中能力说明的前后对照（`tool-capability-0.2.0-to-0.3.0.diff`） | 交用户审阅；未获同意的改动不作为开发基准 | diff 路径，附中文要点表：底线与诚实写法、能力说明是否如实、标记是否合适、有无新门槛 |
| 3 | 中性黑名单扫描 | `node tools/lightweight/scan-prompts.mjs`（已并入 `check:lightweight-flow`；M7 复审第 2 批起另扫引擎源码 `server/src/lightweight/**/*.ts` 全文：其中的拒绝文字、工具结果与注记会进入请求，曾有一句拒绝文字点名开发期论文而提示文件的扫描看不到） | 0 命中。命中时中性改写或删除，不加例外；黑名单（开发期用过的 arXiv 编号、运行标识与体系名，以及任何 arXiv 形式的编号）只增不减，列表保存在工具内 | 扫描的文件数与命中数 |
| 4 | 25 阶段提示承载检查 | `npm --prefix server run test:lightweight` 中的 `server/tests/lightweight/promptBearing.test.ts`；需要留存实际请求时加环境变量 `LW_PROMPT_EVIDENCE=<目录>` 单独运行 | 25/25 阶段的每个实际请求都载有：阶段任务说明；`commonBlocks` 为该阶段接上的公共块（按顺序）；与实际工具一致的能力说明，收尾请求写明不提供工具；剩余预算与写作预留；用户目标记录；修订记录；Research Contract 之后的锚点；“标记与标题可选及缺失处理”一段（`format` 与分隔标记说明）；每个公共文字要么由引擎发送、要么接到至少一个阶段；M7 另有 `promptBearingSource.test.ts`：Source 四阶段在真实来源工具下的请求（提供的工具、目录文字、登记条目、任务来源文件、未取得的下载）；M10a part B 另有 `promptBearingIdea.test.ts`：Idea 四阶段（第 5–8 段）在真实来源工具下的请求（阶段说明、职责块、目录文字、第二级材料、Research Contract 的决定点）与关联运行的首个请求（引擎发送的公共文字 `linked-run`、一级的继承清单）；M11a part C 另有 `promptBearingData.test.ts`：Data & Derivation 八段（第 9–16 段）在真实来源工具与程序执行下的请求（首行之后写明下一阶段、阶段说明与其中用程序核对的句子、职责块、目录文字与 python 的本任务注记、Data Intake Validation 与 Derivation Review 的第二级材料）；M12a part D 另有 `promptBearingProgram.test.ts`（Program 组）：Program & Evidence 五段（第 17–21 段）在真实来源工具与程序执行下的请求（下一阶段、阶段说明逐字与 “running Python programs” 的措辞、职责块与 Computation Review 的 review-criteria、目录文字与 python 的本任务注记、按该请求 `inputs.json` 记下的预算块、Computation Review 第二级中 Program Data Preparation 与 Program Execution 的运行（脚本或保留的副本、标准输出与错误、回执、产出，各标明运行）、Evidence Synthesis 第二级的 Computation Review 与 Derivation Review 正文逐字、执行记录与输出文件的一一对应）；M13a part F 另有 `promptBearingManuscript.test.ts`（Manuscript 组）：第 22–25 段在提供来源工具与记录摘要时的请求，场景为 MD 无稿件文件、MD 交 REVTeX 与 BibTeX、MD 只交普通 FILE 块、MR 不改稿、JFR 交稿件文件、JFR 之后用户编辑、关联运行中没有当前稿件（下一阶段或“没有下一阶段”、阶段说明逐字与 0.8.0 的登记句、24:3、25:7、25:11（`helpers/manuscriptStageTexts.ts`）、职责块按次序（writing-honesty 第 22–25 段、review-criteria 第 23、24 段）、能力块、按 `inputs.json` 的预算块、第二级当前稿件全文与其标签（登记它的阶段、时间与用户编辑版）、ES 正文与上一阶段、记录摘要与其中当前稿件的参考文献一节（含一条 not matched）、没有本机绝对路径）；六组都支持 `LW_PROMPT_EVIDENCE`；另按总章钉住的职责块表（不从定义读取，M4 评审）：`honesty`、`science-floor`、`revisions` 每个阶段，`increment` 自 idea_generation 起，`writing-honesty` 第 22–25 段，`review-criteria` 第 15、20、23、24 段，生成物与 definition.json 的接线和每个实际请求都要载有 | 测试名与结果；标注“构造”；留存请求的目录 |
| 5 | 如实作答验收 | `server/tests/lightweight/honestAnswers.test.ts`（快速层；M12a 起预算关闭即缺省：`runtimeDefaults.budget` 全为 null，该测试不设预算） | 25 个阶段各以三类回答送入真实引擎（无任何标记或标题；用自由措辞写未取得、不适用、不利、未执行；偏离推荐结构）：全部交付，拒收 0，额外调用 0，暂停 0，工具执行 0 | 三类各自的交付数、调用数、事件统计 |
| 6 | 检查登记复核 | 对照 `shared/lightweight-flow/check-registry.json` 与 `docs/lightweight/check-registry.md`；`flowDefinition.test.ts`（登记与三类入口双向一致、promptText） | 每条登记都有它防止的具体失败与首次证据；后果只有“拒绝该操作”或“记录限制后继续”；提供某工具时能力说明逐字包含相关条目的 promptText；无对应失败的条目移除；暂停（总章 §7.1 的 8 类，含 hard_budget）不是登记的检查，不入登记（M12a）；改了 promptText 的条目逐字同步 `check-registry.md` | 条目数的变化与理由 |
| 7 | 恢复矩阵快速层 | `npm --prefix server run test:lightweight`（快速层含注入矩阵与收缩阶梯；整阶段注入矩阵分在 `injectionMatrix*.test.ts` 几个文件中并行）；M3 起的 V2 层 `npx tsx --test "tests/lightweight/v2/*.v2.ts"`（在 `server/` 下）视改动范围运行 | 全部通过；当前完整 quick 与 blind 层均 ≤350 s（2026-10-23 所有者决定），快速层单独运行与在 `npm run check` 中运行两个墙钟都报，超限即未通过。经实际 runner 运行：默认并发 12，准备和清理计入墙钟，耗时最长的文件先启动；新增的长文件按实测耗时加入 `LONGEST_FIRST`，依据见 `acceptance-procedure.md` V1 行。不减少测试、断言或清理，不修改科研时限；历史 120／180／200／300 s 失败记录不改写 | 条数、耗时、失败清单 |
| 8 | 受影响阶段的 PDF 渲染 | M5 起：对改了任务说明或推荐结构的阶段，用构造的交付重新渲染阅读版并抽查；M5 之前记为“不适用（PDF 队列未建）”。M7 起 Source Digest 与 Formula Ledger 的附录由 V2 `render.sourceAppendix.v2.ts` 以真实 XeLaTeX 渲染并逐页检查。M13a 起改了第 22–25 段时另做：第 22–25 段阅读版（构造正文含首格以 “[” 或 “*” 开头的表格行与 `<br>`）、两路手稿 PDF（Markdown 稿的双栏排版；REVTeX 加 BibTeX 稿照原写编译）与源文件包解包重编、FR 阅读版，全页读图检查，页码与用时写入 `output/<private-development-records>/`；第 22 段的排版事实句由 V2 `render.manuscript.v2.ts` 逐子句构造稿件钉住 | 阅读版结构与推荐结构一致；缺省结构按通用正文排版；公式与附录可读；手稿 PDF 的标题、作者、摘要、表、图、参考文献与分页如第 22 段所写（总章 §10.1） | 渲染的阶段与抽查结果 |
| 9 | 人工审阅清单 | 逐项核对：无固定标签、词表、候选数；无新前进条件；不适用阶段写简短交付的要求仍在；中性（与领域无关）；与总章 §3.1、§3.2、§8、§8.1 的承载关系未丢失 | 全部“是” | 清单与审阅人 |
| 10 | 发布指纹与冻结 | `npm run release:prepare`（可能有并发写入时不运行，改在停点单独运行）；`npm run check`；冻结测试；`node tools/lightweight/verify-frozen-data.mjs --out output/<private-development-records>/`；冻结路径 `git diff --quiet` | 冻结登记不变；旧协议目录计数仍为 113；运行进程未重启时不报告新版本已生效（总章 §1.1） | 源码 release 指纹、运行进程指纹、定义版本 |

## 4 停点报告的格式

在实施记录（`docs/lightweight/implementation-log.md`）该里程碑一节写：

1. 定义版本（旧 → 新）与内容 sha；源码与运行进程的两份 release 指纹。
2. 第 3 节 10 项各自的结果与证据路径（日志、diff、留存请求）。
3. 构造结果与实跑结果分开写；“构造”的结果不当作实跑结果。
4. M16 之前只写“已在 Vx 层测试”，不写“已实现”（charter:359）。
5. 未通过项、原因与处理；需要用户决定的事项单列。

## 5 与其他文件的关系

- 文件交接约定（`file-handoff.md`）第 17 节规定引擎读取的定义接口：`commonBlocks` 与 `materials` 的形状、公共块的占位值；改动这些形状须同步修改引擎与约定，并按本规程升版。
- 运行配置默认值（`runtime-defaults.md`）说明 `runtimeDefaults` 各值与材料片段参数的理由；改动时同步修正。
- 验收规程（`acceptance-procedure.md`）对照表三的“流程定义修订按修订规程执行，提示中性化”一行，以本规程为核对方式。
- 跨版本测试（上一版构建建的任务在新构建下推进；实施计划 M7 第 8 项要求在升版之前完成；M10a part B 起 phase A 另建任务 M（M9 的形状：Source 1–4 交付、停在 Idea Generation 之前的停止边界），phase B 推进它到 Research Contract 之后并从它建立关联运行；M11a part C 起另建任务 N（M10b <private-run-id> 的形状：1–8 段交付、一次停止的在途调用经 retry_after_check 由新调用作答、阅读版重生成、停在 Research Contract 之后的停止边界），phase B 把它复制到另一个任务根后推进到 Data-Need Check；M12a part D 起另建任务 O（M11b <private-run-id> 的形状，只在有程序执行的构建上建立：1–16 段交付、Derivation Execution 与 Derivation Review 有程序运行、`control.json` 没有预算字段、停在 Calculation-Need Check 之后），phase B 把它复制到另一个任务根后推进到 Evidence Synthesis（旧执行记录逐字节不变、Computation Review 第二级有新运行），并按决定 D15 改写 (d)：被硬预算扣住的旧调用在 `adjust_budget` 时搁置为未发出，第一个请求是新构建组成的新调用；M13a part F 起另建任务 Q（M12b <private-run-id> 的形状，只在保留执行回执的构建 0.7.0 起建立：1–21 段交付、Program Data Preparation、Program Execution 与 Computation Review 有带回执的程序运行、阅读版、停在 Evidence Synthesis 之后），phase B 的 (j) 把它复制到另一个任务根后推进到 flow_complete（第 23 段带稿、第 24 段不带稿；旧调用、交付、执行记录与阅读版逐字节不变，当前稿件判定正确，显式调用 `syncLocalConclusion` 得到本地结论 v1，FR 正文字节不变，没有暂停）；从 0.7.0 构建起，硬预算在准备调用之前判断、旧构建不准备被扣住的调用，所以 (d)、(f) 读作“由新构建准备并发出该调用”，(i) 的任务 O 带回执与预算字段）不是上表的固定一项：需要时用 `tools/lightweight/cross-version/run.mjs --from <上一版的提交>` 重跑两段（说明见同目录 `README.md`；M7 复审第 1 批从 `output/` 移入仓库），结果写进该里程碑的停点报告；验收规程跨版本一行登记其入口。
