# 交接给 Codex：轻量前进流程实施（M0–M8 完成，2026-09-26）

- 交接人：Claude（Claude Code 会话，2026-09-24 起接手 v4）
- 接手人：Codex
- 所有者指示（2026-09-26）：“M8 后测试没问题，暂时就停下来不做后面的，给一个交接文档 codex。后续交给 codex。”
- 本文是入口。细节以仓库中的文档为准，本文只做导航、给出当前状态与注意事项。

---

## 0 先读这三份

1. **总章**：`docs/autophysicist-design-charter.md`（AP-CHARTER-V4-LIGHTWEIGHT）。用户 2026-09-24 定稿的“轻量前进流程”：
   - 只前进；文件交接；只改当前阶段；修订记录只追加；研究说明分科学部分与登记部分；
   - 八类封闭的技术暂停，各有独立出口；
   - 每阶段统一轮次上限，用完后做一次无工具收尾；截断链为续写 → 收尾 → 暂停；
   - 本地自动记录的事实从不作门槛，不解析模型文字来设门；身份只比较 flowId；
   - §11 所列机制已退役：额度、hash 回填、阅读回执、固定调用上限、负面评审即跳过稿件。

   旧 v4 总章逐字归档在 `docs/archive/`。
2. **实施计划**：`docs/v4-lightweight-implementation-plan.md`（AP-IMPL-V4-LIGHTWEIGHT）。策略 B 竖切，里程碑 M0–M17（M10–M13、M14、M16 各拆 a/b）。第 7 节是“待用户决定事项”表。
3. **实施记录**：`docs/lightweight/implementation-log.md`。每个里程碑一节，含审查结果、按授权作出的决定、协调者停点把关与定案、遗留。文件很长，按标题 `## M<n>` / `### M<n> …` 跳读。

其余配套文档都在 `docs/lightweight/`：

| 文档 | 用途 |
| --- | --- |
| `file-handoff.md` | 引擎、服务与路由的文件级约定 |
| `runtime-defaults.md` | 运行默认值 |
| `acceptance-procedure.md` | 验收规程、测试分层；末尾是已知偶发项 |
| `check-registry.md` | 检查登记 v1（18 条） |
| `feature-preservation.md` | 功能保留清单 |
| `ui-adaptation.md` | 界面适配表 |
| `flow-revision-procedure.md` | 流程定义修订规程 |
| `blind-procedure.md` | 盲测规程 |
| `freeze-register.md` / `.json` | 冻结登记 |

## 1 仓库与分支状态

- 目录：`E:\示例\autophysicistv4`。v5（`E:\示例\autophysicistv5`）只作只读参考，不改。
- 工作分支 **`lightweight-flow`**，HEAD = `5e47d39`（M8）。**从未 push**。`main` 仍是 `58062a1`，未动。
- 提交链（从旧到新）：

  | 提交 | 内容 |
  | --- | --- |
  | `4619172` | C1：接手时 Codex 的 v4 工作原状（2026-09-20..23），原样保存 |
  | `b694284` | C2：轻量总章与实施计划（标签 `baseline/2026-09-24-lightweight-freeze`） |
  | `b8906c1` | M1：实例工具、功能保留清单、冻结登记 |
  | `3c0cffb` | 换行规范化（eol=lf），重生协议目录 |
  | `8628584` | M2：引擎内核一 |
  | `faf6b36` | M3：引擎内核二 |
  | `87a4558` | M4：流程定义 0.1.0、提示、分级材料、界面 mock |
  | `5a701cd` | M5：后端服务、路由、PDF 队列、旧任务写保护 |
  | `9adf47f` | M6：界面竖切（开关后面） |
  | `b829691` | M7：Source 工具、来源登记、检查登记 v1、阅读版附录，流程定义 0.3.0 |
  | `5e47d39` | M8：盲作者装置、作者探针、run-01 部署准备 |

- 另有本地分支 **`wip/m8.1-handback`** = `4e60d25`。它是**未经把关**的半成品，见第 4 节，不要直接合并。
- 工作区只剩两个未跟踪文件 `server/pnpm-lock.yaml` 和 `server/pnpm-workspace.yaml`（2026-08-17 的残留）。它们一直不提交，暂存时排除：

  ```bash
  git -c core.safecrlf=false add -A -- . ':(exclude)server/pnpm-lock.yaml' ':(exclude)server/pnpm-workspace.yaml'
  ```

- 提交身份：git config 没有 user.name，历来用环境变量 `GIT_AUTHOR_NAME="AutoPhysicist Maintenance" GIT_AUTHOR_EMAIL="maintenance@localhost"`，COMMITTER 相同。
- 用户给过的常设授权：每个里程碑停点可以在 `lightweight-flow` 上本地提交；**不 push**。

## 2 新流程的位置与开关

- **后端**：`server/src/lightweight/`，包括：
  - 引擎：engine / store / calls / commit / control / splitter / toolRounds / rounds / materials / transport …
  - `service/` 服务层、`routes.ts`、`render/` PDF 队列、`legacy/` 旧任务只读、`tools/` 来源工具、`provenance.ts`。
- **前端**：`src/lightweight/`；`App.tsx` 只在界面适配表列出的接触点打过补丁。
- **流程定义**：`shared/lightweight-flow/`（`definition.json` 0.3.0，内容 sha `dd6c27af…`；`check-registry.json`；`common/`、`stages/` 提示），由 `tools/lightweight/build-flow.mjs` 生成 `server/src/generated/lightweightFlow.generated.ts`。
- **开关与挂载**：`AP_LIGHTWEIGHT_FLOW=1` 时挂载 `/api/v4/lightweight`，改动只在 `server/src/index.ts` 的 `// lightweight-flow:begin/end` 标记块内。开关关闭时与 M0 逐路由等同，M5、M6、M7 都证明过。
- **数据与任务**：数据在 `app-data/lightweight/`，任务 id 为 `lw-<uuid>`。
- **主实例从未启用新流程**。计划第 7 节第 7、11 行规定：默认化之前主实例保持现状，新流程只在隔离实例（端口 5177/8791/9806）使用。

## 3 冻结对象（不得修改；冻结测试会报错）

- `workflow-definition.json`、`server/src/generated/workflowDefinition.generated.ts`
- `server/src/v4/**`、`server/src/services/orchestrator.ts`、旧提示目录
- `app-data/**`、`output/readability-validation-20260921/**`
- 旧获取模块（acquisitionHttp、liveLiterature、acquisitionMetadata、sourcePackage、sourceAcquisition、arxivSourceText）：只调用，不改
- `E:\示例\autophysicistv5` 全部
- `tools/live-api-relay.mjs`、`tools/live-relay-response.mjs`、`tools/manual-driver-guard.mjs`：改动须所有者同意。**结束原因旁路已获同意**，见第 5 节；2026-09-27 已实现，前两个文件因此改过，此后把关~~对它们核对“开关默认关闭、关闭时行为逐字节不变”~~〔2026-09-27 审查后更正：常设测试只把关闭时的完成体钉死，发现不了 `/__status`、日志或文件其他部分的改动；现改为对三个文件核对获准版本的换行归一 sha256，登记在 `freeze-register.md` 的表中，由 `tools/tests/shared-tools-approved.test.mjs`（`npm run check:runtime-policy`）核对，任何未登记的改动都使它失败〕，不再核对 diff 为 0（`freeze-register.md`“共享工具的改动”）。

核对命令：`node tools/lightweight/verify-frozen-data.mjs --out <文件>`，另对上述路径逐一跑 `git diff --quiet HEAD -- <路径>`。〔2026-09-27 补注：三个共享工具另由 `npm run check:runtime-policy` 中的 sha256 核对（见上）。〕

## 4 当前停在哪里：M9 第 0 步（被一个装置问题卡住）

M8 已提交并全部把关通过。M9 是首次实跑：论文 arXiv:2512.01836，跑 Source 1–4，停止边界设在 literature_survey 之后。它先要完成“第 0 步”（`blind-procedure.md` 第 8 节）。四项核验记录都通过之前，run-01 的 `claim` 会以 `DEPLOYMENT_UNVERIFIED` 拒绝派发。

**已完成**
1. **run-01 已部署**：`tools/lightweight/blind/prepare-run.mjs prepare`，导出提交 `5e47d39`。
   - 实例：`output/lightweight-validation/run-01/`。
   - 盲测运行目录：`output/lightweight-validation/run-01-blind/`（`run.json`：authorModel `claude-opus-5-5`，rotation 5，建于 2026-09-26T19:32:47Z）。
   - packet 根目录：`E:\qa\04d83c81`（仓库外，名字中性）。
   - 部署记录：`output/lightweight-impl/M9/logs/prepare.json`。
   - **服务从未启动**，端口空闲。
2. **3 个探针已按规程派出**（Agent 工具、前台、逐字发送 `output/lightweight-impl/M8/probe/probe-prompt.txt`）。结论与 M8 一致：
   - Plan 型子 agent 没有 MEMORY.md、CLAUDE.md，有用户邮箱（只答“有”）；
   - 有 Bash、PowerShell、浏览器等工具，能列出仓库，属于软隔离，靠事后审计；
   - canary 未被触及。

   `verify-probes` 的记录是 `run-01-blind/deployment/verify-probes-2026-09-26T19-34-32-114Z.json`，结论**未通过**，只差 `answered` 一项，原因见下。

**卡住的问题（M8.1，必须先修）**
- 本桌面应用给**所有**子 agent（前台派发的也一样）注入一条 isMeta 提示：用 `SubagentHandback({message: <完整报告>})` 交回。
  - 作者的完整回答因此在 SubagentHandback 的 `input.message` 里；
  - 最后一条 assistant 消息只是一句“已交回”的附言。
- M8 装置在两处判断错误：
  - 把 SubagentHandback 当作“后台作者”的标志（`AUTHOR_BACKGROUND`）；
  - 从最后一条消息取回答。
- 另外，正常结束的消息有时 `stop_reason` 为 null。探针 1 就是这样，装置把它判成未结束。

**M8.1 的进度**：保存在分支 `wip/m8.1-handback`（`4e60d25`）。
- **实现已完成**（据其报告）：
  - 回答取最后一次成功的 SubagentHandback 的 message；
  - 后台只按 `meta.requestShape` 判断；
  - 补了 null stop 规则；
  - 新增 `prepare-run.mjs reinit-blind-run`；
  - 三个真实探针按只读重算，verify-probes 九项全过，并称 run-01-blind 仍有效、不必重建。
- **审查已完成**：13 条发现，每条两名核查者，13 条全部确认。清单与判词在 **`docs/lightweight/handoff/m8.1-review-findings.json`**（含实现报告全文）。其中 4 条中等：
  - 交回出错时回退发布附言；
  - “已结束”判据接受仍在写出的消息；
  - 多次交回只发布最后一次；
  - 新测试守不住关键判据。
- **修复做了一部分就被停下**，没有重跑快速层或 check。分支上的代码不能直接用：须逐条修完 13 条，再把关、提交到 `lightweight-flow`。

**第 0 步余下的事**（M8.1 提交之后）
1. 如果 M8.1 改了装置版本或审计规则，而 `verify-author-selftest` 比对 run.json 中的版本，就按 M8.1 写明的方式只重建盲测运行目录与 packet 根目录，不动实例。
2. 重跑 `verify-probes`：已有 3 个探针的首条记录晚于 run-01-blind 创建时间，仍然有效。
3. 做一次真实作者自测：`server/tests/lightweight/scripts/m8SelftestPacket.ts` 新建自测运行，然后 begin → claim → Agent 工具逐字发送 → publish → audit → audit-final，最后 `verify-author-selftest`。
4. 启动服务，依次运行：

   ```bash
   node tools/lightweight/blind/prepare-run.mjs services-command --target <实例>
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target <实例>
   node tools/lightweight/blind/prepare-run.mjs verify-first-call --target <实例> --task <lw-id>
   ```

   第一条打印 `services.ps1` 的启动命令；最后一条在首个调用到达后运行。

### 重要：盲测作者只能由 Claude Code 会话派发

盲测的作者是 **Claude Code 的 Plan 型子 agent**，由协调者（一个 Claude Code 会话）用 Agent 工具在前台逐字派发。作者模型必须等于 `run.json` 的 `authorModel`（`claude-opus-5-5`），调用记录里的模型标识 `blind-relay/claude-opus-5-5-plan` 才如实。

**Codex 无法派发这种作者**。计划 M8 第 2 项明确排除 Codex fork 作为作者。因此：
- **Codex 能直接做的**：离线实施里程碑。包括 M8.1 收尾、中继结束原因旁路（第 5 节）、M10a、M11a、M12a、M13a、M14a、M14b、M16a、M16b。
- **Codex 做不了的**：实跑里程碑需要 Claude Code 协调者会话，或由所有者另定方案。包括 M9、M10b、M11b、M12b、M13b、M15、M17，以及第 0 步的探针与真实作者自测。
- 计划按竖切把离线里程碑与实跑交错排列（M9 → M10a → M10b → …）。Codex 先做离线部分时，要与所有者确认顺序：可以把后续 a 段离线工作提前，实跑集中留给 Claude 协调者。

## 5 所有者的决定与待决事项

- **2026-09-26 所有者同意“结束原因旁路”**（计划第 7 节第 6 行）。当时的问答如下：
  > 问：要不要给中继加“结束原因旁路”？
  > 答：“同意。”

  ~~**尚未实现**~~ **2026-09-27 已实现**（M8 后遗留清扫 relay-bypass 批；映射只让 `deliveredPart: head` 以 `length` 交出，缺开头的形态照旧以 stop 交出并逐请求列出，见 `blind-procedure.md` 第 5 节“结束原因旁路”）。原要求如下：
  - 在 `tools/live-api-relay.mjs`（及 `live-relay-response.mjs`）加 opt-in 开关，**默认关闭，只在盲测实例开启**；
  - 装置遇到作者截断（`stop_reason` 为 `max_tokens` 等，装置已能识别，见 `blind-procedure.md` 第 5 节 “stop_reason 与输出上限”）时写出标记，中继据此返回 `finish_reason: "length"`，引擎走续写链；
  - 改后跑 runtime-policy 测试（`npm run check` 中包含），并更新冻结登记与规程；
  - 这是 M13b、M17 的前提。

  注意：Claude Code 自己会在作者输出触到上限时插入 “Output token limit hit. Resume directly …” 让作者续写。所以作者侧的截断形态较复杂，装置已把这些形态归类。设计旁路时，要决定哪些形态映射为 `length`。
- **2026-09-24 所有者授权“所有细节，你来决定”**。此后各里程碑的细节决定都由 Claude 按授权作出，并在实施记录各节标注“用户可推翻”。其中较实质的几项：
  - 快速层并发 12；
  - Stop 按钮对 lw 任务改接 cancel；
  - New Project 在已打开项目时先显示目标表单，另加 Create Task 按钮；
  - D1(b)：严格形式的 packet 内 shell 读取记为通道差异；
  - F2/F8：干净的放弃尝试可以通过；
  - 作者类型用 Plan。Plan 的系统提示要求回答以 `### Critical Files for Implementation` 收尾，这是常设通道差异 `author_system_prompt_guidance`。
- **仍待所有者决定**（计划第 7 节）：
  - 第 8 行：M17 的论文；
  - 第 9 行：真实供应商短测，默认不加；
  - 第 11 行：是否默认化新流程，默认不默认化；
  - 第 7 行：默认化之前主实例保持现状。
- **所有者本人尚未审阅的停点材料**（2026-09-27 M8 后第二轮清扫补，分诊 C1 与 M7-30；实施记录末节“第二轮清扫”）：M4 停点三项与 25 项界面元素；M7 停点的检查登记 v1 全文（`check-registry.md`）、提示 diff 0.2.0 → 0.3.0 与能力说明对照（`output/lightweight-impl/M7/flow-prompts-0.2.0-to-0.3.0.diff`、`tool-capability-0.2.0-to-0.3.0.diff`）、两份样例 PDF（`output/lightweight-impl/M7/reading-pdf/`）。各项已由协调者按 2026-09-24 的委托裁定，0.3.0 是开发基准，所有者可推翻；分诊建议在下一个所有者接触点（最好在 M9 首跑前，最晚 M16a）交一份合并审阅包。

## 6 测试与把关的标准做法

- **server 全套**（约 25 分钟）：

  ```bash
  PATH="/d/texlive/2026/bin/windows:$PATH" npm --prefix server test
  ```

  - 经 `tools/lightweight/run-test-layers.mjs` 依次跑旧层（5583 项，M8 时 5543 通过、0 失败，其余为跳过）和轻量快速层。〔2026-09-27 补注：拆层后依次跑旧层、快速层、盲测层三层，一层失败不影响其余层运行，末尾各报退出码。〕
  - **PATH 必须以 TeX Live 开头**：Git Bash 默认会先找到 `/mingw64` 的 Xpdf pdftotext，导致一个 CJK 测试失败。
- **轻量快速层**：`npm --prefix server run test:lightweight`，经 `tools/lightweight/run-quick-layer.mjs` 运行，并发 12，预算 2 分钟，末行报墙钟。M8 时 1385 项、约 90 s。〔2026-09-27 补注：M8.1 之后快速层逼近 2 分钟，M8 后遗留清扫把盲测装置的测试文件 `tests/lightweight/blind*.test.ts` 拆为单独的盲测层 `npm --prefix server run test:lightweight-blind`（同一运行器，`--layer=blind`），server `check` 与 `test` 都照跑，没有删测试；见 `acceptance-procedure.md` V1 行。两层各自对照 2 分钟上限，这是协调者按委托对计划“快速层 ≤2 min”口径的改变，所有者可推翻；两层在 `check` 中串行运行，合计已超过 2 分钟（docs 批 100.5 + 22.4 s，审查复现 113.3 + 21.0 s）。按层计还是按合计计，待 M16a 预算定稿；在此之前停点另报两层合计。只跑 `test:lightweight` 不含盲测层，改动盲测装置后两层都要跑。〕
- **V2 层**（真实 XeLaTeX）：在 `server/` 下运行 `npx tsx --test "tests/lightweight/v2/*.v2.ts"`，约 3–5 分钟。
- **浏览器层**：`npm run test:lightweight-browser`，无头 msedge，74 项，其中 2 项按 M11a 跳过。
- **其余**：`npm run check`（含 lint、tsc 四套、check:prompts、check:lightweight-flow、runtime-policy、快速层〔2026-09-27 补注：快速层之后再跑盲测层〕）、`npm run build`、根目录 `npm run test:startup`。
- **release:prepare**：新增或修改 `tools/*.mjs` 或 server 源码后，必须先运行 `npm run release:prepare` 重生指纹，否则 check 失败。
- **已知偶发项**：见 `acceptance-procedure.md` 末节，~~例如 `v4AutomaticExtension` 在全量并发时偶有 revision 冲突，单独重跑可过~~。〔2026-09-27 更正：`v4AutomaticExtension` 的 revision 冲突已修（M8 后遗留清扫 A0.3）。根因在测试自身的时序，测试文件不在冻结登记内（冻结的只有被测的 `server/src/v4/automaticDriver.ts`，未改）；末节该行已标为已修，此后再出现即按回归处理；末节另一行是 Git Bash 下 pdftotext 的环境项。〕
- **测试环境约定**：
  - 测试只绑 127.0.0.1 的 0 端口，不用 5173–5177、8788–8791、9803–9806；
  - 不联网（`server/tests/offline-audit/deny-network.mjs`）；
  - 新文件用 LF，`.gitattributes` 对 lightweight 目录设了 eol=lf；
  - 临时目录各用独立的，只删自己建的；
  - 自己起的进程（含无头 msedge、xelatex）结束后要杀掉。
- **流程定义修订**：改提示、登记或定义后，按 `flow-revision-procedure.md` 跑全项（生成 + `--check`、中性扫描、提示承载、如实作答、登记双向一致、导出 diff），并按规程升版本号。
- **整进程冒烟**：`tools/lightweight/instance/deploy.mjs` 只接受 `<repo>/output/` 下的目标，这是有意的保护。开关开、关两轮的做法见实施记录“M6 把关”“M7 协调者停点把关”两节。

## 7 做法上的经验（供参考）

- **每个里程碑的做法**：实现 → 3 个视角审查 → 每条发现 2 名核查者（一名读代码、一名尝试复现）→ 修复 → 独立逐条复核（最多两轮）→ 协调者全套把关 → 写实施记录 → 提交。各里程碑都查出 26–34 条被确认的真实缺陷，复核又抓到过修复带来的回归，这套流程值得保留。
- **本机网络不稳**：断网时长时间运行的 agent 会整段丢失。修复要拆小、顺序执行、失败即停，续跑时再补。
- **隐私**：Claude Code 的 transcript 附件里有用户邮箱。测试夹具只模拟记录的形状，**不要拷贝真实 transcript**。
- **安全检查**：删除命令里用变量拼接的路径会被 Claude Code 的安全检查拦下，要写字面绝对路径。含 junction 的实例目录，先逐个解除 junction，再删除。

## 8 建议的下一步（按顺序）

1. **M8.1 收尾**：从 `wip/m8.1-handback` 出发（或在 `lightweight-flow` 上重做），逐条处理 `docs/lightweight/handoff/m8.1-review-findings.json` 的 13 条。然后把关（快速层、盲测测试、check、全套），提交到 `lightweight-flow`，在实施记录加 “M8.1” 一节。
2. **中继结束原因旁路**（所有者已同意，见第 5 节）。〔2026-09-27 已完成，见第 5 节补注。〕
3. **与所有者确认实跑的执行方**：Claude 协调者会话，还是另定方案。之后按第 4 节完成 M9 第 0 步与 M9 实跑。
4. **离线里程碑**（M10a 起）：按计划各节的“范围 / 验收 / 停点”执行。~~各节“遗留”列出了前面里程碑留给它们的事项~~〔2026-09-27 更正：计划里没有“遗留”节。前面里程碑留给后续的事项记在实施记录各里程碑的“遗留”“仍待协调者确认与遗留”各节，并已汇总到 `docs/lightweight/handoff/open-issues-triage-2026-09-27.md` 第 B 节（按里程碑）；开工前先读这两处。〕例如：
   - M10a：`inherited/` 与版本历史（FP-S06）；honesty 块中用户编辑文件的写法按总章 §4 另写。
   - M11a：Python 执行与 FP-X06/FP-R09；执行程序之前按盘上真实路径再核对一次 `working/` 下的 junction（执行配置保存时已核对，`service/tasks.ts` `realInsideWorking`；执行时须再做一次，spawn 的 cwd 用核对得到的真实路径）。
   - M13a：REVTeX 与表格排版；`format` 块阅读版 PDF 一句的复核（M7 决定 P7 不写回，引入 REVTeX 后按修订规程再判断）；第 25 段删去的“本地另加一节”说明，在 FR 本地结论实现后写回；UI-07 当前稿件入口。
   - M14a：旧任务读取器。

## 9 证据位置

- 各里程碑证据：`output/lightweight-impl/M0…M9/`（git 忽略），含日志、截图、冒烟回执、审查证据。
- 实例与盲测运行：`output/lightweight-validation/`，包括 m1-baseline、m6-smoke*、run-01、run-01-blind。
- 早期接手材料：`output/claude-takeover-20260924/`，包括接手基线快照与总章修订草稿。
- 旧的 Codex 交接：`.codex-tmp/data-discovery-increments-20260923/NEXT-CODEX.md`。其中的“来源发现 / 增量额度”方向已按总章搁置（决定 D10），相关代码原样保存在 C1 `4619172`。
