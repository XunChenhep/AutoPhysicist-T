# AutoPhysicist v4 — 流程可答性审计与修复，交接给 Codex

交接时间：2026-09-20
交接人：Claude（上一任操作员）
引擎路径：`E:\示例\autophysicistv4`（**非 git 仓库**，改动无版本控制，务必先备份）

---

## 0. 一句话说明这项工作

引擎用 25 个站驱动一篇论文的完整研究流程，每一站由一个语言模型（API 作者）回答，**它只能看到那一站的 prompt，看不到引擎源码**。

这项工作在测一件事：**每一站的 prompt，是不是真的能被一个只读它的人答对。**

答不对的原因不是模型笨，而是 prompt 本身有缺陷：字段没定义、规则自相矛盾、validator 强制的规则 prompt 从没说过、或者提示推荐的写法 schema 根本不收。这些缺陷会让诚实的作者被拒、或者更糟——**静默写下一个没人核对的假记录**。

---

## 1. 当前状态

### 引擎

- 已落地 **6 个修复包（21–26）**，共关闭约 **69 条缺陷**
- 全部验证通过：`tsc 0` / `lint 0` / `check:prompts 0` / `release:prepare 0` / **测试 4867 通过**
- **唯一失败**：`XeLaTeX preserves Chinese metadata`（`literatureReportPresentation.test.ts`）—— 这是**预存在的本地环境问题**（缺 Fandol 中文字体），我用备份源码实测过基线上同样失败，**不是回归，不要去修**

### 正在进行：包 27（未完成）

- 37 条 CONFIRMED + 2 条生产缺陷
- **3 个分析 agent 和 3 个对抗 agent 已完成**，结果在 `C:\Users\userx\AppData\Local\Temp\claude\F--\0cd08ed2-22a1-49e1-9148-98bfe42d5fca\tasks\wm9717l4j.output`
- **`refute:consistency` 和 `final-gate` 因网络错误失败**，已用 `resumeFromRunId` 重跑但未出结果
- 脚本在 `C:\Users\userx\.claude\projects\F--\0cd08ed2-22a1-49e1-9148-98bfe42d5fca\workflows\scripts\fix27-final-confirmed-wf_eaa3b10a-97d.js`
- **包 27 的补丁一条都没落地**，引擎处于包 26 完成后的状态

### 研究 run

`v4-75d8565c-3c06-75fe-5225-ac838c7331f2`，状态 `terminal: evidence_insufficient`，25 站全部有定论。这是一次**诚实终止**，不是崩溃，保留作为证据，不要动它。

---

## 2. 核心工具：离线审计 harness（这是最重要的资产）

### 它解决什么问题

真实 run 只能审计它的科学**恰好走到**的站。我们那个 run 的推导评审诚实判了 `inconclusive`，于是整条代码生成轨道被跳过；证据综合把主张全 blocked，manuscript 轨道也被跳过。**六个站永远走不到，而且这是结构性的——越诚实的 run 越走不到。**

harness 用引擎**自己的测试 fixture** 造出任意上游状态（包括诚实 run 拿不到的"评审通过"），再调**引擎真正的** `manualResearchProtocol.prepare()` 生成真 prompt。

```bash
cd C:\Users\userx\AppData\Local\Temp\claude\F--\0cd08ed2-22a1-49e1-9148-98bfe42d5fca\scratchpad
python run-harness.py <stageId>
```

输出：`harness-prompt-<stage>.txt`（真 prompt）+ 结构检查 + 如果存在答案文件则做 **validate 回放**。

- 源码：`scratchpad/harness.mts`
- 运行器：`scratchpad/run-harness.py`（**临时投放到 server/ 执行，用完即删**，所以 `eslint .`、release 指纹、测试 glob 都看不见它）

### 调通它踩过的坑（别再踩）

1. **九个 policy 不绑就静默丢 guidance 段落**：`forwardRuntimePolicy`、`responseRecoveryPolicy`、`stageContinuityPolicy`、`evidenceIntegrityPolicy`、`contextEconomyPolicy`、`flowHardeningPolicy` + 三个 assessment policy。少绑一个就生成"看起来正常"的缩水 prompt，审计它等于白干。**引擎自己的 `v4PromptShapeInvariant` 测试有同一个盲点。**
2. **`program_execution` 不是作者站**（引擎执行，证据以 receipt 进），下游 `computation_review` 按 id 引用它 —— 必须 `artifacts.push(researchFixtureReceipt(artifacts))` 手工注入。
3. **两条分支的 envelope 不同**：native 分支用 `AUTHORITIES`，classic 分支用 `LOSSLESS_RESEARCH_CONTEXT`。检查两者其一即可，写死一个会误报。

### 它测不了什么（别越界用）

- ❌ **预算压力**：fixture 只有 9 个工件 53KB，真 run 是 25 个 748KB，上下文压缩/窗口收窄机制根本不触发
- ❌ **修复轮路径**：只产生首次作答，没有 `REJECTED_RESPONSE_DIAGNOSTIC`、scientific-repair envelope
- ❌ **真实科学矛盾下的判断**：fixture 内容是 `q=2r` 这种玩具

**分工：harness 做广度，真实 run 做深度。**

---

## 3. 工作流程（四步，每步都不能省）

### 步骤 1：盲审

用 harness 生成 prompt → 交给盲 agent。**硬约束**：它只能读那一份 prompt，不许读引擎源码、不许读 scratchpad 里其他文件、不许联网、不许起下级 agent。它答完报告"哪些地方只能靠猜"。

参考脚本：`workflows/scripts/audit-fourteen-wf_0f3b46ad-4be.js`

### 步骤 2：验证（**绝对不能省**）

盲 agent 的**误报率是 22–30%**。验证 agent 能看 prompt 原文和源码，逐条判 **CONFIRMED / FIXTURE_ARTIFACT / WRONG**。

拿未验证的报告去修，三成是白工，而且会去"修"本来正确的地方——**修错比不修贵**。

参考脚本：`workflows/scripts/audit-verify-wf_5028d6bd-359.js`

中间那档的边界要划准：**如果规则本身对退化情况没有答案**（"保留冻结的单位"而一个单位都没冻结），那算 CONFIRMED 不算 fixture 伪影。

### 步骤 3：分类

按根因和严重度分批。HIGH 的定义要严：**作者被一条 prompt 从没说过的规则拒绝**，或**静默写下一个假记录**。仅仅是"读起来费劲"不算 HIGH。

### 步骤 4：修复包（3 分析 → 1 综合 → 4 对抗 → 1 终审）

参考脚本：`workflows/scripts/fix26-say-and-unsay-wf_035733e3-def.js`（结构最完整的一个）

落地用 `scratchpad/apply-fixNN.py`（**默认 dry-run，必须 `--apply` 才写入**）。

---

## 4. ⚠️ 两条红线（违反会打爆所有历史 session）

### 红线：`definitionSha256` 可达的任何东西都不许改

`manualResearchProtocol.ts:62-63` 那个 `JSON.stringify` 的输入被哈希，`controller.ts:249` 用它校验每个存储 session，`v4AuthoringGuidance.test.ts` 钉死了字面值 `92457a4d…`。

**哈希覆盖范围（完整版）**：
- enum 值
- 字段 `description`
- **每站的 `scientificInstructions` 散文**（`result()` 存在 `scientificSchemas.ts:43`）
- `requiredInputKinds`、`required`、`minItems`、`artifactKind`
- `RESEARCH_SCIENTIFIC_SCHEMA_VERSION`、`MANUAL_LITERATURE_SCHEMA`、`MANUAL_RESEARCH_LIMITS`
- workflow-definition registry row

**这条红线我写窄过两次**，都是分析 agent 替我补的：第一次只写了"不许改 enum"漏了 description；第二次漏了散文和另外六类。

**所以：给 agent 的简报里一定要加"看到约束该更宽就说出来"。** 两次都靠这句捞回来。

判断方法：`scientificSchemas.ts` 的 sha256 必须始终是 **`47f2420a34dba96e3fd2701d6d5a33cfd6b2da4f9aa6d4289c842e1d3d176d8f`**。每次落地后检查。

**注意**：`compactSchema` 是运行时为展示构建的，**不在**哈希里；`RESEARCH_STAGE_SCHEMAS` 在。改之前务必确认是哪一个。

---

## 5. 八条已知失败模式（写进每个修复包的简报）

1. `required` 标志与它自己的描述矛盾
2. **同一包里两句判据不等价** —— **六个包、六个不同作者、每次都犯**，包括简报明写警告的那几次。**提醒无效，只有对抗环节抓得住。**
3. **把一条注定失败的路线写进消息** —— 作者照做，照样被拒
4. 注释宣称代码没做到的性质 —— 要求每条新注释**引出让它成立的那行代码**
5. 交一个没人执行过的测试字面量
6. grep 字面串，漏掉用宽松 regex 的断言
7. 把条件规则写成无条件
8. 红线写太窄

### 还有一条格式事故（很贵）

包 25 的终审把 `anchor` 填成了描述文字（*"line 124, the tail of the … Verified verbatim, grep -c = 1: <文本>"*），还有一个 `replacement` 是多步配方（*"(i) line 10 becomes: …"*）—— **7 个 anchor 全部 0 匹配**。

**`--apply` 默认 dry-run 挡住了，零损害。**

修法有效：**把失败的具体样子写进重跑简报**（不是泛泛说"格式要正确"），并明确：anchor 只能是逐字字节、必须**数过**唯一、多处改动拆成多条、解释放 `rationale`。重跑后 11 个全中。

---

## 6. 待办，按价值排序

### 🔴 第一优先：结构性根源（杠杆最大，包 27 的分析 agent 发现）

`authoringInstructions[0]` 和 `[1]`（`researchAuthoringGuidance.ts:37-38`）装着**包 22 加的两条自我限定从句**：

> "如果任何文字提到本请求模板没有的 RESPONSE_STRUCTURE 子字段，那一段在这里就不适用"
> "在你这一站声明的任何 obligation 字段里"

而 `manualResearchProtocol.ts:321` 和 `:414` 用 `.slice(3)` **把它们从两条 native 分支全部丢掉**。

**后果**：包 22 花一整包修的"规则点名不存在的字段"，**到不了 12 个 native 站**——恰恰是这次审计出 12 条同类缺陷的那些站。

恢复第一句到 native 分支，**这一整族在 12 站上免疫**。代价 ≈ +330 字符/站，但必须先和 idea 协议的 `fields.missing`（"a field that shape does not contain is not owed here"，同规则的另一种说法）做**去重检查**，否则就是 mistake #2。

### 🔴 完成包 27

37 条 CONFIRMED + 2 条生产缺陷。分析和对抗结果已在 `tasks/wm9717l4j.output`，只差终审。两条生产缺陷是：

1. **`sourceLocator` 的描述在撒谎**：compactSchema 说 "unresolved 或 not_applicable 行不需要此键"，但 `derivationExecutionContract.ts:269` 只对 `unresolved` 放行，`entryString` 对缺键直接拒 → **not_applicable 行会被拒，而 prompt 明说不会**
2. **`coverageManifest[].evidence` 的 wireShape 渲染成 `[]`**，而 `derivationExecutionContract.ts:177` 只在 `status === "unresolved"` 时允许空 → **展示给作者照填的值，正是 validator 在更常见的 `covered` 分支上拒绝的值**

### 🟡 92 条验证者自己发现的缺陷（未分类）

在 `scratchpad/verify14.json` 的 `missedDefects` 字段里。需要先 triage 出严重度，参考 `workflows/scripts/triage-missed-wf_12f7c137-76c.js`。

上一轮 46 条 triage 的结果是：8 条已被前包顺带关闭、11 HIGH、14 MEDIUM、13 LOW。**先 triage 再动手，能省掉重复修的工。**

### 🟡 4 个站从未审计

`reference_intake`、`source_resolution_digest`、`source_formula_ledger`、`literature_survey`。

`scientificSchemas.ts:134` 抛 `No declared research scientific schema` —— 它们走独立协议（`sourceAssessmentProtocol.ts` / `literatureAssessmentProtocol.ts`）。**harness 需要为它们加对应入口。**

### 🟢 harness 三条保真度问题

1. `computation_review` 的 receipt 注入不完整（validate 报"reviewer 必须收到完整引擎回执"）
2. fixture 没有 literature，所以 `contextEconomy.identityOnly` 恒空
3. fixture 没有 figure，`manuscript_draft` 的 figure locator 解析不了

### 🟢 被红线挡住的

- `manuscript_review` 的 `findings[].severity`（四值枚举，正确修法要动 schema）
- `journal_fit_review` 的 `candidateAssessment` 是二值，而 `content.status` 和 `dimensions[].status` 各有第三个值

这两条需要用户决定是否值得付"历史 session 读不出来 + 重算所有钉死哈希"的代价。

---

## 7. 常用命令

```bash
# 完整验证（改完引擎必跑这一串）
cd E:\示例\autophysicistv4
npx tsc -p server/tsconfig.json --noEmit
npm run lint
npm --prefix server test          # 4867 通过，1 个 XeLaTeX 预期失败
npm run export:prompts            # docs catalog 内嵌源码全文+SHA256，不跑会 stale
npm run check:prompts
npm run release:prepare           # 不跑前端会判定"不同步"，网页打不开
```

**重启服务**（改了 `server/src` 之后）：

```bash
npm run dev    # 三层进程树
```

坑：`TaskStop` 只停最外层 npm，**8788 / 9803 / 5174 会残留**，必须 `netstat -ano | grep LISTENING` 找 PID 再 `taskkill //PID <pid> //T //F`。前端在 **5174**（不是 5173），而且 vite **启动时读 release snapshot**，只重启后端不够。

---

## 8. 几条操作教训

- **后台任务包成 `(cmd > log; echo "EXIT=$?" >> log)` 时，任务报告的 exit code 是 `echo` 的 0** —— 必须读日志里的 `EXIT`
- **heredoc 会吃掉一层反斜杠和反引号** —— 写含 `\n`、`` ` `` 的 python/TS 片段时改用 Write 或 Edit 工具
- **workflow 脚本没有文件系统访问**（`require('fs')` 会崩），但**它派出的 agent 有** —— 大数据让 agent 自己读，脚本只传路径
- **workflow 脚本是纯 JS**，模板字符串里的裸反引号会导致 parse error
- **给 agent 的只读约束真的有效**，前提是同时给出**默认 dry-run 的脚本骨架**，而不只是说"不许碰"。早期有两次 agent 越界改了 live src
- 每次落地前后都对 `server/src` 做 sha256 基线核对

---

## 9. 判断"可以开真实 run 了"的标准

这是上一任操作员被交代的最终目标。我的判断标准是：

1. 包 27 落地 + 第一优先的结构性修复完成
2. 92 条 missed 至少 triage 完，HIGH 的修掉
3. 4 个未审计的站补上
4. 全部验证通过，且**用 harness 重新生成所有站的 prompt，确认每站字节增量可控**

**还没到。** 目前六个包关掉 69 条，但 92 条未分类、4 站未审、结构性根源未修。

在那之前开真实 run 的问题是：**引擎还在密集改动，出了问题不好归因**。等这些做完再开，端到端验收才有意义。

---

## 10. 关键文件索引

| 路径 | 内容 |
|---|---|
| `scratchpad/harness.mts` | harness 源码 |
| `scratchpad/run-harness.py` | harness 运行器 |
| `scratchpad/apply-fix2*.py` | 各包的落地脚本（默认 dry-run） |
| `scratchpad/backup-fix2*/` | 各包落地前的文件备份 |
| `scratchpad/audit14.json` | 14 站盲审原始报告（123 条） |
| `scratchpad/verify14.json` | 14 站验证结果（87 真 / 92 漏报） |
| `scratchpad/conf14.json` | 87 条 CONFIRMED |
| `scratchpad/batch7.json` | 包 27 的 37 条 |
| `scratchpad/harness-prompt-<stage>.txt` | 各站当前 prompt（可重新生成） |
| `tasks/wm9717l4j.output` | 包 27 的分析+对抗结果（终审缺失） |

scratchpad 完整路径：
`C:\Users\userx\AppData\Local\Temp\claude\F--\0cd08ed2-22a1-49e1-9148-98bfe42d5fca\scratchpad`

workflow 脚本目录：
`C:\Users\userx\.claude\projects\F--\0cd08ed2-22a1-49e1-9148-98bfe42d5fca\workflows\scripts`
