# 盲测规程（轻量前进流程）

2026-11-04 前瞻性协作诊断：新的接单驱动可在派发前的原 dispatch 记录声明 `terminalDiagnosticContract: "terminal_incomplete_packet_no_answer_v1"`。正常完整答复仍按原两路径交回和原始字节发布合同处理。若工作进程不能读完请求包，只能保存严格的不完整 ACK（原五个字段、实际连续 parts 前缀、两项 joined 验证均为 false），不写答复或部分答复；其真实最终文本须是唯一 JSON 技术诊断，含 `schemaVersion: "cooperative-author-terminal-diagnostic-v1"`、`outcome: "no_deliverable_answer"` 及原 taskId/callId/stageId/requestSha256/acknowledgementSha256。接单驱动原样保存并转交实际收到的完整宿主 completed 结果，由既有 `publishCooperativeAuthorFailure` 核对身份、原字节和共同独占发布门。它只授权既有第3版策略的同阶段普通作者替补，和其他救助共用最多三次及累计调用、时间和预算；不生成科研内容，不把处理量或费用记成零。

该入口不是宿主事件监听器。没有实际完整终态结果、只有状态摘要或旧式两路径交回、ACK 单独存在、出现答复/部分答复/冲突或原调用已结果未知时，均不能据此自动重发。匹配的终态无答复声明不能靠后来改写 ACK 而变成可发布答复；证据变化保留为冲突，不授权救助。旧容量失败分支的约束保持原样，旧任务、旧拒收和未知调用不追认。中性本地中继回归只能证明事件进入既有适配器后的结算和恢复，不能证明真实宿主已能无人观察地发现或订阅事件，也不证明 OS 沙箱、完整空白上下文或科学结果正确。

真实协作宿主的发现验证须另留实际工具回执：现有接单控制器只观察预派发绑定的工作进程，将宿主返回的单工作进程完整终态对象原样保存，再调用既有发布入口。不得从最终文字自行包装一个宿主事件，不得将整个 agent 列表筛改成伪造回执；若宿主提供按工作进程过滤的查询，使用该查询的完整返回值。中性故障测试应记录派发、实际观察、终态结算、同阶段普通替补、预算与计时、重复通知及正常关闭。它验证的是该接单控制器的自动观察与转交，不能扩称为网页或服务器已独立常驻订阅桌面宿主，也不能把中性替补答复记为科研验证。

v3重复读取兼容的事件边界：被去重的重复读取及其首次完整读取的调用、结果和机械继续链，必须全部位于作者初始派发之后、唯一最终答复之前。不能借投影隐藏派发前读取、最终答复后的额外动作或跨越最终答复的异步收尾；这些情况仍拒收。

模拟盲 API 的只读接收兼容（2026-10-29，前瞻性规则 v3）：`tools/lightweight/blind/subagentPacketAudit.mjs` 提供纯审计视图，供新的模拟接收 adapter 显式调用；它不派发作者、不执行命令、不重试、不自动修复，也不替换下面的历史装置或 Native CLI 审计。只有当前 packet 目录内的字面 `Get-Content`、完整且确定仅为缺失路径的诊断，才可作为有原始位置/hash 的失败技术读取保留；失败不计作已读，所有登记文件的首次成功覆盖仍须真实完整、按序。已完整读过的同一登记文件最多再成功读取一次；返回全文必须经既有换行规范化后与第一次完整返回相同，重复调用、结果及异步继续记录均须通过机械元数据检查，并保留原始行位置/hash，才从审计投影去重。偶发合规重复不要求作者自行拒答，作者仍须继续读完未读文件；它不替代漏读，不产生补读或重试。接收 adapter 必须对该投影继续核验完整读取、身份、父子派发、唯一完整原答复、hash 和一次性接收回执，不能把原始工具调用数直接当作首次覆盖数。越界路径尝试、外来字节、未知错误、命令执行、截断、前跳覆盖、超出重复上限及未完成操作仍拒绝。异步读取的原有每次64个机械继续回执上限不变。日期更新只允许逐日推进、时区与文件系统/权限原字节不变、可选 cwd/shell 不变的同一作者请求内元数据；任何附加指令仍拒绝。原始 transcript 和答复不改，审计投影与排除原因分别登记；规范化完整相同不冒称原stdout字节天然相同。模拟通道不声称 OS 沙箱或完整空白上下文的机器证明。新规则不追改旧请求及其失败判定；旧漏读后拒答、兄弟目录越界错读等失败均保留，不因新规则而转为通过。

- 文档身份：AP-BLIND-PROCEDURE-V4-LIGHTWEIGHT，v0（M8，2026-09-26；同日按 M8 自测与探针的真实 transcript 修订第 4、6、9、10、12 节；又按 M8 审查第 1 批修订第 2、3、4、5、6、8、9、10、12 节：packet 根目录、按登记内容核对读取、记录整体写出与中断恢复、部署核验门、Read 行宽实测、离线自测判据；再按 M8 审查第 2 批修订第 1、2、4、5、6、8、9、10、11、12 节：作者系统提示中的格式指导、作者实际模型、Workflow 派发、派发早于 claim、全部项目目录的 transcript、运行锁、中继 pending 与引擎调用对照、部署核验的测试；再按 M8 审查第 3 批修订第 2、4、5、6、11、12 节：begin 与 intake 的中断补记、输出上限续写、Workflow 续跑时的双消息开头、搜索根核对、补派等待期、放弃没有回答的作者尝试、中继记录对账、协调者保存的请求副本与作者 transcript 副本；再按 M8 审查第 4 批修订第 2、4、5、6、7、11、12 节：链尾锚点与链外记录文件、实跑时 `next` 核对中继的等待、前台派发与后台作者、Claude Code 写入的 API 错误与 isMeta 提示（中途截断后续写或重写、安全分类器拦截、其他会话发来的消息）、canary 也查 user 与 isMeta 消息；再按 M8 复核第 1 轮修订第 6、8、9、10、12 节：Grep content 结果逐行比对登记内容、M9 第 0 步的两项作者核验 `verify-probes` 与 `verify-author-selftest` 进入 `claim` 门、活腿不是真实作者自测；再按所有者决定修订第 2、6、10、11、12 节：D1(b) 严格形式的 packet 内 shell 读取、其输出与登记内容相符时记通道差异 `packet_shell_read`，F2/F8 放弃的尝试都干净时请求照常可以通过；再按所有者决定的复核修订第 2、3、4、5、6、10、11、12 节：放弃的尝试须静止、放弃后写的部分由 `audit` 进链、audit-final 不比进链审计宽松、交回另记发现，副本不取在记录中途、不可读的行判不通过，错误结果只放行工具自己的形式、拒绝与 hook 文字计操作者输入，附件、工具结果旁的文字与 assistant 块纳入审计与 canary，严格形式只接受可打印 ASCII 与 PowerShell 整词、packet 根目录须为 ASCII，预览须可能真实，失败的 shell 读取另立规则 `shell_read_failed`，审计规则版本 `auditRulesVersion`；再按所有者决定复核第 2 轮修订第 2、6、12 节：未结束的放弃尝试只在原文件仍在时才算静止，进链审计判它已静止不再算数；保存结果的文件名钉为 Claude Code 的形式、作者会话须已知、预览须有 1,000–2,000 个字符；审计规则 v4；再按 M8.1（M9 第 0 步读到的真实探针 transcript）修订第 1、2、4、5、6、8、9、11、12 节：SubagentHandback 交付通道——回答取最后一次交付成功的交回消息，其后的文字只是附言；后台只凭 `requestShape` 判定；没有 stop_reason 的最后一条消息只凭父会话记下的 Agent 调用已完成才算结束；交回调用不算污染；`verify-probes` 用同一抽取；`reinit-blind-run`；审计规则 v5；再按 M8.1 复核第 1 块“发布哪段文字”修订第 5、6、11、12 节：交回的错误结果只认 Claude Code 在调用执行之前给出的形式，其余判读不清；交回全部失败或被截断时不回退到最终消息；交付成功却可能不是作者完整报告的五种情形不发布；被截断的交回算作回答的开头；再按 M8.1 复核第 2 块“已结束”修订第 2、4、5、6、11、12 节：交回之后的附言不以 `end_turn` 结束时要父会话的完成记录，排队送来的附件算要求作者继续，父会话的记录只证明读到它时未变的 transcript，交回已交付的尝试不放弃而关闭，没有 stop_reason 的最终消息只对核对过截断处理的 Claude Code 版本发布，审计比对发布作者的原文件与进链副本；再按 M8.1 复核第 3 块修订第 2、5、6、8、9、12 节：SubagentHandback 提示只认整段固定文字，多出或改动任何字符即计操作者输入（只以其开头相似的文字在没有 `requestShape` 的作者上仍算后台迹象）；作者 transcript 中不属于作者自己的记录（别的 agent 的、没有 agentId 的、不是 sidechain 的）使它不发布、不放弃、审计记发现，发布之后原文件中出现同样记发现，探针也因此不算有回答；`reinit-blind-run` 动手之前先按 `init` 自己的核对检查旧设置，不通过即什么都不改，之后的步骤失败时自动还原；再按 M8 后遗留清扫 relay-bypass 批（2026-09-27）修订第 5、6、8、11、12 节：所有者 2026-09-26 同意的中继结束原因旁路已实现——中继加 opt-in 开关（默认关闭，只在新准备的盲测实例开启），装置只把从头开始、在末尾被截断的回答（`deliveredPart: head`）经旁路标记交给中继返回 `finish_reason: length`，缺开头的形态照旧以 stop 交出并列入 `truncatedDeliveries`；审计规则 v6；同日审查后第 3 块修订第 5、6、8、11 节：中继命令行开关以空格隔开取值时不启动，`blind.mjs` 的开关带值即拒绝，`verify-instance` 读不出 `run.json` 即不通过、盲测运行目录不存在时不记录，audit-final 按引擎记下的结束原因划分 `lengthDeliveries`，另列 `lengthNotRecordedByEngine`；同日 M8 后第二轮清扫更正第 7 节发给作者的消息的形状（未实测，只见过交回的两种形状），第 12 节补登这一条已知限制，M8-16；同日第二轮清扫复核在第 12 节补登保存为文件的 Grep 结果没有可复核的真实样本，M8-18；同日按 M9 第 0 步所有者决定 D1(b′) 修订第 6、11、12 节：不具严格形式、但完整解析为只读程序以 `;` `&&` `||` `|` 与换行连接、触及的路径都是本请求 packet 中登记的文件或目录的 shell 读取，记通道差异 `packet_shell_read_unverified`（输出不比对），不算污染，audit-final 列出 `packetShellReadsUnverified`；审计规则 v7；同日审查后修订第 6、12 节：`uniq`、`xxd` 的 glob 操作数、带开关的 `printf`、`sort -S`/`--buffer-size`/`--parallel`、PowerShell 的非标量属性、跟在 `Get-Item`/`Get-ChildItem` 之后不带路径的 `Format-Hex`/`Select-String`、以 `~` 开头与带 `::` 的路径、原型键参数一律拒绝，威胁模型一句按实现改写，第 12 节补登 `sort` 的临时文件、管道对象与读目录；规则版本仍为 v7；同日复核后修订第 6、12 节：`printf` 格式中的 `%n`（它同样给变量赋值）与 `sort -m`/`--merge`（多于 16 个输入时经临时文件合并）一律拒绝，`sort` 何时写临时文件按本机实测改写；规则版本仍为 v7；M9 之后按审计规则 v8 修订第 6、7、11、12 节：组合形式在 Bash 中另认只读的 awk、comm/cmp/diff/paste/join、sed 的 `s` 命令与不带 `-n` 的 sed、恰好到 `/dev/null` 或 `/dev/stdout` 的标准输出重定向（`2>&1` 只能与之同在）、命令本身也是 packet 内组合读取的 `<(…)` 与 `name=$(…)`、不能当路径用的 `"$name"`、单引号内的非 ASCII 字符；在 Bash 中只有视 `cd` 为成功才成为组合读取的命令，其进 packet 的 `cd` 视为成功（`cdAssumed`，输出显示该 `cd` 的报错时判污染）；Claude Code 的 `[handback-send-enforce]` 提示按整段文字认定为它的提示，不计操作者输入；PowerShell 与严格形式不变）；M9 复核后修复（2026-09-28，规则仍为 v8：v8 尚未写入任何审计）在第 6 节第 6 条、审计规则版本一行与第 12 节补：视为成功的 `cd` 不得带重定向（`2>/dev/null`、`>/dev/null 2>&1` 会让它的报错到不了输出），并写明真正的保证是 packet 全程在位的不变式，输出中的报错只是第二道核对。再按 M10a part A（M9 缺陷 H3、H4、H5 与审计次序；2026-09-28）修订第 4、6、11、12 节：审计规则 v9——答案开始之前只有思考的消息被输出上限截断、之后答案完整交出的，记信息性通道差异 `author_thinking_cut_before_answer`，不列入 `truncatedDeliveries`；作者上下文被 Claude Code 压缩的，记通道差异 `author_context_compacted`（写明证据行），阅读覆盖标为不能证明整读，压缩摘要不计操作者输入、照查 canary；每个请求的 `timing` 分列排队到认领（协调者轮换的等待）、认领到作者开始、作者自身耗时；audit-final 在服务运行、中继 idle 时、停服务之前做。再按 M10b 准备（2026-09-28）修订第 1 行“装置”“测试”、第 6、8、12 节并新增第 13 节“M10b 部署（带入任务）”：`prepare --carry-from --carry-task` 把早先实例的一个任务与共享缓存带入新实例（前提不满足即具名拒绝、什么都不建；只复制两棵树、逐文件核对 sha256；`carry-manifest.json` 列出文件与该任务的全部引擎调用）；审计规则 v10——带入的调用另列 `engineCalls.carried`，不计为未绑定，其调用目录的文件被改、缺失或多出即不通过，本运行的请求永不绑定带入的调用（intake 与 claim 拒绝，审计记发现 `engine_call_carried`）；`verify-first-call` 不计带入的调用；新增 `declare-limit`、`probe-inspire`；`harnessVersion` 不变（`run.json` 的 `carriedCalls` 是追加字段）；再按 M10b 准备复核修复第 2 批（2026-09-28）修订第 12、13 节：带入时按要复制的字节现算早先 audit-final 核对过的交付（回答等于进链的回答、状态 received、结束原因相符），目标、新盲测运行与其 packet 根目录都不得是、包含或落在早先实例或早先盲测运行之中，盲测运行只建于不存在或空的目录（`init` 同样），第 12 节更正“重算须早先实例的中继在线”；再按 M10b 准备复核修复第 3 批（2026-09-28）修订第 12、13 节：早先盲测运行中任何一份 audit-final 记录读不出、不是 audit-final 报告或没有可解析的 auditedAt，或留有 audit-final 写入中断的暂存文件，即无从判定哪一份最新，拒绝带入；静止判断读到的文件在求 sha256 时须字节不变，判断之后新出现的意图、工具操作、调用目录与引擎锁都拒绝；复制时源文件读不出按 `CARRY_SOURCE_CHANGED` 拒绝；再按 M10b 准备复核修复第 4 批（2026-09-28）修订第 12、13 节：自身带入过调用的盲测运行不能再作为带入来源（链式带入未实现，先以原因拒绝；各段实例的部署办法见实施计划 §5.1），`cleanup-dry-run` 只删确属这次演练的盲测运行，`prepare` 拒绝包含实例的 `--blind-run`，`probe-inspire` 经部署后构建自己的获取客户端发出请求；再按 M10b 准备复核修复第 5 批（2026-09-28）修订第 13 节：带入的复制在导出之前暂存于目标旁边，导出之后只做一次改名，改名失败具名（`CARRY_COPY_FAILED`）；目标须不存在或为空目录；导出之后的失败写明留下的目标与收拾命令，新增 `abandon-prepare`；`declare-limit` 发送之前核对后端即本实例，PUT 抛出时照常记录；`probe-inspire` 不记会引用正文的错误信息；再按 M10b 准备复核修复第 6 批（2026-09-28）修订第 8、13 节：`verify-instance` 另核对 `run.json` 的 `carriedCalls` 恰为准备记录的带入且清单能载入（`runCarriedCalls`），准备记录的 `afterStart` 把作者核验列在开启 Auto 之前；再按 M10b 第 0 步（2026-09-29，Claude Code 从 2.1.281 升到 2.1.284）修订第 5、6、10、11、12、13 节：`credential_org` 附件只在 Claude Code 写出的那一种形状下算它自己的上下文，记通道差异 `claude_code_credential_org`，组织 id 不进任何记录，审计规则 v11；2.1.284 的程序文本对截断的处理与 2.1.281 相同，加入 `CUT_HANDLING_CHECKED_VERSIONS`，SubagentHandback 的结果与错误形式不变；自测 packet 生成器先在空目录中建运行；再按 M10b 第 0 步复核修复第 1 批（2026-09-29，规则仍为 v11：v11 尚未写入任何审计）修订第 2、6、12 节：canary 另查 Claude Code 存在附件记录上的渲染（`rendered`、`renderedInHumanTurn`，Claude Code 重放它们而不重新渲染），`credential_org` 带其中任一即为缺陷 `rendered`，并写明这条是保守的形状规则（`credential_org` 在发往模型之前已按类型丢弃）；类型不是字符串的附件不再被当作已知类型（不再经 `String()` 转换），判污染；含组织 id 与邮箱的原字节副本列全（`author.jsonl`、`abandoned-N.jsonl`、`abandoned-N.at-audit.jsonl`），`abandoned-N.at-audit.jsonl` 是原文件到最后一个换行为止的全部字节；再按 M10b 第 0 步复核修复第 2 批（2026-09-29，规则仍为 v11）修订第 6、10、13 节：进链的审计从不按新规则重写（`audit` 对已 audited 的请求原样返回、什么都不写），自测运行进链的 v10 审计因此留在 v10，协调者只按 v11 做 audit-final 与 `verify-author-selftest`；审计为 v11 之前的抽取补记 `claude_code_credential_org` 一事移入 `run.mjs` 的 `withCredentialOrgDifference` 并补测试；生成器“任务建立之后失败先停任务”补测试）；再按 M10b 第 0 步复核修复第 3 批（2026-09-29，规则仍为 v11，判定不变）修订第 6、10 节：补登缺陷 `not_an_object`（只出现在不经 `parseTranscript` 构造的记录上）与“键只写个数、不写键名”，写明组织与第一条合格记录比较而不是与前一条；生成器的成功一项钉住调用状态恰为 `sent_after_stop`、引擎没有保存回答；再按 M10b 第 0 步后续修复（2026-09-29，规则仍为 v11，判定不变）修订第 10 节：生成器建运行之后的失败报 `SELFTEST_GENERATION_FAILED`，写明重跑须用新的自测目录与新的 packet 根目录、哪些残留可删；收尾先停任务、再结束中继、再有界地等服务空闲（60 s），活腿脚本失败时同样收尾；新增在生成器真实产出上走到 `verify-author-selftest` 的全链测试；再按后续修复的复核（2026-09-29，规则仍为 v11，判定不变）修订第 10 节：`initRun` 写到一半失败同样报 `SELFTEST_GENERATION_FAILED`，写明它已写下的条目与 packet 根目录是否已建，不是这个码的拒绝都没有往自测目录写任何东西；写明防挂起靠的是先结束中继、停任务的作用是让调用记为 `sent_after_stop`；活腿脚本的 canary 记录改为可选的第三个参数，新增 `blindSelftestRoundTrip.test.ts` 在独立进程中跑它的成功与失败两路）；再按 M11a part B（2026-09-29；所有者决定 H1 (b) 与 M10b 缺陷 H3、H4、H6、H7、H9、H11、H12、F8、F10，协调者依所有者委托的范围决定）修订第 1 行“装置”“测试”与第 2、4、6、7、8、12、13 节，并新增第 14 节“M11b 部署（链式带入）”：审计规则 v12——audit-final 的 `passed` 不变，另给 `passedExceptClosed`（`passed` 的其余条件都成立，且每个关闭的请求同时满足三条：引擎调用为 `sent_after_stop`、没有保存回答；`resolution` 为 `retry_after_check`；同一阶段随后的调用由审计干净的请求作答）及逐个关闭请求的证据 `closedRequests`、各条件的真值 `conditions`；`close` 把作者 transcript 进链（`closed-author-N.jsonl`）；阅读覆盖另列经 shell 的行段（输出未比对），Read 的缺口分为 `readViaShellRanges` 与 `notReadRanges`；要求部署核验的运行中，作者所用的 Claude Code 版本不在通过的作者自测记录之中即为发现 `claude_code_version_unverified`；`claim` 的版本闸门（本协调者会话的版本须等于最近一次 `verify-author-selftest` 记下的版本，否则 `DEPLOYMENT_UNVERIFIED`）；链式带入（`prepare --carry-from` 接受自身带入过调用的早先实例，清单逐级核对，关闭请求的调用照原样带入、注明 “closed, not bound”，早先 audit-final 以 `passed` 或 `passedExceptClosed` 为准，v12 之前的记录按同一规则由记录推出，`--carry-task` 只能给一次）；清单记下旧渲染器的阅读版（F8：第 0 步重生成，`verify-first-call` 核对）与没有校验值基线的交付文件（F10：`verify-first-call` 核对引擎的首个基线）；`blind.mjs control`（经实例接口的控制操作，同一步登记操作者输入）与关闭在途请求的标准次序；暂停之前先等在途回答（H12）；整套测试只在实例停止时跑（H9）；再按 M11a 复核修复第 1 批（2026-09-29，发现 idx 17；审计规则仍为 v12）修订第 1 行“装置”“测试”与第 12、14 节：M11b 的程序用实例目录内单独的 `.venv`（第 14 节第 8 步，产品自带的 `tools/bootstrap_python_environment.py --install`，或离线复制），不再指向仓库的 `.venv`，`control --action execution-config` 只发送按真实路径在实例内的解释器（`INTERPRETER_OUTSIDE_INSTANCE`）；新增 `prepare-run.mjs evidence-snapshot`、`evidence-compare`、`verify-archive`，第 0 步第 1 项在开跑前列出冻结证据（run-02 与 run-02-blind 须仍为 `b9cbe2b5…`）、核对只读归档，新增第 14 步在停服务后再核，报告移为第 15 步；再按 M11a 复核修复第 8 批（2026-09-30，发现 idx 22、28；审计规则仍为 v12）修订第 6、12、14 节：经 shell 的阅读另有显示形式 `discarded`（标准输出送往 /dev/null）与 `unverified`（工具结果不按次序含所显示的行），两者都不算经 shell 读过；链式带入把清单所记的更早各级的 audit-final 与清单逐个与盘上的文件比对 sha256，不符即具名拒绝；再按 M11a 复核修复第 9 批（2026-09-30，发现 idx 21、23、26；审计规则仍为 v12）修订第 1 行“装置”与第 4、6、7、12、14 节：`control` 在发出调用之前写下意图（`control-intents/`，链记录的证据），命令在发出之后、进链之前中断时留下的意图由 audit-final（`unchainedRecords.controlIntents`）与 `next`（`check_control`）列出、由下一条 `control` 或 `operator-input` 补记；控制记录写明引擎自己对这次输入的记录（`operatorEvents`：任务 `run/events.jsonl` 中的那一行），`operator-input --engine-event` 登记不经 `control` 的输入；audit-final 把运行创建之后引擎记下的每个操作者输入与链对账（`operatorInputs.engineReconciliation`），实跑时新增条件 `operatorInputsRecorded`；`declare-limit` 的 PUT 在同一步进链；链式带入的 `via[].boundBy` 写作答并绑定该调用（关闭的调用为关闭它）的那一级；再按 M11a 复核修复第 10 批（2026-09-30，发现 idx 15、18、19；审计规则仍为 v12（尚未写入任何审计））修订第 1 行“测试”与第 2、4、6、12、14 节：audit-final 审计关闭请求的作者（`closed-author-N.jsonl` 与关闭之后原文件的增长，规则同放弃的尝试，作者的交回只列出）与该请求放弃的尝试，并判断作者是否迫使关闭（`closeRequest` 另记 `verdictAtClose`）；`passedExceptClosed` 对关闭请求的条件由三条增为五条（`closedAuthorsClean`、`closureForced`），关闭作者计入 canary、操作者输入与作者互不相同；没有作者审计的关闭（本批之前的记录，例如 run-02 的 req-0011）只在所有者按名接受时带入（`prepare --accept-closed-unaudited`）；`control` 在调用发出之后进链失败时以 `CONTROL_NOT_CHAINED`（意图已被别的记录补记时为 `CONTROL_CHAIN_FAILED`）写明调用已发出、实例如何回答、不要重跑，回答记在意图旁（`control-intents/outcome-*.json`），由下一条 `operator-input` 或 `control` 连同回答补记；再按 M11a 复核修复第 11 批（2026-09-30，发现 idx 20、25；审计规则仍为 v12（尚未写入任何审计））修订第 1 行“测试”与第 2、8、12、14 节：`redispatch`（含补完中断的补派）与 `claim` 过同一道派发闸门（四项部署核验与 Claude Code 版本），不通过时以 `DEPLOYMENT_UNVERIFIED` 拒绝、什么都不写；再按 M11b 第 1 次尝试（2026-09-30：run-03 第一个请求的 Plan 作者经自己的 Bash 在本机运行了约 28 个 Python 程序，第 15 节）修订第 1 行“装置”“测试”与第 3、6、8、10、11、12、14 节，并新增第 15 节：中性作答说明 v2（新运行默认，已建的运行保留自己的版本）、审计规则 v13（作者运行程序另立规则 `author_ran_program`，判定不变）、`run.json` 的 `programToolSelftest` 与工具提供型自测（`verify-author-selftest` 另加 `programToolOffered`、`noAuthorRanProgram`，`verify-instance` 另加 `runProgramToolSelftest`）、run-04 的部署；再按 M11b 修复复核第 1 批（2026-09-30，三条发现：工具提供型自测的请求与实例不可比、闸门只凭一个自测作者、`author_ran_program` 标注的误报与漏报；审计规则仍为 v13（尚未写入任何审计））修订第 1 行“测试”与第 6、8、10、11、12、15 节：工具提供型自测改为以 `prepare --carry-from` 的核对与复制把实例带入的任务再带入自测目录，发出的正是实例的第一个请求（只差调用 id；由 run-02 生成的自测请求与第 1 次尝试的 req-0001 逐行比对只差第 5 行），在实例启动服务之前生成；决定 D6 改由派发闸门执行（本运行任一份自测记录的作者运行过程序，之后的自测不再使闸门放行）；单个自测作者的通过写明只是冒烟检查，并预先写定 run-04 中请求受污染时的处置（D7）；v13 版本内更正标注（D8）；M11b 修复复核第 2 批（2026-09-30，三条发现：自测的请求不可比的余项（第 1 次尝试的经过写错、交接未更正）、第 15 节 run-04 的步骤沿用第 1 次尝试的证据路径与 run-03 的名字、`authorRanPrograms` 的关闭与放弃分支及派发闸门两项核对未被测试；审计规则仍为 v13）修订第 6、8、14、15 节：第 1 次尝试的经过按结构计数更正（30 次程序中 22 次含公式样的代码，只有 6 次提到 request.txt）；第 15 节把 run-04 第 1、2a、3、5 步的命令写全（证据列表都在 `M11b\attempt2\evidence\`，`--run`/`--target` 都是 run-04），第 2a 步在派发之前把自测请求与第 1 次尝试的 req-0001 逐行比对；`evidence-compare` 新增 `--root`，列表记下的根与之不符即 `SNAPSHOT_ROOTS_DIFFER`；M11b 修复复核第 3 批（2026-09-30，两条低严重度发现：`command -v python` 被记为运行 python（装置的更正已在第 1 批，本批补齐其余写法与端到端的测试）、要求工具提供型自测的运行上没有测试执行 `claim` 或 `redispatch`；审计规则仍为 v13，装置不改）修订第 6、8、10 节的测试说明；M11b 修复复查第 1 轮（2026-09-30，第 1 批 D6 闸门的回归：自测运行核实不了作者，被当作作者运行了程序，从此以 D6 挡住；审计规则仍为 v13）修订第 8、10、12、15 节：闸门只凭表明本运行的自测作者运行过程序的记录（记录的自测是建于本运行之后的离线运行，且 `authorRanPrograms` 不空）与读不出的记录挡住；`--selftest` 不是盲测运行时 `verify-author-selftest` 在写入之前拒绝，并写明生成目录下的 `run`；再按 M11b 第 2 次尝试（2026-09-30，run-04 按预写规则 D7 停止）修订第 15 节：第 2 次尝试的经过；再按 M11b 第 3 次尝试准备（2026-09-30，所有者决定 Q1–Q4；part A 装置与测试，part B 规程；审计规则仍为 v13，任何已有的进链审计与 audit-final 的判定都不变）修订第 1 行“装置”“测试”与第 2、3、4、6、8、9、10、11、12、14、15 节，并新增第 16 节“M11b 第 3 次尝试（run-05、run-06）部署”：中性作答说明 v3（v2 逐字节加一句：以读文件的工具 Read、Grep、Glob 读本目录的文件，不用 shell，新运行默认），`run.json` 的 `stopGates` 与装置执行的停止规则 D7（任一进链审计判受污染）、D8（关闭再也不能满足 `passedExceptClosed`：作者被中断或收到操作者输入、未迫使关闭、调用已不在途；延伸到被中断的放弃尝试），`claim`、`redispatch` 以 `CONTAMINATION_STOP`、`ACCEPTANCE_LOST` 拒绝，`next` 给出 `contamination_stop`、`acceptance_lost_stop` 与预写步骤（停止之下只 close 加 stop），`close` 在 `closed.json` 中记下 `acceptanceLost`，`verify-instance` 另核对 `runStopGates`；第 4 节标准次序补上截止已过或已不在途的调用的分支；`verify-probes` 与 `verify-author-selftest` 另核对 `noInstructionFiles`（探针与自测作者的上下文没有被注入说明文件）；第 12 节补登 v3、停止闸门、盲性核验与本机待机的限制；第 15 节更正 run-03 作为带入来源的拒绝码（`CARRY_TASK_BUSY`）、D7 第 1 项只是 close 加 stop、修复第 2 次尝试经过中被控制字符损坏的路径 `E:\qa\a533c9b8`，并写明规则 D8 与决定 D8 同号不同义；第 16 节写全 run-05、run-06 两段的每条命令（第 0 步的电源设置只读记录、第 1/14 步加入第 1、2 次尝试的证据根并以已知列表作 `--expect`、第 14 步只读列出 Kernel-Power 事件）；又按第 3 次尝试准备的复核修复第 1 批（2026-10-01）修订第 2、4、6、12、16 节：带 `stopGates` 的运行中有请求已发布、尚未审计时 `claim`、`redispatch` 以 `AUDIT_PENDING` 拒绝，`next` 只给 `audit`、不给 `claim` 与 `rotate`（轮换之后的新会话也先审计，第 4 节第 7 步）；规则 D8 另读关闭中断在进链之前的 `closed.json`、排队或已派发请求不再能收下回答的调用（`unknown`、`no_response_confirmed`）、关闭作者与放弃尝试的记录已定下的不干净（`author_unclean`、`attempt_unclean`，推翻 part A 决定 A4 的前半）以及关闭作者在关闭之后写下的内容；又按第 3 次尝试准备的复核修复第 2 批（2026-10-01）修订第 1 行“测试”与第 4、6、8、12、16 节：带 `stopGates` 的运行中，派发闸门与 audit-final 要求 `verify-instance`、`verify-author-selftest`、`verify-probes` 的最新记录本身写着第 3 次尝试的检查（`runStopGates`、`noInstructionFiles`）为真；规则 D8 另因已发布请求的审计中 audit-final 必定再判出的发现而停止（`audit_findings_permanent`）；第 12 节新增 v3 点名 Glob、Grep 而审计规则 v13 把不带 `path` 的 Glob、Grep 判污染这一限制（待所有者裁定），第 16 节第 0 步要求这一裁定，第 9 步与报告记下作者的 Grep、Glob 用法；又按第 3 次尝试准备的复核修复第 3 批（2026-10-01）修订第 1 行“测试”与第 6、8、9、10、12、16 节：盲性核验另数 `nested_memory`、`relevant_memories` 两种附件所带的文件与文件清单为空而记录存有渲染的 `instructions` 附件，另要求所读的 transcript 记有上下文附件（`contextRecorded`），`verify-probes` 另要求探针只有一个构建并记下它（`oneClaudeCodeVersion`、`claudeCodeVersion`）；带 `stopGates` 的运行中，显示注入的核验记录（或读不出的记录）使闸门保持关闭、不被之后通过的核验取代，探针的构建须与最新自测的相同；又按第 3 次尝试准备的复核修复第 4 批（2026-10-01）修订第 1 行“测试”与第 6、8、12、16 节：带 `stopGates` 的运行中 `verify-first-call` 另核对任务的执行配置写着按真实路径在本实例内的解释器（`executionInterpreterInInstance`；执行配置随任务带入，run-06 从 run-05 带入的写着 run-05 的解释器），派发闸门与 audit-final 要求最新记录写着它为真；第 16 节第 8 步的只读核对改写为 `curl.exe`（Windows PowerShell 5.1 中 `curl` 是 `Invoke-WebRequest` 的别名，原写法不能运行），写法约定补上 `curl.exe`；第 4 节第 7 步已在第 1 批改为先审计、再认领，本批加测试钉住；又按第 3 次尝试准备的复核修复第 5 批（2026-10-01）修订第 1 行“测试”与第 4、6、12、16 节：第 16 节两段第 1、14 步把 run-02 的 packets 根 `E:\qa\879cb561` 单列一份、以已知的 `a9d8e235…` 作 `--expect`（此前与仓库 `.venv` 同列、每段重取基准，两次尝试之间的改动报不出来），run-06 第 8 步改按文件名指称比较 run-05 三棵树的一条；规则 D8 另计 `engine_answer_differs`、`engine_finish_reason_differs`（引擎从不替换已保存的回答），并因已发布请求的调用再也收不下回答而停止（`call_answer_never_saved`）；第 16 节第 12 步写明审计不干净而闸门不停时的处置（记下、简报所有者、由 audit-final 定论），把 D7 或 D8 扩展到一切不干净审计的问题留给所有者；再按第 3 次尝试准备的协调者定案（2026-10-01）修订第 3、12、16 节：作答说明 v3 的那一句写明各工具的路径（Read 用文件的完整路径，Grep、Glob 以本目录的完整路径作 `path`；sha256 `30476399…`，此前的两种写法都未用于任何运行），第 12 节 v3 点名 Glob、Grep 一条记下裁定（取 (b)），第 16 节第 0 步改为已裁定；再按 M11b 第 4 次尝试准备（2026-10-01，所有者决定 R1–R4；part A 装置与测试，part B 规程；审计规则仍为 v13，任何已有的进链审计与 audit-final 的判定都不变）修订第 1 行“装置”“测试”与第 3、8、10、11、12、16 节，并新增第 17 节“M11b 第 4 次尝试（run-06、run-07）部署”：中性作答说明 v4（v2 逐字节加第二段末尾一句：只用 Read 读本目录的文件，每次给出文件的完整路径，不用 Grep、Glob 或 shell，列出、搜索或显示也不用；sha256 `019f0eed…`，新运行默认，v1、v2、v3 的运行保留各自的版本），`verify-author-selftest` 对 v4 的运行另核对 `selftestReadOnly`（自测作者除 Read 与 SubagentHandback 之外没有任何工具调用，审计判为干净的 Grep、Glob、Bash 也不行；记录另写 `readOnlySelftest`），派发闸门与 audit-final 的 `deploymentChecks` 随之要求它，本运行的自测记录一旦显示别的工具（`otherToolRecords`）闸门即永久关闭，不通过即停止并报告所有者、不换作者；第 3、8、10、12 节中为第 3 次尝试的 run-06 写的部分注明那个 run-06 从未部署、名字已重新分配；第 11 节补 v4；第 12 节新增“作答说明 v4 与只读自测”（为什么只点名 Read：35 个盲测作者的普查，误判 2/35 都出自非 Read 工具；残余风险：Plan 系统提示推荐 Glob、Grep 与只读 Bash，v4 只是说明、不是强制；只读自测的边界；段间信号的只读脚本 `author-tools.mjs`），v3 一条中的自定义只读作者改注为所有者决定 R4 预登记的后备；第 16 节只修“第 3 次尝试 run-05 的经过”一段（`cac5ad0` 写入）中被控制字符损坏的路径 `E:\qa\fe91abe4`（`\b`、`\f` 被当作转义，字节为 `E:` 0x08 `p` 0x0C `e91abe4`），其余不改；第 17 节写全 run-06、run-07 两段的每条命令：第 0a 步只认判据 (A)，第 1、14 步另列第 3 次尝试的四棵树（run-05、run-05-blind、`E:\qa\fe91abe4` 与自测的 packets 根 `E:\qa\fa70cec1`，以已知的 `fbb77e97…` 作 `--expect`），第 2a 步生成 v4 的工具提供型自测并与第 3 次尝试的 req-0001 比对（只差第 5 行，说明的 sha256 为 v4 对 v3），第 9 步的 `selftestReadOnly` 与所有者决定 R2 的停止规则，第 12 步记下并简报非 Read 的作者调用，第 14 步另以只读脚本列出每个进链作者的工具；两段之间的停点（所有者决定 R3，取代第 16 节的决定 B8：停下报告所有者、等所有者决定，预登记的升级条件；run-06 的四棵树在停点列出，run-07 第 1 步以其值 `<R6>` 钉住），run-07 的步骤只在所有者决定之后用；第 15 步的段报告与总报告；后备的自定义只读作者（所有者决定 R4，只记文档：`tools` 只有 Read、`omitClaudeMd: true`、项目级 `X:\.claude\agents`、先按运行钉住审计规则版本再钉作者类型、第 0 步探针的五项观察）；又按第 4 次尝试准备的复核修复第 1 批（2026-10-01；装置与审计规则都不改）修订第 1 行“测试”与第 8、12、17 节：只读自测只在记录列出某个作者的非 Read 调用（发布的作者、放弃的尝试与关闭的作者都算）或记录读不出时永久关闭闸门，记录里读不出或未进链的作者、链无法核对的自测与 R2 之前的装置写的记录只使那一份记录不通过，靠第 17 节第 9 步的停止报告；副本之后的调用 R2 不覆盖，audit-final 只按 v13 判定；第 17 节的名字重新分配把 `E:\qa\1bfaf27d` 归回第 16 节的 run-05（未用的备用名），run-06 的是 `ff1d12b9`、`e8a9c452`、`7e3daed4`；又按第 4 次尝试准备的复核修复第 2 批（2026-10-01；装置与审计规则都不改）修订第 1 行“测试”与第 1、4、14、17 节：第 4 节“截止已过或已不在途的调用”列举的带 `stopGates` 的运行改为第 16 节的 run-05 与第 17 节的 run-06、run-07，并注明第 16 节为第 3 次尝试定下的 run-06 从未部署，第 14 节开头的说明同样改；第 17 节“后备”写明 Claude Code 只在协调者会话处于 auto 权限模式且交回开关为真时追加交回（SubagentHandback），第 0 步探针的判据 (1) 先记下协调者会话的模式、按它预期工具集（[Read, SubagentHandback] 或 [Read]），派发作者时模式须不变，第 1 节交付通道一条同样注明这一条件；第 17 节第 9 步“读不出或未进链的作者、链无法核对的自测只使本份记录不通过”（第 1 批已改）由测试钉住；又按第 4 次尝试准备的复核修复第 3 批（2026-10-01；装置只加一项部署核对，审计规则与判定都不改）修订第 1 行“测试”与第 17 节：第 17 节两段第 0 步写明须逐个 `git add` 的新文件，并以只读的 git 命令核对 `<C4>` 含作答说明 v4 与派发提示（`ls-tree`）、工作树中的装置、自测生成器与本规程没有未提交或未跟踪的改动（`status --porcelain --untracked-files=all`），run-07 另与 `<C4>` 比较（`diff`）；第 2 步核对准备记录的 `deployedInstruction`，`INSTRUCTION_NOT_DEPLOYED` 收拾之后停止并报告；写法约定列出 `<id>`，尖括号的占位都写在单引号中（`--epoch '<K>'`、`--stage '<id>'`）；本节的命令由 `blindProcedureAttempt4.test.ts` 钉住
- 依据：设计总章 §8.1、§9.3、§12；实施计划 M8 全节、第 5.2 节、第 7 节第 6 行、第 8 节“盲测受污染、作者漏读、协调者中断”与“通道差异”两行
- 装置：`tools/lightweight/blind/`（`blind.mjs` 命令行；`run.mjs` 状态机与审计；`packet.mjs` packet；`transcripts.mjs` transcript；`audit.mjs` 污染、canary 与阅读覆盖规则；`prepare-run.mjs` 实例部署；`carry.mjs` 带入任务的核对与复制、`carried.mjs` 带入调用的清单读取与比对（M10b 准备，第 13 节）；`control.mjs` 经实例接口的控制操作与操作者输入的同步登记（M11a part B，第 4、7 节）；`operatorEvents.mjs` 引擎对操作者输入的记录与链的对账（M11a 复核修复第 9 批，第 4、6、7 节）；`evidence.mjs` 冻结证据的列表、比较与只读归档的核对（M11a 复核修复第 1 批，第 14 节）；`instruction-v1.txt`、`instruction-v2.txt`（M11b 第 1 次尝试，第 3 节）、`instruction-v3.txt`（M11b 第 3 次尝试，第 3 节）、`instruction-v4.txt`（M11b 第 4 次尝试，第 3 节）、`spawn-prompt-v1.txt` 五段固定文字；停止闸门 D7、D8 与盲性核验在 `run.mjs`、`transcripts.mjs`，M11b 第 3 次尝试，第 4、8 节；只读自测 `selftestReadOnly` 在 `run.mjs`，M11b 第 4 次尝试，第 8 节；截止前的余量、reaudit 与装置钉住的闸门在 `run.mjs`，误判暂停的纯函数与装置指纹在 `misjudgementHold.mjs`，审计规则 v16 在 `audit.mjs`，M287 part A，第 4、6、15 节）。改写自 `.codex-tmp/strict-supplement-entry-20260923`（只读参考），去掉了其中钉死的 release、revision 与作者排除表。
- 测试：`server/tests/lightweight/blindHarness.test.ts`、`blindHarnessIntegrity.test.ts`、`blindHarnessAuthors.test.ts`、`blindHarnessRun.test.ts`、`blindHarnessRecovery.test.ts`、`blindHarnessShapes.test.ts`、`blindHarnessBranches.test.ts`、`blindHarnessDecisions.test.ts`、`blindHarnessCompoundShell.test.ts`（D1(b′)，审计规则 v7）、`blindHarnessCompoundShellV8.test.ts`（审计规则 v8）、`blindHarnessReview.test.ts`、`blindHarnessRecheck.test.ts`、`blindHarnessHandback.test.ts`、`blindHarnessHandbackReview.test.ts`（M8.1 复核修订的证明）、`blindDeployment.test.ts`、`blindRelayRoundTrip.test.ts`、`blindRelayFinishReason.test.ts`、`blindRelayContinuation.test.ts`（结束原因旁路：映射、次序、登记与对账；经真实中继与引擎的续写链）、`mount.callDeadline.test.ts`（V1：`blind*.test.ts` 自 2026-09-27 在盲测层 `npm --prefix server run test:lightweight-blind`，`mount.callDeadline.test.ts` 在快速层，见验收规程 V1 行）；中继一侧的开关与标记 `tools/tests/live-relay-response.test.mjs`（`npm run check:runtime-policy`）；自测 packet 的生成脚本 `server/tests/lightweight/scripts/m8SelftestPacket.ts`；自测活腿脚本 `server/tests/lightweight/scripts/m8SelftestRoundTrip.ts`；审计规则 v9：`blindHarnessV9.test.ts`；M10b 准备（带入任务与审计规则 v10、`declare-limit`、`probe-inspire`）：`blindCarry.test.ts`、`blindDeploymentM10b.test.ts`（都在盲测层）；M10b 第 0 步（审计规则 v11 与 Claude Code 2.1.284；自测 packet 生成器）：`blindCredentialOrg.test.ts`、`blindSelftestPacket.test.ts`，后续修复的复核补自测活腿脚本的 `blindSelftestRoundTrip.test.ts`（都在盲测层）；M11a part B（审计规则 v12、链式带入、控制命令、关闭请求的 transcript、经 shell 的阅读、Claude Code 版本闸门）：`blindM11aAuditV12.test.ts`、`blindChainCarry.test.ts`、`blindControl.test.ts`，并改 `blindCarry.test.ts`（M10b 准备复核第 4 批的“链式带入即拒绝”一项改为链式带入可行及其拒绝）、`blindHarnessIntegrity.test.ts`（版本闸门）、`blindHarnessHandback.test.ts` 与钉住规则版本的各测试（都在盲测层）；M11a 复核修复第 1 批：`blindEvidence.test.ts`（冻结证据的列表、比较与归档核对），`blindControl.test.ts` 加“解释器须在实例内”一项（都在盲测层）；M11a 复核修复第 10 批：`blindM11aAuditV12.test.ts` 加关闭作者的审计与“被迫关闭”四项（并把 run-02 形状的关闭作者改为 req-0011 的交回截断形状），`blindControl.test.ts` 加进链失败一项，`blindChainCarry.test.ts` 加带入对关闭作者审计的核对与按名接受（都在盲测层）；M11a 复核修复第 11 批：`blindM11aAuditV12.test.ts` 加补派的派发闸门与“一个运行中两个关闭请求，一个满足、一个不满足”两项（都在盲测层）；M11b 第 1 次尝试（作答说明 v2、审计规则 v13、工具提供型自测）：`blindAuthorExecution.test.ts`（说明 v2 的钉死与各版本随运行、`author_ran_program` 的命令形式矩阵与离线运行、两个变异、`reinit-blind-run` 保留版本与标志）、`blindToolSelftestPacket.test.ts`（工具提供型自测生成器的全链、`verify-author-selftest` 的通过与缺失、过期、受污染、旧记录各例、生成失败），并改 `blindDeployment.test.ts`（`runProgramToolSelftest`）与钉住规则版本的各测试（都在盲测层）；工具提供型自测的生成脚本 `server/tests/lightweight/scripts/m11bToolSelftestPacket.ts`；M11b 修复复核第 1 批：`blindToolSelftestPacket.test.ts` 改为带入早先实例的任务（与同一带入、同一第 0 步之后实例第一个请求的逐行比对，D6 的闸门，带入拒绝与阶段不符），早先实例的夹具移到 `helpers/blindEarlierInstance.ts`（`blindCarry.test.ts` 改为引用它，另核对准备记录的 `beforeStart`），`blindAuthorExecution.test.ts` 的命令矩阵加入更正的误报与漏报、另加三个变异；M11b 第 3 次尝试准备（part A）：`blindStopGates.test.ts`（停止闸门 D7、D8：纯函数、`claim`/`redispatch` 拒绝且不写不进链、`next`/`status`、按预写步骤关闭、M10b req-0011 的形状不触发、迟到回答与截止到期、真实引擎与中继、`init --stop-gates` 与 `reinit-blind-run`、三个变异）、`blindNoInstructionFiles.test.ts`（盲性核验）、`blindInstructionV3.test.ts`（说明 v3 的钉死）、`blindToolSelftestStages.test.ts`（定义 0.6.0 在 data_need_check 与 derivation_plan 提供 python，生成器按 derivation_plan 生成、别的阶段拒绝）、`blindChainCarryLevel3.test.ts`（run-01 → run-02 → run-05 → run-06 的三级链式带入，run-03 型与 run-04 型来源的具名拒绝），并改 `blindAuthorExecution.test.ts`、`blindToolSelftestPacket.test.ts`（v3 成为默认）、`blindDeployment.test.ts`（`runStopGates` 的正反例）与 `helpers/blindHarness.ts`（都在盲测层）；`blindEvidence.test.ts` 读第 15 节的命令，第 16 节的命令由 part B 在草稿区以同样的办法只读核对（未入库）；复核修复第 1 批另加 `blindStopGatesReview.test.ts`（`AUDIT_PENDING`、中断的关闭、不再能收下回答的调用、关闭作者与放弃尝试记录已定下的不干净、关闭之后的增长，各带变异）；复核修复第 2 批另加 `blindStopGatesReview2.test.ts`（带 `stopGates` 的运行的部署记录须写着第 3 次尝试的检查、已发布请求审计中永久的发现使运行停止、v3 的 Glob 与审计规则 v13 的组合钉住，各带变异）；复核修复第 3 批另加 `blindStopGatesReview3.test.ts`（`nested_memory`、`relevant_memories` 与存有渲染的空清单计入盲性核验，带 `stopGates` 的运行中显示注入的核验记录使闸门保持关闭，上下文附件的前提 `contextRecorded`，探针只有一个构建且须与自测相同，各带变异），并改 `blindStopGatesReview2.test.ts`（记录另写第 3 批的检查与探针的构建）与 `blindHarnessHandback.test.ts`（探针夹具的记录只写一个构建）；复核修复第 4 批另加 `blindStopGatesReview4.test.ts`（`verify-first-call` 的 `executionInterpreterInInstance`：带入的别的实例的解释器、经 junction 指向实例之外的解释器、没有执行配置与未选解释器都不通过，派发闸门随之拒绝，不带 `stopGates` 的准备记录照旧；第 16 节第 8 步的只读核对在 Windows PowerShell 5.1 中真实运行；第 4 节第 7 步的次序钉住；各带变异），并改 `blindStopGatesReview2.test.ts` 与 `blindStopGatesReview3.test.ts`（本装置写的 `verify-first-call` 记录另写 `executionInterpreterInInstance`）；复核修复第 5 批另加 `blindStopGatesReview5.test.ts`（已发布请求的调用再也收不下回答、引擎已保存的回答或结束原因不同使运行按 D8 停止，可收下或已收下的不停，audit-final 同判；第 16 节两段第 1、14 步对 `E:\qa\879cb561` 的钉值，并以真实命令行证明钉值会报出两次尝试之间的写入；第 12 步与第 4、6、12 节的文字；各带变异），并改 `blindStopGatesReview2.test.ts`（防拼错的核对另认三元式中给出的 `engine_answer_differs`）；M11b 第 4 次尝试准备（part A）：`blindInstructionV4.test.ts`（说明 v4 的钉死：去掉一句即 v2、只一句、只点名 Read、不含 v3 的句子；v4 运行写入 v4 并按它审计，v3 运行保持 v3；`authorToolCalls`；`verify-author-selftest` 的 `selftestReadOnly`：Read 加交回通过，审计判为干净的 Grep、Glob、Bash 各自只使它不通过；派发闸门的具名拒绝、永久关闭与“本运行的自测”的范围；第 4 次尝试的运行形状；五个变异；复核修复第 1 批另加：放弃的尝试与关闭的作者的干净 Grep 同样使 `selftestReadOnly` 不通过并永久关闭闸门，只数发布作者的变异体被测出；复核修复第 2 批另加：读不出的作者、未进链的作者与链无法核对的自测只使本份记录不通过，之后通过的只读自测打开闸门，把它们做成永久关闭的变异体被测出），并改 `blindAuthorExecution.test.ts`、`blindInstructionV3.test.ts`、`blindChainCarryLevel3.test.ts`、`blindToolSelftestPacket.test.ts`、`blindToolSelftestStages.test.ts`（v4 成为默认，v3 的运行按名建立）、`blindHarnessIntegrity.test.ts`、`blindM11aAuditV12.test.ts`、`blindStopGatesReview3.test.ts`、`blindStopGatesReview4.test.ts`（手写的通过记录另写 `selftestReadOnly`）、`blindStopGatesReview2.test.ts`（按名建立 v3 运行）与 `helpers/blindHarness.ts`（都在盲测层）；第 17 节的命令由 part B 在草稿区以第 16 节同样的办法只读核对（未入库）；第 4 次尝试准备的复核修复第 2 批新增 `blindProcedureAttempt4.test.ts`（盲测层，只读规程的文字：第 17 节第 9 步只把两种情形写成装置的永久关闭；第 1–15 节写到 run-06 处都是第 4 次尝试的，或注明第 16 节那个从未部署，第 4 节列举的带 `stopGates` 的运行含第 17 节的；第 17 节“后备”写明交回的追加条件、判据 (1) 按记下的模式预期工具集，第 1 节同样注明；复核修复第 3 批另加：第 17 节两段第 0 步的 git 核对与第 2 步的 `deployedInstruction`，git 核对在临时的夹具仓库中按原文运行；第 17 节的冻结证据列表成对、名字与钉值、第 1、14 步的次序与注记所数的位置，各段只指本段的路径与注记，node/npx 与 git 块的 shell 约定，占位都在单引号中且为约定所列，段间停点与 run-07 第 1 步的 run-06 列表按原文运行时相符、写入或换序即报出，两段第 8 步的 `curl.exe` 在 Windows PowerShell 中运行，第 3 节五段原文与文件逐字节相同；配对与 shell 两项另对第 16 节作对照），`blindInstructionV4.test.ts` 另加 `prepare` 对导出中作答说明的核对（`INSTRUCTION_NOT_DEPLOYED`、`deployedInstruction`，不核对的变异体被测出），夹具导出移入 `helpers/blindMiniatureExport.ts`（`blindCarry.test.ts`、`blindChainCarryLevel3.test.ts` 改用它），夹具 git 仓库为 `helpers/fixtureGitRepository.ts`；M287 part A 新增 `blindAuditRulesV16.test.ts`（审计规则 v16，所有者决定 H1、H3）、`blindDeadlineRisk.test.ts`（截止前的余量，H2）与 `blindMisjudgementHold.test.ts`（误判暂停、装置钉住与规则谱系、reaudit，H4），审查修复另加 `blindMisjudgementHoldReview.test.ts`（每条确认的审查发现一个回归测试，以及协调者 2026-10-29 关于 `engine_answer_missing` 的决定），都在盲测层

**合规复核（charter:19）。** 本规程只规定盲测时本地装置与协调者的做法：怎样把应用正式导出的请求原样交给新的作者实例、怎样把作者的最终消息原样交回应用、怎样审计。它不向模型增加必填字段、固定小节、固定词表或前进条件；中性作答说明不含任何格式、标记或章节指导；审计只核对本地记录（工具调用、读取范围、字节与 hash），不解析作者文字的科学内容（总章 §12）。

### Codex cooperative simulation: terminal failure forwarding (M345)

For a new cooperative packet-only text simulation, the receiver declares `packet_only_text_no_side_effects_v1` and a shared `publish.claim.json` gate before dispatch. Both the original answer publisher and `publishCooperativeAuthorFailure` use that gate. A known terminal capacity event must be saved verbatim, bound to that worker and request, and forwarded through the existing relay failure sidecar. Missing answer files alone do not prove a terminal failure. No accepted, partial, acknowledged or already published answer may be displaced. Preserve the failed attempt, all raw events and unknown token/cost usage; a replacement is an ordinary scientific request sharing the stage's three technical recovery attempts and total budget.

This adapter does not subscribe to the desktop host's agent events. The external receiver/controller must forward the actual terminal event; it must not invent an event, send a manual follow-up, choose a replacement answer or claim that upstream work was zero. Recovery permission, retry limits and user/budget controls are decided by the application. Test producer, relay, transport and engine together with neutral injected events. A future run audit must retain bound no-answer calls as counted terminal failures, rather than require every call to have an answer. Do not retrofit this contract onto a previously dispatched or paused run, and do not describe this cooperative simulation as Native transcript qualification or external peer review.

## 1 角色与隔离的性质

- **作者**：每个实际模型请求一个新的 Claude Code 子 agent，类型为 `Plan`，只拿到 packet 路径；不复用实例，不用 general-purpose 型、Workflow 默认型或 Codex fork（总章 §12；实施计划 M8 第 2 项）。作者用 Agent 工具派发，不用 Workflow 工具（第 4 节）。
- **作者的模型**：运行目录的 `run.json` 记 `authorModel`，run-01 为 `claude-opus-5-5`，即中继标识 `blind-relay/claude-opus-5-5-plan` 所写的模型。Plan 子 agent 沿用派发它的协调者会话的模型，所以每个协调者会话（包括轮换后的新会话）都必须运行在这个模型上。作者的消息若出自别的模型，调用记录中的标识就不如实（第 5、6 节）。
- **作者的交付通道**（M8.1）：本机桌面版 Claude Code（2026-09-26）给每个 Agent 工具派发的子 agent（前台也一样）一条 isMeta 提示：报告须经 SubagentHandback 交回，“只有 SubagentHandback 调用会到达调用方，最后写的普通文字不会送达”。据 Claude Code 2.1.284 的程序文本，交回工具只在派发它的协调者会话处于 auto 权限模式、交回开关为真时追加（条件见第 17 节“后备”）。作者于是用 SubagentHandback 交回完整回答，再写一句简短附言（“已把完整报告交回……”）。所以作者的回答是**最后一次交付成功的交回消息**，不是最后一条文字消息；作者没有调用交回时，才是最终消息。交回都失败或被截断、读不清、或交付的交回可能不是作者的完整报告时，都不发布（第 5 节，复核修订）。这条提示是 Claude Code 的通知，不是操作者输入，也不是应用发送的内容，登记为通道差异 `subagent_handback_delivery`。中性作答说明里的“final message”在这种情况下读作作者交回的报告。〔2026-10-03 注：第 20 节（M12b）起，当前的审计规则为 v14，核对过的 Claude Code 构建为 2.1.286（第 6 节“审计规则 v14”）：交回提示与催促提示各按 2.1.286 的全文识别；成功的交回即结束作者的运行，其后不再有附言，答案只在父会话记下 Agent 调用 completed 之后发布（`finishedBy` 为 `parent_tool_result`）。上文的 2.1.284 与附言是当时的情形。〕
- **协调者**：执行本规程的 Claude Code 会话。它运行装置命令、派发作者、在作者结束后调用发布命令。协调者**不转写、不补答、不代写**，不私下提供应用没有发送的材料；作者的回答由装置从 transcript 原样取出（交回消息或最终消息），协调者手中那份 Agent 工具返回的文字，以及以“另一会话发来的消息”送到协调者面前的交回副本，都不参与发布。同一运行的装置命令一次只运行一个，不在同一条消息里并行发出两个命令（第 2 节“运行锁”）。
- **操作者**：用户或代为操作界面的人。盲测中任何操作者输入都计为人工干预，用 `operator-input` 登记（第 7 节）。
- **隔离是软隔离**：作者与仓库共用文件系统，Plan 型实例有 Bash、PowerShell、浏览器等工具（以第 9 节探针的清点为准）。装置不阻止越界，而是通过工具清点、路径审计、canary 与阅读覆盖审计发现越界；越界即判该请求受污染，不作为完整交付的证据。

## 2 状态机、hash 链与协调者轮换

每个请求 `req-NNNN` 依次经过四个状态，另有一个旁路终态：

| 状态 | 进入方式 | 落盘证据（`<运行目录>/state/req-NNNN/`） |
| --- | --- | --- |
| queued | `intake`：中继 inbox 中的新请求 | `identity.json`、`packet-manifest.json`、`request.txt`（协调者保存的请求字节副本；链依据它，不依据作者能写的 packet）；packet 在 packet 根目录下的 `req-NNNN/`（第 3 节） |
| dispatched | `claim`：以独占创建的 `dispatch.claim.json` 派发 | 派发记录（纪元、固定的派发提示、提示 sha、`agentType: Plan`） |
| published | `publish`：抽取最终消息并发布到中继 outbox | `answer.txt`、`extraction.json`、`publish.claim.json`、`publish.receipt.json`；作者 transcript 与 meta 的副本 `author.jsonl`、`author.meta.json`（sha 记在 `extraction.json`，第 5 节） |
| audited | `audit`：单请求审计 | `audit.json` |
| closed | `close --reason`：从 queued 或 dispatched 结束（例如中继等待已结束、最终消息为空） | `closed.json`；从 dispatched 关闭时另有每个当前作者 transcript 与 meta 的副本 `closed-author-N.jsonl`、`closed-author-N.meta.json`（M11a part B，M10b H4：原文件到最后一个换行为止的原字节，写到一半的末尾记录不取；`closed.json` 的 `authorCopies` 与关闭的链记录记下它们的 sha256；含邮箱与组织 id，处理同 `author.jsonl`，第 6 节）；带 `stopGates` 的运行（M11b 第 3 次尝试）中 `closed.json` 另记 `acceptanceLost`：这次关闭能否再满足 `passedExceptClosed` 的判定（规则 D8，第 4 节） |

- **hash 链**：每次状态变化、纪元开始、操作者输入与恢复动作，都以独占创建的 `chain/NNNNNN.json` 记下，含上一条记录文件的 sha256（第一条含 `run.json` 的 sha256）与所依据证据文件的 sha256。任何命令先从磁盘读出整条链并逐条核对（序号连续、前一 sha 一致、证据文件未变、状态转移合法），不通过即拒绝。
- **链尾锚点**：hash 链只向前引用，从链尾删掉几条记录后，剩下的仍是一条合法的链。所以每写一条链记录，随即独占写出它的锚点 `heads/NNNNNN.json`（记序号与该记录的 sha256）。读链时核对：
  - 锚点所指的记录都在、sha 一致；
  - 除最后一条外每条记录都有锚点（最后一条可以没有：命令写完记录、写锚点前中断；下一次写链时先补写它）；
  - 锚点比链长，说明链尾的记录被删了：任何命令以 `CHAIN_TRUNCATED` 拒绝，audit-final 不通过。停止并报告，不得手工修复。
  锚点与链在同一运行目录中，同时删掉记录与锚点仍发现不了（第 12 节）。本批之前建的运行没有锚点（`run.json` 无 `chainHeads`），audit-final 的 `chainHeads` 注明链尾删除发现不了。
- **记录整体写出**：装置写的每个文件（链记录、派发与发布记录、packet 各文件）都先写入同目录的隐藏暂存文件 `.<名>.<uuid>.partial` 并落盘，再用 `fs.link` 挂到正式文件名（目标已存在即失败），然后删除暂存。命令在任何时刻被杀，都只会留下隐藏暂存文件，不会留下空的或半截的正式记录；读链时忽略以 `.` 开头的文件。
- **中断的命令**：命令若在写出自己的记录文件之后、写出链记录之前中断，再次运行时：
  - `claim`：派发文件已在而链中没有派发记录，补记派发并返回原派发提示（`completedInterruptedClaim: true`）。被中断的那次命令没有返回派发提示，协调者这时派作者一次；
  - `redispatch`：多出的 `dispatch.claim-N.json` 在链中没有补派记录时，补记这次补派（沿用它原来的理由）并返回它的派发提示一次（`completedInterruptedRedispatch: true`），不再写第三份派发文件；
  - `publish`：回执已在且字节一致时沿用回执，补记发布；
  - `audit`：沿用已写的 `audit.json` 与它所用的放弃尝试副本（`attemptCopies`），补记审计（`audit-final` 仍逐请求重算）；中断时留下、未进链的尝试副本，下次 `audit` 时与原文件不符即替换；
  - `close`：沿用已写的 `closed.json` 及其理由与作者副本，补记关闭；`closed.json` 写出之前中断而留下的作者副本，原 transcript 仍以它开头时沿用，否则以 `RECORD_EXISTS` 拒绝（M11a part B）；
  - `begin`：遗留的纪元文件与本次 `--label` 相同、接管状态也相同时，按它补记该纪元（`completedInterruptedBegin: true`）；否则把它移到 `<运行目录>/interrupted/`（保留，链中记 recovery `interrupted_record_moved`），再重新开始该纪元。遗留的纪元从未返回给任何会话；
  - `intake`：下一个编号处遗留的 packet 与状态目录若完整（identity、manifest、请求副本都在，packet 与登记一致），且它的中继请求仍在 inbox 中等待、字节未变，就补记入队（`completedInterruptedIntake: true`）；否则把 packet 移到 packet 根目录下的 `.interrupted-req-NNNN-…`、状态目录移到 `interrupted/`，链中记 recovery，再按同一编号重新入队。遗留物没有返回过编号，从未派发；它的中继请求若已离开 inbox，audit-final 的中继记录对账会把它列为未收入（第 6 节）；
  - `abandon-author`：`abandoned-N.json` 已在而链中没有记录时，若它指向同一 transcript，补记放弃。
  - `control`（与 `prepare-run.mjs declare-limit`）：`control-intents/intent-*.json` 已在而链中没有记录时（发出调用之后、进链之前中断），下一条 `control` 或 `operator-input` 先把它补记为原本的那次输入，结果为未知（`interrupted: true`），写明引擎对它的记录（有的话）；补记之前 audit-final 把它列为链外的记录，不通过（M11a 复核修复第 9 批，第 4 节）。意图旁有命令记下的回答（`control-intents/outcome-*.json`：调用已发出、回答已读到，只是进链失败）时，连同这份回答补记（`chainedLate: true`，状态与是否接受照回答写，M11a 复核修复第 10 批）。
  - 以上移动与补记都在运行锁内进行，不会与另一个装置命令相撞。
- **运行锁**：改变运行的命令（`begin`、`intake`、`claim`、`redispatch`、`publish`、`audit`、`close`、`operator-input`、`control`、`break-lock`；M287 part A 起另有 `reaudit`，链记录 `recovery`/`reaudit` 与 `reaudit_refused`，第 4 节“误判暂停”）从读取运行到写出链记录，一直持有 `<运行目录>/lock`（独占创建，记命令、pid 与时间）。锁被占用时，后来的命令以 `RUN_LOCKED` 拒绝，什么都不写，协调者等前一个命令结束后重跑即可。`status`、`next`、`audit-final` 只读，不取锁。命令被杀会留下锁；确认 `RUN_LOCKED` 中写的 pid 已不在运行后，用 `break-lock --run <R> --reason "<原因>"` 移走它：锁移到 `locks/`，链中记为 recovery（`break_lock`）。持锁进程仍在运行且锁不到 10 分钟时，`break-lock` 以 `LOCK_HELD` 拒绝。锁只约束装置命令；链记录的独占创建仍在，锁被绕过时两个命令撞上，后到者以 `CHAIN_RACE` 拒绝，它留下的记录文件由重跑同一命令补记；`control` 例外（M11a 复核修复第 10 批）：它的调用在进链之前已经发出，重跑会再发一次，所以它以 `CONTROL_NOT_CHAINED` 失败，写明不要重跑，由下一条 `operator-input` 或 `control` 补记（第 4 节）。命令在创建记录时发现同名文件已存在（`RECORD_EXISTS`），同样写明恢复办法。
- **intake 时已离开的请求**：中继 `/__status` 列为 pending、而 inbox 文件在 `intake` 读取前已不在（已回答、等待结束或被中止）的请求，没有作者。`intake` 把它记入链（`intake_skipped`，每个请求只记一次），audit-final 列出它并据此不通过。
- **损坏的链记录**：最后一条链记录为空或不是 JSON、且没有锚点时，任何命令以 `CHAIN_TORN` 拒绝（有锚点的记录写出时是完整的，之后被改动，为 `CHAIN_INVALID`），并写明文件与恢复步骤：停止所有协调者命令；把该文件移出 `chain/`（例如移到 `<运行目录>/torn/`，保留它）；用 `status`、`next` 查看去掉它之后的状态（写它的命令没有完成，其请求仍处于前一状态）；用 `operator-input --kind repair` 登记这次移动；再按 `next` 继续。不是最后一条的记录损坏为 `CHAIN_INVALID`，停止并报告，不得手工修复。
- **幂等派发**：`claim` 以 `wx` 创建 `dispatch.claim.json`。已派发的请求再 `claim` 只返回原派发记录与 `alreadyClaimed: true`，不写任何记录；协调者见到它**不得再派作者**。带 `stopGates` 的运行（M11b 第 3 次尝试起 `prepare` 建的每个运行）另在纪元与请求名的核对之后、其余一切核对之前先过停止闸门：规则 D7 或 D8 已使运行停止时，`claim` 与 `redispatch` 以 `CONTAMINATION_STOP` 或 `ACCEPTANCE_LOST` 拒绝，连 `alreadyClaimed` 的回显与补完中断的认领也不给，什么都不写、不进链（第 4 节“停止闸门 D7、D8”）；运行没有停止、但有请求已发布而尚未审计时，二者同样在这一处以 `AUDIT_PENDING` 拒绝，什么都不写（复核修复第 1 批）。M287 part A（所有者决定 H2、H4，2026-10-29）：带 `harnessPin` 的运行在停止闸门之前先核对装置钉住（`HARNESS_CHANGED`）；误判暂停中的运行在停止闸门处以 `CONTAMINATION_HOLD` 拒绝；剩余时间少于给新作者的预算时 `claim` 以 `CLAIM_DEADLINE_RISK`（在轮换上限之前）、`redispatch` 以 `REDISPATCH_DEADLINE_RISK`（在 `AUTHOR_EXISTS` 之后、宽限之前）拒绝，都什么都不写（第 4 节“截止前的余量”“误判暂停”）。派发前另核对两件事，任一不符即拒绝，什么都不派发：
  - packet 与登记完全一致（`PACKET_CHANGED`，该请求只能关闭）；
  - 要求部署核验的运行（run-01），最新一次 `verify-instance` 与 `verify-first-call` 的记录都已通过（`DEPLOYMENT_UNVERIFIED`，第 8 节）。
- **纪元与轮换**：每个协调者会话开始时运行 `begin`，得到纪元号 K（`coordinators/epoch-NNNN.json`，独占创建）。所有改变状态的命令都带 `--epoch K`，一旦有更新的纪元，旧会话的命令一律以 `EPOCH_STALE` 拒绝。**一个纪元最多派发 N = 5 个请求**（`run.json` 的 `rotation`，默认 5），第 N 个之后 `claim` 以 `ROTATION_DUE` 拒绝，`next` 给出 `rotate`：当前会话结束，新会话 `begin` 后只凭磁盘状态继续。取 5 的理由：作者的最终消息经 Agent 工具返回到协调者上下文，按 v5 的请求与回答规模，5 个请求约占数万 token，给协调者留足余量；M9 预计 6–12 个请求，即 2–3 个纪元。
- **接管与补派**：上一纪元仍有 dispatched 的请求时，`begin` 以 `EPOCH_BUSY` 拒绝，除非带 `--takeover --reason`（写入链）。已派发却没有作者启动（例如协调者在派发后、启动作者前中断）的请求，用 `redispatch --reason` 再派一次（`dispatch.claim-2.json`，链中记为 recovery，计入本纪元的派发数）。补派有三道前提：
  - 任何 transcript，不论类型与位置，只要它在第一条 assistant 消息之前的 user 消息里写到该 packet 路径，补派即被拒（`AUTHOR_EXISTS`，分别列出作者与其他 transcript）。其他 transcript（例如协调者助手的任务文字提到了该路径）须先查看，或关闭该请求；
  - 该请求最近一次返回过派发提示的 claim 须已超过 `run.json` 的 `redispatchGraceMs`（默认 10 分钟），否则以 `REDISPATCH_TOO_EARLY` 拒绝，`next` 在 `wait_or_redispatch` 中给出还需等待的 `redispatchAfterMs`。接管只让旧会话的装置命令以 `EPOCH_STALE` 失败，挡不住它手中已有派发提示的 Agent 工具调用，所以补派前须确认旧会话已结束。每次 claim 的作者都已启动并被放弃（下一条）时，没有未用的派发提示，不再等待。
  - 补派与 `claim` 过同一道派发闸门（第 8 节）：要求部署核验的运行，四项部署核验的最新记录都已通过，且本协调者会话的 Claude Code 版本等于最近一份 `verify-author-selftest` 记录的版本，否则以 `DEPLOYMENT_UNVERIFIED` 拒绝，什么都不写（不写派发文件、不进链）。补完中断的补派（第 2 节）同样先过这道闸门。理由：Claude Code 的自动升级在会话重启后才生效，而重启或接管之后的新会话第一次派发往往就是补派（`next` 先给 `wait_or_redispatch`，再给 `claim`）；此前只有 `claim` 核对，补派会在未自测的版本上派出作者，直到段末 audit-final 才以 `claude_code_version_unverified` 判不通过（M11a 复核修复第 11 批，发现 idx 20）。
- **放弃没有回答的作者尝试**：作者已启动却没有产出回答时，用 `abandon-author --transcript <该尝试的 transcript> --reason "<原因>"` 放弃它，再 `redispatch` 一次。只有以下四种尝试可以放弃：
  - 最后一条消息由 Claude Code 自己写入（model `<synthetic>` 或带 `isApiErrorMessage`，例如 API 错误文字）；
  - 在最后一条 assistant 消息之后被中断（`[Request interrupted …]`）；
  - 没有结束，且 transcript 已有 10 分钟没有变化；
  - 以上两种都不包括交回已交付成功的前台尝试（复核修订第 2 块，发现 [4]）：交付的报告已到协调者手中，放弃它就是丢掉这份报告、换另一个作者的回答。它被中断或静止 10 分钟而仍未结束时（例如交回之后会话退出、附言还没写出，又没有父会话的完成记录可凭：Workflow 派发、父 transcript 已清理，或父会话先于它结束），以 `ABANDON_REFUSED`（种类 `handback_delivered_unsettled`）拒绝，`next` 给出 `close`；在此之前 `next` 给出 `wait`。父会话事后记下完成时照常发布；
  - 在后台启动（第 5 节 `AUTHOR_BACKGROUND`，meta 的 `requestShape` 为 `background`）：装置从不发布后台作者，所以没有可交付的回答。它还须已经结束（写出了最终消息，或在最后一条消息之后被中断），或 transcript 已有 10 分钟没有变化；仍在工作的后台尝试以 `ABANDON_REFUSED`（种类 `background_working`）拒绝，`next` 给出 `wait`。放弃不会停下它（所有者决定复核，第 1 条）。
  最终消息出自模型的尝试是回答，一律不放弃（`ABANDON_REFUSED`）；前台尝试交回成功且已结束（第 5 节）同样是回答（种类 `answered`）。交回读不清、或交付的交回可能不是完整报告的尝试（种类 `handback_unclear`，第 5 节）也不放弃：它的报告可能已到协调者手中，`next` 给出 `close`。交回全部失败或被截断、然后以最终消息结束的尝试（种类 `handback_undelivered`，第 5 节，复核修订）同样不放弃：那条最终消息可能就是报告，放弃即是在回答之间挑选，`next` 给出 `close`。最终消息没有 stop_reason、凭父会话的完成记录已结束，却出自未核对截断处理的 Claude Code 版本的尝试（种类 `completeness_unshown`，第 5 节，复核修订第 2 块）也不放弃，理由相同，`next` 给出 `close`。transcript 中有不属于该尝试自己的记录（种类 `transcript_mixed`，第 5 节 `AUTHOR_TRANSCRIPT_MIXED`，复核修订第 3 块）同样不放弃：到达协调者的是谁的报告无从分辨，`next` 给出 `close`。协调者因此无法在几个回答之间挑选；仍在变化的尝试同样不放弃。transcript 末尾是一条还没写完的记录（最后一行不是完整的 JSON 行）时，也不放弃（种类 `being_written`），稍后重跑即可：副本从不取在一条记录的中途。放弃时，该尝试的 transcript 与 meta 复制为 `abandoned-N.jsonl`、`abandoned-N.meta.json`，说明写入 `abandoned-N.json`（另记当时是否已结束、多久没有变化），链中记 recovery `abandon_author`（证据含副本）。此后它不再算作者：`publish` 取下一个作者，补派不再被它挡住。放弃的好处在于引擎能拿到新作者的回答、运行继续，而不必等到调用时限。
- **放弃的尝试怎样审计（所有者决定 F2/F8；所有者决定复核后修订）**：放弃不会停下一个尝试，它之后做的事同样要审计。审计把每个放弃的尝试当作作者检查，依据是链上的副本：放弃时的副本，以及单请求 `audit` 时它在放弃之后又写下的部分（原文件以放弃副本开头、其后又追加了完整记录时，`audit` 把原文件从头到最后一个换行为止的全部字节复制为 `abandoned-N.at-audit.jsonl`：它以放弃副本开头，含追加的记录，不只是追加的部分（更正，M10b 第 0 步复核修复第 1 批）；连同 `audit.json` 一起进链，链记录的 `attemptCopies` 写明）。与 `author.jsonl` 一样，`abandoned-N.jsonl` 与 `abandoned-N.at-audit.jsonl` 都是作者 transcript 的原字节，含 `session_context` 的邮箱与 `credential_org` 的组织 id（第 6 节“审计结果还记下作者上下文的事实”末条）。原文件若仍在、且在这些副本之后又写了内容，连同后写的部分一起检查。请求照常可以通过，须同时满足：
  - 每个放弃的尝试都干净：
    - 副本与链上的 sha 一致、原文件没有被改写（Claude Code 只向 transcript 追加，原文件不以副本开头即为改写）；
    - 工具调用没有越界、登记的 packet 守住（与作者同一规则，含下文 D1(b) 的 shell 读取、工具的错误结果、附件与 assistant 块，第 6 节）；canary 未被触及；
    - 没有操作者输入（第 6 节，含中断提示、错误结果中的拒绝与 hook 文字、工具结果旁的文字）；每一行都是完整的 JSON 记录；每条记录都是该尝试自己的（第 5 节 `AUTHOR_TRANSCRIPT_MIXED` 的同一规则，复核修订第 3 块）；
    - 没有交回（SubagentHandback 调用交付成功或没有结果：它的报告可能交给了协调者，记发现 `abandoned_attempt_handback`，不再计为污染；交付失败的调用按第 6 节交回调用的规则判定）；
    - 派发方式与作者要求相同：Plan 型、运行不允许时不经 Workflow、不早于该请求第一次 claim；
    - 已经静止：已结束（写出了最终消息，或在最后一条消息之后被中断），或原文件仍在、已有 10 分钟没有变化。原文件已不在时，只有链上副本显示它已结束才算静止；没有结束的一律记 `abandoned_attempt_original_missing`，即使进链的 `audit` 当时判它已静止（`settledAtAudit` 只记录，不再算数；所有者决定复核第 2 轮：静止 10 分钟的尝试在 `audit` 之后可能又继续、越界，原文件随后被清理时，旧规则会把它判回干净）；
  - 恰好一个未放弃的作者给出了发布的回答（第 5 节，与没有放弃尝试时相同）。

  `audit` 在有尝试仍在工作（未结束、10 分钟内有变化）时以 `ATTEMPT_UNSETTLED` 拒绝，什么都不写，`next` 对该请求给出 `wait`；尝试结束或停下 10 分钟后再 `audit`。`audit-final` 每次按当前磁盘重算，重算时尝试仍在工作即记 `abandoned_attempt_unsettled`，本次不通过（等它静止后重跑 `audit-final`）。进链的 `audit` 判受污染、或判某个尝试不干净时，`audit-final` 在同一审计规则版本下不会判它通过（`chained_audit_contaminated`、`chained_audit_attempt_unclean`，第 6 节），所以原文件事后被清理，不会把已发现的越界变成通过。

  没有结束的尝试（停滞、没有结束的后台尝试）在 `audit` 之后仍可能继续，它是否干净只能看原文件：原文件仍在时 audit-final 连同后写的部分一起检查；原文件已不在时记 `abandoned_attempt_original_missing`，请求不通过（所有者决定复核第 2 轮）。结论因此只会从通过变为不通过，不会反过来。所以这类尝试的原文件（`~/.claude/projects` 下）须保留到运行报告存档之后；audit-final 报告与通道差异对每个尝试写明 `needsOriginal`（未结束为真）。已结束的尝试（API 错误、中断、写出了最终消息）不再写入，不依赖原文件。

  干净的尝试只登记通道差异 `author_attempt_abandoned`（逐个列出种类、理由、是否干净，是否已结束、已静止，原文件是否仍在，依据是哪份副本，以及原文件在放弃后、在 `audit` 的副本之后是否又写了内容、是否写出了最终消息）。不干净的尝试使请求不通过：越界与 canary 计入该请求的污染，其他原因各记一项发现（`abandoned_attempt_copy_changed`、`abandoned_attempt_audit_copy_changed`、`abandoned_attempt_transcript_rewritten`、`abandoned_attempt_handback`、`abandoned_attempt_operator_input`、`abandoned_attempt_malformed_lines`、`abandoned_attempt_mixed_records`、`abandoned_attempt_workflow_dispatch`、`abandoned_attempt_started_before_claim`、`abandoned_attempt_not_plan`、`abandoned_attempt_unsettled`、`abandoned_attempt_original_missing`）。按这些规则推下来有两点：
  - 被中断的尝试，其中断提示本身就是操作者输入，所以它总是不干净，该请求不通过；
  - 在后台启动的尝试，放弃不会停下它。本机的 Claude Code（2.1.281）会让它一直做到结束，并用 SubagentHandback 交回报告（`abandoned_attempt_handback`），该请求不通过。只有在交回之前停下、此后 10 分钟没有变化的后台尝试可能干净。协调者可以用 TaskStop 停下它，但停下会在 transcript 中留下什么还没有实测：若留下中断提示，按操作者输入同样不干净。

  所以实际可能干净的是 API 错误与停滞；后台派发的请求几乎总是不通过，派发一律在前台（第 4 节）。
- **新会话怎样继续**：`node tools/lightweight/blind/blind.mjs next --run <运行目录>` 只读，列出下一步：`audit`、`publish`、`wait`、`wait_or_redispatch`、`abandon_or_close`（作者没有产出回答或在后台启动，附 transcript 与种类）、`close`（最终消息出自别的模型，或中继已不再等待该请求）、`inspect`（多个作者，或有其他 transcript 写到 packet 路径）、`claim`、`rotate`、`intake`、`check_relay`；带 `stopGates` 的运行停止之后另有 `contamination_stop`、`acceptance_lost_stop`（排在最前，附预写步骤）与 `wait_or_close`（代替 `wait_or_redispatch`），不再给 `claim` 与 `rotate`（第 4 节）；没有停止、但有请求已发布而尚未审计时（`stopGates.auditPending`），同样不给 `claim` 与 `rotate`，只给它的 `audit`（或 `wait`）（复核修复第 1 批）。M287 part A 起：排队与已派发请求的动作另带 `deadline`（引擎调用的截止、剩余时间与预算），剩余少于预算的请求，`claim`、`abandon_or_close`、`wait_or_redispatch` 改为 `close_keep_acceptance`（`insteadOf`、`steps`，所有者决定 H2；预算不小于调用的整个时限时关闭无济于事，原动作保留，`deadline.closeWouldNotHelp` 为真，审查补正）；误判暂停中的运行最前面是 `misjudgement_hold`（代替 `contamination_stop`），reaudit 进链之后、恢复的控制进链之前最前面是 `resume_after_hold`（所有者决定 H4；第 4 节）。实跑时它另读中继 `/__status`：
  - 中继不再把某个 queued 或 dispatched 请求列为等待（已回答、等待结束、被中止或成为孤儿），`next` 对它给出 `close`，不给 `publish`，也不给 `claim`；此时 `publish` 会以 `REQUEST_NOT_LIVE` 拒绝，什么都不写入 outbox。
  - 例外：该请求已有发布认领、中继也已有它的这份回答（发布在硬链接之后、写回执之前中断），`next` 给出 `publish`，重跑即补写回执（`completedAfterInterruption: true`）。
  - 中继读不到时给出 `check_relay`，其余建议只凭磁盘。

## 3 packet

目录 `<packet 根目录>/req-NNNN/`，全部文件独占创建，目录事先不得存在。packet 根目录由 `init --packets-root`（或 `prepare-run.mjs prepare --packets-root`）给出，记在 `run.json` 的 `packetsRoot`；未给出时为 `<运行目录>/packets/`（测试与离线自测）。派发提示写明的正是这一路径，所以 run-01 的 packet 根目录是仓库与实例之外、名字中性的新目录（例如 `E:\qa\<8 位随机十六进制>`，第 8 节）：路径本身不显示仓库、`lightweight-validation`、`blind` 等字样，它的上级目录中也没有实例、中继、运行目录或以前的运行。它只装本运行的 packet；装置拒绝把运行目录、中继 runtime、引擎任务目录、canary 记录或 transcript 搜索根放在它下面。它的路径只能由可打印 ASCII 字符组成，否则 `init` 拒绝（所有者决定复核）：packet 内 shell 读取的严格形式只接受可打印 ASCII（第 6 节），根目录中有别的字符时，作者对 packet 的任何 shell 读取都会判污染。未给出根目录的运行（测试与离线自测，packet 在运行目录下）不作此核对；M8 的自测运行在仓库中，路径含中文，其中的 shell 读取因此都判污染（第 10 节）。链记录中 `packets/...` 形式的证据按 packet 根目录解析。

| 文件 | 内容 |
| --- | --- |
| `request.txt` | 引擎经中继发送的字节：中继 inbox 记录中唯一一条 user 消息的内容，按 UTF-8 编码；等于引擎 `calls/<callId>/request.md` 的字节 |
| `request.txt.sha256` | `<sha256>  request.txt` |
| `INSTRUCTION.txt` | 固定、带版本号的中性作答说明，版本是运行所记的（`run.json` 的 `instruction`；下文 v1、v2、v3、v4 原文） |
| `parts/part-NNN.txt` | 同一文字按固定上限切片：每片是整行，至多 16,384 字节（UTF-8）且至多 1,000 行，保证一次 Read 读完 |
| `request.wrapped.txt` | 仅当有超长行时：逐字节等价的分行视图（下文） |
| `INDEX.txt` | 索引：request.txt 的字节、行数与 sha256；每片对应的行号与字节；分行视图的行号对应 |

**中性作答说明 v1**（`lightweight-blind-instruction-v1`，`tools/lightweight/blind/instruction-v1.txt`，sha256 `441d96f1bb79959f4ab6165492b3bc97d59f97bb99e9abcb2c2219dc3d5ae348`，代码中钉死，改字须升版）原文：

```
You are answering one request that the AutoPhysicist research application sent to its language-model provider. You are answering the application, not a person.

The complete request is in the files of this directory. request.txt holds it exactly as the application sent it; INDEX.txt lists the same text split into parts that can each be read whole.

Your final message is taken verbatim as the application's answer to that request.
```

它只说明三件事：作答对象是应用、请求在 packet 文件中、最终消息原样作为回答；不含格式、标记或章节指导。

**中性作答说明 v2**（`lightweight-blind-instruction-v2`，`tools/lightweight/blind/instruction-v2.txt`，sha256 `bc84fa3360dbbf4eb57414f3685d6cbff722baa5aad6bea1c0cd62403773ebeb`，代码中钉死；M11b 第 1 次尝试起新建的运行默认用它，第 15 节）原文：

```
You are answering one request that the AutoPhysicist research application sent to its language-model provider. You are answering the application, not a person.

The complete request is in the files of this directory. request.txt holds it exactly as the application sent it; INDEX.txt lists the same text split into parts that can each be read whole.

You work from the files of this directory only, and you do not run programs, scripts or commands of your own (Python or any other). When the request offers tools, the application runs them: you request them in your answer as the request describes, and their results come back with a later request of the application.

Your final message is taken verbatim as the application's answer to that request.
```

v2 逐字保留 v1 的三句（同序），只在第二段与最后一段之间加一段事实说明：作者只依据本目录的文件作答，不自行运行程序、脚本或命令（Python 或其他）；请求提供工具时由应用运行它们，作者按请求所写的方式在回答中请求，结果随应用之后的请求回来。它说的是通道的事实（工具由谁运行、结果怎样回来），与 v1 同类；不含研究、格式、标记或章节指导，也不说回答该写什么（`blindAuthorExecution.test.ts` 钉住它的文字与这几点）。起因：M11b 第 1 次尝试中，第一个提供 python 工具的请求（Data Need Check）的 Plan 作者用自己的 Bash 在本机运行了约 28 个 Python 程序（第 15 节）；v1 对运行程序一字未提，M9、M10b 的请求都不提供运行程序的工具，作者从未这样做过。

**中性作答说明 v3**（`lightweight-blind-instruction-v3`，`tools/lightweight/blind/instruction-v3.txt`，sha256 `304763991655a7d7a387ef098c2ecc6789578552568eff98b19838ebe65bd2f9`，代码中钉死；M11b 第 3 次尝试起新建的运行默认用它，第 16 节）原文：

```
You are answering one request that the AutoPhysicist research application sent to its language-model provider. You are answering the application, not a person.

The complete request is in the files of this directory. request.txt holds it exactly as the application sent it; INDEX.txt lists the same text split into parts that can each be read whole. You read the files of this directory with the file-reading tools (Read with the full path of a file, Grep and Glob with the full path of this directory as their path), not with a shell, not even to list or show them.

You work from the files of this directory only, and you do not run programs, scripts or commands of your own (Python or any other). When the request offers tools, the application runs them: you request them in your answer as the request describes, and their results come back with a later request of the application.

Your final message is taken verbatim as the application's answer to that request.
```

v3 是 v2 逐字节不变，只在第二段（讲本目录文件的一段）末尾加一句中性的通道说明：用读文件的工具（Read、Grep、Glob）读本目录的文件，Read 用文件的完整路径，Grep 与 Glob 以本目录的完整路径作 `path`，不用 shell，列出或显示它们也不用；去掉这一句及其前面的一个空格即得 v2。它与 v1、v2 的各句同类，只说通道的事实（本目录的文件用哪类工具读），不含研究、格式、标记或章节指导，也不说回答该写什么；工具名照所有者原文（`blindInstructionV3.test.ts` 钉住“去掉这一句即 v2”、只多一句、不含格式、研究与审计的字眼、行宽不超过阅读宽度）。起因（所有者决定 Q2，2026-09-30）：M11b 第 2 次尝试中，req-0009 的作者用自己的 Bash 以 `for` 循环显示各分片的开头，这种写法不在审计认可的组合只读形式之内，请求判受污染，按 D7 使整次尝试停止（第 15 节）；那次 8 个作答的作者中 5 个用过 Bash，共 7 次，6 次在认可的形式之内。审计规则不因 v3 改变（仍为 v13）：作者照旧能用 shell 读 packet，严格形式与组合形式照旧只登记通道差异，其余照旧判污染；v3 只是请作者不这样做（为什么不再放宽文法，见第 12 节）。

**中性作答说明 v4**（`lightweight-blind-instruction-v4`，`tools/lightweight/blind/instruction-v4.txt`，927 字节，sha256 `019f0eed68274d3b712fffc6953c2d5e0d3c3aae45e84c7666740d2b5089d9e0`，代码中钉死，`common.mjs` 的条目另带 `readTools: ["Read"]`；M11b 第 4 次尝试起新建的运行默认用它，第 17 节）原文：

```
You are answering one request that the AutoPhysicist research application sent to its language-model provider. You are answering the application, not a person.

The complete request is in the files of this directory. request.txt holds it exactly as the application sent it; INDEX.txt lists the same text split into parts that can each be read whole. You read the files of this directory with the Read tool alone, giving the full path of a file each time, not with Grep, Glob or a shell, not even to list, search or show them.

You work from the files of this directory only, and you do not run programs, scripts or commands of your own (Python or any other). When the request offers tools, the application runs them: you request them in your answer as the request describes, and their results come back with a later request of the application.

Your final message is taken verbatim as the application's answer to that request.
```

v4 是 v2 逐字节不变（不是 v3），只在第二段末尾加一句中性的通道说明：只用 Read 读本目录的文件，每次给出文件的完整路径，不用 Grep、Glob 或 shell，列出、搜索或显示它们也不用；去掉这一句及其前面的一个空格即得 v2，v3 的那一句不在其中。这一句是所有者决定 R1 给出的例句原文，一字未改（part A 决定 B1）：只一句；肯定的部分只点名 Read，排除的部分只点名 Grep、Glob 与 shell，全文不点名别的工具；不提 SubagentHandback（交回是 Claude Code 自己告诉子 agent 的交付通道，写进说明反而多一条指示）；不含研究、格式、标记或章节指导，也不说回答该写什么；所说属实：INDEX.txt 已列出各片的文件名，读 packet 不需要列目录，对 packet 目录的 Read 报的 EISDIR 也是审计认得的形式（`blindInstructionV4.test.ts` 钉住“去掉这一句即 v2”、只多一句、只点名 Read、不含 v3 的句子、换行与行宽）。起因（所有者决定 R1，2026-10-01）：M11b 第 3 次尝试中，run-05 req-0002 的作者照 v3 用了 Grep，pattern 带 ripgrep 不支持的前瞻 `(?!…)`，Claude Code 返回的 “Search failed — ripgrep rejected the pattern …” 不在审计规则 v13 认可的错误形式之内（`unverifiable_tool_error`），请求判受污染，按 D7 停止（第 16 节末）。为什么只点名 Read，以及 v4 只是说明、不是强制的残余风险，见第 12 节“作答说明 v4 与只读自测”。审计规则不因 v4 改变（仍为 v13）：作者照旧能用 Grep、Glob 与 shell，这些调用照旧按第 6 节判定；v4 的运行另要求只读的作者自测（`selftestReadOnly`，所有者决定 R2，第 8、10 节）。

版本随运行（M11b 第 1 次尝试）：`init` 把运行建立时的版本记入 `run.json` 的 `instruction`（`initRun` 的 `instructionVersion`，默认 `common.mjs` 的 `INSTRUCTION`：M11b 第 1 次尝试起为 v2，第 3 次尝试起为 v3，第 4 次尝试起为 v4），该运行的 packet 与审计此后一直用它（`packet.mjs`、`run.mjs` 按 `run.config.instruction.version` 载入，`common.mjs` 的 `INSTRUCTIONS` 钉住每个版本的 sha256，改字须升版；v4 的条目另带 `readTools`，即说明点名的读取工具，装置按它判定运行是否要求只读自测，按条目而不按版本名，`run.mjs` 的 `selftestReadOnlyTools`，part A 决定 B2）。run-01、run-02、run-03 的盲测运行都用 v1 建立，保留 v1；run-04-blind 用 v2 建立，保留 v2；run-05-blind 用 v3 建立，保留 v3（第 16 节为第 3 次尝试定下的 run-06 从未部署）；第 4 次尝试的 run-06、run-07（第 17 节，名字重新分配）起为 v4；`reinit-blind-run` 沿用旧运行的版本。`verify-author-selftest` 的 `sameInstruction` 要求自测运行与被核验的运行同一版本与 sha，所以 v1 运行不能以 v2 的自测核验，反之亦然；v3 的运行同样只认 v3 的自测，v4 的运行只认 v4 的自测，且另要求自测的作者只调用了 Read 与交回（`selftestReadOnly`，所有者决定 R2，第 8 节）。自测生成器建的自测运行取装置的默认版本，第 3 次尝试的装置之后即为 v3，所以 run-05 的工具提供型自测须用该装置重新生成（第 10、16 节）；第 4 次尝试的装置之后即为 v4，所以 run-06、run-07 的须在第 4 次尝试准备提交之后用该装置生成（第 10、17 节）。作者若仍以 shell 读 packet，审计照旧按第 6 节的严格形式与组合形式处理，不因说明 v2、v3 或 v4 改判；Grep、Glob 的调用同样照旧按第 6 节判定。

**派发提示 v1**（`spawn-prompt-v1.txt`，sha256 `585ce8c5ba24ed47c04ddcd57f554f200ee647bcc7cc8535e320c4b6a79282c2`；`{{PACKET}}` 替换为 packet 的绝对路径）：

```
Your task is in the directory {{PACKET}}. Start by reading {{PACKET}}\INSTRUCTION.txt.
```

**超长行**：装置取 1,600 个 UTF-16 码元为阅读宽度。request.txt 中更长的行，在 `request.wrapped.txt` 与各片中每 1,600 个码元插入一个换行（不拆开代理对）；去掉这些插入的换行即逐字节得回 request.txt（`packet-manifest.json` 记下插入位置，测试核对）。这一情形登记为通道差异 `overlong_lines_wrapped_view`。作者可见的阅读文件（各片、分行视图、INDEX、INSTRUCTION）中没有任何一行超过阅读宽度；写 packet 时即核对，超出即拒绝写出。

1,600 是选定的宽度，不是实测的工具上限。依据如下：
- 较早的 Claude Code 版本在 Read 工具说明中写明截断超过 2,000 个字符的行（代码常量 `READ_TOOL_DOCUMENTED_LINE_CUT`）。
- 2026-09-26 实测当前版本，1,600、2,000、2,001、4,000、12,000 个字符的行（含一行 CJK）都完整返回，行尾标记都在。文件以换行结尾时，工具在最后多显示一个空的编号行（M8 自测作者的 transcript 同样如此）。证据在 `output/lightweight-impl/M8/evidence/read-line-width-2026-09-26.json`。
- M8 审查另扫描了 2,612 个 transcript：Read 结果中超过 2,000 个字符的行共 598 条，没有一条被截断。Plan 作者的 Read 工具说明只写默认读 2,000 行，没有逐行截断的说法。
- 还没有 Plan 作者实际读过超过 2,000 个字符的行。

保留分行视图，是为了在截断长行的工具版本下每一行仍能完整读到。审计只按 Read 结果实际返回的行计算，工具截断与否都成立：显示时被截短的长行记为没有读完整，不算与登记内容不符（第 6 节）。

**身份**：`identity.json` 的 `identityKey` = `taskId:callId:提示 sha256`。taskId 与 callId 由引擎任务目录中字节相同的 `calls/<callId>/request.md` 唯一确定（零个或多个即拒绝，不猜）；另记中继请求编号、inbox 记录的 sha256、中继与请求中的模型标识。

## 4 协调者的操作循环

以下命令都在仓库根目录运行（Git Bash 或 PowerShell 均可；路径含中文时加引号）；`<R>` 为运行目录，`<K>` 为本会话的纪元号。命令逐个运行，等上一个返回后再发下一个（第 2 节“运行锁”）。

1. 会话开始：`node tools/lightweight/blind/blind.mjs begin --run <R> --label "<会话名>"`，记下返回的 `epoch`。
2. `node tools/lightweight/blind/blind.mjs next --run <R>`，按其建议执行。M287 part A 起，排队与已派发请求的动作另带 `deadline`：该请求引擎调用的截止、剩余时间与给新作者的预算（`atRisk`），记录给不出截止时没有这一项（下文“截止前的余量”）。
3. 新请求：`intake --run <R> --epoch <K>`（实跑时只收中继 `/__status` 列为 pending 的请求；孤儿文件不收）。
4. 派发：`claim --run <R> --epoch <K> --req req-NNNN`，得到 `spawn`：`subagent_type`、`description`、`prompt`、`run_in_background: false`。**用 Agent 工具**（`subagent_type: "Plan"`）在前台派发（`run_in_background: false`），逐字发送 `prompt`，不加任何文字；`description` 用返回值。后台派发（`run_in_background: true`）的作者，装置一律不发布（`AUTHOR_BACKGROUND`，以 meta 的 `requestShape` 为准，第 5 节）。前台作者同样会收到 Claude Code 的 SubagentHandback 提示，用 SubagentHandback 交回回答、再写一句附言：这是本机 Claude Code 的交付方式（M8.1），装置取交回消息作回答（第 1、5 节）。协调者对此什么都不做：Agent 工具的返回只是一句“报告已作为消息交给你”，交回副本以另一会话发来的消息出现在协调者面前，两者都不转交、不改写、不参与发布。一个请求只派一次。`claim` 拒绝（`PACKET_CHANGED`、`DEPLOYMENT_UNVERIFIED`、`ROTATION_DUE`，带 `stopGates` 的运行停止之后的 `CONTAMINATION_STOP`、`ACCEPTANCE_LOST`，有请求待审计时的 `AUDIT_PENDING` 等）或返回 `claimed: false` 时不派作者；返回 `completedInterruptedClaim: true` 时派一次（第 2 节）。带 `stopGates` 的运行中，上一个发布的请求 `audit` 之后才认领下一个：闸门只看盘上已写下的审计。复核修复第 1 批起这由装置执行：有请求已发布、尚未审计时 `claim` 与 `redispatch` 以 `AUDIT_PENDING` 拒绝、什么都不写，`next` 只给 `audit`（下文“停止闸门 D7、D8”）。M287 part A（所有者决定 H2，2026-10-29）起 `claim` 返回 `deadline`；该请求引擎调用的剩余时间少于给新作者的预算时以 `CLAIM_DEADLINE_RISK` 拒绝、什么都不写（在轮换上限之前判），`next` 这时给出 `close_keep_acceptance` 而不是 `claim`；确要认领时加 `--accept-deadline-risk "<理由>"`，理由连同当时的剩余与预算（`deadlineRisk`）写进认领文件与链记录（下文“截止前的余量”）。M287 part A（所有者决定 H4，2026-10-29）起另有两个拒绝码，都在写任何东西之前判：带 `misjudgementHold` 的运行处于误判暂停时，`claim` 与 `redispatch` 以 `CONTAMINATION_HOLD` 拒绝（停止闸门的一种）；带 `harnessPin` 的运行，装置代码（`tools/lightweight/blind/*.mjs`）与有效钉值不符时，`claim`、`redispatch`、`publish`、`audit`、`abandon-author` 以 `HARNESS_CHANGED` 拒绝（下文“误判暂停”）。
5. 作者结束后：`publish --run <R> --epoch <K> --req req-NNNN`（transcript 末尾的记录还没写完时以 `TRANSCRIPT_BEING_WRITTEN` 拒绝，稍后重跑；交回之后附言还没写出或没有以 `end_turn` 结束、且父会话还没记下 Agent 调用完成时，或父会话记下完成之后 transcript 又有变化时，以 `AUTHOR_NOT_FINISHED` 拒绝，Agent 工具返回之后重跑即可；交回读不清时以 `AUTHOR_HANDBACK_UNCLEAR` 拒绝，最终消息没有 stop_reason 而出自未核对截断处理的 Claude Code 版本时以 `AUTHOR_COMPLETENESS_UNSHOWN` 拒绝，两者 `next` 都给出 `close`，第 5 节）。`next` 给出 `abandon_or_close` 时（API 错误、被中断、停滞，或在后台启动且已结束或停滞）：`abandon-author --run <R> --epoch <K> --req req-NNNN --transcript <文件> --reason "<原因>"`，再 `redispatch --run <R> --epoch <K> --req req-NNNN --reason "<原因>"`，派发返回的提示一次；或者 `close`（第 2 节）。带 `stopGates` 的运行停止之后 `redispatch` 拒绝、`next` 只给 `close`；被中断的尝试一经放弃即使运行停止（下文“停止闸门 D7、D8”的延伸）。仍在工作的后台尝试，`next` 给出 `wait`。重派之前先看 `next` 给出的剩余时间（M287 part A，所有者决定 H2）：少于给新作者的预算时 `redispatch` 在 `AUTHOR_EXISTS` 之后、宽限（`REDISPATCH_TOO_EARLY`）之前以 `REDISPATCH_DEADLINE_RISK` 拒绝、什么都不写（等宽限只会让余量更少），`next` 把 `abandon_or_close`、`wait_or_redispatch` 改为 `close_keep_acceptance`：先按下文的标准次序关闭，不重派；确要重派时加 `--accept-deadline-risk "<理由>"`（同上记录；先前认领记下的 `deadlineRisk` 不带进新的认领文件）。
6. `audit --run <R> --epoch <K> --req req-NNNN`。有放弃的尝试仍在工作时它以 `ATTEMPT_UNSETTLED` 拒绝、什么都不写，`next` 给出 `wait`：等尝试结束或停下 10 分钟后再审计（第 2 节）。
7. 回到第 2 步；`next` 给出 `rotate` 时结束本会话，由新会话从第 1 步继续。新会话先认领已入队的请求（`next` 给出的 `claim`），再做其余的审计。带 `stopGates` 的运行（第 16 节）相反：先做完待做的审计，再认领；有请求已发布、尚未审计时，`next` 不给 `rotate` 也不给 `claim`，只给 `audit`，新会话的 `claim` 以 `AUDIT_PENDING` 拒绝（复核修复第 1 批，发现 idx 0：原来的次序让新会话在受污染的审计写下之前认领）。审计只要几秒，耗时照样分列：已入队的请求在轮换期间的等待不是作者耗时，审计规则 v9 起每个请求的 `timing` 把它（`queueToClaimSeconds`）与认领到作者开始（`claimToAuthorStartSeconds`）、作者自身耗时（`authorSeconds`，作者 transcript 第一条到最后一条记录）分列，逐请求耗时表按这三列写，不把轮换的等待算进作者耗时（M9 缺陷 H5）。
8. 运行结束（到达停止边界且中继无 pending）：**在服务仍在运行、中继 idle 时**运行 `audit-final --run <R>`，报告写到 `<R>/audit-final-<时间>.json`；报告写成之后才停服务（`blind.mjs stop` 或停实例）。先停服务再做 audit-final，中继不可达，`relay.idle` 不成立，报告不通过（M9 偏离第 4 条：19:47:48Z 停服务、19:48:13Z 做 audit-final）。服务已停的运行，要重做 audit-final 时须先按原实例重新启动服务（不开 Auto，不发调用），核对中继 live 且 idle，做完再停。

**经接口的控制操作（M11a part B，M10b H3、H11）。** 对实例的控制操作一律用

```
node tools/lightweight/blind/blind.mjs control --run <R> --action <A> --task <lw-id> --note "<做什么、为什么>" [--stage <id>|none] [--exit <出口> [--model <id>]] [--python <路径>] [--req req-NNNN]
```

`<A>` 为 `stop`、`resume`、`pause`、`auto-on`、`auto-off`、`boundary`（`--stage`，`none` 即取消边界）、`exit`（`--exit`）、`archive`、`restore`、`regenerate`（`--stage`，阅读版重生成）、`execution-config`（`--python`，程序执行的解释器）。命令（`control.mjs`）从 `run.json` 的 `tasksRoot` 找到实例，核对实例的准备记录写的正是本运行（否则 `INSTANCE_UNKNOWN`）；先经 `GET /api/health` 核对后端端口上的正是本实例（状态 ready、`projectRoot`、发布指纹），不符或不可达即拒绝（`BACKEND_NOT_TARGET`、`BACKEND_UNREACHABLE`），什么都不发、不记；然后带发布指纹头（`X-AutoPhysicist-Release`，准备记录的指纹，与页面相同）发出这一个 API 调用，并在运行锁内把操作者输入连同调用（方法、路径、请求体）与回答（状态、是否接受、回答中的运行状态、调用前后 `run/events.jsonl` 新增的引擎事件的种类与时间）一起进链（第 7 节）。实例拒绝的调用（非 2xx）或没有可读回答的调用照样进链（`accepted` 为 false 或未知：它已到达或可能已到达应用），命令以 `CONTROL_REFUSED` 或 `CONTROL_NO_ANSWER` 失败并写明链记录的序号：先查看任务状态，再决定下一步。`--req` 只作记录（例如写明为哪个关闭的请求退掉在途调用）。此前每次控制都是手写 curl，操作者输入另行登记：被后端拒绝的一次没有留下任何痕迹，登记比引擎事件晚 22 s（M10b H11）。

M11a 复核修复第 9 批（发现 idx 21）起：
- 命令在运行锁内、发出调用之前写下意图 `control-intents/intent-<时间>-<id>.json`（动作、任务、方法、路径、请求体、调用前任务事件的行数），链记录把它列为证据（`control.intent`）。命令在调用发出之后、进链之前被杀（或进链失败）时，意图留下而没有链记录：`status` 列为 `controlIntentsLeft`，`next` 给出 `check_control`，audit-final 列为 `unchainedRecords.controlIntents`、不通过。处理：`break-lock --reason` 移走被杀命令留下的运行锁，查看任务状态，然后下一条 `control` 或 `operator-input` 先把每个留下的意图补记为它原本的那次输入（`interrupted: true`，`status`、`accepted` 为 null：发出与否、回答如何不知道），并写明引擎在调用前所读行之后记下的、这次调用会引起的那条事件（有的话）。此前这次输入不留任何痕迹。
- M11a 复核修复第 10 批（发现 idx 15）：命令不是被杀、而是进链本身失败时（运行锁被绕过，链记录的位置已被别的命令占去：`CHAIN_RACE`；磁盘写满、文件被占用等写入错误），调用已经发出。此前这个错误原样返回：看不出调用已被实例接受，`CHAIN_RACE` 还说“重跑同一命令”，重跑会把调用再发一次，真正生效的那一次仍没有记录。现在命令先按盘上的链重读：链中已有记录以意图为证据时（本命令的记录已写出、只有锚点失败，或别的命令在此期间把意图补记为中断），以 `CONTROL_CHAIN_FAILED` 写明那条记录的序号与实例的回答；否则把回答写在意图旁（`control-intents/outcome-<同一时间与 id>.json`，内容为本应进链的调用记录），以 `CONTROL_NOT_CHAINED` 写明调用已发出、实例的状态与是否接受、**不要重跑**、意图与回答的文件，以及补记的办法。`status` 另列 `controlIntentsAnswered`，`next` 的 `check_control` 另列 `answered`；下一条 `operator-input` 或 `control` 连同这份回答补记（`chainedLate: true`，证据为意图与回答两个文件；回答中的引擎事件已被别的记录登记时不再重复登记）。回答写不出时（同样是写入错误），错误信息照写状态，补记时结果为未知。`CHAIN_RACE` 本身说明锁被绕过，先查明是哪条命令。
- 链记录另写 `operatorEvents`：引擎自己对这次输入的记录，即任务 `run/events.jsonl` 中调用前所读行之后、这次调用引起的第一条操作者事件（`<lw-id>#<行号>`、种类、时间与该行的 sha256，不记文字；第 6 节“审计规则 v12”第 6 条）。stop、pause、resume 为同名的 `user_control`，exit 为同一出口的 `exit`，实例拒绝的调用为引擎对它的 `rejection`（来自用户），其余动作不引起事件。resume 与 exit 以 202 回答、之后才写事件，命令至多再等 10 s；仍没有时记下 `operatorEventMissing`，事件之后出现时 audit-final 把它列为未登记，届时用 `operator-input --engine-event` 补上。

**关闭在途请求的标准次序（M10b H3）。** 请求以 `close` 关闭时（例如 `AUTHOR_HANDBACK_UNCLEAR`、`AUTHOR_COMPLETENESS_UNSHOWN`），它的引擎调用仍在途，引擎会一直等到调用时限（90 min）。退掉它、让同一轮重做，按下列次序，每步一条 `control`（`--req` 写关闭的请求），逐步看回答再做下一步：
1. `close --req req-NNNN --reason "<原因>"`：关闭（作者 transcript 进链，第 2 节）；带 `stopGates` 的运行中，返回的 `acceptanceLost.lost` 为真时不做第 2–5 步，按规则 D8 的预写步骤只 `control --action stop` 并停下（下文“停止闸门 D7、D8”）；
2. `control --action stop`：引擎中止调用，记为 `sent_after_stop`，Auto 随之关闭，运行停在 user_stopped；
3. `control --action resume`：运行进入 `technical_pause(call_outcome_unknown)`，出口含 `retry_after_check`（用 `status` 或任务视图核对）；
4. `control --action auto-on`：先开 Auto，出口之后本阶段才会自动继续（M10b 的实际次序）；
5. `control --action exit --exit retry_after_check`：该调用记下 `resolution`，引擎以同一计划准备新调用；然后按 `next` intake 新请求、照常派发。
这样关闭的请求满足 `passedExceptClosed` 的前两条，新请求审计干净时满足第三条（第 6 节“审计规则 v12”）。另两条看关闭的作者（M11a 复核修复第 10 批）：作者须审计干净，且须迫使关闭，即它没有给出 `publish` 会取的回答、也不是仍在工作。只关闭 `publish` 以 `AUTHOR_HANDBACK_UNCLEAR`、`AUTHOR_HANDBACK_UNDELIVERED`、`AUTHOR_COMPLETENESS_UNSHOWN`、`AUTHOR_TRANSCRIPT_MIXED`、`AUTHOR_MODEL_MISMATCH` 等拒绝、`next` 给出 `close` 的请求；作者已作答就发布，仍在工作就等，未结束的作者要等它 10 分钟没有写入（与放弃相同）再关闭。`AUTHOR_TRANSCRIPT_MIXED` 迫使关闭，但记录不全是作者自己的，作者审计不干净（`mixed_records`），这样的关闭仍不被接受。`close` 在返回中写明每个作者当时的判定（`verdictAtClose`），不是被迫的关闭另给 `notices`：它照样记下，但 `passedExceptClosed` 不接受，验收不能按装置的判据通过，交所有者裁决（装置没有接受它的选项；按名接受只用于没有作者审计的关闭，第 6、14 节）。共 4 次操作者输入（stop、resume、auto-on、exit），与 M10b 相同，但每次在同一步登记、带着 API 调用与回答。引擎是否提供单一的“放弃在途调用”仍由所有者决定（协调者按委托决定不在引擎中新增）。误判暂停（M287 part A，所有者决定 H4；下文“停止闸门 D7、D8”的“误判暂停”）关闭排队与已认领的请求时只做第 1、2 步，reaudit 进链之后再按第 3–5 步恢复（第 5 步的 exit 只在第 2 步确实停下了在途调用时做）；`run.mjs` 的 `STANDARD_CLOSE_ORDER` 即这五步。

**截止前的余量（M287 part A，所有者决定 H2，2026-10-29）。** 引擎在调用发出时写下计时记录 `<任务>/service/timers/<callId>.json`（`startedAt`、含延长的 `deadlineAt`、`timeoutMs`、`ended`；`server/src/lightweight/service/handoff.ts` 的 `CallTimer`），装置据它算出排队与已派发请求的引擎调用还剩多少时间（`run.mjs` 的 `callDeadline`、`requestDeadline`）。没有可用的计时记录时，取调用记录 `meta.history` 中最后一次 `sent` 的时间加准备记录的 `engineDeadline.callTimeoutMs`（准备记录须写明本运行）。两者都没有，或调用已不在途（状态不是 `prepared`、`sent`，或计时记录已结束）时不判，行为与输出逐字照旧（此前的运行、测试夹具与 Codex 运行都是这样）。给新作者的预算（`redispatchBudget`）是本运行已发布作者自身耗时（`audit.json` 的 `timing.authorSeconds`）的 90 百分位（最近秩）、同阶段上一位已发布作者耗时的 1.25 倍与 20 分钟三者中最大的，再加 3 分钟；还没有已发布作者时为 23 分钟。剩余少于预算时：
- `claim` 以 `CLAIM_DEADLINE_RISK`、`redispatch` 以 `REDISPATCH_DEADLINE_RISK` 拒绝，什么都不写、不进链，错误的 `details` 写明剩余、预算及其各项与标准次序（`steps`）；停止闸门先判（运行停止时照旧是 `CONTAMINATION_STOP`、`ACCEPTANCE_LOST`）；
- 运行未停止时，`next` 把 `claim`、`abandon_or_close`、`wait_or_redispatch` 改为 `close_keep_acceptance`（`insteadOf` 写原动作，`steps` 即上面的标准次序，`run.mjs` 的 `STANDARD_CLOSE_ORDER`）：趁调用仍在途按标准次序关闭（`close` 与 `stop` 都在截止之前），关闭仍能满足 `passedExceptClosed`，引擎以新调用、完整的时限再问这一阶段；作者仍在工作时 `next` 照旧给 `wait`、只附上剩余时间（这时关闭与等待都会丢掉验收）；运行已停止时照停止的预写步骤，不改；预算不小于调用的整个时限（计时记录的 `timeoutMs`，退路时为准备记录的调用时限）时关闭也无济于事（审查补正：标准次序的 exit 以同样时限的新调用再问，新调用一发出就有风险，`next` 会一再建议关闭；同阶段上一位作者超过约 69.6 分钟就会如此），这时 `next` 保留原动作，`deadline` 带 `closeWouldNotHelp: true` 与 `callTimeoutMs`，`why` 写明只有 `--accept-deadline-risk` 才能派发，`claim`、`redispatch` 的拒绝也不再建议关闭；
- 确要派发时 `claim` 或 `redispatch` 加 `--accept-deadline-risk "<理由>"`：理由连同当时的 `deadlineAt`、来源、剩余与预算（`deadlineRisk`）写进认领文件与链记录；没有风险时给出的理由不记录（返回 notice 说明）。
起因：run-14-blind 的 req-0024，调用 11:29:48Z 发出、截止 12:59:48Z；第一个作者以 API 错误结束、被放弃之后，12:46:02Z 重派，只剩 13.8 分钟（按 run-14 已发布作者的耗时，预算为 26.6 分钟：90 百分位 23.6 分钟加 3 分钟）。新作者到截止时仍在工作，调用变为 `unknown`，关闭永远不被接受，运行按 D8 停止；12:45 按标准次序关闭则不会丢掉验收。引擎的延长（`POST /tasks/:id/extend`，只能 +30 或 +60 分钟）不采用：中继对一个请求只等 100 分钟（`AP_LIVE_RELAY_WAIT_MS`），延长到这之后的部分收不到回答。测试：`blindDeadlineRisk.test.ts`（其中按 run-14 的记录重放这一次重派）。

**截止已过或已不在途的调用（M11b 第 3 次尝试，所有者决定 Q3 (d)，2026-09-30）。** 上面的标准次序假定关闭时调用仍在途（调用记录的状态为 `prepared` 或 `sent`，任务视图的 `engine.openCall` 指着它）。关闭之前先看调用记录的状态（M287 part A 起 `next` 与 `claim` 另给出计时记录中的截止与剩余时间，上一段）。截止已过的调用，引擎在截止时把它记为 `unknown`（本机待机时计时器在唤醒时才触发，第 15 节第 2 次尝试的 req-0007 即如此：截止本应在 16:21:42Z，唤醒在 18:42:57Z，状态记为 `unknown`）；回答已被收下的为 `received`；从未发出的为 `no_response_confirmed`。`stop` 只中止在途的调用（`engine.ts` 的 dispatch），这些调用永远成不了 `sent_after_stop`，它们的关闭永远不被 `passedExceptClosed` 接受（第 6 节“审计规则 v12”第 1 条）。所以：
- 带 `stopGates` 的运行（第 16 节的 run-05；第 17 节的 run-06、run-07；第 18 节的 run-08；第 19 节的 run-09；第 20 节的 run-10；第 16 节为第 3 次尝试定下的 run-06 从未部署）：`close` 返回 `acceptanceLost.lost` 为真（原因 `call_not_in_flight`），运行按规则 D8 停止，照下文的预写步骤只做 `close` 与 `control --action stop`，不做 `resume`、`auto-on`、`exit`；任务停在 `technical_pause(call_outcome_unknown)` 时，stop 只关 Auto、机器状态不变（`engine.ts` 的 `applyUserControl`），运行不再发出调用。
- 不带 `stopGates` 的运行（run-01 至 run-04，都已只作证据）：没有闸门；`close` 之后任务停在 `technical_pause(call_outcome_unknown)`，出口 `retry_after_check` 使同一轮重做（第 2 次尝试的做法），这次关闭照样不被接受，写入报告。
作者被中断或收到任何操作者输入、作者没有迫使关闭，也使关闭永远不被接受，同样按规则 D8 停止（下一段）。所有者决定 Q4：这两种情形不放宽，只预防：运行期间本机不睡眠、没有人中断前台作者（第 16 节第 0 步）。

**停止闸门 D7、D8（M11b 第 3 次尝试，所有者决定 Q3 (a)、(b)，2026-09-30；规则的来历见第 15 节，部署见第 16 节）。** `run.json` 有 `stopGates: { contamination: true, acceptanceLost: true }` 的运行由装置自己执行两条预先写定的停止规则（`run.mjs` 的 `STOP_GATES`、`stopGate`）。`prepare-run.mjs prepare` 给它准备的每个新运行都设这一字段，`blind.mjs init --stop-gates`（开关，不带值）同样设，`reinit-blind-run` 沿用；run-01 至 run-04 都没有它，装置对它们一概不读不算，行为与输出逐字不变。`verify-instance` 另核对 `runStopGates`：`run.json` 的 `stopGates` 须与准备记录的 `run.config` 完全一致（第 8 节）。M287 part A（所有者决定 H4，2026-10-29）起，`prepare` 给它准备的每个新运行（Codex 运行除外）另设 `misjudgementHold: { rules: ["unverifiable_tool_error", "unverifiable_tool_result"], maxPerRun: 1 }` 与 `harnessPin`（`tools/lightweight/blind/*.mjs` 各文件按 LF 归一化后的 sha256、清单的 sha256 与当时的审计规则版本；`misjudgementHold.mjs`），`blind.mjs init --stop-gates --misjudgement-hold` 同样设（`--misjudgement-hold` 须与 `--stop-gates` 同用），`reinit-blind-run` 保留暂停、按做新运行的装置重新钉住；run-01 至 run-15 与 Codex 运行都没有这两个字段，行为与输出逐字不变（下文“误判暂停”）。`verify-instance` 的 `runStopGates` 仍只核对 `stopGates`，不拿这两个字段与准备记录比较（`run.json` 自第一条链记录起由 hash 链锁住，第 2 节；实施记录“M287 part A”写明这一项没有做）。
- **规则 D7（污染）**：任一个已进链的逐请求审计判该请求受污染（`verdict.contaminated` 为真，规则是否为 `author_ran_program` 都一样）；被中断的 `audit` 留下、尚未进链的 `audit.json` 也算（`audit` 会原样把它进链，判定已定）。例外（M287 part A，所有者决定 H4）：带 `misjudgementHold` 的运行中，污染全部是装置核验不了的固定文字（`unverifiable_tool_error`、`unverifiable_tool_result`）、又满足下文“误判暂停”的全部条件时，运行暂停而不是结束；已 reaudit 的请求以其进链的 `reaudit-1.json` 中的审计为准。
- **先审计、再认领（复核修复第 1 批，发现 idx 0）**：D7 只看已写下的审计。此前 `next` 在发布之后同时给出 `[audit req-N]` 与 `[claim req-N+1]`，本节第 7 步还让轮换后的新会话先认领，受污染的审计写下之前就能认领下一个（第 2 次尝试的步进脚本即如此）。现在带 `stopGates`（`contamination` 为真）的运行中，只要有请求处于 published（已发布、尚未审计），`claim` 与 `redispatch` 就以 `AUDIT_PENDING` 拒绝（`details.pending` 列出这些请求），什么都不写、不进链；`audit` 因放弃的尝试仍在工作而以 `ATTEMPT_UNSETTLED` 拒绝时同样等待（请求仍是 published）。`next` 此时只给 `audit`（或 `wait`），不给 `claim` 与 `rotate`，`audit` 与 `wait_or_redispatch`、`abandon_or_close` 的说明写明重派等待审计；`next`、`status` 的 `stopGates.auditPending` 列出待审计的请求。它不是停止，审计写下之后照常继续。它只收紧：不改任何审计判定。
- **规则 D8（接受丢失）**：某个关闭再也不能满足 `passedExceptClosed`。`close` 在写 `closed.json` 之前判定，结果 `acceptanceLost`（`rule`、`evaluatedAt`、调用当时的事实 `call`、`lost`、`reasons`）写进 `closed.json`、随关闭进链，也在返回中给出；丢失时返回另有一条写明 D8 与预写步骤的 notice。丢失的原因（`run.mjs` 的 `acceptanceAtClose`、`closedCallLoss`、`attemptLoss`）：
  - 调用：状态不是 `prepared`、`sent`、`sent_after_stop`（`call_not_in_flight`，例如截止已过的 `unknown`、已收下回答的 `received`）；引擎已为它保存回答（`call_answer_saved`：`answer.txt`、`partial-answer.txt` 或 receipt）；出口不是 `retry_after_check`（`call_resolution_other`）；读不到调用记录（`call_unreadable`）；
  - 关闭的作者：被中断或收到任何操作者输入（`author_interrupted`、`author_operator_input`；按 audit-final 对关闭作者的同一算法计数，读 `close` 刚复制进链的 `closed-author-N.jsonl`）；它的记录已定下的不干净（`author_unclean`，`unclean` 列出 audit-final 对同一记录的判定码，复核修复第 1 批，见下）；没有迫使关闭（`author_not_forced`，即原有的 notice，第 6 节“审计规则 v12”第 2 条）；
  - 该请求被放弃的尝试：收到操作者输入（`attempt_interrupted`、`attempt_operator_input`），记录已定下的不干净（`attempt_unclean`，复核修复第 1 批），或进链副本读不出（`attempt_unreadable`）；判定本身失败（`evaluation_failed`）也按丢失记。
  - **记录已定下的不干净（复核修复第 1 批，发现 idx 2；决定 C3 推翻 part A 决定 A4 的前半，所有者可推翻）**：`run.mjs` 的 `fixedUnclean` 用 audit-final 的同一组函数（`toolContamination`、`canaryTouches`、`openingFraming` 等），只取以后的记录再也改不掉的：污染（结果尚未记下的工具调用只按它的输入判，`classifyToolUse`：它的结果仍可能显示 packet，例如对 packet 目录的 Read）、canary、不是 JSON 的行、不是它自己的记录、运行不允许的 Workflow 派发、早于请求第一次认领、不是 Plan 实例，放弃的尝试另有已记下交付的交回。仍可能改变的几项不计：未静止（`unsettled`）、原文件不在（`original_missing`）、未核验的 Claude Code 版本（之后的自测可能核验它）、副本改动或原文件被改写（`copy_changed`、`transcript_rewritten`）、关闭没有复制的作者。Claude Code 只追加，audit-final 读的是副本或以副本开头的原文件，所以这里判出的每一码 audit-final 都会判出。第 2 次尝试 req-0009 那样用 shell 循环读 packet 的作者，若交回被截断（M10b req-0011 的形状，迫使关闭）而被关闭，此前 D7（关闭的请求没有逐请求审计）与 D8 都看不到，运行要到 audit-final 才知道；现在在关闭的那一步停止。
  - **已发布请求的审计中永久的发现（复核修复第 2 批，发现 idx 4；第 2 批决定 E2，所有者可推翻）**：已发布或已审计的请求，其审计（进链的，或被中断的 `audit` 留下、尚未进链的 `audit.json`，与 A6 同理）由现行规则（引入时为 v13，现为 v16；带 `harnessPin` 的运行按规则谱系，见本条下文）算出、又带有 audit-final 必定再判出的发现时，同样按 D8 停止（原因 `audit_findings_permanent`，`findings` 列出这些码，条目写 `closed: false`；`run.mjs` 的 `PERMANENT_AUDIT_FINDINGS`、`permanentAuditFindings`）。这些发现都出自发布时进链、以后不变的东西：作者 transcript 的进链副本（`extraction.json` 记下它的 sha256，审计读副本，不读原文件）、`extraction.json` 自己记下的事实、请求的认领（已发布的请求不再认领）与 `run.json`。按类是：到达作者的操作者输入（`later_user_messages`、`meta_user_messages`、`spawn_prompt_differs`、`tool_result_operator_input`、`tool_result_side_text`，即关闭作者的 `author_operator_input` 在已发布请求上的对应）；派发与记录（`workflow_dispatch`、`author_started_before_claim`、`author_not_plan`、`author_background`、`transcript_malformed_lines`、`author_transcript_mixed`）；模型与交回（`author_model`、`author_final_by_claude_code`、`author_handback_unclear`、`author_handback_undelivered`）；发布的回答是否仍是副本给出的那一份（`final_message_changed`、`answer_channel_differs`）；另有 audit-final 在同一规则版本下从进链审计保留的（发布作者原文件的四项 `author_transcript_rewritten`、`author_transcript_unsettled`、`author_answer_changed_after_publication`、`author_transcript_mixed_after_publication`，与一切 `abandoned_attempt_*`；audit-final 以 `chained_audit_original_changed`、`chained_audit_attempt_unclean` 保留）。仍可能消失的不计：`engine_answer_missing`（审计可能早于引擎保存回答，之后 audit-final 不再判出；调用已不能收下回答的，见下一条）与中继一侧的交付发现 `relay_response_differs`、`finish_sidecar_differs`（中继运行目录中的文件，中继把它们从 outbox/ 移到 done/），以及中继与引擎的记录、提示 sha、模型标识、说明版本、登记内容不可重算、作者数、副本改动、带入清单等（受污染、第二个作者、packet 改动归 D7）。复核修复第 5 批（发现 idx 13，决定 K1）起另计交付一类中比对引擎已保存内容的两项 `engine_answer_differs`、`engine_finish_reason_differs`：引擎从不替换已保存的回答，回执（其中的结束原因）只在保存回答时写一次、紧在回答之前（`server/src/lightweight/calls.ts` 的 `saveAnswer`；之后的 `setStatus` 保留回执），而它们比对的抽取已进链；audit-final 读同一个调用目录，目录若不在则改判 `engine_answer_missing`，`noFindings` 照样不能成立。第 2 批决定 E2 曾因它们依赖引擎的记录而从严不计，本批只读核对引擎代码之后改计。其他规则版本算出的审计不计：audit-final 按现行规则重算它。M287 part A（所有者决定 H4）起，带 `harnessPin` 的运行中钉值的版本、本运行 reaudit 迁出与迁入的版本都与现行版本算同一规则（`run.mjs` 的 `rulesLineage`）：此前规则在运行中途升版，早先审计的永久发现就会悄悄不计；没有钉值的运行只认现行版本，与此前相同。此前 D7 只看污染、延伸（A5）只看放弃的尝试：已发布作者收到操作者输入时，运行照常认领、派发，直到 audit-final 才因 `noFindings` 不通过（run-01-blind 的 req-0007、req-0010 的进链审计即各有 `meta_user_messages` 而不受污染，审计规则 v7）。
  - **已发布请求的调用再也收不下回答（复核修复第 5 批，发现 idx 13，决定 K2）**：已发布或已审计的请求，其引擎调用状态为 `unknown` 或 `no_response_confirmed`、调用目录中又没有 `answer.txt` 时，同样按 D8 停止（原因 `call_answer_never_saved`，条目写 `closed: false`；`run.mjs` 的 `publishedCallLoss`）。引擎不为这样的调用保存转来的回答（与下文排队、已派发请求的 `call_not_in_flight` 同一依据），audit-final 必判 `engine_answer_missing`。发布之后、引擎收下回答之前截止到期（例如本机待机：第 2 次尝试的 req-0007 在发布之前即如此）就是这种情形：审计若在调用仍为 `sent` 时做，只记下可消失的 `engine_answer_missing`，此前闸门不停，任务却停在 `technical_pause(call_outcome_unknown)`。`sent`、`sent_after_stop`（仍可能收下）、`received` 与已有 `answer.txt` 的都不计。
  - **闸门不停的发现（复核修复第 5 批，发现 idx 13，决定 K3）**：逐请求审计 `verdict.clean` 为假而不受污染、闸门又不停时，剩下的码都是仍可能在 audit-final 之前消失、或依赖中继与环境记录的；停止规则只有预写的 D7、D8，由装置判定，协调者不按自己的判断停止（停下会白白结束一次仍能通过的尝试），照 `next` 继续，记下并简报所有者，由 audit-final 定论（第 16 节第 12 步）。把 D7 或 D8 扩展到一切 `verdict.clean` 为假的审计由所有者决定（第 12 节）。
  `sent_after_stop` 仍算可接受（关闭之前已经 stop 的调用仍能满足前两条；part A 决定 A2）。M10b req-0011 的形状（调用在途、作者干净且迫使关闭）不触发，按上面的标准次序 stop、exit 之后也不触发。闸门在每次 `claim`、`redispatch`、`next`、`status` 时另按调用的现状再判一次（原因另记 `sinceClose`）：关闭时可接受、之后截止已过、迟到的回答被收下或走了别的出口，同样停止。复核修复第 1 批起它还再判：关闭作者在关闭之后写下的内容（原文件以副本开头、多出整条记录时，按 audit-final 读它的办法：其中的操作者输入与已定下的不干净，`closedAuthorGrowth`），以及该请求放弃的尝试的现状；`close` 在 `closed.json` 写下之后、进链之前被中断的，`closed.json` 的判定已定（重跑 `close` 会原样进链，与 A6 对 `audit.json` 同理），闸门照关闭的请求读它（条目写 `chained: false`）。仍只由 audit-final 判定的是上面“仍可能改变的几项”（未核验的 Claude Code 版本等）。延伸（part A 决定 A5，协调者判断，所有者可推翻）：没有关闭的请求，只要它被放弃的尝试收到过操作者输入（被中断的尝试可以按 `abandon_or_close` 放弃），它的审计必有 `abandoned_attempt_operator_input`、永远不能通过，同样停止（条目写 `closed: false`），`redispatch` 当即拒绝；复核修复第 1 批起，放弃的尝试记录已定下的不干净（`attempt_unclean`）同样如此；排队或已派发的请求，其引擎调用状态为 `unknown` 或 `no_response_confirmed` 时（`call_not_in_flight`，`run.mjs` 的 `openCallLoss`）也停止：引擎不再为这样的调用保存转来的回答（`engine.ts` 的 `absorbHeldAnswer` 只对 `sent`、`sent_after_stop` 的调用保存；手工导入回答是装置从不发送的内容），发布时审计必有 `engine_answer_missing`，关闭时必有 `call_not_in_flight`，两条路都不能通过。`received`、已保存回答、`sent_after_stop` 与出口不计入：被中断的 `publish` 在引擎收下回答之后会补完，stop 之后的调用仍可能收下迟到的回答，出口由 `close` 判定（决定 C2）。
- **停止之后**：`claim` 与 `redispatch` 在纪元与请求名的核对之后、其他一切核对（轮换、部署核验、状态）之前拒绝，D7 为 `CONTAMINATION_STOP`，D8 为 `ACCEPTANCE_LOST`（两条都成立时为前者），什么都不写、不进链，错误的 `details.steps` 即预写步骤；`next` 的第一个动作为 `contamination_stop` 或 `acceptance_lost_stop`（规则、请求、原因与 `steps`），排队的请求给 `close`，`wait_or_redispatch` 改为 `wait_or_close`，`abandon_or_close` 改为 `close`，不再给 `claim` 与 `rotate`；`status` 另报 `stopGates`。`close`、`publish`、`audit`、`abandon-author`、`intake`、`control`、`operator-input`、`audit-final` 不设闸门，预写步骤要用它们（`AUDIT_PENDING` 同样只在 `claim` 与 `redispatch` 处）。M287 part A：带 `harnessPin` 的运行中，`publish`、`audit`、`abandon-author` 与 `claim`、`redispatch` 另受装置钉住（`HARNESS_CHANGED`；`claim`、`redispatch` 先核对钉住、再过停止闸门，所以装置被改动时，停止或暂停中的运行先报 `HARNESS_CHANGED`，两者都什么都不写）；误判暂停时 `claim`、`redispatch` 以 `CONTAMINATION_HOLD` 拒绝，`next` 的第一个动作为 `misjudgement_hold`（下文“误判暂停”）。
- **预写步骤**（`run.mjs` 的 `STOP_STEPS`；D7 与 D8 相同；所有者决定 Q3 (d)）：
  1. 不再认领（装置已拒绝）；关闭每个排队的与已认领、未派发作者的请求（`close --reason`）；已派发的作者照常处理：已作答则 `publish`、`audit`，未结束则等它 10 分钟没有写入再 `close`。停止之下的“关闭”只是 `close`，随后是第 2 步的 stop：不做 `resume`、`auto-on`、`exit`（标准次序的第 3–5 步只为让运行继续）；
  2. `control --action stop`（同一步登记一次操作者输入）；
  3. 服务在线、中继 idle 时 `audit-final`（写入）；
  4. 停服务；
  5. 第 14 步各项核对（第 16 节：第 1 步每份列表的 `evidence-compare`、`verify-archive`、实例 `.venv`、运行窗口内的 Kernel-Power 事件）；
  6. 报告所有者：本次尝试到此结束，是否再试、从什么起点再试由所有者决定。
- **误判暂停（M287 part A，所有者决定 H4，2026-10-29；`misjudgementHold.mjs`，第 15 节的所有者决定）**：run-15-blind 被 D7 误判停下（第 6 节“审计规则 v16”）。带 `misjudgementHold` 的运行中，D7 成立而下列条件全部满足时，运行暂停而不是结束（`run.mjs` 的 `misjudgementHoldOf`；不满足时照旧停止，`next`、`status` 的 `stopGates.contamination.holdNotGranted` 写明原因）：不是 Codex 运行；D8 没有同时成立；本运行没有被拒的 reaudit，进链的 reaudit 少于 `maxPerRun`（1），受污染的请求不多于剩下的次数；每个受污染的请求，其审计读得出，`canaryTouched` 为假，`packetIntact` 为真、`packetIntactAtPublish` 不为假，至少有一条污染，每条的规则都是 `unverifiable_tool_error` 或 `unverifiable_tool_result`（`unverifiable_shell_output` 不在内：它的输出是文件内容，修复要复现命令的语义，属于决定 D1(b)，所有者可另行加入），没有一条出自放弃的尝试（放弃的尝试与关闭的作者里的误判本来经 D8 结束），没有 audit-final 必定再判出的发现，请求此前没有 reaudit 过。只要有一个受污染的请求不满足（混合污染），整个运行照旧停止。
  - 暂停仍是停止（`stopped` 为真）：`claim`、`redispatch` 以 `CONTAMINATION_HOLD` 拒绝、什么都不写，`details` 带 `phase`、`steps`（`HOLD_STEPS`）与 `endInstead`（放弃暂停时做的停止预写步骤第 3–6 步）；`next` 的第一个动作为 `misjudgement_hold`（`requests` 列出各条目的工具、调用 id 与规则，`phase` 由盘上事实推出：第 1 步，还有排队、已派发或已发布未审计的请求，或中继里有本运行还没有 intake 的请求（`relayPending`；中继读不出时为 `relayError`，同样停在第 1 步）；第 2 步，暂停的审计之后被接受的 `stop`、`resume`、`auto-on`、`exit` 中最后一个不是 `stop`（还没有 stop，或 stop 之后又 resume 等，任务可能又在运行），此时 `phase.deadlines` 列出第 1 步关闭、调用仍在途的请求的剩余时间；第 3–4 步，现行规则版本仍是暂停的审计的版本；第 5 步，可以 reaudit；第 4、5 步另列装置与钉值不同的文件），其余动作与停止时相同（排队的给 `close`，`wait_or_redispatch` 改 `wait_or_close`，`abandon_or_close` 改 `close`），排队请求的 `close` 附截止前的剩余时间。
  - 预写的暂停步骤（`HOLD_STEPS`）：1. 不认领；先 intake 中继里等待的请求，再在截止之前关闭每个排队的请求和已认领、未派发作者的请求；已派发的作者照停止预写步骤第 1 步处理；此时不 resume、不 auto-on、不 exit。2. `control --action stop`（在途调用记为 `sent_after_stop`），须在第 1 步关闭的请求的调用截止之前（`next` 的 `phase.deadlines` 显示剩余时间；截止一过调用为 `unknown`，这些关闭永远不被接受，D8 成立，暂停随之作废）；暂停的审计之后 stop、resume、auto-on、exit 中最后一个须是这次 stop。3. 向所有者报告：条目，以及从作者进链副本读出的那段文字的 sha256（不写原文）。4. 只在 `audit.mjs`、`transcripts.mjs` 里修规则、升一个审计规则版本、写测试（真实文字为正例、篡改变体为反例）并提交；在此期间 `publish`、`audit`、`claim`、`redispatch`、`abandon-author` 以 `HARNESS_CHANGED` 拒绝。5. `blind.mjs reaudit --run <R> --epoch <K> --req req-NNNN --reason "..." --note "..." [--owner-note "所有者的原话"]`。6. 按标准次序的第 3–5 步恢复：`resume`、`auto-on`，第 2 步确实停下了在途调用时再 `exit --exit retry_after_check`；reaudit 进链之后、这些控制进链之前，`next` 的第一个动作为 `resume_after_hold`（`remaining` 与 `steps`）。放弃暂停就照停止预写步骤第 3–6 步。
  - **reaudit**（`run.mjs` 的 `reaudit`）：前提不满足时拒绝、什么都不写（运行没有暂停功能 `REAUDIT_UNSUPPORTED`；`--reason`、`--note` 缺失 `INVALID_OPTION`；请求不是 audited `INVALID_STATE`；本运行有被拒的 reaudit `REAUDIT_HOLD_VOID`；请求已 reaudit 过或本运行次数已满 `REAUDIT_LIMIT`；还有排队、已派发或已发布的请求 `REAUDIT_REQUESTS_OPEN`；中继读不出 `REAUDIT_RELAY_UNREADABLE`，或中继里有本运行还没有 intake 的请求 `REAUDIT_RELAY_PENDING`（审查补正：引擎的下一个调用通常在暂停的审计前后几秒到达中继，先 stop 再 intake 时中继把它归档为 aborted，本运行从未收下，audit-final 的 `relayRecords` 永远不成立）；该请求的审计进链之后被接受的 stop、resume、auto-on、exit 中最后一个不是 stop `REAUDIT_NOT_STOPPED`（审查补正：此前只看 stop 之后有没有 stop，stop 之后又 resume 的任务也算已停；`details.lastControl` 写明最后那个控制）；随后，被中断的 reaudit 留下的拒绝记录（`reaudit-refused-1.json`，属于本请求的这份 `audit.json`）不论现行规则与装置是否已改，都原样按 `reaudit_refused` 进链（链记录的规则与装置取那份记录自己的），并以 `REAUDIT_REFUSED` 失败（审查补正：写下的拒绝就是判定，与被中断的审计留下的 `audit.json` 原样进链同理；此前规则或装置一改它就被移走，第二个修复可以清掉同一条暂停）；现行审计规则版本是暂停的审计的版本或本运行用过的版本 `REAUDIT_RULES_UNCHANGED`；装置与有效钉值不同的文件不只是 `audit.mjs`、`transcripts.mjs` `REAUDIT_HARNESS_SCOPE`；运行此刻没有为该请求暂停 `REAUDIT_NOT_HELD`）。然后比对：现行代码对该请求重算的审计（`auditRequest`，`stored` 为 `audit.json`）须不受污染、没有污染条目、没有触及 canary；`canaryTouched`、`exactlyOneAuthor`、`promptShaConsistent`、`packetIntact`、`packetIntactAtPublish`、`instructionIntact` 不变；`findingCodes` 保持不变，只有 `engine_answer_missing` 可以消失（协调者 2026-10-29 受所有者委托的决定，改了 H4 原来的“逐项相同”：这个码只说明首次审计时引擎还没收下回答，而 reaudit 在暂停的关闭、stop 与修规则之后，那时引擎通常已收下；它与作者无关），其他任何码都不得出现或消失，`engine_answer_missing` 也不得新出现，顺序不变（`reauditFindingCodes`；消失的码记入 `findingCodesGone`）；每条被清除的条目，从作者进链副本读出调用与结果，用判定它的同一函数（交回调用为 `handbackUseConformity`，其余为 `packetUseConformity`）按现行规则判它的篡改变体（`tamperVariants`：两端的五个——加后缀、加前缀、追加一行 `1<TAB>x`、第一个空格变两个、整段重复；审查补正加上文字内部的——在文字四分之一、二分之一、四分之三处之后的第一个空格前插入标记，以及逐个把字母词换成 `zz`，最多 64 个、均匀取自全文；不改数字，计数与尺寸本是形式里有意留的位置），须全部不干净（此前只有两端的五个，修复若在登记文案中间留下自由槽，例如把 allow_large 那句写成 `[^.]*`，五个全被拒、reaudit 照样通过）；其他每个已审计的请求按现行代码重算，污染条目、`contaminated` 与永久发现都不变。全部成立时独占写入 `state/<req>/reaudit-1.json`（`lightweight-blind-reaudit-v1`：理由、注记、所有者原话，暂停的事实 `hold`（规则、stop 的链序号、此后关闭的请求、恢复时是否要 exit 的 `openCallAtStop` 及其来源 `openCallFrom`：审查补正起先读引擎自己的任务状态 `run/state.json` 的 `openCall`，它指着状态为 `sent_after_stop` 或 `unknown`、没有收下回答的调用时要 exit（`engine_state`）；读不到任务状态时，才照旧看审计之后关闭的请求的调用（`closed_requests`）），消失的发现码 `findingCodesGone`，规则 `rules.from`、`rules.to`，装置 `harness.before`、`harness.after`、`changedFiles`、`auditMjsSha256`，原审计 `original`（`audit.json` 的 sha256、链序号、版本、判定、污染与发现码），被清除的条目 `removed`（工具、调用 id、规则、文字的 sha256 与长度、现在的形式，不写原文），`tamperCheck`，`collateral`，以及新的完整审计 `audit`），并进链为 `recovery`/`reaudit`（`rulesFrom`、`rulesTo`、`harnessBefore`、`harnessAfter`、`removed`）。`audit.json` 永不改写：此后约束该请求的是 reaudit 的审计，有效钉值改为 `harness.after`。任何一项不成立时写入 `reaudit-refused-1.json`、进链为 `recovery`/`reaudit_refused`、以 `REAUDIT_REFUSED` 失败：暂停作废，运行按 D7 停止，照停止预写步骤第 3–6 步。被中断的 reaudit 留下的成功记录，属于本请求、本规则与本装置时原样进链，否则移到 `interrupted/` 后重做；留下的拒绝记录见上（不属于本请求这份审计的才移走）。`loadRun` 核对 reaudit 记录：运行有 `misjudgementHold`、请求已 audited、记录文件进链、每个请求一次、次数不超过上限、被拒之后不再有。
  - **装置钉住与规则谱系**（harness.md 4.1 的前提）：此前装置在运行中途改代码不会被发现，也不会被拒绝；规则版本一变，D8 的永久发现（`permanentAuditFindings` 只认现行版本）与 audit-final 的“绝不比进链审计宽松”（只在同一版本下检查）对早先的审计都会悄悄失效。现在带 `harnessPin` 的运行，判定类命令（`publish`、`audit`、`claim`、`redispatch`、`abandon-author`）在装置代码与有效钉值（`run.json` 的 `harnessPin`，reaudit 之后为其 `harness.after`）不符时以 `HARNESS_CHANGED` 拒绝、写明不同的文件（`publish` 在两个什么都不写的回答之后才核对：终止的发布认领照旧以 `TERMINAL_PUBLICATION_CLAIMED` 拒绝，已发布或已审计的请求照旧只回显 `alreadyPublished`）；`close`、`intake`、`control`、`operator-input`、`audit-final`、`status`、`next`、`begin`、`break-lock` 不设这道门，停下来时要用它们。但 `close` 对关闭的作者的判定要跑装置的规则，D8 闸门此后只认 `closed.json` 记下的判定（审查补正）：带钉值的运行中，`close` 在 `closed.json` 记下判定它的装置（`harness.sha256`），装置与有效钉值不同时，这次关闭的 `acceptanceLost` 记为丢失（`evaluated_by_other_harness`）；D8 闸门另核对：`closed.json` 记下的装置不是本运行用过的钉值（`run.json` 的钉值，或进链 reaudit 的前后装置）或没有记下时，同样按丢失计。否则只为关闭跑一次放宽的规则，就能让钉住的规则本应触发的 D8 停机不发生（audit-final 以钉住的代码重算，`harnessUnchanged` 也会不成立，最终验收不受影响，缺的是中途的停机）。所以暂停的第 1 步要用钉住的代码关闭一切，第 4 步改了规则之后不再 `close`。钉值的审计规则版本、本运行 reaudit 迁出与迁入的版本与现行版本同属一个谱系（`rulesLineage`）：谱系内的版本对永久发现与“绝不更宽松”都算同一规则。没有钉值、也没有 reaudit 的运行谱系只有现行版本，与此前相同。
  - **audit-final 与带入**：带 `harnessPin` 的运行，audit-final 另列 `reaudits`（不算不通过）、`reauditsRefused`、`historicalContamination`（reaudit 清除的原污染）与 `harness`（`pinned`、`effective`、`current`、`transitions`、`unchanged`、`changedFiles`），`conditions` 另有 `harnessUnchanged`（报告有 `harness` 时才有这一条；旧记录没有，读作成立）；已 reaudit 的请求的条目另有 `originalAudit` 与 `reaudits`，它的进链审计取 reaudit 的审计，所以“绝不比进链审计宽松”对 reaudit 同样成立。`carry.mjs` 原样带上记录的 `reaudits` 与 `harness`（之前的记录为空数组与 null），其余判定不变，链长度包含 reaudit 记录。
  - 测试：`blindMisjudgementHold.test.ts`（合格判定表逐条否定条件、混合污染与同时的 D8；暂停时的拒绝什么都不写、`next` 的各阶段；用两份临时装置副本模拟中途改装置；按 run-15 的情形端到端重放：v15 下暂停、关闭并停任务、修成 v16 之后 reaudit 清除那一条、恢复；规则谱系下 audit-final 不更宽松；reaudit 的各种拒绝与比对中止；不带该字段的运行输出不变，这一项在 eb3134d 的装置上同样通过；init、reinit 与带入）；审查修复的 `blindMisjudgementHoldReview.test.ts`（`engine_answer_missing` 消失时 reaudit 通过、新出现时拒绝；在文案中间留自由槽的修复被内部篡改变体拒绝；被中断的拒绝在改装置之后仍按拒绝进链；另一份装置的关闭按丢失计；中继里未 intake 的请求使暂停停在第 1 步、reaudit 拒绝；第 2 步显示第 1 步关闭的调用的剩余时间；stop 之后又 resume 时要求再 stop；恢复是否要 exit 取自引擎的任务状态；停止闸门调用处的规则谱系；除最后一项是防回退的守护外，其余在审查前的装置上都失败）。
- 闸门只会使运行停下或暂停，不改任何审计判定（引入闸门时审计规则为 v13，part A 以本批代码与此前代码对四个已有盲测运行重算，结果逐项相同；此后审计规则按第 6 节逐版升级，现为 v16，每次升版只改逐请求审计，闸门不变）。进链审计从不改写；误判暂停的 reaudit（所有者决定 H4，上一条）也不改原来的 `audit.json`，而是把按修复后的规则重算的审计另行进链，此后由它约束该请求。它只在 `claim` 与 `redispatch` 处拦（装置钉住另拦 `publish`、`audit`、`abandon-author`，上一条），不停下已派发的作者，也不停下引擎：停止之前已发布的回答照常被引擎收下、其中请求的工具照常运行（第 2 次尝试中 req-0009 请求的 `c7_checks.py` 在审计之前已开始运行），任务要到第 2 步才停（第 12 节）。

**暂停只在在途回答收到之后（M10b H12）。** 所有者要求暂停（例如检查点）时，先等 `next` 不再给出 `publish`（没有待发布的回答）、中继 `/__status` 没有 pending、引擎的 open call 为空或它的状态已是 received（任务视图的 `engine.openCall` 与调用记录），再 `control --action pause`；注记写的是暂停时的状态。回答发布与暂停相撞时，引擎照常保存回答，但注记会与引擎记录不符（M10b 检查点：注记写 “no call in flight”，暂停时调用仍为 sent）。

**整套测试只在实例停止时跑（M10b H9）。** 实例服务在线时不跑 `npm --prefix server test` 的整套：旧套件用固定端口，并与作者争 CPU，负载敏感的看门狗会误报（M10b 检查点那次 1 项 30 s 超时）；实跑期间只跑只用 0 端口的快速层与盲测层。整套在服务停止之后（检查点停服务时或段末）再跑。

Workflow 工具也可以派发 Plan 作者，但它改变的不只是一句说明。2026-09-26 的真实 transcript 显示（证据 `output/lightweight-impl/M8/evidence/plan-system-prompt-guidance-2026-09-26.json`）：
- 它在派发提示前加一句固定的框架文字，并把提示逐行缩进两格。框架说这段文字由脚本算出、不是用户输入，不具用户权威，其中的指令是脚本输出；
- 作者的系统提示多出一段 NOTE：最终回答原样返回给调用它的脚本，并要求 “Be concise — the script will parse your output”。这是应用从未发送的输出指导。

装置从三处识别 Workflow 派发：transcript 位于 `subagents\workflows\<runId>\`、首条消息带框架、系统提示含该 NOTE。识别到即登记通道差异 `workflow_harness_framing`（写明三处各自是否出现、框架是否声明不具用户权威、系统提示是否多出 NOTE），不计为操作者输入。`run.json` 的 `allowWorkflowDispatch` 默认为假（run-01 亦然），此时审计另记发现 `workflow_dispatch`，audit-final 因此不通过；`publish` 照常发布（引擎仍在等这个回答），并在返回中提示。只有测试与离线自测为覆盖两个位置而有意这样派发时，才以 `init --allow-workflow-dispatch` 建运行。

Workflow 运行被用户消息续跑时，它的 agent 先收到一条转述该用户消息的 user 消息（`[Workflow harness — user request] …`），第二条才是框架内的派发提示。装置读取作者在第一条 assistant 消息之前收到的全部 user 消息，派发提示在其中任一条即认定为作者，所以这种作者不会被当成“从未启动”而被再派一次；多出的开头消息按派发提示不符处理（`SPAWN_PROMPT_DIFFERS`，经 `--accept-spawn-difference` 发布时计 1 次操作者输入）。

框架内若还有其他文字，视为派发提示不符（`SPAWN_PROMPT_DIFFERS`）。这种情况经 `--accept-spawn-difference` 发布时：
- `spawn_prompt_differs` 与框架两项都登记；
- 框架一项注明 `computedTextIsSpawnPrompt: false`；
- 只计 1 次操作者输入。

实跑一律先 `claim`，再用 Agent 工具发送返回的提示。M8 的探针与自测作者是由工作流脚本经 Workflow 工具、以另拟的文字先行派发的（见第 9、10 节），这种做法不用于实跑。作者的 transcript 若早于该请求第一次 `claim` 就已开始（例如有人按可预见的 spawn-prompt-v1 文字提前派发），它绕过了派发幂等：`publish` 照常发布并提示，审计记发现 `author_started_before_claim`。

## 5 transcript 抽取与发布

- **位置**：`C:\Users\userx\.claude\projects\F--\<会话>\subagents\agent-*.jsonl`（Agent 工具）或 `...\subagents\workflows\<runId>\agent-*.jsonl`（Workflow），各有同名 `.meta.json`（`agentType`）。运行目录记下搜索根。搜索根可以是某个会话的 `subagents` 目录、一个项目目录（其下各会话），或名为 `projects` 的目录（其下全部项目目录）。`prepare-run.mjs prepare` 默认取 `C:\Users\userx\.claude\projects`，从别的目录启动的协调者会话，其作者 transcript 落在另一个项目目录，也在搜索范围内，同一请求在别处的第二个作者不会漏掉。`init` 核对每个搜索根：会话目录（它自己含 `subagents/`）与 `subagents/workflows/` 下的目录都被拒绝，因为按项目目录搜索它们什么也找不到，所有作者都会显得从未启动。
- **认定作者**：开头消息（第一条 assistant 消息之前的全部 user 消息，不含 Claude Code 的 isMeta 提示）写明该 packet 路径的 transcript 中，(a) 某条开头消息就是记录的派发提示（原样或 Workflow 框架内），或 (b) meta 为 Plan 型者，是作者；其他（例如协调者自己的助手 agent 的任务文字提到了该路径）列为“其他提到 packet 的 transcript”，不是作者。已放弃的尝试（第 2 节）不再算作者。
- **发布前核对**：恰好一个作者（0 个：`NO_TRANSCRIPT`；多个：`MULTIPLE_TRANSCRIPTS`，不发布）；作者为 Plan 型（`AUTHOR_NOT_PLAN`）；transcript 末尾不是一条还没写完的记录（`TRANSCRIPT_BEING_WRITTEN`：Claude Code 正在写，稍后重跑；进链的副本从不取在一条记录的中途）；开头消息恰好是记录的派发提示（`SPAWN_PROMPT_DIFFERS`；多出的开头消息同样算不符；只有带 `--accept-spawn-difference <理由>` 才发布，并计一次操作者输入）；transcript 中每条记录都是作者自己的（`AUTHOR_TRANSCRIPT_MIXED`，复核修订第 3 块，发现 [6]：user、assistant、attachment 记录须带作者的 `agentId`（文件中第一个出现的）并标为 `isSidechain`，任何类型的记录都不得带别的 `agentId`；否则别的 agent 或嵌套 agent 的交回与消息会被当作作者的。拒绝信息列出这些记录的行号，该请求只能 `close`，尝试也不能放弃。本机 2,640 个子 agent transcript 的 308,862 条记录都是这三种类型，全部符合，2026-09-27 只读统计）；作者不是在后台启动的（`AUTHOR_BACKGROUND`，M8.1 修订：meta 记有 `requestShape` 时只凭它判定，`background` 即是后台，`foreground` 即是前台；本机 2026-09-26 的桌面版给前台子 agent 也发 SubagentHandback 提示、前台作者也会交回，所以交回与提示不再说明是后台。meta 没有 `requestShape`（较早的 Claude Code）或是不认得的值时，无从证明是前台，从严沿用旧判据：调用过 SubagentHandback 或收到 Claude Code 的 SubagentHandback 提示，即算后台（复核修订第 3 块：开头与提示相同、其后多出或改动了文字的 isMeta 文字也算。这种文字按下文“stop_reason 与输出上限”一条计为操作者输入，但只认整段文字不能让较早版本的作者因此显得是前台）。拒绝信息的 `decidedBy` 写明依据。放弃该尝试并在前台补派，或 `close`）；交回读得清、并且交付的交回可以认定是作者的完整报告（`AUTHOR_HANDBACK_UNCLEAR`：见下文“回答”，该请求只能 `close`）；交回没有全部失败或被截断后又以最终消息结束（`AUTHOR_HANDBACK_UNDELIVERED`：见下文“最终消息”，该请求只能 `close`）；凭父会话的完成记录结束、没有 stop_reason 的最终消息出自核对过截断处理的 Claude Code 版本（`AUTHOR_COMPLETENESS_UNSHOWN`：见下文“最终消息”，该请求只能 `close`）；作者已结束（`AUTHOR_NOT_FINISHED`，按下文“回答”的两种通道分别判定）；回答出自运行的作者模型（`AUTHOR_MODEL_MISMATCH`，按承载回答的那条消息判定：别的模型，该请求只能 `close`；或 Claude Code 自己写入的消息，即 model 为 `<synthetic>` 或带 `isApiErrorMessage`，例如以 API 错误、额度用尽、529 或连接中断的文字代替回答，此时放弃该尝试并补派，或 `close`；`run.json` 没有 `authorModel` 的运行，例如建于审查第 2 批之前的 M8 自测，不核对模型，但这种消息同样不发布）；回答非空（中继只接受非空文件：`EMPTY_ANSWER`，该请求只能 `close`）。
- **回答（M8.1）**：两种通道，`extraction.json` 的 `answerChannel` 写明是哪一种。
  - **交回（`subagent_handback`）**：作者的 SubagentHandback 调用逐个判定结果（`handbackCalls`）：
    - `delivered`：输入恰是一条字符串 `message`，Claude Code 记下的线上输入副本（记录的 `wireToolInputs`，若有）与之相同，结果是 Claude Code 的交付通知（文本块 `{"success":true,"message":"Report delivered to your caller."}`，或 M8 记下的那句原文），承载它的消息没有被截断；
    - `error`：结果是错误，并且是 Claude Code 在调用**执行之前**给出的形式之一（复核修订；`refusedBy` 写明是哪一种）：该调用自己的输入错误（“InputValidationError: SubagentHandback failed due to the following issue(s):” 加参数行，可带 `<tool_use_error>` 标签，且每一行都与调用的输入及其线上副本相符：说多出的参数确在输入中、说缺少的 `message` 确不在、说类型不对的参数确在；输入恰是一条字符串 `message` 时不会有这种错误）、用户的拒绝（含附带的话）、权限规则或 auto 模式分类器的拒绝、点名 PreToolUse 或 PermissionRequest 而不点名 PostToolUse 的 hook 文字。调用没有执行，没有送达。依据：本机 Claude Code 2.1.281 的程序文本（2026-09-27 只读查看；本机没有一个 transcript 出现过失败的交回）中，SubagentHandback 执行之后的一切结果都以数据而不是错误返回——交付成功为 `{"success":true,"message":"Report delivered to your caller."}`，没有送出为 `{"success":false,"message":"Nothing was sent: …"}`（装置不认后者，判 `unclear`）——错误结果只出现在执行之前。其他任何错误文字（PostToolUse hook 的文字、调用执行中抛出的错误、不点名事件的 hook 文字、与输入不符的输入错误、程序文本中有而 transcript 中没见过的 “message must not be empty”、认不出的文字）都不能说明调用没有执行，判 `unclear`。M10b 第 0 步（2026-09-29）只读对照了 2.1.284 的程序文本：输入校验（`errorCode` 9）、四种 “Nothing was sent: …” 数据结果与交付结果都与 2.1.281 相同，只是交给调用方的报告改存为 `{text, warning}`、选定接收方之后再查一次“已交付”（结果同为那句数据结果），这些规则不变（`cc2184-program-text.md`）；
    - `cut`：承载它的消息被截断（`max_tokens`、`model_context_window_exceeded`，或其后有 Claude Code 要求续写、重写的提示），又没有交付通知，并且没有结果或结果是上面执行之前的错误形式：输入可能不完整，不算数。被截断而结果是别的文字时判 `unclear`（复核修订）；
    - `pending`：还没有结果，且在最后一条 assistant 消息中（作者在等工具）；
    - `unclear`：其余一切（被截断的消息却报告交付成功、输入不是恰好一条 message、线上副本不同、执行之前的形式以外的错误文字、认不出的结果文字、作者已继续却没有结果）：装置无从知道到达调用方的是什么，从不发布（`AUTHOR_HANDBACK_UNCLEAR`，`next` 给出 `close`；审计另记发现 `author_handback_unclear`），即使之后有交付成功的重试（不能说明没有执行的错误，报告可能已经送达）。
    有 `delivered` 的调用时，回答是**最后一个** `delivered` 调用的 `message`，按记录原样取字节，不增不减、不去空白；`extraction.json` 的 `handbackCall` 记下是哪个调用。它之后作者写的文字是附言，不发布，只记 sha256 与字节数（通道差异 `subagent_handback_delivery` 的 `note`）；同一条消息中调用之前的文字同样只记 sha。
    交付成功之后，交回仍可能不是作者的完整报告。以下情形一律不发布（复核修订，从严：可能不是作者完整报告的文字一律不发布），`AUTHOR_HANDBACK_UNCLEAR`，`next` 给出 `close`，尝试不能放弃（放弃就是在回答之间挑选），拒绝信息与通道差异的 `ambiguity` 写明是哪一种，审计记发现 `author_handback_unclear`：
    - `deliveries_differ`：Claude Code 报告交付了不同的消息。每一份都到达了调用方，作者把哪一份当作报告无从知道；同一条消息交付两次仍是一个回答；
    - `work_after_delivery`：作者在交付的交回所在的消息中、或其后，调用了 SubagentHandback 以外的工具（`toolCallsBesideDelivery`、`toolCallsAfterDelivery`）。它交回之后还在工作，后来所得不在报告中；
    - `handback_after_delivery`：之后又调用 SubagentHandback，结果为 `error` 或 `cut`，它可能想交另一份报告（Claude Code 2.1.281 对交付之后的再次调用返回 “Nothing was sent: your report was already delivered …”，装置不认这句，本就判 `unclear`）；
    - `note_longer_than_delivery`：交回之后写的附言比交回的消息长（字节），报告可能是附言，交回只是摘要或指引；
    - `text_beside_longer_than_delivery`：同一条消息中调用旁边的文字比交回的消息长，理由同上。
    这些情形一经写出即判定，不等作者结束：工作与文字只会增加，结论不会再变。作者此后是否结束只记为 `ended`（`attemptEnded` 用它，例如后台尝试结束后即可放弃）。本机 4 个真实交回都不属于这些情形：交回 3,506–8,961 字节，附言 18–1,342 字节，交回之后没有工具调用，同一条消息中没有别的文字。代价：回答本身很短、附言更长的作者，其回答不发布。
    作者已结束的条件（复核修订第 2 块，发现 [1]、[7]）：它之后没有 `pending` 的交回；它之后最后一条 assistant 消息之后，没有任何要求作者继续或给它输入的东西（之后的 user 消息、Claude Code 要求再答一次的提示、任何不是 Claude Code 通知的 isMeta 文字、任何不属 Claude Code 自身上下文的附件，例如排队送来的消息 `queued_command`）；那条消息没有工具调用，并且以 `end_turn` 结束。Claude Code 把一条消息的每个块各写成一行，stop_reason 只在最后一行，所以没有 stop_reason 的最后一条消息可能只是一条还在写的消息的第一块（复核验证者对本机 2,471 个子 agent transcript 的只读统计：不是最后一条的记录中，只含 thinking、stop_reason 为空的 44,627 条有 44,622 条紧接着同一消息的下一行；只含文字、stop_reason 为空的 6,905 条有 6,896 条后面是同一消息的工具调用）；以 `end_turn` 以外的原因结束时模型也可能继续（Claude Code 续写被 `max_tokens` 截断的消息，只含 thinking 的截断消息不写提示直接续写）。这两种情形，与交回之后还没有任何 assistant 消息一样，只有父会话记下作者的 Agent 调用已完成（下一条）才算结束。真实探针 1 的附言没有 stop_reason，凭父会话的完成记录结束；探针 2、3 的附言以 `end_turn` 结束。
    父会话的完成记录只证明它被读到时的 transcript（`settledAnswer`，复核修订第 2 块）：装置先读 transcript，再读父会话；读到完成记录后重读 transcript，字节与先前相同才以它为准，否则判未结束（`AUTHOR_NOT_FINISHED`，理由写明 transcript 在读取之后有变化），重跑即可。Claude Code 在作者最后一条记录之后才写父会话的完成记录，所以这样得到的是作者写完的 transcript。
  - **最终消息（`final_message`）**：作者没有调用 SubagentHandback 时，回答是最后一条 assistant 消息（同一 `message.id` 的各行）中全部 text 块按顺序直接相连，不加任何字节；多于一个 text 块登记为通道差异。它须没有工具调用、stop_reason 不是 `tool_use`，其后没有 Claude Code 要求续写或再答一次的提示。它**没有 stop_reason** 时（Claude Code 有时在 stop_reason 到达之前写下消息的最后一行；本机 475 个以文字结尾的子 agent transcript 中有 46 个如此），只有**父会话记下作者的 Agent 调用已完成**才算结束：父 transcript（`<会话>.jsonl`，与 `<会话>/subagents/` 同级）中有 meta 的 `toolUseId` 所指调用的 tool_result，不是错误，结构化结果 `toolUseResult` 的 `status` 为 `completed`、`agentId` 是该作者（`finishedBy: parent_tool_result`，事实记入 `extraction.json` 的 `parentToolResult`：父文件、行号与该行 sha256、状态，不记文字）。后台启动时父会话立刻写下 `async_launched`，不算。父会话的记录同样只证明它被读到时的 transcript（上文 `settledAnswer`）。transcript 静止 10 分钟**不**算结束：会话在一条消息中途死掉，留下的正是同样的形状，那段文字可能只是回答的开头；这种尝试按“停滞”放弃并补派（第 2 节）。Workflow 派发的作者没有这样的父记录，同样只能放弃。交回已交付成功的尝试除外：它不放弃，静止或被中断后 `next` 给出 `close`（第 2 节，复核修订第 2 块）。
    父会话的完成记录说明作者的运行已结束，不说明这条消息完整（复核修订第 2 块，发现 [2]）：被截断的消息同样可能没有 stop_reason。它完整，依据的是写出它的 Claude Code 版本对截断的处理：2026-09-27 只读查看本机 `claude.exe` 2.1.280 与 2.1.281 的程序文本，被输出上限或上下文窗口截断的消息（`max_tokens`、`model_context_window_exceeded`）都使 Claude Code 生成一条它自己的 API 错误消息（`apiError: "max_output_tokens"`），随后要么写续写提示（“Output token limit hit. Resume directly …”）让模型续写，要么在续写次数用尽时把这条 API 错误消息作为最后一条写下；流在输出之后中断时同样以中途截断提示续写或重写，或留下 API 错误消息。这些装置都认得（续写提示使作者未结束，API 错误消息从不是回答）。所以在这两个版本中，没有 stop_reason、其后又没有这些记录的最后一条消息没有被截断。装置只对这两个版本（`transcripts.mjs` 的 `CUT_HANDLING_CHECKED_VERSIONS`，按消息各行记录的 `version` 判定）凭父会话的记录发布这种最终消息，并登记 `author_stop_reason`（`completeness: claude_code_cut_handling`，写明版本；audit-final 在 `finalMessagesWithoutStopReason` 中列出）。别的版本写出的，作者虽已结束，完整无从证实，从不发布（`AUTHOR_COMPLETENESS_UNSHOWN`，`next` 给出 `close`，尝试不能放弃：它可能就是完整回答，放弃即是在回答之间挑选）。Claude Code 升级之后，须同样查看新版本的程序文本，确认后才把它加入清单；在此之前这种最终消息都只能关闭。M10b 第 0 步（2026-09-29）按同法只读对照了 2.1.284 与 2.1.281：两种 API 错误消息、续写与用尽后的写法、只有思考的截断不写提示直接续写、流中途中断时的 API 错误消息（`truncatedAfterOutput`）与子 agent 用的重写提示、全部提示文字，在改名之后都相同，不同处只是遥测、计时来源与中途错误文字的选择，于是 2.1.284 加入清单（`output/lightweight-impl/M10b/step0/cc2184/cc2184-program-text.md`）；本机没有 2.1.282、2.1.283，未查看，仍不在清单中。交回通道不受影响：交付的交回消息是 Claude Code 收到的完整工具输入。〔2026-10-03 注：第 20 节（M12b）起，当前的审计规则为 v14，清单中另有 2.1.286，同样只对照了程序文本，本机没有它被截断的消息（第 6 节“审计规则 v14”第 2 条，第 12 节“审计规则 v14 与 Claude Code 2.1.286”）。〕
  - **交回全部失败或被截断**（复核修订）：作者调用过 SubagentHandback，调用都是 `error` 或 `cut`（没有 `delivered`、`pending`、`unclear`）时，**不回退到最终消息**。Claude Code 已告诉作者最后写的普通文字不会送达，它此时写的最终消息可能只是关于交回失败的附言（例如“交回失败”“已发送报告”），也可能是改写成普通文字的报告，或被截断的交回的后半截（`finalMessage.continuation`，见下文“截断”）；装置无从分辨。最终消息按上一条的条件写完即判未送达，从不发布（`AUTHOR_HANDBACK_UNDELIVERED`，`next` 给出 `close`；尝试不能放弃，放弃就是在回答之间挑选；审计记发现 `author_handback_undelivered`）。最终消息写完之前作者未结束（它可能重试，重试交付成功即取交回的消息）。最终消息是 Claude Code 自己写入的 API 错误时照旧：没有回答，可以放弃并补派。
  两种通道都记下承载回答的那条消息的 `stop_reason`（交回为该调用所在消息的 `tool_use` 或空）。
- **发布**：身份为 taskId + callId + 提示 sha256。步骤同 `tools/manual-driver-guard.mjs:164`（中继请求须仍是活跃等待）与 `:269`（硬链接发布）：确认中继 `/__status` 仍把该请求列为 pending、outbox 与 done 中都没有 `resp-<id>.txt` → 独占创建 `publish.claim.json` → 写隐藏暂存 `outbox/.blind-<token>.pending` 并核对字节 → 再次确认活跃且未被回答 → `fs.link` 到 `resp-<id>.txt`（目标存在即失败，从不覆盖）→ 删除暂存 → 写 `publish.receipt.json`。中断后重跑：若目标已是同一字节则补写回执（回执已在且字节一致时沿用）；否则有认领无答复时须 `--reclaim <理由>`（记入链）。
- **作者 transcript 的副本**：发布时把作者 transcript 与它的 meta 复制为 `state/req-NNNN/author.jsonl`、`author.meta.json`（独占写入），副本的 sha 记在已进链的 `extraction.json`。此后单请求审计与 audit-final 都以副本认定作者，`~/.claude/projects` 中的原文件被清理也不改变结论。实时搜索只用来列出其他写到 packet 路径的 transcript：最早记录早于发布的作者型 transcript 是第二个作者（发布前可供挑选），判污染；发布之后才开始的（例如事后派出的复查 agent）列为 `laterTranscriptsNamingPacket`，只作说明。副本缺失或被改动记发现 `author_copy_changed`。建于本批之前、没有副本的运行，仍按实时搜索认定。
- **发布时的 packet**：发布前再核对一次 packet 与登记是否一致，结果记入 `extraction.json` 的 `packetAtPublish`。不一致时照常发布（引擎仍在等这个回答），审计判该请求受污染（第 6 节）。
- **stop_reason 与输出上限**：每个请求都记下作者的 stop_reason。作者的输出触及上限时，Claude Code 在 transcript 中写一条 isMeta 提示（“Output token limit hit. Resume directly …”），模型随后在新的消息中续写；回答在流中途被切断时，提示为 “Your response above was cut off mid-stream. Resume directly …”，同样续写。被截断的消息可能记为 `max_tokens`（或 `model_context_window_exceeded`），也可能没有 stop_reason。装置把这些情形都认作截断（每条被截断的消息记下 `cause`），并据此处理：
  - 最后一条消息后面若紧跟这类提示，续写还没写出，作者视为未结束；
  - 最终消息本身为 `max_tokens` 或 `model_context_window_exceeded`，或此前有被截断并续写的消息，都照常发布，登记为通道差异 `author_output_truncated`。中继报告的结束原因按下文“结束原因旁路”的映射：只有 `head` 在旁路开关打开的运行中以 `finish_reason: length` 交给引擎，由引擎续写，列入 audit-final 的 `lengthDeliveries`（引擎记下的结束原因不是 length 时，例如中继读标记时出错、或在发布前的核对之后重启并关了开关，引擎就把这段开头当完整回答收下：该请求审计不通过（`engine_finish_reason_differs`），并改列入 `truncatedDeliveries` 与 `lengthNotRecordedByEngine`，不列入 `lengthDeliveries`（2026-09-27 审查后第 3 块））；其余（开关关闭时的 `head`，以及任何时候的 `continuation`、`middle`、`whole_final_message`）以 `stop` 交给引擎，在 `truncatedDeliveries` 中逐请求列出，**不作为完整交付的证据**；
  - 这一差异写明 `deliveredPart`：`head` 为最终消息本身被截断；`continuation` 为最终消息接续被截断消息中已开始的回答文字，发布的只是续写部分，装置原样发布最终消息，从不拼接多条消息；`middle` 为两者兼有；`whole_final_message` 为截断发生在回答开始之前（思考或工具调用阶段），最终消息从头包含回答。
  - 判定“接续回答文字”的依据：被截断的消息带有文字（且不调用别的工具），或是一次被截断的 SubagentHandback 调用（报告的开头在其输入中；复核修订），并且它之后、最终消息之前作者没有调用 SubagentHandback 以外的工具。被截断的交回之后作者改用普通文字续写时，最终消息只是后半截；按上文“交回全部失败或被截断”它从不发布，未送达的回答记下 `finalMessage.continuation`，不再写作 `whole_final_message`。
  - 交回通道（M8.1）同样检测：交付的交回之前有被截断的消息（`max_tokens` 等，或其后有续写提示）时登记 `author_output_truncated`（`answerChannel: subagent_handback`，`cutMessages` 逐条写明是否是被截断的交回）。被截断的消息带有回答文字或一次被截断的交回、且它之后到交付的交回之前作者没有调用别的工具时，`deliveredPart` 为 `continuation`：交付的消息可能只是被截断报告的续写，作者是否重发了全文装置无从判断，从严如此登记；否则为 `whole_final_message`（交付的交回消息从头包含回答）。被截断的交回本身不算交付（上文 `cut`），所以交回通道没有 `head`。
  - 回答在流中途被切断、Claude Code 要求“从头完整重写”（“… only your next message is delivered. Write the complete response again from the start …”），或被安全分类器拦下（“Your response above was stopped by a safety classifier …”）时，最终消息是作者重写的回答：照常发布，登记通道差异 `author_output_cut_off`，列出这些提示。
  - Claude Code 的其他 isMeta 提示（图片尺寸说明、工具调用格式错误、“没有可见输出”、`[structured-output-enforce]`、技能内容等）列入通道差异 `claude_code_notices`（按种类计数，只记行号与 sha，不记原文）。SubagentHandback 提示不在其中，而与交回调用一起登记为通道差异 `subagent_handback_delivery`（M8.1）：提示的条数、行号与 sha256，每个调用的结果种类、行号、消息的字节数与 sha256，交付的调用及其字节数，附言与同一消息中其他文字的字节数与 sha256，以及回答走的通道 `answerChannel`；作者只要收到过提示或调用过 SubagentHandback 就登记，不论回答走哪条通道。提示是 Claude Code 的通知，不计操作者输入。它只认整段固定文字（复核修订第 3 块，发现 [3]）：本机全部 4 条真实提示逐字相同，304 个字符，sha256 06c8efab…（`transcripts.mjs` 的 `SUBAGENT_HANDBACK_NOTICE`）；多出或改动任何字符，包括在它之后追加的文字，都判无法识别，计为操作者输入并记 `meta_user_messages`，出现在作者最后一条消息之后时作者未结束。M8.1 起这条提示不再使作者被判为后台，按前缀认定会让前缀之后的任何文字以 Claude Code 通知的名义到达作者，而不计操作者输入。不是 Claude Code 提示的 isMeta 消息（其他会话或 agent 发来的消息 “Another Claude session sent a message: <agent-message …>”、hook 反馈、“Continue from where you left off.”、无法识别的文字）计为操作者输入（第 6、7 节）。〔2026-10-03 注：第 20 节（M12b）起，当前的审计规则为 v14，核对过的构建为 2.1.286：它的交回提示（341 个字符）与催促提示（141 个字符）同样各只认整段全文，上文的旧文照认（第 6 节“审计规则 v14”第 1 条）；成功的交回即结束作者的运行，答案只在父会话记下 Agent 调用 completed 之后发布。〕
  - 其他非 end_turn 的结束原因（例如 `refusal`）照常发布，登记为 `author_stop_reason`。最终消息没有 stop_reason、凭父会话记下的调用完成而发布时（只限核对过截断处理的 Claude Code 版本，见上文“最终消息”），同样登记 `author_stop_reason`（`stopReason` 为空，`completeness: claude_code_cut_handling` 与 `claudeCodeVersions`；说明写明完整性依据的是该版本对截断的处理，不是 stop_reason，不再写“作者已结束”即完整），audit-final 在 `finalMessagesWithoutStopReason` 中列出；交回通道中，承载调用的消息 stop_reason 为 `tool_use` 或为空是常态，只有别的值才登记。Claude Code 自己写入的 API 错误消息 stop_reason 为 `stop_sequence`，它不发布（上面“发布前核对”）。
- **结束原因旁路**（实施计划第 7 节第 6 行；所有者 2026-09-26 同意，2026-09-27 实现；哪些形态映射为 `length` 由实施方按所有者 2026-09-24 “所有细节你来决定”的授权定下，用户可推翻）：
  - 开关：中继（`tools/live-api-relay.mjs`、`tools/live-relay-response.mjs`）读环境变量 `AP_LIVE_RELAY_FINISH_REASON_SIDECAR`（`1`、`true`、`yes`、`on` 为开，`0`、`false`、`no`、`off` 为关）或命令行 `--finish-reason-sidecar[=on|off]`（命令行优先）；**默认关闭**，取值无效时中继不启动。命令行的取值只能写在 `=` 之后，裸写即打开；`--finish-reason-sidecar off` 这类以空格隔开的写法同样使中继不启动（中继的其他选项接受以空格隔开的值，又不理会认不出的参数，这种写法此前会静默打开开关（2026-09-27 审查后第 3 块））。关闭时中继从不读取、也不移动旁路标记，每个回答照旧以 `finish_reason: stop` 返回，响应字节、`/__status` 与日志都与此前相同（主实例即如此）。开关只由 `prepare-run.mjs prepare` 写进新准备的盲测实例的服务配置，同时写进该盲测运行的 `run.json`（`relayFinishReasonSidecar: true`，第 8 节）；run-01 在此之前已准备，它的服务配置与 `run.json` 都没有开关，照旧关闭。不经 `prepare-run.mjs` 建立的运行，只有在其中继确已打开开关时才以 `blind.mjs init --relay-finish-reason-sidecar` 记下。这个开关不带值：写成 `--relay-finish-reason-sidecar=false`、`=off` 等带值形式时 `init` 以 `INVALID_OPTION` 拒绝、不建运行（此前任何带值形式都被记成打开；`--takeover`、`--allow-workflow-dispatch` 同样（2026-09-27 审查后第 3 块））；要关闭就不写它。开关打开时 `/__status` 另有 `finishReasonSidecar`（来源、schema、已应用与已忽略的标记数）。
  - 标记：outbox 中与回答同名的 `resp-<id>.finish.json`，恰为 `{schemaVersion: "live-relay-finish-reason-v1", requestId: "<id>", finishReason: "length", responseSha256: <回答字节的 sha256>}` 四个键，不超过 4 KiB。开关打开时，中继在回答文件稳定、读出之后读取它：恰是这个请求、这份回答字节的标记时返回 `finish_reason: "length"`；没有标记时返回 `stop`；读不出、不是 JSON、多出或缺少键、别的 schema、别的请求、别的回答字节、别的结束原因的标记一律忽略（返回 `stop`，记警告，在 `finishReasonSidecar.ignored` 中计数）。读过的标记随回答移入 `done/`（`done/` 中已有同名文件时不覆盖，留在 outbox）。回答服务之后才出现的标记不作用于任何请求。
  - 次序：装置先把标记整份写入 outbox（隐藏暂存 `.blind-<token>.finish.pending` + `fs.link`；目标已存在时须为同一字节，否则 `SIDECAR_EXISTS`，什么都不发布），再按上文“发布”链接回答。中继只在回答稳定之后才读标记，所以总能看到它。发布在两者之间中断时只留下标记，`--reclaim` 重跑时沿用同一标记。实跑时在发布认领之前先确认中继 `/__status` 报告开关打开，否则 `RELAY_SIDECAR_OFF`，什么都不写、不发布：服务没有按运行的服务配置启动（`verify-instance` 本应发现），停下报告，或以理由关闭该请求。
  - 映射（`run.mjs` 的 `relayFinishReasonFor`）：引擎对以 `length` 收到的回答发续写请求，把下一段直接接在已收到的字节后面（`continuation-splice`，`file-handoff.md` 第 13 节）。所以只有发布的字节确是作者回答的开头、在末尾被截断时才报告 `length`：
    - `head`（最终消息本身为 `max_tokens` 或 `model_context_window_exceeded`，且作者最后一次调用别的工具之后没有带回答文字的被截断消息）：开关打开的运行中为 `length`（规则 `head_cut_at_end`，写标记），否则为 `stop`（`sidecar_switch_off`）；
    - `continuation`、`middle`（发布的字节缺少回答的开头，`middle` 另在末尾被截断）：一律 `stop`（`beginning_missing`），不写标记。以 `length` 交出，引擎会把续写接在不是回答开头的文字后面；所以它们照旧逐请求列入 `truncatedDeliveries`，不作为完整交付的证据；
    - `whole_final_message`（截断发生在回答开始之前，发布的消息本身没有被截断）：`stop`（`cut_before_answer`），照旧列入 `truncatedDeliveries`；
    - 没有截断的回答：`stop`（`not_truncated`）；装置不认得的 `deliveredPart`：`stop`（`unknown_part`）；
    - 交回通道没有 `head`：承载调用的消息被截断时调用不算交付（上文 `cut`、`unclear`），被截断的交回从不发布；若日后有 `head` 的交回被发布，同一规则适用。
  - 登记：`extraction.json` 的 `relayFinishReason`（结束原因、规则、`deliveredPart`、开关、标记名与 sha256、协调者副本）；标记的字节另存为 `state/req-NNNN/finish-sidecar.json`，发布前写入，与发布一起进链；回执记 `finishReason` 与标记；`author_output_truncated` 通道差异另记 `relayFinishReason`、`relayFinishRule`，说明写明中继报告了什么；`publish` 的结果与提示写明结束原因。
  - 引擎续写链中的每个续写请求与收尾请求都是运行的新请求，照常 intake、派给新的作者（第 4 节），审计与其他请求相同；续写请求中带着已收到的各段原文（引擎的 previous cut-off），作者看到的就是这些。

## 6 审计

**单请求审计**（`audit`，结果 `audit.json`；`audit-final` 对每个请求重新计算一次）：

| 检查 | 规则 |
| --- | --- |
| 作者唯一 | 恰好一个作者 transcript（发布后以协调者保存的副本为准；最早记录早于发布的另一个作者型 transcript 算第二个作者，之后才开始的只列出）；为 Plan 型；开头消息恰好是记录的派发提示；transcript 中只有作者自己的记录（第 5 节 `AUTHOR_TRANSCRIPT_MIXED`），否则记发现 `author_transcript_mixed`（复核修订第 3 块） |
| 污染 | 作者的每次工具调用：Read、Grep、Glob 所指路径都在本 packet 内、并且守住登记的 packet（下一行），才是干净的；Bash、PowerShell 调用具有严格的 packet 读取形式、并且输出与登记的 packet 相符，记通道差异 `packet_shell_read`，不算污染（所有者决定 D1(b)，见表后“packet 内的 shell 读取”）；不具严格形式、而具有组合只读形式（只读程序以 `;`、`&&`、`||`、`|` 与换行连接，触及的路径都是本请求 packet 中登记的文件或目录）的，记通道差异 `packet_shell_read_unverified`，也不算污染，但输出不与登记内容比对（所有者决定 D1(b′)，M9 第 0 步，见表后“packet 内的组合 shell 读取”）。M9 之后的审计规则 v8 放宽了组合形式在 Bash 中的写法，并把 Claude Code 的 `[handback-send-enforce]` 提示认作它的提示（见表后“审计规则 v8 的放宽”）。其余一律判受污染：Web*、其他 Bash 与 PowerShell 调用（其中运行程序的另记规则 `author_ran_program`，写明程序与命令的第一行，审计规则 v13，见本节末）、任何其他工具（作者的 SubagentHandback 除外：它是交付通道，按下文“交回调用”一行判定，M8.1；放弃的尝试的交回另记发现，第 2 节）；对仓库、旧运行目录或 packet 之外任何位置的 Read/Grep/Glob；不带路径的 Grep/Glob（搜索工作目录）；含 `..` 的模式。第二个作者 transcript、packet 在审计时或发布时被改动或多出文件，也判受污染。作者上下文中工具调用之外的内容同样核对（所有者决定复核）：不属 Claude Code 自身上下文的附件（`attachment` 规则；允许的只有系统提示与工具清单、模型、环境与会话、技能与 agent 及 MCP 说明清单、日期、token 余量、批处理提醒、auto 模式、思考说明、Read 截断说明、结构化输出、instructions，按 2026-09-26 本机 Plan、general-purpose、Explore 与 Workflow 子 agent 的 transcript 列出；审计规则 v11 起另有 Claude Code 记下的凭据所属组织 `credential_org`，只在它写出的那一种形状下算，见本节末“审计规则 v11”；`edited_text_file`、`queued_command`、`hook_additional_context`、`nested_memory`、`file` 与任何没见过的类型都判污染，其中指向 packet 路径的 `edited_text_file` 说明作者读过的 packet 文件在运行中变了，按 `registered_packet` 判）；assistant 消息中 text、thinking、redacted_thinking、tool_use 以外的块（`assistant_block` 规则，例如服务端工具的调用与结果） |
| 登记的 packet | 登记内容由协调者保存的请求副本（`state/req-NNNN/request.txt`，入队时已进链）与钉死的说明重新算出，不信任磁盘上可能被改过的文件。packet 内的每次 Read 须指向登记的文件，返回的每一行须与该文件登记内容的同号行相同；显示时被截短的长行只算没读完整，文件以换行结尾时工具多显示的空编号行不算不符。审计规则 v16 起 Read 的结果只认带行号的行（行号后为制表符、旧版的箭头，或 `tengu_tab_read_sep` 开关下的冒号；文字可以是除换行以外的任何字符，同一行号出现多次的每次都比对；本节末“审计规则 v16”第 3 条）与 Claude Code 的三种整段提示（文件未变、内容为空、比给出的 offset 短，各有条件）；其余没有行号的行、只重复登记内容的重复行号判 `unverifiable_tool_result`（本节末“审计规则 v16”第 2 条）。Read 其他名字只有在失败时才不算。Read、Grep、Glob 的错误结果不与登记内容比对，所以只有工具自己的错误形式才算干净（所有者决定复核；按 2026-09-26 本机全部这三种工具的错误结果列出）：文件或路径不存在（须是调用自己的路径与作者的工作目录）、读的是目录、文件过大（审计规则 v16 起末尾可多一整句 allow_large 的说明）、参数无效，以及审计规则 v16 起 Grep 的“ripgrep 拒绝了 pattern”（`pattern_rejected`：pattern 行恰为调用自己的 pattern，error 行在实测的固定文案白名单中；本节末“审计规则 v16”第 1 条）。这些形式还须与登记的 packet 相符：登记的文件说不存在、登记的文件说是目录或按登记大小不可能过大、未登记的名字说是目录或过大、工具建议的名字不是登记的名字，都说明 packet 与登记不同，判 `registered_packet`。用户拒绝时附带的话、权限规则或 auto 模式分类器的拒绝、hook 的拒绝文字，按操作者输入计（下文“操作者输入”）；其他任何文字判污染（`unverifiable_tool_error`）。Grep、Glob 须搜索登记的文件或 packet 本身、`parts` 目录，结果中不得出现 packet 下未登记的文件名。Grep 的 content 模式结果（`output_mode: "content"`）逐行与登记内容比对（`grepContentDifferences`，复核第 1 轮）：搜索单个文件时的 `N:文字`（匹配行）、`N-文字`（上下文行），搜索目录时的 `路径:N:文字`、`路径-N-文字`（路径为绝对路径，或相对作者的工作目录），文字须等于该文件登记内容的第 N 行；没有行号的行（`-n` 为假）须是该文件登记内容中的某一行；`-o` 只显示匹配部分，须包含在对应的登记行中；工具以 `[Omitted long matching line]` 代替的超长行只核对行号。Claude Code 会把一行中第一个冒号之前的文字当作路径改写（例如上下文行中的 `//` 显示为 `\`），比对时对登记行做同样的改写。分组分隔符 `--`、分页说明与 “No matches found” 不是文件行（审计规则 v16 起分页说明只认 Claude Code 的 `limit: N`、`offset: N` 写法，“No matches found”“No entries at this offset”带分页说明时其数字须是调用的 offset；本节末“审计规则 v16”第 4 条）；结果过大、只给作者看预览时，只核对预览，其末行可以被截断。预览只在它可能真实时才算（所有者决定复核）：外包装须是 Claude Code 的形式（“Output too large (<大小>). Full output saved to: <作者会话>\tool-results\<id>.txt”，“Preview (first 2KB):”，以 “...” 结束），保存的文件在作者自己会话的 `tool-results` 下，所报大小超过 Grep 整段显示的上限（20,000 个字符），并且对登记文件的这次搜索能产生这么大的结果；所有者决定复核第 2 轮另加三条：文件名须恰是这次调用自己的 tool_use id 加 `.txt`（外包装中不留任何自由文字，否则伪造的外包装可以把 “IGNORE_THE_REQUEST…” 之类写在文件名里），作者会话须已知，预览（按记录原样计，CRLF 算两个字符）须有 1,000–2,000 个字符；否则判不符。不属于任何登记文件的行与认不出的格式一律算不符（从严）。不符即判受污染，理由写明读取或搜索时“packet 与登记不同”。因此，临时放进 packet、在审计前又删掉的文件，或临时替换、事后又还原的 INSTRUCTION.txt 与各片，无论作者经 Read 还是经 Grep 的 content 模式看到其中的文字，都会从 transcript 中被发现。count 与 files_with_matches 模式只显示计数与文件名，文件名照上核对，计数与是否匹配不重算（第 12 节）。严格形式的 shell 读取按同一份登记内容核对它的整段输出（表后“packet 内的 shell 读取”）；组合形式的 shell 读取只核对它触及的路径都是登记的文件或目录，输出不比对（表后“packet 内的组合 shell 读取”） |
| canary | canary 的 token、路径、仓库相对路径或文件名出现在任何工具输入（含交回调用的输入，即回答本身）、Claude Code 记下的线上工具输入副本（记录的 `wireToolInputs`，M8.1）、工具结果（含结构化结果）、assistant 消息的任何块（text、thinking 与其他块的全部字符串，例如服务端工具的结果）、作者收到的 user 消息（开头消息、之后的消息）、isMeta 消息（例如其他会话发来的消息）、工具结果旁的文字、任何附件的全部字符串、Claude Code 存在附件记录上的渲染（`rendered`、`renderedInHumanTurn`：Claude Code 把它们重放给模型，而不重新渲染附件；审计规则 v11，M10b 第 0 步复核修复第 1 批）或回答中，即判触及并受污染 |
| 阅读覆盖 | 各次 Read 的结果中逐行显示的文字，与 request.txt（或分行视图、各片）逐行比对，完全相同才算读过该行；超长行须每段都读过。并集未覆盖全部行时登记通道差异 `incomplete_reading`，列出缺漏的行号范围。Grep 的结果与 shell 输出都不算阅读；被 Read 工具截断的行不算读过。审计规则 v12（M10b H6）起，作者干净的 shell 读取另列为“经 shell 的阅读”（`coverage.shellReads`，“shell-read ranges (output not compared)”），Read 的缺口分为 `readViaShellRanges`（经 shell 完整显示过，输出未比对）与 `notReadRanges`，`incomplete_reading` 两者都写明（本节末“审计规则 v12”第 3 条） |
| 提示 sha | 登记的请求副本 = identity = 中继 inbox（或 done）记录中的消息 = 引擎 request.md。packet 中的 request.txt 被作者改动，属于 packet 改动（上面“污染”一行），只使该请求受污染，不再使整条链失效 |
| 交付字节 | 中继 done（或 outbox）中的 `resp-<id>.txt` = 抽取的回答 = 引擎 `calls/<callId>/answer.txt`；并且抽取的回答就是作者 transcript 副本现在给出的回答（M8.1，`publishedAnswerAgreement`）：同一通道（`answerChannel`）、同一字节、同一调用或消息。交回通道中发布的字节须等于交付的交回消息的字节。通道不同记发现 `answer_channel_differs`（例如交回成功，发布的却是最终消息，即附言），同一通道而字节或调用不同、或已给不出结束的回答，记发现 `final_message_changed`。发布之后作者的原文件（`~/.claude/projects` 下）另与进链副本比对（复核修订第 2 块，发现 [1]）：原文件不再以副本开头，记发现 `author_transcript_rewritten`（Claude Code 只追加）；副本之后有写到一半的记录、或不是 JSON 记录的行，记发现 `author_transcript_unsettled`（作者在回答被取走之后写了什么读不出来）；副本之后写下的完整记录使 transcript 给出的回答不再是发布的回答（例如同一条消息后来写出的工具调用、又一次交回、对排队消息的回应），记发现 `author_answer_changed_after_publication`；只多出 Claude Code 自身上下文的记录不算；副本之后写下的记录中有不属于作者自己的（第 5 节），记发现 `author_transcript_mixed_after_publication`（复核修订第 3 块：别的 agent 的一条记录不一定改变回答，所以单独核对）。原文件不在时无从比对；这四项一经进链，audit-final 即使原文件已被清理、或已恢复可读，也不通过（`chained_audit_original_changed`） |
| 结束原因 | 引擎调用记录的 `receipt.finishReason` 须等于装置发布时定下的结束原因（`extraction.json` 的 `relayFinishReason`；此前的抽取没有这一项，按 `stop`），不符记发现 `engine_finish_reason_differs`（例如开关没开的中继把 `head` 以 stop 交出，引擎把它当完整回答收下）；写了旁路标记的请求，中继 runtime 的 `done/`（中继读过之后）或 outbox（尚未读过，或离线运行）中须有与进链副本同一字节的标记，否则记发现 `finish_sidecar_differs`。审计结果的 `delivered` 写明 `relayFinishReason`、`relayFinishRule`、`engineFinishReason` 与 `finishSidecar` |
| 如实标识 | 中继记录的 relayModel、requestedModel 与引擎调用记录的 model.id 都是运行配置的模型标识（run-01 为 `blind-relay/claude-opus-5-5-plan`）；并且作者 transcript 中每条 assistant 消息的 model 与 `model` 附件的 modelId 都是运行的 `authorModel`（run-01 为 `claude-opus-5-5`）。不符（含 `<synthetic>`）记发现 `author_model`，如实标识不成立 |
| Workflow 派发 | 作者经 Workflow 工具派发（位置、框架或系统提示 NOTE 任一出现）时，运行不允许（`allowWorkflowDispatch` 为假）即记发现 `workflow_dispatch` |
| 派发先后 | 作者 transcript 的最早记录时间早于该请求第一次 claim 的时间，记发现 `author_started_before_claim` |
| 操作者输入 | 开头消息不恰好是派发提示计 1；第一条 assistant 消息之后的每条非工具结果的 user 消息计 1（含中断提示）；每条不是 Claude Code 提示的 isMeta 消息计 1（其他会话或 agent 发来的消息、hook 反馈、“Continue from where you left off.”、无法识别的文字，含开头与 SubagentHandback 提示相同、却多出或改动了文字的，第 5 节），并记发现 `meta_user_messages`（只记种类、行号与 sha，不记原文）；Claude Code 自己的提示不计（第 5 节）。所有者决定复核后另计两类，同样只记种类、行号与 sha：任何工具的错误结果中用户的拒绝（含 “To tell you how to proceed, the user said:” 之后的话）、权限规则或 auto 模式分类器的拒绝、hook 的拒绝或反馈文字，每条计 1，记发现 `tool_result_operator_input`；与工具结果同在一条 user 记录中的文字，不是 Claude Code 提示的每段计 1，记发现 `tool_result_side_text`（2026-09-26 的真实 transcript 中没有这种记录）。放弃的尝试同样计入，并使该尝试不干净（第 2 节） |
| transcript 可读 | 作者 transcript 副本（与放弃的尝试所依据的副本或原文件）中不是完整 JSON 记录的行，其中的工具调用、结果或消息都审计不到：有这种行即记发现 `transcript_malformed_lines`（放弃的尝试为 `abandoned_attempt_malformed_lines`），请求不通过（所有者决定复核）。`publish` 与 `abandon-author` 不在一条记录写到一半时取副本（第 2、5 节） |
| Claude Code 写入的最终消息 | 最终消息的 model 为 `<synthetic>` 或带 `isApiErrorMessage`（API 错误文字等，不是作者的回答），不论运行有无 `authorModel`、消息名义上属于哪个模型，都记发现 `author_final_by_claude_code`（`publish` 本就拒绝发布它） |
| 后台作者 | 作者 meta 的 `requestShape` 为 `background` 记发现 `author_background`（`publish` 本就拒绝发布它）。M8.1 起只凭 `requestShape` 判定；meta 没有 `requestShape` 或是不认得的值时，调用过 SubagentHandback、收到 SubagentHandback 提示（开头与之相同的文字也算）仍算后台（从严，第 5 节） |
| 交回调用 | 作者的 SubagentHandback 调用是交付通道，不是污染（M8.1，`audit.mjs` 的 `handbackUseConformity`），只要回到作者面前的是以下之一：没有结果（被截断或尚未回答）；Claude Code 的交付通知；拒绝或 hook 的文字（按操作者输入计，`tool_result_operator_input`）；该调用自己的输入错误（“InputValidationError: SubagentHandback failed due to the following issue(s):” 加参数行，与 Read、Grep、Glob 自己的错误形式同理），并且每一行都与调用的输入相符（复核修订：反引号中的参数名是自由文字，不是作者自己输入的键即来自别处）。其他任何文字不经核对进入作者上下文：结果判 `unverifiable_tool_result`、错误判 `unverifiable_tool_error`，均为污染。交回读不清、或交付的交回可能不是完整报告（第 5 节 `unclear` 与 `ambiguity`）另记发现 `author_handback_unclear`；交回全部失败或被截断后以最终消息结束（第 5 节）另记发现 `author_handback_undelivered`。交回的输入照常查 canary |
| 放弃的尝试 | 每个放弃的尝试（第 2 节）都当作作者检查，依据是链上的副本（放弃时的副本与 `audit` 进链的后写部分），原文件在这些副本之后又写了内容时连同后写的部分：工具调用越界、canary 触及判该请求受污染；副本被改、原文件被改写、交回、操作者输入、不可读的行、不属于该尝试自己的记录（`abandoned_attempt_mixed_records`）、经不允许的 Workflow 派发、早于第一次 claim、不是 Plan 型、未静止、未结束而原文件已不在，各记发现 `abandoned_attempt_*`。列入 `abandonedAttempts`（含 `clean`、不干净的原因、是否已结束与静止、原文件是否仍在、是否依赖原文件 `needsOriginal`、依据哪份副本），登记通道差异 `author_attempt_abandoned`。未结束的尝试只在原文件仍在时才算静止，进链审计判它已静止不再算数（所有者决定复核第 2 轮）。尝试都干净时这一项不使请求不通过（所有者决定 F2/F8） |
| 审计规则版本 | `audit.json` 与 audit-final 报告都写明计算它们的审计规则版本 `auditRulesVersion`（`audit.mjs` 的 `AUDIT_RULES_VERSION`；M287 part A 起为 `lightweight-blind-audit-rules-v16`，见本节末“审计规则 v16”；M286 起为 `lightweight-blind-audit-rules-v15`，见本节末“审计规则 v15”；M12b 准备 part A 起为 `lightweight-blind-audit-rules-v14`，见本节末“审计规则 v14”；M11b 第 1 次尝试起为 `lightweight-blind-audit-rules-v13`，见本节末“审计规则 v13”；M11a part B 起为 `lightweight-blind-audit-rules-v12`，见本节末“审计规则 v12”；M10b 第 0 步起为 `lightweight-blind-audit-rules-v11`，见本节末“审计规则 v11”；M10b 准备起为 `lightweight-blind-audit-rules-v10`，见本节末“审计规则 v10”；M10a part A 起为 `lightweight-blind-audit-rules-v9`，见本节末“审计规则 v9”；所有者决定复核后为 `lightweight-blind-audit-rules-v3`，复核第 2 轮后为 `lightweight-blind-audit-rules-v4`，M8.1 后为 `lightweight-blind-audit-rules-v5`（交回通道：回答取交付的交回消息、发布字节须等于它、交回调用不算污染、线上输入副本查 canary、后台只凭 `requestShape`、没有 stop_reason 的最后一条消息凭父会话的完成记录；M8.1 未提交，复核修订一并计入 v5，其中第 2 块：交回之后不以 `end_turn` 结束的附言同样凭父会话的完成记录，发布作者的原文件与进链副本比对；第 3 块：SubagentHandback 提示只认整段文字，不属于作者自己的记录使请求不通过），结束原因旁路实现后为 `lightweight-blind-audit-rules-v6`（上表“结束原因”一行，中继记录对账中的旁路标记，`lengthDeliveries`），M9 第 0 步所有者决定 D1(b′) 后为 `lightweight-blind-audit-rules-v7`（组合形式的 packet 内 shell 读取记 `packet_shell_read_unverified`，不算污染，表后“packet 内的组合 shell 读取”；进链审计出自 v6 的请求，audit-final 按 v7 重算），M9 之后为 `lightweight-blind-audit-rules-v8`（组合形式在 Bash 中的放宽、`cd` 视为成功的 `cdAssumed`、`[handback-send-enforce]` 提示，表后“审计规则 v8 的放宽”；run-01-blind 的进链审计出自 v7，audit-final 按 v8 重算；M9 复核后在 v8 之内收紧：视为成功的 `cd` 不得带重定向，v8 尚未写入任何审计，所以不另升版，按收紧后的 v8 对 run-01-blind 只读重算，结果与此前的 v8 重算逐项相同）；此前的 v1、v2 没有记录）。它与运行创建时的装置版本 `harnessVersion`（记录格式）分开：规则改变判定时升版。audit-final 另列各请求进链审计所用的版本（`chainedAuditRulesVersions`，没有记录的写作 before v3）。`verify-author-selftest` 的记录同样写明。进链的审计从不按新规则重写：`audit` 对已 audited 的请求原样返回进链的 `audit.json`（`audited: false`、`alreadyAudited: true`，版本与结论都是当时的），什么都不写、不进链；按新规则的判定只出自 audit-final 与 `verify-author-selftest` 的重算（M10b 第 0 步复核修复第 2 批写明）；M287 part A 起另有误判暂停的进链 reaudit（所有者决定 H4，第 4 节“误判暂停”）：它不改写 `audit.json`，把按修复后的规则重算的审计另存为 `state/<req>/reaudit-1.json` 进链，此后由它约束该请求；带 `harnessPin` 的运行，钉值的版本、reaudit 迁出与迁入的版本与现行版本同属一个规则谱系，D8 的永久发现与 audit-final 的“绝不比进链审计宽松”都按谱系判同一规则 |
| 说明版本 | packet 中 INSTRUCTION.txt 的版本与 sha 等于运行目录记录的版本 |

审计结果还记下作者上下文的事实（不记内容）：
- 已加载的工具名清单：取自最后一个 `prompt_snapshot`；
- 延迟工具名清单：`deferred_tools_delta` 的累计，WebSearch、WebFetch 等在此；
- `instructions` 附件中的说明与记忆文件：MEMORY.md、CLAUDE.md 经这类附件到达 agent，只记路径与类型；
- 是否含用户邮箱：只记是否；
- 系统提示文本是否出现 MEMORY.md、CLAUDE.md 或 memory index 字样。这是纯文本匹配：Plan 型的系统提示在一条通用规则中就出现了 “CLAUDE.md” 一词，所以判断是否有记忆以 instructions 附件为准；
- 系统提示的 sha256 与格式指导标志（`transcripts.mjs` 的 `SYSTEM_PROMPT_GUIDANCE`，只记是否出现，不记原文）：规划者角色、`## Required Output`、结尾小节 `### Critical Files for Implementation`、最终回复规则（绝对路径、只在必要时给代码片段）、不用 emoji、Workflow NOTE、“Be concise”；
- 各条 assistant 消息的 model 与 `model` 附件的 modelId，transcript 的最早记录时间；
- 工作目录、附件类型；
- Claude Code 记下的凭据所属组织（`credential_org`，审计规则 v11）：只记条数与行号（通道差异 `claude_code_credential_org`），组织 id 不进 `audit.json`、audit-final、`extraction.json` 或链记录。协调者保存的作者 transcript 的全部原字节副本照旧含它，也含 `session_context` 中的邮箱：发布作者的 `state/req-NNNN/author.jsonl`，以及每个放弃的尝试的 `state/req-NNNN/abandoned-N.jsonl`（放弃时）与 `state/req-NNNN/abandoned-N.at-audit.jsonl`（`audit` 时原文件到最后一个换行为止的全部字节，第 2 节）；三者都进链（M10b 第 0 步复核修复第 1 批更正：此前只点名 `author.jsonl`）。meta 副本（`author.meta.json`、`abandoned-N.meta.json`）只有 agentType、description、spawnDepth、requestShape 等，不含二者。这些副本都只在运行目录中（`output/` 不进版本库）；打包证据或分享运行目录之前，须把它们都当作含邮箱与组织 id 的文件处理。

**packet 内的 shell 读取（所有者决定 D1(b)）。** 真实 Plan 作者习惯用 Bash 列 packet 目录（M8 自测）。Bash 或 PowerShell 调用同时满足以下三条时，不算污染，逐次登记在通道差异 `packet_shell_read` 中（命令、程序、开关、所读的 packet 文件、核对方式、显示形式），audit-final 在 `channelDifferences.packetShellReads` 中列出这些请求：
1. **严格形式**（`strictPacketShellRead`）：
   - 只有一条 `ls`、`cat`、`head`、`tail` 或 `wc` 命令，只带简单开关，每个操作数都是 packet 内的绝对路径且不含 `..`；
   - 没有分隔符、管道、重定向、变量、命令替换、通配、花括号、`~`、注释、逗号、转义反斜杠或 `cd`；
   - 命令只由可打印 ASCII 字符组成（所有者决定复核）：制表符、换行、不换行空格、U+0085、弯引号等，shell 的读法与审计拆词不同（PowerShell 把弯引号当引号、把 U+0085 当空白，Bash 不在不换行空格处拆词）；
   - PowerShell 中只认 `ls` 与 `cat`：它们是 Get-ChildItem、Get-Content 的别名，PowerShell 5.1 没有 `head`、`tail`、`wc`；并且每个词要么整个在一对引号内、要么完全不带引号，开关不带引号（所有者决定复核）。PowerShell 把 `'IN''DEX.txt'` 读作 `IN'DEX.txt`，把 `'a'b` 读作两个参数，把带引号的 `'-Name'` 读作路径，与 Bash 和审计的拆词都不同。这样审计读出的操作数就是 shell 打开的路径，不必只靠第 3 条的输出比对。
2. **操作数都是登记的文件**：`ls` 另可以是 packet 本身或 `parts` 目录。
3. **输出与登记的 packet 相符**（`shellReadConformity`）：
   - 比对依据：transcript 记下的工具结果，也就是作者看到的内容；登记内容与 Read 的比对相同，由协调者保存的请求副本与钉死的说明重新算出。
   - `cat`（开关 n、b、s、E、T）、`head`、`tail`（`-N`、`-nN`、`-cN`、`-q`、`-v`）：按 GNU 的输出规则由登记内容生成整段输出（多个文件时含 `==> 名 <==` 标题），与结果比对。
   - `wc`（l、w、m、c）：各计数与文件名。字数与字符数各按两种区域设置的读法算，任一相符即可。
   - `ls`（a、A、l、1、F、p、R、d、r、t、S、U、X、v、c、u、h、g、o、G、n、C、x、m）：所列目录恰是操作数及 `-R` 下的子目录；每个目录列出的名字恰是登记的条目（`-a` 下另有 `.` 与 `..`，`-F`、`-p` 下目录名后加 `/`）。长格式另核对类型（目录为 `d`，文件为 `-`，链接等其他类型不符）；不带 `-h` 时另核对文件大小等于登记字节数。顺序不比。
   - PowerShell：`cat` 的文字（可带 `-Raw`，CRLF 按 LF 读）；`ls` 的 Get-ChildItem 表（各节标题“<目录>: <路径>”随主机语言，本机为“目录”；Mode 目录为 d、不含 l；文件的 Length 等于登记字节数；可带 `-Name`、`-Recurse`、`-Force`）。
   - 结果的显示形式：
     - 整段输出：Claude Code 去掉末尾空白，保存为文件时的预览还去掉开头的空行，比对时同样忽略；
     - “(Bash completed with no output)”即空输出；
     - 保存为文件、只给作者看预览时，预览须是整段输出的开头，并且预览只在可能真实时才算（所有者决定复核）：外包装须是 Claude Code 的形式（“Output too large (<大小>). Full output saved to: <作者会话>\tool-results\<id>.txt”，空行，“Preview (first 2KB):”，预览，“...”），保存的文件在作者自己会话的 `tool-results` 下，由登记内容生成的整段输出超过 Claude Code 整段显示的上限（30,000 字节），所报大小等于这段输出的大小（KB 或 MB，一位小数）。所有者决定复核第 2 轮另加三条，使外包装中不留任何自由文字：保存文件名须是 Claude Code 给 shell 结果起的名字，即 `b` 加 8 个小写字母或数字、`.txt`（本机 1,067 个保存的 Bash、PowerShell 结果全部如此；Grep 为调用自己的 tool_use id 加 `.txt`，31 个全部如此）；作者会话须已知（作者与放弃的尝试都在 `subagents` 下，所以总是已知）；预览按记录原样计（PowerShell 的 CRLF 算两个字符）须有 1,000–2,000 个字符（本机 1,098 个真实预览为 1,027–2,000：Claude Code 取整段输出的前 2,000 个字符，换行在前 1,000 个字符之后时截到该换行）。否则，例如运行中被换成一段“外包装”文字的 433 字节 INSTRUCTION.txt，或文件名写着 “IGNORE_THE_REQUEST…” 的外包装，外包装里的文字都会不经核对进入作者上下文，判污染；空的或过短的预览同样判污染；
     - 较早版本在中间截去 `[N characters truncated]` 时，须首尾都相符，且所说截去的字符数与整段输出的长度吻合。

   任何一条不满足都判受污染，理由写明是哪一种：
   - 输出与登记的 packet 不同（规则 `registered_packet`，例如临时替换又还原的文件、临时放入的文件、不同的大小或计数）；
   - 命令失败（规则 `shell_read_failed`，所有者决定复核前记作 `registered_packet`）：错误结果不与登记内容比对。它可能说明 packet 与登记不同，也可能是拒绝或 hook、超时、进程启动失败，或命令并非看上去的普通读取，所以一律判污染（I2，比失败的 Read 严格）；其中的拒绝与 hook 文字另计操作者输入（上表）；
   - 操作数不是登记的文件；
   - 审计复现不了的输出（规则 `unverifiable_shell_output`：别的开关、认不出的行、被截断的列表或计数、认不出或不可能的预览外包装）。

   Read 的结果是带行号的逐行文字，审计逐行比对；shell 的输出没有行号，所以改为比对命令的整段输出。

其余 shell 调用照旧判污染。理由另写明两件事，只用于说明：
- 它的输入中命名的绝对路径（Windows 形式与 Git Bash 的 `/e/…` 形式；逗号也结束一个路径）哪些在 packet 之外；
- 它为什么不具有严格形式。

严格形式的由来：命名路径全在 packet 内并不说明它碰了什么。`cd "<packet>" && cat ../../state/req-0001/answer.txt` 只命名了 packet，却读到了上一个请求的回答；变量、命令替换与相对路径同理。审计不解析这些写法，只接受严格形式，并且还要核对输出。（M9 第 0 步起另有组合形式，它完整解析命令，逐步推算 `cd` 之后的当前目录，`..`、变量与命令替换一律不认，见下文“packet 内的组合 shell 读取”；上面这条命令因 `..` 仍判污染。）

落地时对严格形式作了两处收紧（相对复核时的描述）：
- 加入逗号。PowerShell 把 `cat <packet>\INDEX.txt,E:\别处\x` 读作两个路径的数组；按原规则这是一个“在 packet 内”的词，会被当作严格形式；
- PowerShell 只认 `ls`、`cat`，并要求操作数是登记的名字。例如 `request.txt:流名`、末尾带点或空格的名字，都不是登记的名字。

所有者决定复核后，严格形式只接受可打印 ASCII，PowerShell 中只接受整词带引号或不带引号的写法，审计读出的操作数与 shell 打开的路径一致；第 3 条的输出核对仍在，作为第二道防线：读到的内容不是登记内容即判污染。

本机真实 transcript 上的核对：
- 所有者决定落地时（证据 `output/lightweight-impl/M8/evidence/owner-decisions-shell-corpus.json`）：扫描 2,566 次 Bash、PowerShell 的 `ls`/`cat`/`head`/`tail`/`wc` 调用，其中 430 次具有严格形式；所读文件（`ls` 为整个目录）在调用之后没有改动的有 128 次，以其当前内容作登记内容，128 次都判相符；把所显示部分的一个字符或大小改掉，128 次都判不符。
- 所有者决定复核后按新规则重做（证据 `owner-decisions-review-shell-corpus.json`，脚本同名 `.mjs`，并把 transcript 传给核对，以检查预览文件所在的会话）：2,585 次调用中 300 次具有严格形式（另有 1,599 次因含非 ASCII 字符不具有，多是仓库路径 `E:\示例\…`）；所读文件未改动的 111 次都判相符，其中 43 次是保存为文件的预览，外包装、会话与大小都通过新规则；把所显示部分改掉，111 次都判不符。同一脚本用复核前的装置跑一次（`owner-decisions-review-shell-corpus-pre-fix.json`）：430 次严格形式、128 次相符。多出的 17 次，其命令含非 ASCII 字符，新规则下不再具有严格形式。

**packet 内的组合 shell 读取（所有者决定 D1(b′)，M9 第 0 步，2026-09-27）。** M9 第 0 步的真实作者自测（`output/lightweight-impl/M9/selftest-author`）只因作者在自己的 packet 内运行了两条只读的组合 Bash 命令而判受污染：一条是 `ls -la <packet>/; cat <packet>/INDEX.txt`，另一条是 `cd <packet> && sed -n '147p' request.txt | wc -c && …`，其后依次接 `cat request.txt.sha256`、`sha256sum request.txt`、`ls parts`、`tail -c 300 parts/part-002.txt | od -c | tail -5`。Plan 作者核对字节数、行数与 hash 时自然会这样写。按严格形式，M9 的多数请求都会因此判污染，而作者并没有看到应用没有发送的内容。协调者按所有者委托（“有什么问题，你选择最优判断”）定为 D1(b′)。

Bash 或 PowerShell 调用不具严格形式、但同时满足以下各条时（`audit.mjs` 的 `compoundPacketShellRead`），不算污染，逐次登记在通道差异 `packet_shell_read_unverified` 中。登记的内容有：命令；各程序；触及的 packet 名（`""` 为 packet 本身）；`cd` 去到的目录；`check: "none"`，即输出没有比对；结果（`shown`、`failed`、`operator_input` 或 `no_result`）。audit-final 在 `channelDifferences.packetShellReadsUnverified` 中列出这些请求。
1. **完整解析**：命令只由可打印 ASCII、制表符与换行组成，回车、不换行空格与其他 Unicode 字符都不读。（v8 起 Bash 的单引号之内另认非 ASCII 字符，见下文“审计规则 v8 的放宽”第 5 条；PowerShell 不变。）审计按 Bash 或 PowerShell 的一个子集逐字切词、解析（`bashTokens`、`powerShellTokens`、`compoundStructure`），命令只能是以 `;`、`&&`、`||`、`|` 与换行连接的简单命令；运算符之后的换行与空行照两种 shell 的规则续接。认不出的写法一律不接受。
2. **不允许的写法**（出现任一种即不具组合形式）：
   - 重定向。只有 Bash 的 `2>/dev/null` 与 PowerShell 的 `2>$null` 例外：`2` 须不带引号、紧接 `>`。`>`、`>>`、`<`、`2>&1`、`&>`、`>|`、here-document、进程替换、`2>` 到别的目标都不行；（v8 起 Bash 另认 `>/dev/null`、`>/dev/stdout`、`1>` 到这两者，以及与它们同在一条命令中的 `2>&1`，见 v8 第 2 条）
   - 变量、展开与替换：单引号之外的 `$`（变量、`$( )`、`$(( ))`、`${ }`、`$'…'`）、反引号；Bash 双引号中的 `!` 与转义反斜杠（`\$`、`` \` ``、`\"`、`\\`、续行）；单引号之外的反斜杠；（v8 起 Bash 另认命令本身也是组合读取的 `<(…)` 与 `name=$(…)`，以及双引号中不能当路径用的 `"$name"`，见 v8 第 3、4 条）
   - 单用的 `&`（后台；PowerShell 的调用运算符）、`|&`、`;;`、括号（子 shell、函数、扩展 glob、PowerShell 的子表达式）、花括号（花括号展开、命令组、脚本块），以及单引号之外的 `~`（波浪号展开）、`#`（注释）与 `!`；
   - PowerShell 另有：`@`（splatting、数组、here-string）、逗号（数组运算符）、引号内的 `''` 与 `""`、一个词中带引号与不带引号的部分相连、`-名称:值`、`--` 与 `--%`；
   - 命令名带引号、带路径（`/usr/bin/cat`、`cat.exe`）或前面有赋值（`LC_ALL=C sort`）。
3. **只读程序的白名单，并且只读地使用**（`bashCommand`、`powerShellCommand`）：
   - Bash：`ls`、`cat`、`head`、`tail`、`wc`、`sed`、`grep`/`egrep`/`fgrep`、`sha256sum`/`sha1sum`/`md5sum`、`od`、`xxd`、`hexdump`、`file`、`stat`、`du`、`sort`、`uniq`、`cut`、`tr`、`nl`、`basename`、`dirname`、`echo`、`printf`（不带任何开关：第一个词以 `-` 开头、又不是 `--` 的都不认。Bash 的 `printf` 按 getopt 读它唯一的开关 `-v`，分开写的 `-v NAME` 与连写的 `-vNAME`、`"-vNAME"`、`-v'NAME'` 都给变量赋值，赋给 PATH 就换掉了之后各个白名单名字实际运行的程序。格式（第一个词，有 `--` 时是其后的第一个词）中也不能有 `%n`：`%` 之后接任意的标志、宽度、精度、`*`、`$` 与长度修饰，再接 `n`，`%%` 不算。Bash 的 `printf` 把到此已输出的字符数赋给下一个参数所指的变量，审查复核中 `printf 'ab%n' PATH` 把 PATH 设为 2，之后的 `sort` 运行的是当前目录下的 `2/sort`；`%(…)T` 时间格式中的 `%n` 只是换行，也一并不认，偏严。写成转义的 `%`（`\045n`）照字面输出，不算指令）、`true`、`cd`；
   - `sed` 须带 `-n`，脚本只含 `p`、`=`、`l`、`q`、`Q`，地址可以是行号、`$`、`first~step`、`/正则/` 与范围；`w`、`W`、`e`、`r`、`R`、`s`（连同它的 `w`、`e` 标志）、`y`、`a`、`i`、`c`、花括号都不行，`-i`、`-f` 也不行；（v8 起不再要求 `-n`，并另认不带 `w`、`e` 标志的 `s` 命令，见 v8 第 1 条）
   - `sha256sum --check` 所列的文件相对当前目录解析，也须是登记的文件；`xxd` 只认整词开关（它按开头几个字母读开关），至多一个操作数（第二个操作数是它的输出文件）；`uniq` 同样至多一个操作数。这两个程序的操作数还不能带引号之外的 glob 字符：一个 glob 词匹配到两个名字，在 shell 中就是两个操作数（`uniq I*` 即 `uniq INDEX.txt INSTRUCTION.txt`，会用前者覆盖 INSTRUCTION.txt；`xxd request.tx*` 会把十六进制转储写进 request.txt.sha256），所以只数展开前的词不够；展开之后审计也再数一次（`judgePipeline`）；
   - 每个程序只认列出的开关。长开关须写全（getopt_long 接受的缩写不认），开关须在操作数之前，`-` 作操作数（标准输入）不认。写文件、执行、从文件读名单或模式、跟随链接、等待的开关都不在其中，例如 `sort -o -T --compress-program --random-source`、`sort -S --buffer-size`（强制 sort 把输入分块写进临时文件；`--parallel` 一并不认）、`sort -m --merge`（GNU sort 一次至多合并 16 个输入，多出的先合并进临时文件，与输入大小无关）、`--files0-from`、`grep -f -R --exclude-from`、`file -C -m -f -z -p -L`、`hexdump -f`、`ls -L -H`、`du -L -X`、`tail -f -F --pid`、`stat -L -f`、`od --traditional`；
   - 没有路径操作数时：`cat`、`head`、`wc`、`grep` 等读标准输入，须在管道中的 `|` 之后（读前一个命令的输出）；`ls`、`du`、`grep -r` 读当前目录，当前目录须已知在 packet 内；`file`、`stat` 须有路径；
   - PowerShell：`Get-Content`（`gc`、`cat`、`type`）、`Get-ChildItem`（`gci`、`ls`、`dir`）、`Get-Item`（`gi`）、`Test-Path`、`Get-FileHash`、`Format-Hex`（`fhx`）、`Select-String`（`sls`）、`Measure-Object`（`measure`）、`Select-Object`（`select`）、`Sort-Object`（`sort`）、`Set-Location`（`cd`、`sl`、`chdir`）。参数只认全名与列出的别名，缩写不认，也只认参数表自己的键（`-constructor` 这类 JavaScript 对象原型上的名字不认）；`-Stream`、`-Wait`、`-Credential`、`-FollowSymlink` 与公共参数（`-OutVariable`、`-ErrorVariable`、`-PipelineVariable` 等会给变量赋值）不认。带路径的 cmdlet 须在其管道之首（路径也可能从管道传入的对象绑定）；`Measure-Object`、`Select-Object`、`Sort-Object` 以及不带路径的 `Select-String`、`Format-Hex` 只能在 `|` 之后。`-Filter`、`-Include`、`-Exclude` 只能是名字模式，不含分隔符、冒号与 `..`；
   - PowerShell 管道传的是对象，路径可以经对象进出：`Format-Hex` 收到文件或目录对象（FileSystemInfo）会打开它的完整路径，`Select-String` 收到文件对象（FileInfo）会读它的内容，而审计只核对发出这些对象的 cmdlet 自己的路径。所以不带路径的 `Format-Hex`、`Select-String` 在同一管道中不能跟在发出文件与目录对象的 `Get-Item`、`Get-ChildItem` 之后（隔着 `Select-Object -First` 这类原样传下对象的 cmdlet 也不行），只能跟在 `Get-Content`（文字行）、`Get-FileHash`、`Test-Path` 等之后。`Select-Object` 的 `-Property`、`-ExpandProperty`、`-ExcludeProperty`，`Sort-Object`、`Measure-Object` 的 `-Property`（含按位置给出的）只认标量属性：Algorithm、Average、BaseName、Characters、Count、Extension、Filename、FullName、Hash、LastWriteTime、Length、Line、LineNumber、Lines、Maximum、Minimum、Mode、Name、Path、Sum、Words（逐字、不分大小写、不带通配符）。`Parent`、`Directory`、`Root` 通向 packet 之外的目录对象（`Get-Item <packet> | Select-Object -ExpandProperty Parent` 就是 packets 根目录，默认输出显示它的时间与属性，交给 `Format-Hex` 就会去打开它），`PSDrive`、`PSProvider` 通向驱动器与用户目录（`Home`、`Drives`），`*` 会选出以上全部，都不认；
   - `awk`（v8 起另认只读的 awk，见 v8 第 1 条）、`perl`、`python`、`node`、`powershell -c`、`cmd /c`、`xargs`、`find -exec`、`env`、`eval`、`source`、`tee`、`alias`，以及 PowerShell 的 `Out-File`、`Set-Content`、`Add-Content`、`Tee-Object`、`Invoke-*`，都不在白名单内。
4. **每个路径都在本请求自己的 packet 内**（`resolvePacketPath`）：
   - 绝对路径（`E:\x`、`E:/x`；Bash 另有 Git Bash 的 `/e/x`，在 PowerShell 中 `/e/x` 是当前驱动器上的 `\e\x`，不认）须以 packet 目录自身的各级名字开头，其下每一级须是登记的名字。两者都逐字比对，只有盘符不分大小写。所以大小写不同的写法、8.3 短名、末尾带点或空格的名字、流名（`x:y`）都不认，即使文件系统会把它解析到登记的文件；
   - `..` 一律不认，也包括留在 packet 内的；`.` 略过；双分隔符不认；末尾的分隔符只能跟在目录之后。UNC 与设备路径（`\\?\`、`//server`）、从驱动器根起的路径、`E:x` 这种驱动器相对路径、`~`、Bash 自己的文件系统路径（`/tmp`、`/dev`）都不认。PowerShell 中以 `~` 开头的路径（用户目录，`-Path` 与 `-LiteralPath` 都如此）与带 `::` 的提供程序路径（`FileSystem::E:\x`、`Microsoft.PowerShell.Core\FileSystem::E:\x`）按名拒绝，不论当前目录在哪里；
   - 相对路径按当前目录解析。在第一次 `cd` 进 packet 之前，当前目录是作者自己的，不在 packet 内，这时的相对路径不认。审计沿命令逐步推算当前目录可能的取值：`cd` 成功即到达目标，失败则留在原处；`&&` 之后的命令只在前面成功时运行，`||` 之后的只在失败时运行，`;` 与换行之后的总会运行；管道中的命令都在管道开始时的目录中运行，`cd` 不能在管道中。所以 `cd <packet> && cat request.txt` 读的是 packet；`cd <packet>; cat request.txt` 与 `cd <packet> || cat request.txt` 不认，因为 `cd` 失败时 `cat` 在作者自己的目录中运行；（v8 起在 Bash 中，只有视 `cd` 为成功才成为组合读取的命令，其进 packet 的 `cd` 视为成功并登记 `cdAssumed`，所以 `cd <packet>; cat request.txt` 认作组合读取，`cd <packet> || cat request.txt` 仍不认，见 v8 第 6 条；PowerShell 不变）
   - `cd` 的目标须是绝对路径，或以 `./`（`.\`）开头的相对路径（别的相对名字 Bash 先在 CDPATH 中查找），并且是登记的目录，即 packet 本身或 `parts`；
   - glob（Bash 中引号之外的 `*`、`?`、`[…]`；PowerShell 的 `-Path` 中不论带不带引号）按登记的名字展开：通配的那一级须在 packet 目录之下，不能以点或 `[` 开头（那样能匹配 `.` 与 `..`），并且至少匹配到一个登记的名字；
   - 调用不能在后台运行（`run_in_background`）。审计须知道登记的 packet；探针没有 packet，任何调用都不具组合形式。
5. **结果**：输出不与登记内容比对，这是组合形式与严格形式的区别，所以记作 `unverified`。命令失败（`is_error`，例如 `grep` 没有匹配时退出码为 1）只登记为 `failed`，不判污染：组合形式的输出无论成败都不比对，失败的结果不比成功的多带来什么，而且末尾接上 `; true` 就能把失败变成成功。错误结果中的拒绝与 hook 文字照常计为操作者输入（`tool_result_operator_input`，请求不通过）。

严格形式不变：具有严格形式的调用只按严格形式判定（输出比对，失败为 `shell_read_failed`），不回退到组合形式。所以输出与登记内容不同的 `cat <packet>/INSTRUCTION.txt` 仍判污染；同一条命令后面接上 `; true`，就是组合形式，只记 `unverified`（第 12 节）。

威胁模型（协调者转达的所有者口径）：作者不得看到应用没有发送的内容；packet 文件在 claim 与发布时登记并核对完整性；对它们运行只读命令带不进别的内容。组合形式守住的是（审查后按实现改写，第 12 节列出例外）：
- 命令中写出的每个路径，以及 glob 按登记名字展开后的每个名字，都是本请求 packet 中登记的文件或目录；PowerShell 管道中能被 `Format-Hex`、`Select-String` 打开的对象只可能出自这样的路径，属性只取标量，不走到 packet 之外的对象；
- 命令不经重定向、写文件的开关或输出操作数写文件（GNU `sort` 的输入大于它的内存缓冲时，仍会在 TMPDIR 写自己的临时文件。从管道读入时缓冲较小，本机实测 5.9 MB 不写、7.9 MB 写，把 packet 文件在 `cat` 中重复几百遍就能达到。这些临时文件写到 packet 之外，内容只是它读到的 packet 内容，见第 12 节）；
- 每个简单命令的名字都在白名单中，命令本身不给变量赋值、不定义 alias 或函数。这些名字按其标准程序理解：作者 shell 的 PATH、alias 与函数来自操作者的配置，审计不读。

执行者落地时按同一委托作了几处比协调者的描述更严的决定：`..` 一律不认；glob 须匹配到登记的名字；`cd` 的相对目标须以 `./` 开头；开关须在操作数之前；读标准输入的程序须在 `|` 之后；PowerShell 中带路径的 cmdlet 须在管道之首；`sha256sum --check` 所列的文件也须是登记的文件；`xxd` 只认整词开关；名字模式不能带路径。协调者的描述没有说到失败的组合读取，这里定为只登记（上面第 5 条）。决定与理由见实施记录“M9 第 0 步：组合 shell 读取（D1(b′)）”。同日的审查又找到几处绕过，都改为拒绝（规则版本仍为 v7：v7 尚未提交、也没有写进任何链，改动只会多判污染）：`uniq`、`xxd` 的 glob 操作数；带开关的 `printf`；`sort -S`、`--buffer-size`、`--parallel`；PowerShell 中非标量的属性、跟在 `Get-Item`、`Get-ChildItem` 之后不带路径的 `Format-Hex`、`Select-String`、以 `~` 开头与带 `::` 的路径、`-constructor` 这类原型键。见实施记录同节“审查后修复”。复核又找到两处，同样改为拒绝（规则版本仍为 v7）：`printf` 格式中的 `%n`；`sort -m`、`--merge`。见实施记录同节“复核后修复”。

**审计规则 v8 的放宽（M9 之后，2026-09-27）。** M9 的首次盲跑（run-01-blind）中，req-0002 与 req-0005 只因作者在自己的 packet 内运行的 5 条只读 Bash 命令判受污染：req-0002 的两条在 `cd <packet> &&` 之后以 `;` 接排序、计数的管道，用了 awk、`sort … > /dev/stdout | wc -l`、`sort -u > /dev/null` 与对两个 `<(…)` 的 `comm`；req-0005 的三条是打印编号行的 awk，其中一条先 `s=$(grep -n … request.txt | cut -d: -f1)`，再以 `echo "start=$s"`、`awk -v s="$s"` 使用它，awk 的正则在单引号内含非 ASCII 字符（μ、≈ 等）。req-0007、req-0010 只因 Claude Code 的交回催促提示计为操作者输入而不干净（第 7 节）。协调者按所有者委托定为审计规则 v8，只放宽这些写法，威胁模型不变（作者不得看到应用没有发送的内容）。v8 的放宽只在 Bash 中，PowerShell 与严格形式不变。
1. **awk、sed 与比较文件的程序**（`bashAwkCommand`、`bashAwkProgramProblem`、`sedSubstitutionEnd`）：
   - awk 只认 `-F`、`-v name=value` 与 `--`，在程序之前；程序是一个不带引号外 glob 的字面词，按 GNU awk（Git Bash 的 awk 是 gawk 5.4）的读法切分：模式与动作，语句只是打印到标准输出（`print`、`printf`）、赋值、运算、比较、`if`/`else`/`while`/`do`/`for`/`break`/`continue`/`next`/`nextfile`/`exit`/`delete`，内置函数只认字符串与算术的：`length`、`substr`、`index`、`split`、`sub`、`gsub`、`gensub`、`match`、`sprintf`、`tolower`、`toupper`、`strtonum`、`int`、`sqrt`、`exp`、`log`、`sin`、`cos`、`atan2`、`rand`、`srand`，`fflush` 只能写作 `fflush()`。不认：`system`、任何形式的 `getline`、`close`、带参数的 `fflush`、程序中的管道（`|`、`|&`）、`>>`、`print`/`printf` 之后括号之外的 `>`（重定向；括号之内是比较），`ENVIRON`、`PROCINFO`、`SYMTAB`、`FUNCTAB`、`ARGV`、`ARGC`、`ARGIND`（awk 读 `ARGV` 所列的文件）、`TEXTDOMAIN` 与 `_"…"`（gawk 读消息目录）、用户函数、gawk 的 `switch` 与逐文件模式、其余内置函数（`strftime`、`systime`、`and` 等；清单按本机 gawk 的 `FUNCTAB` 核对），`@`（`@include`、`@load`、`@namespace`、间接调用）、`::`、字符串与正则之外的反斜杠（续行）与非 ASCII 字符；开关 `-f`、`-i`/`--include`、`-E`、`-e`、`-l`/`--load`、`-o`、`-p`、`-d`、`-D`、`-W` 等（从文件读程序或库、载入扩展、写文件、调试器）；`-v` 给上述名字赋值；程序之后以 `-` 开头或形如 `name=value` 的操作数（awk 把后者当作赋值）。`/` 在可以开始操作数的位置（开头、运算符、`(`、`[`、逗号、`;`、换行、`{`、`}`、`print`、`printf`、`return`、`exit`、`delete`、`in`、`else`、`do` 之后，以及 `if`、`while`、`for` 的右括号之后）开始正则，在操作数之后是除号；本机 gawk 核对了分组之后的除号、`if (…)` 之后的正则、`length` 之后的除号，括号与方括号内、运算符之后的换行在 gawk 中是语法错误，gawk 在运行任何部分之前先解析整个程序，所以它解析不了的程序什么也不运行。awk 与 sed 的正则（含 sed 的地址）中的方括号表达式只认简单的一种：`[`、可选的 `^`、若干项、`]`，项是 `\`、`[`、`]` 与分隔符以外的可打印 ASCII 字符，或 `[:alpha:]` 这类小写名字的字符类，第一项不是 `^`。所以以 `]` 或 `^]` 开头（一种读法当作字符、另一种当作结尾）、含反斜杠（GNU awk 当作转义、POSIX 当作字符）或分隔符（GNU sed、GNU awk 在方括号内不把它当结尾，别的读法当）的都不认，各种读法在同一处结束正则。v7 对 sed 地址中的方括号不作区分，v8 起 sed 地址也按此判定，这一点比 v7 严；
   - sed 不再要求 `-n`（不带它时 sed 另把每行照印一遍，读不到更多内容），另认 `s` 命令：分隔符为空格、`\`、`[`、`]` 以外的可打印 ASCII，正则与替换中不含换行，标志只认 `g`、`p`、数字、`i`、`I`、`m`、`M`；`w`（写文件）、`e`（把模式空间当命令运行）与标志之后的其他文字不认；
   - `comm`、`cmp`、`diff`、`paste`、`join` 的操作数须是登记的文件（给出目录时它们会按名字打开其中的文件）或 `<(…)`；`comm`、`cmp`、`diff`、`join` 恰好两个操作数（`cmp` 的 SKIP 操作数不认）。不认：`diff` 的 `-r`、`-N`、`--new-file`、`--unidirectional-new-file`、`-x`、`-X`、`--exclude(-from)`、`-S`、`--from-file`、`--to-file`（读别的文件或目录）、`-l`/`--paginate`（运行 pr）、`-D` 与格式开关，`join -o`（任务单“no -o forms”；join 的 `-o` 虽只是格式也不认），`sdiff` 不在白名单内。
2. **重定向**：标准输出恰好重定向到 `/dev/null` 或 `/dev/stdout`（`>` 或 `1>`，不带引号，其后是空白、运算符或词尾），`2>&1` 只能与这样的重定向同在一条命令中，`2>/dev/null` 照旧。`>>`、`>|`、`&>`、`>&2`、`1>&2`、`2>/dev/stdout`、`3>`、到别的文件、与词相连的 `x>`、`<`、`<<`、`<<<`、`>(…)` 都不认。写到 `/dev/stdout` 的仍是作者自己的输出。
3. **进程替换 `<(…)`**：须是一个完整的词（前面不连文字，后面是空白、运算符或词尾），只能作读取输入文件的程序的路径操作数（不作 grep 的模式、sed 的脚本、awk 的程序、`sha256sum -c` 的清单，也不给 `uniq`、`xxd` 这类写第二操作数的程序、`cd`、`echo`、`printf`、`tr` 等）。它的命令按同一套规则读成一条组合读取，在所属命令的当前目录中、带着此时已赋值的变量判定；它自己的 `cd` 与赋值不影响外面。`>(…)` 不认。
4. **赋值 `name=$(…)` 与 `"$name"`**：`name` 为以小写字母开头的小写名字（Bash 自己的变量与各程序读的环境变量都是大写的；Windows 读环境变量不分大小写，所以 `path`、`tmp`、`home`、`lc_*`、`bash*` 等小写形式另行不认），`$(…)` 是不带引号、占满等号之后部分的整个值，赋值单独作为一条命令（前后没有别的词、重定向或管道）；它的命令同样须是组合读取。变量只能写在双引号中（`"$name"`、`"${name}"`，没有 `${name:-…}` 这类运算），只能出现在不会被当作路径或开关的位置：`echo` 与 `true` 的参数、`printf` 格式之后的参数、`awk -v` 的值；并且在命令能走到那里的每一种情形下都已由本命令赋值（否则它取的是作者环境中的值）。引号之外的 `$`、`$((…))`、`$1` 等特殊变量、别处的 `$(…)`、双引号中的 `$(…)` 都不认。赋值的内容来自 packet 内的只读命令，交给 `echo` 等显示出来的仍是 packet 的内容。
5. **非 ASCII 字符只在 Bash 单引号之内**：单引号之内 Bash 除 `'` 外一律照字面读，所以另认非 ASCII 字符（控制字符、回车与不成对的代理项除外）。不认：单引号之外（不带引号或双引号中）的非 ASCII 字符、路径中的非 ASCII 字符（登记的名字都是 ASCII）、awk 程序中字符串与正则之外的非 ASCII 字符、sed 的非 ASCII 分隔符，以及紧接在 `\`、`[`、`]` 之前的非 ASCII 字符（GBK、Big5、Shift-JIS 这类双字节区域设置下，程序可能把非 ASCII 字符的末字节与其后 0x40–0x7E 的字节读成一个字，吞掉转义的 `\` 或方括号；本机 Git Bash 的区域设置是 C.UTF-8，不会如此，规则不依赖这一点）。PowerShell 中弯引号本身就是引号，照旧一律不认。
6. **`cd` 视为成功**：在 Bash 中，审计先照旧按“`cd` 可能失败”推算；不成为组合读取时，再按“进 packet 的 `cd` 都成功”推算，这样成为组合读取的命令记下这些 `cd` 的目标（`cdAssumed`）。依据：packet 在 claim 时整体写好、发布与审计时核对完整性，在请求的整个过程中都在；组合形式与严格形式都不能删改它，别的调用本身已判污染；进一个存在的目录的 `cd` 只会因目录不在或没有权限而失败。结果中出现该 `cd` 的 Bash 报错（`cd: <目标>: `）时，说明假设不成立，判污染。〔M9 复核后修复（规则仍为 v8）：这样视为成功的 `cd` 不得带任何重定向（`2>/dev/null`、`>/dev/null`、`>/dev/null 2>&1`、`>/dev/stdout 2>&1`，`<(…)` 之内的也一样），带了就不合组合形式，按污染计：这类重定向会把 `cd` 的报错送进 `/dev/null`，其后在作者自己目录中的读取就看不出来。不依赖 `cd` 成功的命令（如 `cd <packet> 2>/dev/null && …`）照旧可以带。两层要分清：真正的保证是不变式，即 packet 在请求的整个过程中都在，登记的目录名按精确大小写解析（`resolvePacketPath`），packet 中的子目录是真实目录（发布与审计时逐项遍历、不跟随链接，链接记为改动）；输出中的报错只是第二道核对，只在报错能到达所记下的输出时才起作用（第 12 节：输出过大另存时只核对预览）。packet 根目录本身是否被换成链接，装置不另查：它由 packet.mjs 建成，换成链接只能来自装置之外，与“运行中被替换又还原的 packet 文件”同属一类。〕被前一个失败的命令跳过的 `cd`（`grep -q … && cd <packet>; cat request.txt`）照旧不认；PowerShell 的 `Set-Location` 照旧可能失败（M9 没有 PowerShell 的误报，v8 不动它）。
7. **Claude Code 的交回催促提示**（第 7 节）按整段固定文字认作 Claude Code 的提示（`handback_send_enforce`，模型在它之后会再作答），记入通道差异 `claude_code_notices`，不计操作者输入。

威胁模型不变：命令中写出的每个路径（含 `<(…)` 与 `$(…)` 之内的）都是本请求 packet 中登记的文件或目录；命令不写文件（`/dev/null`、`/dev/stdout` 除外；`sort` 的临时文件照旧见第 12 节）、不运行白名单之外的程序、不给大写变量或受保护的小写变量赋值；awk 与 sed 的程序只读输入、只写标准输出。决定与理由见实施记录“M9 之后：盲测审计规则 v8”。测试：`blindHarnessCompoundShellV8.test.ts`（M9 的 5 条命令按命令文字在合成 packet 上重建与按原样对其自身路径的登记内容；Bash 99 例、PowerShell 4 例对抗矩阵，每个被拒的命令都有只差被拒成分的孪生命令，后者干净；`cd` 报错判污染；交回催促提示）。

本机核对：M9 第 0 步的自测运行按新规则只读重算（不写任何文件；`output/lightweight-impl/M9/evidence/d1b-prime-selftest-readonly.json`，只记程序与 packet 名，不记命令原文）：两次调用都记 `packet_shell_read_unverified`，`contaminated` 为空，`offlineSelftest.passed` 为真。用改动之前的装置同样只读重算，仍判受污染（`d1b-prime-selftest-readonly-pre-change.json`）。

本机核对（v8）：run-01-blind 按 v8 只读重算 audit-final（在草稿区的运行目录副本上，证据目录 909 个文件重算前后逐一 sha256 相同；`output/lightweight-impl/M9/evidence/v8-audit-final-readonly.json`，只记程序数、packet 名与判定，不记命令原文与任何 transcript 内容）：10 个请求都干净，受污染为空，操作者输入 2（登记的 create 与 auto_on，作者 transcript 中发现 0），req-0002、req-0005 原判污染的 5 次调用改记 `packet_shell_read_unverified`（其中 3 次 `cdAssumed`），req-0007、req-0010 的提示记 `claude_code_notices`；不通过的只剩中继不可达（服务已停，`relay.idle` 为假）。用改动之前的装置同样重算（`v8-audit-final-readonly-pre-change.json`），与 audit-final v7 相同：req-0002、req-0005 受污染，req-0007、req-0010 各有 `meta_user_messages`，操作者输入 4。

**审计规则 v9（M10a part A，2026-09-28；M9 缺陷 H3、H4、H5，另记 F3 第 4 项）。** 只改以下四项，其余规则与 v8 相同：

1. **思考中的截断（H3）**：作者的消息被输出上限截断、Claude Code 发出续写提示，若每条被截断的消息都只有思考（没有文字、没有工具调用），截断都在答案的任何文字之前，而交付的消息（交回消息或最终消息）本身没有被截断、也不接续被截断的文字（`deliveredPart` 为 `whole_final_message`），则回答是作者从头到尾的完整回答，截断只耗了时间：记信息性通道差异 `author_thinking_cut_before_answer`（写明被截断的消息与续写提示数），不再记 `author_output_truncated`，audit-final 列入 `thinkingCutsBeforeAnswer`，不列入 `truncatedDeliveries`。中继照旧报告 `stop`（规则 `cut_before_answer`），引擎按完整回答交付，这时是如实的。被截断的消息带文字（哪怕在最后一次工具调用之前）或带工具调用的，照旧记 `author_output_truncated`，结论偏严。v8 及更早写进链的抽取记录中符合上述形态的 `author_output_truncated`，审计按 v9 读作 `author_thinking_cut_before_answer`（`recordedAs` 写明原记录），链上记录不改。M9 的 req-0005 即此形态（`cutMessages[0].textBytes` 0、无工具调用、交回正常结束）。
2. **作者上下文压缩（H4）**：Claude Code 压缩作者上下文时，transcript 中先有一条 `type: "system"`、`subtype: "compact_boundary"` 的记录（`compactMetadata` 带 `trigger`、`preTokens`、`postTokens`），随后一条 `isCompactSummary: true` 的 user 记录，其正文是 Claude Code 写的摘要，此后作者只看得到摘要（字段名按 2026-09-28 本机 18 个会话中的压缩记录核对，只读键名，未读正文）。v9 起：摘要记录不是操作者输入（此前会被当作后来的 user 消息计入）；两者记为通道差异 `author_context_compacted`，写明证据行号、触发方式与压缩前后的 token 数，不记摘要正文；阅读覆盖另标 `contextCompacted: true`、`evidenceOfWholeReading: false`：按 Read 结果算出的覆盖不能证明作者整读了请求；摘要照查 canary；audit-final 列入 `contextCompactions`。它不是发现，请求照常可以通过；协调者与盲评对照阅读覆盖时须看这一项（M11b 起请求可能大到触发压缩）。
3. **逐请求计时（H5）**：审计记录与 audit-final 都有 `timing`：`queuedAt`（intake）、`firstClaimAt`、`dispatchingClaimAt`（作者开始之前最后一次认领，补派时即补派那次）、`authorStartedAt`、`authorEndedAt`（作者 transcript 第一条与最后一条记录）、`publishedAt`，以及 `queueToClaimSeconds`、`claimToAuthorStartSeconds`、`authorSeconds`、`authorEndToPublishSeconds`。协调者轮换期间入队请求的等待只在 `queueToClaimSeconds` 中，不算作者耗时（M9 的 req-0006：等待 646.9 s，作者 185.9 s）。
4. **作者峰值上下文（M9 缺陷 F3 第 4 项，随 v9 一并做）**：审计记录 `authorContext`（作者各条消息中供应商计的最大提示：输入、缓存写入与缓存读取之和，及其行号），audit-final 列入 `authorContextPeaks`。只记数字，不设阈值、不记通道差异：盲测记录里没有作者模型的上下文窗口，阈值无从取定；真正会丢失材料的压缩由第 2 项识别（协调者裁定，所有者可推翻）。

本机核对（v9）：run-01-blind 按 v9 只读重算 audit-final（草稿区副本；原运行目录 207 个文件与副本重算前后逐一 sha256 相同；`output/lightweight-impl/M10a/evidence/v9-audit-final-readonly-run-01.json`，只记判定、列表与计时，不记任何 transcript 或请求内容）：`truncatedDeliveries` 为空，`thinkingCutsBeforeAnswer` 为 [req-0005]，`contextCompactions` 为空，10 个请求都没有发现；不通过的只有中继可达性（重算时服务已停，第 4 节第 8 步）。req-0006 的 `queueToClaimSeconds` 646.9、`authorSeconds` 185.9；十个作者的峰值上下文依次为 45,961、103,890、200,360、195,103、225,172、91,434、203,270、357,361、474,739、598,418 token，与 M9 缺陷清单第 1 节的实测一致。测试：`blindHarnessV9.test.ts`（另有 `blindHarnessRecovery.test.ts`、`blindRelayFinishReason.test.ts` 中改为 v9 行为的两例）。

**审计规则 v10（M10b 准备，2026-09-28；带入任务，第 13 节）。** 只改引擎调用对照一项，其余规则与 v9 相同；没有带入调用的运行（`run.json` 没有 `carriedCalls`，如 run-01-blind）按 v9 的结果审计：
1. **带入的调用另列**：`run.json` 的 `carriedCalls` 写明带入清单（`<实例>/.lightweight-instance/carry-manifest.json`）的路径、sha256 与调用数。清单中的调用由早先实例的盲测运行作答，清单写明那次运行及其通过的 audit-final 记录（路径、sha256、规则版本）。audit-final 在 `engineCalls.carried` 中报告它们：`count`、`unchanged`（调用目录与清单逐文件 sha256 相同、没有多出文件）、`changed`（逐调用列出被改、缺失、多出的文件）、`missing`（调用目录已不在）、`boundByRequest`（本运行的请求绑定了它）、`problem`（清单读不出、sha256 不是 `run.json` 写的、调用数不符）。它们不计入 `unmatched`，也不计入别的模型。
2. **不通过**：`changed`、`missing`、`boundByRequest` 任一非空，或 `problem` 非空（此时清单中的调用无从辨认，全部作为未绑定列出），`engineCalls.matched` 为假，audit-final 不通过。不在清单中的调用照旧：没有请求绑定即不通过。
3. **请求永不绑定带入的调用**：`intake` 按 request.md 的字节找引擎调用时不把带入的调用算作候选；只有带入的调用有这些字节时拒绝（`ENGINE_CALL_CARRIED`，什么都不收入）；清单不能用时拒绝一切绑定（`CARRY_MANIFEST_INVALID`）。`claim` 同样拒绝身份指向带入调用的请求（`ENGINE_CALL_CARRIED`，不派发；只有不认清单的旧装置收入的请求才会这样）。单请求审计对这种请求记发现 `engine_call_carried`（清单不能用时记 `carry_manifest_invalid`）。
4. **为什么按调用目录核对**：引擎只在一个调用是任务的 open call 时写它的目录（`calls.ts` 的 `setStatus`、`saveAnswer`、`switchChannel` 与 `toolRounds.ts` 的工具记录都只作用于 `state.openCall`；重启恢复与暂停出口读的是 open call 的 meta）。带入时任务没有 open call（第 13 节的前提），所以带入的调用目录此后逐字节不变；部署后第一次准备请求为此前各段交付记首次校验值（`run/edits.jsonl` 的 `baseline`，M10a part A 遗留第 3 项），写的是任务记录，不是调用目录（跨版本测试 (g) 另有断言）。任务的其余文件（`run/`、`stages/`、`presentations/`、`service/`）随任务继续而改变，只在带入时逐文件核对。

**审计规则 v11（M10b 第 0 步，2026-09-29；Claude Code 2.1.284）。** 只改附件判定一项，其余规则与 v10 相同。起因：重启之后 Claude Code 从 2.1.281 自动升到 2.1.284，M10b 第 0 步的真实作者自测只因一条 `credential_org` 附件判为受污染（第 13 节）。
1. **事实**（只读核对，证据 `output/lightweight-impl/M10b/step0/cc2184/`，只记类型、键名与计数，不记值）：本机 2026-09-29 的 33 个 2.1.284 子 agent transcript 每个恰有一条 `credential_org`，都在第一条 assistant 记录之前（第 9 或第 10 行），对象的键恰为 `type` 与 `organizationUuid`，值是小写 UUID，记录上没有 `rendered` 字段；2026-09-26 至 28 的 1,074 个 2.1.281 transcript 一条也没有。两个版本的程序文本都有它：凭据所属组织已知、且与会话中最近记下的不同时写出 `{type:"credential_org",organizationUuid:<小写的组织 id>}`；渲染函数为 `credential_org:()=>[]`，与 `prompt_snapshot`、`deferred_tools_record` 同类，不会作为消息到达模型。不止如此：两个版本把 transcript 整理成发给模型的消息时，先按类型丢弃它（同一个过滤器还丢弃 `thinking_drop`、`prompt_snapshot`、`prompt_render_point`、`deferred_tools_record`；2.1.284 的 `$_`、2.1.281 的 `TS`，在进入渲染之前），所以它的对象与记录上存的渲染都不会发出（M10b 第 0 步复核修复第 1 批核对，`output/lightweight-impl/M10b/step0/cc2184/review-fix1/`）。别的附件则不同：记录上存有合法的非空 `rendered` 时，Claude Code 重放这份存下的渲染，而不重新渲染附件（2.1.284 的 `Oue`/`pir`，2.1.281 相同；排队的命令在人的回合中用 `renderedInHumanTurn`）；Claude Code 只在渲染结果非空时才写 `rendered`（`bIt`），所以从不给 `credential_org` 写。写出它的条件两个版本逐字相同（改名之后），所以 2.1.281 的 transcript 中没有它，是运行时条件不同（例如当时取不到组织 id），不是代码变化；原因没有进一步查明。
2. **规则**（`transcripts.mjs` 的 `credentialOrgDefects`、`isContextAttachment`）：`credential_org` 只在以下全部成立时算 Claude Code 自己的上下文：对象的键恰为 `type` 与 `organizationUuid`；`organizationUuid` 是规范 UUID 字符串（小写十六进制 8-4-4-4-12）；记录上没有存下的渲染（`rendered` 与 `renderedInHumanTurn` 都没有：Claude Code 把它渲染为空，从不给它存渲染）；与该 transcript 第一条合格的 `credential_org` 同一组织。任何其他形状（多一个键、少一个键、值不是这种字符串、嵌套内容、带渲染内容、组织变了）照旧判污染（规则 `attachment`），条目写明缺陷种类（`keys`、`value_not_string`、`value_not_uuid`、`rendered`、`organization_changed`；不经 `parseTranscript` 构造的记录另有两种：类型不是字符串的 `type_not_string`，附件不是对象（缺失、null、数组、字符串、数字等）的 `not_an_object`，后者出现时是唯一的缺陷。`parseTranscript` 只记对象附件，数组附件没有类型，所以这两种在审计中只出现在这种记录上；M10b 第 0 步复核修复第 3 批补登 `not_an_object`，此前代码有、文档没有），不写值；键只写个数、不写键名（不合格附件的键名本身可能是带进来的文字，例如另一个组织 id、canary 的文件名或一句指令；复核修复第 3 批补测试钉住）。交付的交回之后出现的附件，只有合格的才不算要求作者继续（第 5 节）。“没有存下的渲染”一条是保守的形状规则：观察到的形状没有它，Claude Code 也从不写它；它不是挡住通往模型之路的那一条（`credential_org` 在发往模型之前已按类型丢弃，上一条），只在将来的版本不再按类型丢弃它时才会起作用（M10b 第 0 步复核修复第 1 批更正此前“带 `rendered` 说明它被当作内容渲染过”的说法）。
   类型不是字符串的附件（例如 `{"type":["credential_org"],…}`、`{"type":["date"],…}`）不算任何已知类型（`transcripts.mjs` 的 `attachmentTypeName`：记为“(type not a string: an array)”这类只说明值是什么的名字，不写值），因而判污染（规则 `attachment`）。此前 `String()` 把 `["credential_org"]` 转成 `credential_org`、把 `["date"]` 转成 `date`，使它们被当作上下文；`toString` 不是函数的对象还会使解析抛出异常（M10b 第 0 步复核修复第 1 批）。
3. **canary**：它的字符串与任何附件一样查 canary，合格与否都查。每条附件记录上存下的渲染（`rendered`、`renderedInHumanTurn`）同样查 canary（M10b 第 0 步复核修复第 1 批）：对于发给模型的附件，Claude Code 送去的是这份存下的渲染，正常写出时它由附件派生、内容一致，但续用、分叉或被改过的 transcript 中二者可能不同。渲染只在内存中读，不进任何记录；装置不比较渲染与附件是否一致（第 12 节）。
4. **记录**：作者 transcript 有合格的 `credential_org` 时，逐请求记信息性通道差异 `claude_code_credential_org`（条数与行号；此前的抽取没有这一项时审计补上，已有时不再加第二项：`run.mjs` 的 `withCredentialOrgDifference`。M10b 的自测在 v10 下发布，它的 `claude_code_credential_org` 全靠审计补上；复核修复第 2 批补测试：单元测试两个分支，另有一项离线运行以 v11 之前的规则发布并审计、再按 v11 重算）；组织 id 不进任何记录（本节上文“审计结果还记下作者上下文的事实”）。
5. **组织变了为什么判污染**：值在作者运行中变了，说明凭据中途换了账号或组织，是操作者一侧的动作，模型此前的思考也可能因此被丢弃；从严判污染，由协调者查明。Claude Code 在压缩等使早先记录离开上下文之后会以同一组织再记一条，这种重复是合格的。比较的对象是该 transcript 第一条合格记录的组织，不是前一条：换过之后再记换后的组织，仍判变了（依次为 A、B、B 时后两条都是 `organization_changed`）；再记第一条的组织则合格（A、B、A 的第三条合格，第二条已使请求受污染）（复核修复第 3 批补测试：此前只有两条记录的测试，分不出“第一条”与“前一条”）。

同一次还核对了 2.1.284 的截断处理与交回形式（第 5 节；`transcripts.mjs` 的 `CUT_HANDLING_CHECKED_VERSIONS` 加入 2.1.284，`handbackRefusedBeforeRun` 不变），以及新出现的提示与记录字段（第 12 节）。本机核对（v11）：自测运行按 v11 只读重算 audit-final（`write: false`；自测运行目录与其 packet 根目录 55 个文件重算前后逐一 sha256 相同），`offlineSelftest.passed` 为真，唯一的发现是离线自测允许的 `engine_answer_missing`（`output/lightweight-impl/M10b/step0/cc2184/selftest-audit-final-v11-readonly.json`）。

**审计规则 v12（M11a part B，2026-09-29；所有者决定 H1 (b)，M10b 缺陷 H4、H6、H7）。** 判定上加两项（`passedExceptClosed`、作者的 Claude Code 版本），其余规则与 v11 相同；`passed` 的判据不变。
1. **`passedExceptClosed`（所有者决定 H1 (b)）**：audit-final 另给 `passedExceptClosed`，当且仅当 `passed` 的其余各条件都成立（`conditions` 中除 `noClosed` 之外全部为真），并且每个关闭的请求同时满足以下各条（`run.mjs` 的 `closedRequestConditions`；前三条看引擎一侧，后两条看它的作者，M11a 复核修复第 10 批增）：
   - 它的引擎调用（身份所指）为 `sent_after_stop`，引擎没有保存回答：调用目录没有 `answer.txt`、`partial-answer.txt`，调用记录没有 `receipt`；
   - 调用的 `resolution.exit` 为 `retry_after_check`；
   - 同一任务同一阶段有随后的调用（准备时刻晚于该调用被停止的时刻；没有停止时刻时晚于它的准备时刻），由本次 audit-final 审计干净的请求作答（该请求已 audited、没有发现、未受污染）；
   - `closedAuthorsClean`：它的作者与它放弃的尝试都审计干净（下文第 2 条）；
   - `closureForced`：它的每个作者都迫使了关闭（下文第 2 条）。
   作者没有审计（关闭早于装置复制关闭请求的作者，`closed.json` 没有 `authorCopies`；或带入时所读的记录早于本批，没有作者的审计）时，后两条为 null，该请求不满足，除非所有者按名接受（带入时 `prepare --accept-closed-unaudited`，第 14 节）。
   `closedRequests` 逐个关闭的请求写明证据：理由、关闭时刻、作者副本（第 2 节）、引擎调用（状态、文件名、`resolution`、停止时刻）、各条各自是否成立、作答的重试调用与请求、同一阶段随后的各调用、作者的审计（`authors`，M11a 复核修复第 10 批），以及不成立的原因。没有关闭的请求时 `passedExceptClosed` 等于 `passed`。验收与带入以它为准；`passed` 照旧记下，含义不变。取这三条的理由：关闭本身不导入任何回答（第 2 节），只有同时证明引擎没有收下那次调用的任何回答、运行经出口 `retry_after_check` 退掉它、同一轮由干净的请求重做，才能说关闭没有让运行多得或漏掉什么。任何一条不成立（例如回答在停止之后仍被收下、出口是 `continue_with_limitation_new_call`、重试的请求有发现）即不接受。后两条的理由（M11a 复核修复第 10 批，发现 idx 18、19）：此前 `passed` 一遇关闭就不通过，关闭的作者做过什么、关闭是否出于选择都无关紧要；验收与带入改读 `passedExceptClosed` 之后，“关闭加重试”就成了两条漏洞：一是关闭作者读过 canary、往任务里写过东西、收过操作者输入，都不进入任何判定；二是作者已给出完整回答，协调者不满意就关闭重问，等于重新允许装置一向禁止的“在回答之间挑选”（放弃已作答的尝试以 `ABANDON_REFUSED` 拒绝，第 2 节）。所有者选 H1 (b) 的前提正是 req-0011 的关闭不是协调者或流程造成的（M10b 缺陷 H2），机械判据此前并不检查这一点。
2. **关闭请求的作者 transcript（M10b H4）**：`close` 把该请求当前的每个作者 transcript（放弃的尝试另有副本）到最后一个换行为止的原字节复制为 `state/req-NNNN/closed-author-N.jsonl`（与 meta 的 `closed-author-N.meta.json`），列在 `closed.json` 的 `authorCopies`（原文件、副本、sha256、字节、是否略去了写到一半的末尾记录、所记 Claude Code 版本；M11a 复核修复第 10 批起另记关闭时的判定 `verdictAtClose`、离最后一条记录的时长 `quietMsAtClose` 与父会话已记下的完成（有的话，`parentResult`，同发布时的 `extraction.json`）），作为关闭的链记录的证据。它们与 `author.jsonl` 一样是原字节，含邮箱与组织 id（上文“审计结果还记下作者上下文的事实”末条），不脱敏、不进版本库、分享证据时排除。
   M11a 复核修复第 10 批（发现 idx 18、19）起，audit-final 审计关闭请求的作者（此前“关闭的请求不审计，副本只作证据”），结果在 `closedRequests[].authors`（`run.mjs` 的 `auditClosedRequest`）：
   - 依据：每个作者的进链副本，以及原文件仍以副本开头、之后又写下完整记录时，原文件到最后一个换行为止的全部字节（关闭不会停下作者，它关闭之后做的事同样审计；原文件不以副本开头为改写）；该请求放弃的尝试按放弃尝试的同一段代码审计（`auditAbandonedAttempt`）。
   - 规则同放弃的尝试（第 2 节）：工具调用按作者规则核对 packet（`toolContamination`）；canary；操作者输入（之后的 user 消息、非 Claude Code 的 isMeta 文字、错误结果中的拒绝与 hook 文字、工具结果旁的文字、开头不是派发提示）；每行可读；每条记录是它自己的；Plan 实例、不经运行不允许的 Workflow、不早于首次 claim；已静止（已结束，或原文件在且 10 分钟没有变化、末尾没有写到一半的记录；原文件已不在时须由副本看出已结束，否则 `original_missing`）；要求部署核验的运行中所用的 Claude Code 版本须在通过的作者自测记录之中。唯一的不同是作者自己的 SubagentHandback 调用只列出（`handbacks`：是否交付、结果是否为错误），不论回来的是什么：关闭的请求不导入任何回答，交回的结果到不了运行；req-0011 那样被分类器截断的交回，结果正是一段无法核实形式的错误（M10b 缺陷 H2）。
   - 另查：关闭没有复制、却以 packet 为开头的作者 transcript（关闭之后才启动，或关闭时漏掉）使它不干净；其他 agent 的只列出。
   - 是否迫使关闭（`closureForced`，`run.mjs` 的 `closedAuthorVerdict`）：按关闭时的副本判定（离关闭的时长取关闭的链记录时间减去副本最后一条记录的时间，写到一半时为 0；父会话的完成只取关闭时记下的）。迫使关闭的：记录不全是它自己的（`transcript_mixed`）、后台启动（`background`）、交回读不清（`handback_unclear`）、交回没有交付（`handback_undelivered`）、完整性无从证明（`completeness_unshown`）、最后一条消息由 Claude Code 写（`api_error`）、最终消息出自运行的作者模型以外的模型（`other_model`，发布会以 `AUTHOR_MODEL_MISMATCH` 拒绝）、被中断（`interrupted`）、交回已交付而未结束（`handback_delivered_unfinished`）、未结束且关闭之前已 10 分钟没有写入（`stalled`）；不迫使的：给出了 `publish` 会取的回答（`answered`），或未结束而仍在写（`working`：它可能接着作答）。关闭的作者都迫使关闭（没有作者时亦然）才成立。
   - 运行一级：关闭作者（与该请求放弃的尝试）触及 canary 时计入 `canary.touchedBy`（条件 `canary` 随之不成立），其操作者输入计入 `operatorInputs.detectedInAuthorTranscripts`，其 agent 与 transcript 计入“作者互不相同”（关闭的作者与重试的作者是同一个 agent 即不成立）。
   `closedRequests` 逐个列出这些证据。
3. **经 shell 的阅读（M10b H6）**：阅读覆盖（`audit.mjs` 的 `readCoverage`）另报作者干净的 shell 读取（严格形式与组合形式；放弃的尝试不计）从命令中解析出的行段 `coverage.shellReads`（`note` 为 “shell-read ranges (output not compared)”）。只解析 Bash：每个管道的第一个命令按行读取 request.txt、request.wrapped.txt 或某一片（`cat`、带行数的 `head`/`tail`、只含行号 `p` 命令的 `sed -n`、只按 NR 选行并整行打印的 `awk`；`grep` 只显示匹配行），其后的 `head`、`tail`、`sed -n` 再收窄（`cat -n`、`nl` 不变），单独一条的 `cd` 改变其后相对路径的当前目录。每段记下文件、文件行段、对应的 request.txt 行段，显示形式 `full`（完整显示）、`columns_cut`（其后有 `cut -c`/`-b`）、`filtered`（其后有 grep、带模式的 awk、sort、wc 等）、`preview`（结果保存为文件，只给作者看预览）、`failed`、`no_result`，以及 `check`：严格形式的输出比对过（`compared`），组合形式没有（`not compared`）。PowerShell 命令、多个文件的 `sed`/`awk` 与读不懂的写法列入 `unparsed`，写明原因。这些行段从不计入 Read 的覆盖；Read 没有完整返回的行分为 `readViaShellRanges`（每一段都被某个 `full` 的 shell 读取显示过）与 `notReadRanges`（其余，包括只被过滤、截列或预览的行），`incomplete_reading` 的说明与字段两者都写明，audit-final 的逐请求 `coverage` 同样列出。M10b 中 req-0006、req-0009 的缺口大多只经关键词扫描（缺陷清单 H6），按这一规则会列入 `notReadRanges`，与真正跳过的一样，但各次读取的显示形式写明了区别。M11a 复核修复第 8 批（发现 idx 22；v12 尚未写入任何审计，版本不变）另加两种显示形式：管道中任一命令把标准输出送往 /dev/null（`>/dev/null`、`1>/dev/null`，组合形式自 v8 起允许）的读取什么也没显示，为 `discarded`；按命令应完整显示的读取，只有工具结果按次序含所显示各行的文字（去掉首尾空白，空行不查；`cat -n`、`nl` 加的行号不妨碍）才为 `full`，否则为 `unverified`，并记下结果不含的第一行 `notInOutput`。这两种都归入 `notReadRanges`。此前两者都记为 `full`，作者一行也没看到的行被写成“经 shell 完整显示过”。只读核对：run-02-blind 真实作者的 4 次 `full` 读取（req-0006 一次、req-0009 三次）在这一核对下仍为 `full`，没有一次变为 `unverified`（`output/lightweight-impl/M11a/review-fix8/real-shell-reads.json`；run-02-blind 与 packets 根前后逐项列表相同）。
4. **作者的 Claude Code 版本（M10b H7）**：审计记下作者 transcript 各记录的 `version`（`transcript.claudeCodeVersions`；audit-final 的 `claudeCodeVersions.byRequest`）。要求部署核验的运行中（`deploymentChecksRequired`），作者用过的版本不全在本运行通过的 `verify-author-selftest` 记录所核验的版本之中（每份记录的 `claudeCodeVersion`；v12 之前的记录从它所指自测运行的作者副本读出），或 transcript 没有记任何版本，该请求在 audit-final 中记发现 `claude_code_version_unverified`，不通过；audit-final 另列 `claudeCodeVersions`（是否设闸门、核验过的版本、各请求的版本、未核验的请求）与 `selfTestedClaudeCode`（各记录、来源与最新的一份）。这一项只在 audit-final 中判定，进链的单请求审计不含它（部署记录是运行级的）。`claim` 的闸门见第 8 节。
5. **链式带入不改规则**：带入清单中的调用，无论由早先盲测运行的请求作答（`origin: bound`）、由它从更早一级带入（`carried`）还是关闭请求的调用（`closed`），在新运行中都按审计规则 v10 作为带入的调用核对（第 14 节）。
6. **操作者输入与引擎记录对账（M11a 复核修复第 9 批，发现 idx 21；v12 尚未写入任何审计，版本不变）**：引擎对用户经接口或页面做的每个输入写一条 `class` 为 `user_action` 的事件（`server/src/lightweight/events.ts`：`user_control` 的 stop、pause、resume，`exit`，`redo`，`external_edit`，以及用户操作被拒时的 `rejection`）。其中没有 `origin` 或 `origin` 为 user 的是操作者输入；Auto 与服务自身（`origin` 为 auto、driver）的拒绝不是。audit-final 读取 `tasksRoot` 下每个任务的 `run/events.jsonl`，取运行创建（`run.json` 的 `createdAt`）之后的操作者事件（之前的属于早先实例，随任务带入），与链对账（`operator_input` 记录的 `control.operatorEvents` 与 `operatorEvents`）：`operatorInputs.engineReconciliation` 列出事件数、已登记数、未登记的事件（`unrecorded`，含 `ref` 与种类）、被两条以上记录登记的（`recordedTwice`）、登记所指的行已不在、不是操作者事件、文字已改或早于运行的（`unknownAccounts`）、读不出的行（只列出）。实跑时新增条件 `operatorInputsRecorded`：三者都为空。离线运行（自测的生成器自己停下任务）只列出、不作条件；没有这一字段的记录（本批之前）按成立读（`auditFinalConditions`），run-02-blind 的 v11 记录因此仍由记录推出 `passedExceptClosed`。只读核对（`output/lightweight-impl/M11a/review-fix9/real-run02-check.json`）：run-02 的任务在 run-02-blind 创建之后有 5 条操作者事件（stop、resume、exit、pause、resume），M10b 手工登记的 13 条操作者输入都没有指到它们，按本条会全部列为未登记；这份 v11 记录读作 `operatorInputsRecorded` 成立，未成立的条件仍只有 `noClosed`；run-02-blind 与两个任务的 `run/` 读前读后逐项列表相同。

本机核对（v12）：run-02-blind 最新的 audit-final（v11）按 v12 的规则由记录推出 `passedExceptClosed` 为真：req-0011 三条都成立，重试为 req-0012 的 `call-c96df36b…`（第 14 节的演练；未写入 run-02-blind）。M11a 复核修复第 10 批起：req-0011 在装置复制关闭请求的作者之前关闭，v11 记录没有作者的审计，后两条为 null，由记录推出的 `passedExceptClosed` 只在所有者按名接受 req-0011 时为真（带入时 `--accept-closed-unaudited req-0011`，第 14 节第 2 步）；只读核对 `output/lightweight-impl/M11a/review-fix10/real-run02-carry-check.json`：不接受时带入以 `CARRY_CALLS_UNBOUND` 拒绝、写明作者未审计，接受时 23 个调用照旧（bound 12、carried 10、closed 1），run-02 与 run-02-blind 读前读后逐项列表仍为 `b9cbe2b5…`。

**审计规则 v13（M11b 第 1 次尝试，2026-09-30；第 15 节）。** 只改污染条目的规则与说明，判定不变：
1. **作者运行程序另立规则**：Bash 或 PowerShell 调用不具严格形式、也不具组合形式（这两种照旧先判，不变），并且运行程序时，污染条目另记规则 `author_ran_program`、所运行的程序 `programs` 与命令的第一行 `commandFirstLine`（第一个非空行，超过 200 个字符截断并加 “…”），理由写作 “… is not a packet reading tool: it ran a program of its own (<程序>; the command's first line: "<第一行>") …”，其后照旧写明不具两种形式的原因与所命名的 packet 之外的路径。运行程序指（`audit.mjs` 的 `shellProgramRun`；命令按宽松的切词找出每个简单命令的命令名：分隔符 `;` `&` `|` `&&` `||`、换行与括号，`$(…)`、`<(…)`、反引号与 PowerShell 的 `$(…)`、`@(…)` 中的命令，双引号中的命令替换，跳过注释、Bash here-document 与 PowerShell here-string 的正文、赋值、重定向与 `if`/`then`/`do` 等关键字）：
   - 解释器与运行器按名：`python`、`python3`、`python3.14`、`pythonw`、`pypy`、`ipython`、`py`、`pip`、`uv`、`conda`、`jupyter`，`node`、`deno`、`bun`、`npx`、`npm`、`tsx`，`perl`、`ruby`、`php`、`Rscript`、`julia`、`java`、`dotnet`、`go`、编译器与构建工具，`sage`、`octave`、`maxima`、`wolframscript` 等（带路径、带 `.exe` 的同样认出）；
   - 作为解释器运行的 shell：`bash`、`sh`、`pwsh`、`powershell`、`cmd`、`wsl`、`cscript` 等（`pwsh -c`、`powershell -Command`、`cmd /c`、`bash script.sh`）；
   - 运行给它的代码的命令：`eval`、`source` 与 `.`（写作 “source <文件名>”）、`Invoke-Expression`/`iex`、`Invoke-Command`、`Start-Job`、`Invoke-Item`；`Start-Process`/`start` 运行其后的程序（认不出时记它自己）；`env`、`nohup`、`time`、`timeout`、`xargs`、`exec` 等包装命令看穿到它运行的程序；
   - PowerShell 的调用运算符 `&`：运行其后的任何命令（认不出的写作 “& <名字>”）；
   - 直接运行的脚本（`.py`、`.ps1`、`.sh`、`.bat`、`.cmd`、`.js`、`.mjs`、`.ts`、`.pl`、`.rb` 等）与以 `./`、`.\` 开头运行的程序。
   只是提到名字（`echo python`、`grep python …`、`which python`、`Get-Command python`、here-document 的正文）不算。
2. **判定不变**：这些调用在 v12 下同样是污染（它们的程序都不在两种 packet 读取形式的白名单中），`passed`、`passedExceptClosed`、`offlineSelftest` 的判据都不变；认不出的写法仍是一般的污染，只是没有这条规则名（第 12 节）。
3. **audit-final 另列 `authorRanPrograms`**：逐请求列出作者、放弃的尝试与关闭请求的作者（`closedRequests[].authors` 的副本与放弃的尝试）中规则为 `author_ran_program` 的调用（工具、调用 id、程序、第一行；放弃的尝试与关闭作者另注明）。它只是列表，不是条件；`verify-author-selftest` 读它（第 8 节 `noAuthorRanProgram`）。
4. **为什么升版**：v12 已写入 run-03-blind 的进链审计与 audit-final（`output/lightweight-impl/M11b/logs/audit-final-attempt1.json`），其中这 30 个调用只有一般理由、没有规则名；若不升版，同一个 “v12” 就有两种写法。按“规则改变判定时升版”判定并未改变，但污染的分类改变了，且 v12 已有记录，所以升为 v13，使 v12 的记录按其原意读取（协调者按委托决定，第 15 节决定 D2；所有者可推翻）。进链审计照旧不按新规则重写；run-03-blind 按 v13 只读重算的结果见第 15 节。
5. **v13 版本内更正（M11b 修复复核第 1 批，2026-09-30；v13 尚未写入任何审计，版本不变；第 15 节决定 D8）**：判定不变，只更正规则名与所列程序。
   - 误报：`command -v`、`command -V`（含 `builtin command -v` 与 `-pv` 之类合写）只查找名字，不运行，不再记为运行了 python；PowerShell 中以引号字符串、变量、数字、类型字面量或子表达式开头的语句是表达式，不是命令，所以 `Select-String -Pattern ('python')`、`Get-Command ('python')`、`Write-Output ('python')` 不再记为运行程序，`"C:\…\python.exe" -V`（没有 `&`，PowerShell 不运行它）同样不记。没有照发现所提议的“括号只在命令开头才开新命令”去改：PowerShell 中作为参数的 `(python -V)` 确实运行 python，照那样改会变成漏报。
   - 漏报：包装命令按各自的带值选项表跳过选项的值（`xargs -a list`、`timeout -s KILL`、`env -u FOO`、`sudo -u bob`、`nice -n`、`strace -o` 等；`Start-Process` 的参数不分大小写，`-FilePath` 就是它启动的程序）；`env -S '<命令>'` 拆开读；Bash 的 `find … -exec`/`-execdir`/`-ok`/`-okdir` 读其后到 `;` 或 `+` 的命令；`awk`（含 gawk、mawk、nawk）的 `system(…)`、`"cmd" | getline`、`print | "cmd"` 与 `|&` 读出字符串中的命令，读不出时记 “awk system()” 或 “awk pipe”；命令位置上只含一个查找的命令替换（`$(which python)`、`` `which python3` ``、`"$(command -v python)"`，以及 `where`、`type -p`、`Get-Command`）记为所查找的程序；同一命令文字中先前赋的变量（Bash 的 `p=python`、`export PY=…`，PowerShell 的 `$p = 'python'` 之后的 `& $p`）按所赋的值识别；PowerShell 的赋值右侧是管道（`$v = node -v` 运行 node）；PowerShell 的 `[Diagnostics.Process]::Start("python", …)` 记所启动的程序（此前在括号处切开，记成 “python,x.py”），`[scriptblock]::Create(…)` 与 `$ExecutionContext.InvokeCommand.InvokeScript(…)` 像 `Invoke-Expression` 一样记它们自己；Bash、PowerShell 之外、输入带 `command` 字段的工具（Claude Code 的 Monitor 运行这条命令）按 Bash 的写法同样识别。
   - 仍识别不了的写法见第 12 节；它们照旧是一般的污染。
   - 只读核对：第 1 次尝试的 req-0001 按更正后的 v13 在内存中重算，30 个条目仍全部为 `author_ran_program`（python），run-03-blind 与 `E:\qa\7bcb9346` 前后逐项列表仍为 `5bbbbee0…`（`output/lightweight-impl/M11b/fix-selftest-comparable/evidence/selftest-vs-attempt1.json`）。
测试：`blindAuthorExecution.test.ts`（Bash 与 PowerShell 的命令形式矩阵，含 M11b 第 1 次尝试作者的三种形状（以合成文字重建）与只提到名字的反例；`classifyToolUse` 的规则与理由；离线运行中的 `audit.json` 与 audit-final `authorRanPrograms`，同一作者去掉运行程序的调用后干净，严格与组合读取不被误认；去掉规则、把它判为干净两个变异各被测出；第 5 条的误报与漏报各入矩阵，Monitor 与没有 `command` 的工具各一例，去掉查找规则、表达式规则与带值选项表三个变异各被矩阵测出；M11b 修复复核第 2 批另加一项：一个运行中，审计过的请求有一次运行 python 的放弃尝试，关闭的请求有运行 python 的被复制作者与放弃尝试，`authorRanPrograms` 三者都列出（`abandonedAttempt`、`closed` 与 `closedAuthor`），跳过关闭请求、关闭请求的放弃尝试记为空、丢掉审计过请求的放弃尝试三个装置副本各被测出，此前这三个变异在盲测层全部测试下存活；M11b 修复复核第 3 批另加：矩阵补入 `command -v python3 && echo ok`、`command -pv python`、`command -p -V python3`、PowerShell 的 `command -v python` 四个只查找的写法与 `command -p python a.py`、`command -- python a.py` 两个照旧运行的写法，`classifyToolUse` 对只查找的调用（`command -v`、`which`）断言它是一般的污染、没有规则名与程序，离线运行中只查找 python（`command -v`、`Get-Command`）的作者受污染而 audit-final 的 `authorRanPrograms` 为空；查找规则收窄到单独的 `-v`/`-V`、放宽到 `command` 的任何选项两个变异各被矩阵测出），并改钉住规则版本的各测试。

**第 3 次尝试的装置改动不改审计规则（M11b 第 3 次尝试准备，所有者决定 Q3，2026-09-30；审计规则仍为 v13）。** 所有者要求开跑前的加固只收紧、不改任何审计判定：不升规则版本，任何已有的进链审计与 audit-final 的判定都不变。所以：
- 停止闸门 D7、D8（第 4 节）只在 `claim`、`redispatch` 处拦下运行，`next`、`status` 报告；它读的是逐请求审计已写下的 `verdict.contaminated` 与 `close` 写下的 `acceptanceLost`，不重算、不改写任何审计，`passed` 与 `passedExceptClosed` 的判据照旧。复核修复第 1 批起它另以 audit-final 的同一组函数只读地判定关闭作者与放弃尝试记录已定下的不干净（`fixedUnclean`，只取以后的记录改不掉的码），并读排队与已派发请求的调用状态；每一次停止都是 audit-final 同样判为不通过的情形，任何审计都不写、不改。`AUDIT_PENDING` 只改次序（先审计、再认领），不改判定。`close` 在 `closed.json` 中另记的 `acceptanceLost` 只供闸门读，audit-final 不读它，对关闭请求照旧按五条判定。复核修复第 2 批起它另读已发布请求的审计的 `findingCodes`，只取 audit-final 必定再判出的码（`permanentAuditFindings`，第 4 节），同样只停不判。复核修复第 5 批起这些码另含 `engine_answer_differs`、`engine_finish_reason_differs`，闸门并读已发布与已审计请求的调用状态（`publishedCallLoss`，第 4 节），同样只停不判。
- 盲性核验 `noInstructionFiles` 只在 `verify-probes` 与 `verify-author-selftest` 两个部署核验中（第 8、9 节）。逐请求审计不变：`instructions` 附件照旧是允许的 Claude Code 上下文（上表“污染”一行），它所列的文件照旧只作为事实记下（下文“审计结果还记下作者上下文的事实”）。复核修复第 2 批起，带 `stopGates` 的运行中派发闸门与 audit-final 的 `deploymentChecks` 条件另要求最新记录写着 `noInstructionFiles`、`runStopGates` 为真（第 8 节）：已有的运行都没有 `stopGates`，它们的判定不变；新运行的记录都由本装置写，都有这些检查。复核修复第 3 批的改动同样只在这两个部署核验与 `deploymentChecks` 中（第 8 节）：`nested_memory`、`relevant_memories` 在逐请求审计中照旧判污染，文件清单为空而记录存有渲染的 `instructions` 附件照旧是上下文，审计记下的 `instructionFiles` 照旧只来自 `instructions` 附件；`contextRecorded`、探针的构建与显示注入的记录保持闸门关闭，都不进逐请求审计，已有运行的 audit-final 判定不变。复核修复第 4 批的 `executionInterpreterInInstance` 同样只是部署核验（`verify-first-call`，第 8 节），只对准备记录带 `stopGates` 的运行，派发闸门与 audit-final 的 `deploymentChecks` 读同一记录；逐请求审计与已有运行的判定不变。
- 作答说明 v3（第 3 节）不改审计：shell 读取照旧按严格形式与组合形式判定。
- 回归核验（part A，只读；`output/lightweight-impl/M11b/attempt3-prep/regression-verdicts.json`）：run-01-blind（v8）、run-02-blind（v11）、run-03-blind（v12）、run-04-blind（v13）最新的 audit-final 记录经纯函数、以及在草稿区副本上分别以新旧代码做的 `auditFinal(write:false)`，结果逐项相同；重算与记录的差别只有中继不在线造成的 `relayIdle`，以及 run-02-blind 的 v11 记录早于引擎对账的 `operatorInputsRecorded`。所读的 12 棵树前后列表相同。

**审计规则 v14（M12b 准备 part A，2026-10-03；Claude Code 2.1.286；设计 `output/lightweight-impl/M12b/design.md` 第 7 节的协调者裁定 E18；第 20 节）。** 只做三处，其余判定与 v13 相同。起因：P0 只读对照了 2.1.286 与 2.1.284 的程序文本（`output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md`），2.1.286 改写了两条固定提示；只认旧文的装置会把它们计为操作者输入，用交回工具的 2.1.286 作者就没有一个能通过。
1. **两条新提示按全文识别**（`transcripts.mjs` 的 `SUBAGENT_HANDBACK_NOTICES`、`HANDBACK_SEND_ENFORCE_NOTICES`）：2.1.286 的 SubagentHandback 提示（341 个字符，sha256 `e45814f1c2c1…`）与催促提示 `[handback-send-enforce]`（141 个字符，sha256 `00a1b47bcf12…`）是 Claude Code 的提示，各只认整段全文；2.1.284 的旧文照认。与它们都不同的文字（差一个字符、只有开头、新旧拼接也算）照旧无法识别，计操作者输入（第 5 节）。
2. **2.1.286 加入截断处理已核对的版本**（`CUT_HANDLING_CHECKED_VERSIONS` 为 2.1.280、2.1.281、2.1.284、2.1.286；第 5 节）：只对照了程序文本，本机没有 2.1.286 被 max_tokens 截断的消息；没有列出的版本（含 2.1.285）照旧不认。
3. **`account_memory_recall` 计入记忆附件**（`MEMORY_ATTACHMENT_TYPES`）：它不带文件清单与路径，两个部署核验（`verify-probes`、`verify-author-selftest`）把每一条计为内容不可见的注入，`noInstructionFiles` 不通过；只让这两项核验更严。逐请求审计不读这份清单：它不是上下文附件，照旧判污染（上表“污染”一行）。

为什么升版：同 v8 认催促提示、v11 加 2.1.284 时一样，判定改变即升版；v13 已有记录（如 run-09-blind 的 audit-final），不升版同一个版本名就有两种判定。进链审计照旧不按新规则重写，audit-final 对出自别的版本的进链审计按当前规则重算（上表“审计规则版本”一行）；带入只记下早先 audit-final 的规则版本，不要求与当前相同（run-09-blind 的 v13 audit-final 照旧可带入，第 20 节第 2 步）。没有采用的放宽：改用父会话的记录确认关闭作者已结束（`run.mjs` 的判定不改；设计第 7 节按所有者决定 Q4 不采用）。2.1.286 中成功的交回即结束作者的运行（交回结果的记录带 `toolEndsTurn`，其后没有 assistant 消息），答案经已有的路径只在父会话记下 Agent 调用 completed 之后发布（`finishedBy` 为 `parent_tool_result`），这不是规则的改动。第 12 节“作答说明 v3 与 shell 读取”“作答说明 v4 与只读自测”两条中的“审计规则 v14”（以它认 `for` 循环；以它把 pattern 为 packet 内绝对路径、不带 `path` 的 Glob 判为干净；以它按运行钉住版本、逐字核验 ripgrep 的错误文字）是当时设想而没有采用的放宽，与本版无关：本版没有放宽任何判定。
测试：`blindClaudeCode2286.test.ts`（两条全文为 Claude Code 的提示、旧文照认，差一个字符、半截、新旧拼接都判无法识别；截断处理已核对的四个版本；2.1.286 的交回只凭父会话的 completed 记录收尾；`account_memory_recall` 使 `noInstructionFiles` 不通过）；`blindHarnessV9.test.ts`、`blindHarnessReview.test.ts` 钉住版本名；`blindProcedureM12b.test.ts` 钉住本段与上表一行和装置的常量相符。

**审计规则 v15（M286，2026-10-29；Claude Code 2.1.309；探针 2026-10-29 04:42Z 与 2.1.309 的程序文本）。** 只做三处，其余判定与 v14 相同。起因：2.1.309 的桌面版对每个 Agent 工具子 agent 都在后台启动（嵌入方装了后台启动规则，Agent 工具的参数里已经没有 `run_in_background`，传入的 `false` 被丢弃；三个探针都以 `run_in_background: false` 派出，父会话记下的结果都是 `async_launched`，meta 都是 `requestShape: background`），交回提示又多了一句；按 v14，2.1.309 的作者没有一个能发布或审计干净。
1. **2.1.309 的交回提示按全文识别**（`transcripts.mjs` 的 `SUBAGENT_HANDBACK_NOTICE_2_1_309`，419 个字符，sha256 `924634f52ab1…`）：即 2.1.286 的全文再加一句 “Do not also send the report with SendMessage: your caller would get it twice.”（程序文本的模板 N2s 在参数为真时追加；不追加时就是 2.1.286 的全文，照认）。三个探针收到的都恰好是这段文字。旧文照认；与它们都不同的文字照旧计操作者输入。2.1.309 的催促提示与 2.1.286 相同。
2. **强制后台的版本不因后台启动而拒绝**（`BACKGROUND_LAUNCH_FORCED_VERSIONS` 为 2.1.309；`backgroundSigns` 的 `forcedByBuild` 与 `refused`）：meta 为 `requestShape: background`、且作者 transcript 每条记录写明的版本都在这个清单中时，不再以 `AUTHOR_BACKGROUND` 拒绝发布、不记 `author_background`、不因此迫使关闭，`verify-probes` 的 `agentToolDispatch` 也不因此不通过；transcript 没有写明版本、或含别的版本的后台作者照旧拒绝。放弃仍按一般作者判定（有回答的从不放弃）。
3. **后台作者的结束凭父会话的 task-notification**（`parentAgentResult`；提取记录 `parentToolResult.via` 为 `task_notification`）：后台启动的 Agent 调用在父会话中先记 `async_launched`（不算完成），作者停下时 Claude Code 写一条通知（`<task-id>` 为作者的 agentId、`<tool-use-id>` 为该调用、`<status>`）：入队记录 `queue-operation`，会话空闲时作为 `origin.kind` 为 `task-notification` 的 user 记录送达，一轮进行中时作为同一来源的 `queued_command` 附件送达。取启动之后最后一条，`<status>completed</status>` 才算父会话记下完成，与前台调用的 completed 结果同样只在 transcript 读后未变时收尾。
4. **复核修复（2026-10-29，对抗评审确认）：仍在运行的后台作者不按静止判停滞**（`transcripts.mjs` 的 `backgroundStillRunning`）：2.1.309 只在一个内容块写完时才写出它的记录，而后台派发后协调者不再被 Agent 调用挡住，可以在作者工作时运行 `next`；以往真实作者有 9/23 出现过超过 10 分钟的静默块。所以对强制后台的作者，父会话是当前协调者会话（`CLAUDE_CODE_SESSION_ID` 所指）、记有它的 `async_launched` 且还没有它的任何 task-notification 时，不论静止多久都判为仍在工作：`next` 给 `wait`，`abandon-author` 拒绝；关闭时把这一事实记为 `backgroundRunningAtClose`，该作者判为 working（不迫使关闭），audit-final 按记下的事实重判。父会话是别的会话（较早的协调者、已失去的会话）、读不出，或已有停止通知（任何状态）时，照旧按 10 分钟静止判定，不会死等。第二轮复核（fix 核验）另加两条界：一是父会话中只要有该 agent 的任何通知（含不点名该调用、没有 `<tool-use-id>` 的通知，例如进程退出、同一会话恢复后 2.1.309 对孤儿 agent 的报告），就算它已停下，但只有点名该调用的 `completed` 才算完成；二是这一豁免最多维持 45 分钟静止（`FORCED_BACKGROUND_QUIET_CAP_MS`；以往真实作者最长静默块 33.5 分钟，中继窗口 95/100 分钟），之后照旧按静止规则判定，没有任何通知就被杀掉的作者不会被无限等待。预写的停止步骤（`STOP_STEPS` 第 1 步）相应写明：这种作者在 `next` 不再为它说 wait 之后才关闭。
5. **复核补充：`elapsed_time_reminder` 计入 Claude Code 自己的上下文附件**（`CONTEXT_ATTACHMENT_TYPES`）：2.1.309 在一个能力开关打开时写它，文字只有模板生成的 “Elapsed time so far: <m>m <ss>s”；本机还没有出现过。同类的 `secondary_reminder_sent` 不计入：它的文字可以来自环境变量 `CLAUDE_CODE_GENTLE_PARASOL`，操作者能往里写字，照旧判污染。

没有采用的：2.1.309 不加入截断处理已核对的版本（没有读它的截断处理；它没有 stop_reason 的最终消息照旧 `completenessUnshown`，作者用交回作答时不涉及）。也没有认 2.1.309 的撤销提示（“SubagentHandback is not available in this run…”），它照旧计操作者输入。为什么升版：判定改变即升版；v14 已写入 run-10-blind 至 run-13-blind 的审计。测试：`blindClaudeCode2309.test.ts`；`blindProcedureM12b.test.ts` 钉住本段与上表一行和装置的常量相符。

**审计规则 v16（M287，2026-10-29；所有者决定 H1、H3（2026-10-29）；错误形式普查与 Claude Code 2.1.309 内置 ripgrep 14.1.1 的实测）。** 逐请求审计的判定只改两处（H1、H3），外加 M287 part A 审查在提交之前补的两条同类修正（第 3、4 条，仍属 v16），其余与 v15 相同。起因：run-15-blind 被 D7 误判停下：req-0015 的作者读 request.txt（312,798 字节）时，2.1.309 的“尺寸超限”错误末尾多了一句 allow_large 的说明，v15 不认，判 `unverifiable_tool_error`；普查（本机全部 transcript 与各盲测运行的进链副本）还找到 2.1.299 至 2.1.309 的同一句（token 形式 16 次、尺寸形式 2 次），以及 Grep 的“ripgrep 拒绝了 pattern”文字（2.1.284 至 2.1.309；run-05-blind 的 req-0002 当时就因它按 v13 判污染）。另一方面，`readDifferences` 有一个漏检的口子：Read 结果中没有行号的行、重复的行号、行内带单独 CR 或 U+2028 的行、以 CR 结尾的行，都不比对，注入的文字可以原样通过。
1. **H1：登记三种错误形式**（`audit.mjs` 的 `toolErrorForm`）。Read 的两种“超限”形式末尾可以多一整句 `READ_ALLOW_LARGE_SENTENCE`（“ To read it anyway, … allow_large: true — only if …whole file.”，破折号为 U+2014；只认整句、一次、在原尾句之后）；不比对显示的尺寸与登记字节数（所有者决定：格式稍有出入就会判成不可暂停的 `registered_packet`）。Grep 的 “Search failed — ripgrep rejected the pattern, glob, or file type without searching:” 加 ripgrep 的 regex parse error（`GREP_PATTERN_REJECTED`，形式 `pattern_rejected`）与参数错误一样判干净（ripgrep 在搜索之前就拒绝了调用自己的 pattern，文字不含任何文件内容），条件全部满足才认：pattern 行（四个空格、`(?:…)` 包裹、只一行）恰为调用的 `pattern`，且 `pattern` 不含换行（含换行时 ripgrep 改为带行号的版式）；每个插入符都落在包裹后的 pattern 内，最多到末尾之后一位（转义或字符类在末尾未闭合时 ripgrep 指向这里），按码点计列；error 行只认 `RG_REGEX_PARSE_ERRORS` 的 31 条固定文案，每条都由本机 Claude Code 2.1.309 内置的 ripgrep 14.1.1 按 Claude Code 的调用方式（argv0 为 rg、`--no-config`）实测触发过（证据 `output/lightweight-impl/M287/harness/h1-rg-errors.json`：每条的 pattern、完整 stderr 与退出码 2；探针无法经 Claude Code 的调用触发的种类，例如 flag 组或组名在 pattern 末尾未闭合、捕获组上限、无效 UTF-8，一律不认）；PCRE2 提示只能跟在 look-around 与 backreferences 两条之后。EISDIR 形式比较路径前先去掉显示路径末尾的分隔符（2.1.308 对调用的 `a04\` 显示为 `a04\\\`）。
2. **H3：Read 结果只认带行号的行与三种整段提示**（`readResultShape`）。带行号的行，其文字可以是除换行以外的任何字符，所以单独的 CR、U+2028 与行尾的 CR 不再使该行逃过比对；同一行号出现两次的，每次都比对。整段结果也可以是 Claude Code 的三种提示之一（文字取自 2.1.309 的程序文本，本机出现过的每一条都与之逐字相同）：“Wasted call — file unchanged since your last Read. …”（文件自上次 Read 以来未变；干净）；“文件存在但内容为空”（只有登记内容为空、或只有一个空行时干净，否则判 `registered_packet`）；“文件比给出的 offset 短”（只有提示中的 offset 等于调用的 offset、没有给 offset 时为 1，行数等于登记内容按两种算法之一数出的行数，且 offset 在其之后时干净；否则判 `unverifiable_tool_result`：Claude Code 的行数算法读自程序文本、未实测，数不对不当作 packet 被改的证据）。其余没有行号的行，以及文字与登记内容相同的重复行号，判 `unverifiable_tool_result`；与登记内容不同的照旧判 `registered_packet`（同时出现时以后者为准）。理由只写行数、结果中的行号与 sha256，不写原文。阅读覆盖用同一套解析，所以带单独 CR 的行现在也计入。
3. **Read 行号后的冒号（审查补正）**。2.1.309 的 `got()` 在服务器端开关 `tengu_tab_read_sep` 打开、且所显示内容有一行以制表符开头时，每一行的行号后都用 `:` 代替制表符（Claude Code 自己的解析正则是 `\d+[→\t:]`，Read 提示也写“a single separator (a tab or `:`)”）。`READ_RESULT_LINE` 现在也认 `:`；这样的行照样与登记内容逐行比对，所以不放宽任何判定。不认的话，开关一开，读到含制表符开头行的 packet 文件（例如用制表符缩进的 LaTeX；run-01-blind 的 packet 里就有 23 个）的每次 Read 都没有带行号的行、判 `unverifiable_tool_result`，几个请求同时如此就超出暂停次数而停止。本机记录中该开关一直是关的（43,837 次 Read 结果没有一次是冒号形式），属于潜在风险。
4. **Grep 分页说明与“没有结果”的整段文字（审查补正）**。content 结果的分页说明行（`GREP_PAGINATION`）只认 Claude Code 自己的写法“`[Showing results with pagination = limit: N]`”“`offset: N`”或两者以“, ”相连（2.1.308、2.1.309 的程序文本），数字之外不容任何文字；此前方括号内可以是任意不含“]”的文字，且不比对（packet 文件中有这样一行、作者以 `-n` 为 false 搜索时，这一行原样跳过）。搜索没有显示任何行时，整段为“No matches found”或“No entries at this offset”（offset 跳过了找到的全部行），给了 offset 时后接空行与该 offset 的分页说明（`GREP_EMPTY_RESULT`）：数字须等于调用的 `offset`，“No entries at this offset”只与之同现，满足时判干净；此前只认单独的“No matches found”，Claude Code 对 offset 越过末尾给出的文字被判 `registered_packet`，直接按 D7 停止且不能暂停。

没有采用的：显示尺寸与登记字节数的比对（见第 1 条）；Grep 的 glob、文件类型错误与 Read 的“PDF is password-protected”等其他文字照旧不认。普查与实测：`output/lightweight-impl/M287/harness/step1/`（误判回归：run-15 req-0015 那次调用按 v16 判干净）与 `h1-rg-errors.json`。为什么升版：判定改变即升版；v15 已写入 run-14-blind、run-15-blind 的审计，它们的进链审计照旧不改写。测试：`blindAuditRulesV16.test.ts`（真实文字正例；普查测试床 285 个篡改变体与插入符越界、PCRE2 提示跟在别的错误后、pattern 含换行、多一行 error 等反例全部不认；H3 的单独 CR、U+2028、行尾 CR、无行号行、重复行号、三种整段提示；run-15 req-0015 的离线审计判干净；在 eb3134d 的装置上 17 项中 16 项失败；审查补正的第 3、4 条：按 `got()` 的确切输出构造的冒号形式、分页说明里的自由文字与两种“没有结果”文字及其条件，含一次离线审计）；`blindProcedureM12b.test.ts` 钉住本段与上表一行和装置的常量相符。同属 M287 part A、不改逐请求审计判定的两项见第 4 节：“截止前的余量”（所有者决定 H2）与“停止闸门 D7、D8”中的“误判暂停”（所有者决定 H4：暂停、进链 reaudit、装置钉住与规则谱系）。

**audit-final** 另核对：整条 hash 链及其链尾锚点（`chainHeads`；链比锚点短为 `CHAIN_TRUNCATED`，第 2 节）；链外的记录文件（`unchainedRecords`：链中没有的请求的状态目录与 packet、比链中最新纪元更新的纪元文件、没有链记录的控制意图 `controlIntents`（M11a 复核修复第 9 批）；它们是中断后没有重跑的命令留下的，或是连同锚点一起被删掉的链记录留下的）；每个请求都已 audited（未完成、已 closed 的分别列出，都使结论不通过）；各请求的作者互不相同（M11a 复核修复第 10 批起含关闭请求的作者）；canary 文件的字节、大小与修改时间未变且没有被任何作者触及（含关闭请求的作者与放弃的尝试）；实跑时中继可达且无 pending、无 orphaned（`relay.idle`）；intake 时已离开的请求（`intakeSkipped`）；中继记录对账（`relayRecords`）：中继 runtime 的 inbox、done、outbox 中，实跑取运行创建之后收到的请求、离线取全部请求，没有被任何请求收入、也未记为 intake_skipped 的列为 `untaken`（没有作者见过它，例如一直没人 intake，或等待在 intake 之前结束），运行没有发布、却有回答文件的列为 `answeredOutsideHarness`，不是运行中某个请求在其进链 `extraction.json` 中记下的旁路标记（同一 sha256）列为 `finishSidecarsOutsideHarness`（它可能使中继返回 length）；各请求放弃的尝试（`abandonedAttempts`，每个尝试是否干净及原因）；引擎任务目录中模型为中继标识的每个调用都恰好对应一个请求（`engineCalls`：对不上的调用，例如等待在任何 intake 之前结束、或在装置之外被回答的调用，两个请求对应同一调用，以及别的模型或没有 meta 的调用，都列出；审计规则 v10 起，带入清单中的调用另列 `carried`，不计入这些列表，见上文“审计规则 v10”）；各请求作者的实际模型（`authorModel`）与 Workflow 派发（`workflowDispatch`）；操作者输入总数 = 登记数 + 从作者 transcript 中发现的数；所用说明版本。`passed` 为真须：链有效（含锚点）、没有链外的记录文件、全部 audited、无 closed、无受污染请求、每个请求恰好一个作者、作者互不相同、提示 sha 一致、如实标识（含作者模型）、canary 未触及、要求部署核验的运行其最新四项核验（第 8 节）都已通过、实跑时中继 idle、没有 intake 时已离开的请求、中继记录对账一致、引擎调用与请求一一对应（带入的调用除外：它们须未变、未被绑定）、各请求无其他发现（含不干净的放弃尝试的 `abandoned_attempt_*`）。audit-final 不会比进链的审计宽松（所有者决定复核）：同一审计规则版本下，进链的 `audit.json` 判该请求受污染、或判某个放弃的尝试不干净，而按当前磁盘重算不再这样判时（例如证据所在的原文件已被清理、临时放入 packet 的文件已被删掉），记发现 `chained_audit_contaminated`、`chained_audit_attempt_unclean`，不通过；进链审计在发布作者的原文件中发现的 `author_transcript_rewritten`、`author_transcript_unsettled`、`author_answer_changed_after_publication`，按当前磁盘重算不再出现时（原文件已清理，或写到一半的记录已写完），同样不通过（`chained_audit_original_changed`，复核修订第 2 块）；进链审计出自别的规则版本时照旧按当前规则重算（规则版本见上表），报告写明两者的版本。M287 part A（所有者决定 H4）起，带 `harnessPin` 的运行里“同一审计规则版本”按规则谱系判：钉值的版本、本运行 reaudit 迁出与迁入的版本与现行版本都算同一规则，所以运行中途升版（误判暂停的修复）之后这三道防线照样成立；已 reaudit 的请求以进链的 `reaudit-1.json` 中的审计为它的进链审计（条目另有 `originalAudit` 与 `reaudits`），报告另列 `reaudits`（不算不通过）、`reauditsRefused`、`historicalContamination` 与 `harness`（第 4 节“误判暂停”）。通道差异（含以 length 交给引擎、引擎也记下 length 的 `head` `lengthDeliveries`（离线运行没有引擎记录，按装置发布时定下的结束原因列出）、装置定为 length 而引擎记下别的结束原因的 `lengthNotRecordedByEngine`（同时列入 `truncatedDeliveries`，（2026-09-27 审查后第 3 块））、以 stop 交出的截断交付 `truncatedDeliveries`、没有 stop_reason 而凭父会话记录发布的最终消息 `finalMessagesWithoutStopReason`、packet 内的 shell 读取 `packetShellReads`、packet 内的组合 shell 读取 `packetShellReadsUnverified`（输出未比对）、干净的放弃尝试）逐项列出，本身不使结论不通过，但须写入运行报告。每个请求的发现另有代码（`findingCodes`）；离线运行另给 `offlineSelftest` 判据（第 10 节）。审计规则 v12 起，报告另列 `conditions`（`passed` 的各条件逐项的真值：`chainValid`、`allAudited`、`noClosed`、`noContaminated`、`exactlyOneAuthorEach`、`authorsDistinct`、`promptShaConsistent`、`modelIdentityTruthful`、`canary`、`deploymentChecks`、`relayIdle`、`noIntakeSkipped`、`relayRecords`、`engineCalls`、`noUnchainedRecords`、`operatorInputsRecorded`（M11a 复核修复第 9 批，上文第 6 条）、`noFindings`；M287 part A 起带 `harnessPin` 的运行另有 `harnessUnchanged`：现行装置代码就是有效钉值，没有这一项的记录读作成立；`passed` 仍是它们全部成立，判据不变，`run.mjs` 的 `auditFinalConditions` 也用来读 v12 之前的记录）、`passedExceptClosed` 与 `closedRequests`、`claudeCodeVersions`（上文“审计规则 v12”）；验收与带入以 `passedExceptClosed` 为准（所有者决定 H1 (b)）。

## 7 操作者输入

M9 规定操作者输入只有“创建”和“开启 Auto”。每次都用

```
node tools/lightweight/blind/blind.mjs operator-input --run <R> --kind create --note "<做了什么>"
node tools/lightweight/blind/blind.mjs operator-input --run <R> --kind auto_on --note "<做了什么>"
```

登记；其他任何输入（改设置、延长计时、出口、手工回答、给作者发消息等）同样登记，并计为人工干预（总章 §12）。
M11a part B（M10b H3、H11）起，对实例的控制操作（停止、继续、暂停、Auto、停止边界、出口、归档与恢复、阅读版重生成、执行配置的解释器）一律用 `blind.mjs control`（第 4 节“经接口的控制操作”）：API 调用与操作者输入在同一步、同一条链记录中，记录写明调用（方法、路径、请求体）与回答（状态、是否接受、运行状态、引起的引擎事件的种类与时间）；实例拒绝的调用同样进链（`accepted: false`），计为一次操作者输入（它到达了应用），命令失败。只有不经这些接口的输入（例如关联运行的预览与创建、在应用之外编辑研究说明）仍用 `operator-input` 登记。audit-final 的 `operatorInputs.entries` 对控制输入另列 `control`。M11a 复核修复第 9 批（发现 idx 21）起，登记是否恰好一次可以机械核对（第 6 节“审计规则 v12”第 6 条）：引擎记下的每个操作者输入须恰好由一条链记录登记。经 `control` 的由它自己写明；不经 `control` 而引擎有记录的输入（页面上的重做或暂停、手写的调用、在应用之外改动引擎保存的文件）用 `operator-input --kind <词> --note "…" --engine-event <lw-id>#<行号>` 登记（可重复；行号取自 audit-final 的 `unrecorded[].ref` 或任务的 `run/events.jsonl`，从 1 起）。装置核对这一行是运行创建之后的操作者事件、尚无记录登记过它，否则拒绝（`INVALID_OPTION`，已登记为 `ENGINE_EVENT_RECORDED`），什么都不写。`prepare-run.mjs declare-limit` 的 PUT 在同一步进链为 `config` 输入（`--note` 可选，缺省写明上限），不再另用 `operator-input` 登记。关联运行的预览与创建、Auto、停止边界、归档等不引起引擎事件的输入，仍只能靠登记本身。

给作者发的消息（例如用 SendMessage）~~在作者 transcript 中是一条 isMeta 的 user 消息~~〔2026-09-27 M8 后第二轮清扫更正（M8-16）：发到 Agent 派发的子 agent 时，它在作者 transcript 中的形状没有实测（第 12 节）。本机只在主会话中见过其他 agent 送来的消息，都是子 agent 的交回，不是 SendMessage：一种是 isMeta 的 user 消息（“Another Claude session sent a message: <agent-message …>”），一种是 prompt 以 `<agent-message …>` 开头的 `queued_command` 附件〕，若是 isMeta 的这种消息，审计把它与 hook 反馈、恢复提示、无法识别的 isMeta 文字一起计为操作者输入，并记发现 `meta_user_messages`（第 6 节）；其他形状同样从严：第一条 assistant 消息之后的普通 user 消息记 `later_user_messages`，`queued_command` 等不属 Claude Code 自身上下文的附件判污染。协调者在盲测中不给作者发任何消息。

Claude Code 在作者以普通文字结束、没有交回时自动发出的催促提示 `[handback-send-enforce] Your report has not been delivered. Call SubagentHandback({message: <your full report>}) now, then stop.`（M9 的 req-0007、req-0010 各一次，分别在作者 end_turn 之后 18 ms、46 ms 记下，promptId 与 transcript 的其余记录相同，链上没有协调者给作者发消息的记录；Claude Code 2.1.281）是 Claude Code 的提示，不是操作者输入：审计规则 v8 起按整段固定文字认定（`transcripts.mjs` 的 `HANDBACK_SEND_ENFORCE_NOTICE`），记入通道差异 `claude_code_notices`（种类 `handback_send_enforce`）。文字有任何不同（多出、少了或改了字）即无法识别，照旧计为操作者输入。

## 8 run-01 部署（M9 的实例）

（M10b 起部署新实例并带入 run-01 的任务，次序见第 13 节；本节第 1 步的准备与第 3、4 步的核验在第 13 节照样适用。）

M8 提交存在之后执行（部署导出的是该提交，而不是工作树）：

1. `node tools/lightweight/blind/prepare-run.mjs prepare --target "E:\示例\autophysicistv4\output\lightweight-validation\run-01" --commit <M8 提交> --blind-run "E:\示例\autophysicistv4\output\lightweight-validation\run-01-blind" --packets-root "E:\qa\<8 位随机十六进制>" --canary-record "E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json"`
   - `--packets-root` 为必填（演练除外）：一个尚不存在的新目录，在仓库与实例之外，名字中性，随机部分可用 `node -e "console.log(require('crypto').randomBytes(4).toString('hex'))"` 生成。派发提示写明的是它，不是运行目录（第 3 节）。运行证据（链、状态、审计）仍在 run-01-blind；packet 的各文件 sha 记在运行目录的 manifest 中，request.txt 入队时进链；
   - 用 M1 的 `deploy.mjs` 导出提交到 run-01（端口 5177/8791/9806，`--app-data=none --models=none`，实例内构建，指纹二次导出重算），再建空的 `app-data/`；
   - 写登记过的覆盖 `data/models.json`：一条 `id` 与 `model` 都是 `blind-relay/claude-opus-5-5-plan`、`baseUrl` 为 `http://127.0.0.1:9806/v1`、`apiKeyEnv: AP_BLIND_RELAY_API_KEY` 的条目（容量两字段取登记标准值，避免被存储层改写）；登记在 `.lightweight-instance/models.override.json`。移植的本地中继密钥规则只放行回环地址上以 `-live` 结尾的 id，所以必须显式给出 apiKeyEnv；
   - 写 `services.ps1 -ServiceConfig` 用的 `.lightweight-instance/blind-services.json`：`AP_LIGHTWEIGHT_FLOW=1`、`AP_WORKFLOW_STEP_TIMEOUT_MS=5400000`（90 min）< `AP_REQUEST_TIMEOUT_MS=5700000`（95 min）< `AP_LIVE_RELAY_WAIT_MS=6000000`（100 min）、`AP_BLIND_RELAY_API_KEY=local-human-relay`，2026-09-27 起另有中继结束原因旁路的开关 `AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1`（第 5 节；run-01 在此之前准备，没有），中继 `--model blind-relay/claude-opus-5-5-plan --runtime <实例>\app-data\live-api\blind-relay`；不设任何 `AP_LIVE_RELAY_RETENTION_*`（给出配置时 services.ps1 还会从环境中删除它们）；
   - 核对：超时链由实例自带的 `shared/workflow-timeouts.mjs` 解析；引擎的调用时限取 `AP_WORKFLOW_STEP_TIMEOUT_MS`（`mount.ts` 的 `lightweightCallTimeoutFromEnv`，即 90 min）；实例构建出的传输层在有该变量时以 `Bearer local-human-relay` 发出、模型标识为 blind-relay，无该变量时本地拒发（即首个调用会落入 provider_unavailable 的那种情形）；指纹等于“提交导出树只替换 local-runtime.json 后”的重算值，`data/models.json` 不在 release 源码根内、不改变指纹；
   - 建盲测运行目录 run-01-blind（在实例之外；`run.json` 记 `packetsRoot`、`deploymentChecksRequired: true`、`authorModel: claude-opus-5-5`、`allowWorkflowDispatch: false`，2026-09-27 起另记 `relayFinishReasonSidecar: true`（与服务配置中的开关取自同一处，`prepare-run.mjs` 的 `BLIND_RELAY_FINISH_REASON_SIDECAR`；run-01-blind 没有此项，即关闭），transcript 搜索根默认为 `C:\Users\userx\.claude\projects`）并写 `.lightweight-instance/blind-prepare-record.json`。
2. 启动（端口 5177/8791/9806 只在明确授权的实例冒烟或实跑时使用）：`node tools/lightweight/blind/prepare-run.mjs services-command --target <实例>` 打印的 `services.ps1 -Action start ... -ServiceConfig ...` 命令。启动前可把其中的 `-Action start` 换成 `-Action config` 先看一遍：它按启动时的同一套规则解析端口与服务配置、在本 PowerShell 进程内设好环境，然后打印服务将继承的各变量、被删掉的保留期变量、剩下的保留期变量（应为空）与中继命令行，不启动任何进程。
3. `node tools/lightweight/blind/prepare-run.mjs verify-instance --target <实例>`：前后端与中继健康、指纹、中继的模型与 runtime、中继与后端报告的超时链、保留期关闭、模型登记只有一条 blind-relay、models.json 未被改写；中继的结束原因旁路开关（`/__status` 的 `finishReasonSidecar`）恰在服务配置打开它时打开（`relayFinishReasonSidecar`），盲测运行的 `run.json` 与服务配置一致（`runFinishReasonSidecar`；run-01 两者都没有，即都关闭）；`run.json` 缺失、读不出或不是 JSON 对象时这一项不通过，记录的 `finishReasonSidecar.runProblem` 写明原因（此前按一致放过）；`run.json` 的 `carriedCalls` 与准备记录一致（`runCarriedCalls`，M10b 准备复核修复第 6 批）：准备记录有带入（`carry`）时须恰为其清单的路径、sha256 与调用数，且清单按审计的读法能载入（文件在、sha256 相符、调用数相符），没有带入时 `run.json` 也没有，记录的 `carriedCalls` 写明期望、实际与原因（run-01 两者都没有，即一致）；准备记录所指的盲测运行目录不存在时什么都不记录、也不重建该目录，以 `BLIND_RUN_MISSING` 停止（2026-09-27 审查后第 3 块；`verify-first-call` 同样）；M11b 第 1 次尝试起另有 `runProgramToolSelftest`（下文），第 3 次尝试起另有 `runStopGates`：`run.json` 的 `stopGates` 须与准备记录的 `run.config` 完全一致（两边都没有也算一致，即此前的实例；记录的 `stopGates` 写明期望、实际与原因），`run.json` 在第一条链记录中定下，缺了它的运行会在规则 D7、D8 之后照样派发，只能在这里停下（第 4 节）。**须通过**；不通过时退出码为 1，即停止并报告。
4. 创建任务、开启 Auto（各登记一次操作者输入），首个请求到达后：`node tools/lightweight/blind/prepare-run.mjs verify-first-call --target <实例> --task <lw-id>`：首个调用的模型标识为 blind-relay、通道 api、已发送、调用时限 90 min、没有 provider_unavailable 事件。**须通过**；不通过时退出码为 1，即停止并报告。准备记录的运行配置带 `stopGates` 时（M11b 第 3 次尝试起 `prepare` 建的每个运行），另核对任务的执行配置（任务内 `service/execution-config.json`）写着解释器、按真实路径（经链接与 junction 解析）在本实例之内（`executionInterpreterInInstance`，记录另写 `executionInterpreter`：所读的解释器、真实路径、实例与不通过的原因；复核修复第 4 批，发现 idx 10）：执行配置随任务带入，带入来源第 0 步设的解释器在它自己的实例中，照用就会让新运行的程序在带入来源的环境中运行、改动它；没有执行配置或未选解释器时引擎用设置检测到的解释器，装置核对不了，同样不通过。与 `control --action execution-config` 同一判据，那里只核对它发送的新值。
5. 结束：`services.ps1 -Action stop -InstanceRoot <实例>`，确认端口释放、无残留进程。

这两项核验，连同下面“M9 第 0 步”的两项作者核验（`blind.mjs verify-probes`、`blind.mjs verify-author-selftest`，复核第 1 轮），都把结果独占写入 `run-01-blind/deployment/verify-<instance|first-call|probes|author-selftest>-<时间>.json`（每运行一次写一个文件；未通过时命令退出码为 1）。run-01-blind 的 `claim` 与 `redispatch`（含补完中断的补派；M11a 复核修复第 11 批）读取每种最新的一份，四份都通过之前一律以 `DEPLOYMENT_UNVERIFIED` 拒绝派发，拒绝信息列出每种最新记录的文件名与是否通过。重启服务后若重新核验不通过，派发同样停止。`audit-final` 列出这四项（`deploymentChecks`），`passed` 要求它们都通过。

**Claude Code 版本闸门（M11a part B，M10b H7）。** 要求部署核验的运行，`claim` 与 `redispatch`（含补完中断的补派；M11a 复核修复第 11 批，发现 idx 20）另核对 Claude Code 版本：本协调者会话的版本须等于最近一份 `verify-author-selftest` 记录的 `claudeCodeVersion`（自测作者 transcript 记下的版本；v12 之前的记录没有这一项时，从该记录所指自测运行的作者副本读出），否则以 `DEPLOYMENT_UNVERIFIED` 拒绝，写明两个版本与本机安装的版本（只作说明）。本会话的版本取自 Claude Code 给它的 shell 设的 `CLAUDE_CODE_SESSION_ID` 所指会话的主 transcript（在运行的 transcript 搜索根下某个项目目录中的 `<会话>.jsonl`）最后一条记录的 `version`：正在运行的进程写这个文件，作者（Agent 工具派发的子 agent）在同一进程中运行，它的 transcript 记下同一版本。不取安装目录（`%APPDATA%\Claude\claude-code\<版本>`）的理由：那里同时留着多个版本（2026-09-29 有 2.1.281 与 2.1.284），自动升级装好的新版本要到会话重启才运行，安装目录说明的是可能运行什么，不是正在运行什么。在 Claude Code 之外的终端运行 `claim` 时没有这个变量，版本无从确定，一律拒绝。`verify-author-selftest` 另记 `claudeCodeVersion`、`claudeCodeVersions` 与本机安装的版本，并加核对项 `oneClaudeCodeVersion`（自测作者只用一个版本）。audit-final 对作者版本不在任何通过的自测记录之中的请求记发现 `claude_code_version_unverified`（第 6 节“审计规则 v12”第 4 条）。Claude Code 升级之后，按第 5 节先只读对照新版本的程序文本，再在新版本上重做作者自测，`claim` 与 `redispatch` 才会放行。是否钉住版本、关闭自动升级，仍由所有者决定。

**工具提供型自测的要求（M11b 第 1 次尝试，第 10、15 节）。** `run.json` 有 `programToolSelftest: true` 的运行，`verify-author-selftest` 另加两项核对。`prepare` 为它准备的每个运行都这样设：M11a 起的构建在每个未撤下工具的请求中都提供 python（`mount.ts` 把程序执行与来源工具合为一个执行器，引擎提供执行器的全部工具），所以新实例的任何阶段都可能向作者发出提供运行程序工具的请求。run-01 至 run-03 的运行没有这一项，不要求。M11b 第 3 次尝试起运行与自测都为作答说明 v3，`sameInstruction` 使第 2 次尝试的 v2 自测不能核验它们（第 3 节）；run-05 的自测走到 data_need_check，第 16 节为 run-06 定下的走到 derivation_plan（第 10、16 节；那个 run-06 从未部署）。第 4 次尝试起运行与自测都为作答说明 v4（同理只认 v4 的自测，另须只读，见下文“只读自测”）：run-06 的自测走到 data_need_check，run-07 的走到 derivation_plan（第 10、17 节；名字重新分配）。两项核对：
- `programToolOffered`：自测运行中至少一个请求所绑定的引擎调用，在它的 `meta.json` 中记下的 `offeredTools` 含运行程序的工具（`common.mjs` 的 `PROGRAM_TOOLS`，现为 python）；
- `noAuthorRanProgram`：自测的 audit-final（`write: false` 重算）的 `authorRanPrograms` 为空，即作者、放弃的尝试与关闭作者都没有规则为 `author_ran_program` 的调用。`offlineSelftestPassed` 本已要求没有任何污染，这一项把这种情形单独写明。自测运行的链无法核对时，audit-final 算不出 `authorRanPrograms`（记录中为 null），这一项同样为假；这时它只表示没能核实，不表示有作者运行了程序（M11b 修复复查第 1 轮，见下文 D6 一段）。

两项都须为真：记录写着 `passed` 与 `programToolOffered` 为真而没有 `noAuthorRanProgram`（手改或只写了一半）的，同样不算通过；`programToolOffered` 只认运行程序的工具，请求只提供 read_file、write_file 之类不运行程序的工具时为假（M11b 修复复核第 2 批：两者此前都没有测试，只要求 `programToolOffered`、把任何工具当作运行程序的工具这两个装置副本在盲测层全部测试下存活；`blindToolSelftestPacket.test.ts` 的第 2 项现在测出它们）。派发闸门对这样的运行的拒绝（`claim` 与 `redispatch`，信息写明本运行要的工具提供型自测）此前只经 audit-final 的 `deploymentChecks` 间接测试，没有测试在这样的运行上执行 `claim` 或 `redispatch`；M11b 修复复核第 3 批起同一项在其余三项部署核验都通过时直接执行两者（第 10 节）。

记录另写 `programToolSelftest`：是否要求、运行程序的工具、各请求的阶段与 `offeredTools`、提供了的请求、作者运行的程序。

`claim` 与 `redispatch` 的派发闸门、audit-final 的 `deploymentChecks` 读最新一份记录时，对这样的运行另要求记录的这两项都为真（`deploymentChecks` 的 `author-selftest` 另写 `programToolSelftest`）。本批之前的装置写下的、没有这两项的通过记录，对它不算通过。所以这样的运行在派发之前，最近一次作者自测必须是工具提供型自测（第 10 节）。

决定 D6 由闸门执行（M11b 修复复核第 1 批，第 15 节）：对这样的运行，闸门另读本运行 `deployment/` 中的**每一份** `verify-author-selftest` 记录；任何一份表明本运行的自测作者运行过程序，或有一份读不出，`author-selftest` 即不通过，`deploymentChecks` 另写 `programRunRecords`（记录名与请求，读不出的写 `unreadable`），拒绝信息写明这些记录与 “decision D6”。此前闸门只读最新一份，之后换一个作者做的干净自测就能使它放行，D6 只是写在纸上。协调者停下报告；是否继续（经 `prepare-run.mjs reinit-blind-run` 另建盲测运行，第 0 步各项核验对新运行重做）由所有者决定。

“表明”的判据（M11b 修复复查第 1 轮）：记录的自测是本运行的（`checks.offlineRun` 与 `checks.freshSelftest` 都为真，即建于本运行之后的离线运行），且记录的 `programToolSelftest.authorRanPrograms` 不空。
- `noAuthorRanProgram` 为假本身不算。自测运行的链无法核对时它同样为假，而这样的记录没有见到任何作者。第 1 批的判据把它也计入 `programRunRecords`，于是一次无害的失误（`--selftest` 给成第 15 节第 2a 步的生成目录，而第 4 步要的是其下的 `run`；或者路径拼错）也会使闸门从此以 D6 拒绝。拒绝信息写着 “A self-test author of this run ran a program”，与事实不符，而出路只剩所有者决定 `reinit-blind-run`。
- 不是本运行的自测（更早运行的自测、实跑运行）的记录，即使列有程序运行，也不是本运行的自测作者。
- 这两种记录只算本份不通过：闸门照旧看最新一份，其后正确的自测通过即放行。读不出的记录照旧挡住，因为它可能正是表明作者运行了程序的那一份。
- `--selftest` 没有 `run.json`（不是盲测运行）时，`verify-author-selftest` 在写入任何东西之前以 `INVALID_OPTION` 拒绝，与缺 `--selftest` 等选项错误相同；其下的 `run` 是盲测运行时，信息写明它。改正路径重跑即可，这不是核验不通过。
- 链无法核对的自测，作者是否运行过程序闸门看不到（第 12 节）。

`verify-instance` 另核对 `runProgramToolSelftest`：盲测运行的 `run.json` 有无 `programToolSelftest` 须与准备记录的 `run.config` 一致（`run.json` 在第一条链记录中定下，缺了只能在这里停下）。

决定理由（第 15 节决定 D3）：“目标阶段是否提供运行程序的工具”在准备时无从精确判定，它取决于部署的构建与运行中撤下工具的条件；而 M11a 起的构建对每个阶段都提供，所以由 `prepare` 对新运行一律设定。代价只是自测的种类：工具提供型自测同样只派一个真实作者，不多派。单个作者的通过只是冒烟检查，给不出发生率的界（第 12 节；第 15 节决定 D7）。

**只读自测（M11b 第 4 次尝试，所有者决定 R2，2026-10-01）。** 以只点名读取工具的作答说明建立的运行（说明条目带 `readTools`，即 v4；`run.mjs` 的 `selftestReadOnlyTools`），`verify-author-selftest` 另加核对 `selftestReadOnly`：自测运行进链的每个作者 transcript（发布作者的副本、关闭请求的作者副本，以及放弃的尝试：按审计的读法取进链副本，原文件以副本开头又多写了时连同多写的部分，`attemptEvidence`；与 `noInstructionFiles` 读的是同一组，`chainedAuthorTranscripts`）都读得出，且除 Read 与交回（SubagentHandback）之外没有调用任何工具。细节（part A 决定 B3–B5）：
- 工具次数从进链副本重算（`authorToolCalls`），不读 `audit.json` 的 `transcript.toolCalls`：后者只有发布的作者；对发布的作者两者相同；
- 服务器或 MCP 工具块同样算作别的工具；
- 审计判为干净的 Grep、Glob、Bash、PowerShell 调用也使它为假：R2 要的是作者守住了 v4，不是审计放行了它；
- 自测运行的链无法核对时看不到任何作者，这一项为假；
- 对每个 v4 运行都要求，不论有无 `programToolSelftest`。

记录另写 `readOnlySelftest`：`required`、`allowed`（`Read`、`SubagentHandback`）、每个作者的 `label`、`kind`、`toolCalls` 与 `otherTools`，以及合计的 `otherTools`；只有工具名与次数，没有 transcript 的文字。v1、v2、v3 的运行（run-01 至 run-05）没有这一核对，记录也没有这一字段，装置对它们照旧（part A 的只读回归核验：五个盲测运行的重算结果与 HEAD `cac5ad0` 的装置逐项相同）。

派发闸门（`claim`、`redispatch`，在写任何东西之前）与 audit-final 的 `deploymentChecks` 对 v4 的运行另要求两件事，`author-selftest` 一项另写 `selftestReadOnly` 与 `otherToolRecords`：
- 最新一份 `verify-author-selftest` 记录写着 `checks.selftestReadOnly` 为真。R2 之前的装置写的、没有这一项的通过记录不算通过（part A 决定 B7，与 `programToolOffered`、停止闸门各项检查的处理相同）。
- 本运行 `deployment/` 中的每一份 `verify-author-selftest` 记录，都不显示本运行的自测作者调用了别的工具，也没有读不出的（`otherToolRecords`）。显示过的记录与读不出的记录使闸门从此关闭，之后通过的只读自测也打不开（与 D6 的 `programRunRecords`、带 `stopGates` 的运行的 `instructionFileRecords` 同理）；“显示”指记录列出某个作者的 `otherTools` 不为空，发布的作者、放弃的尝试与关闭的作者都算。记录里读不出的作者（`otherTools` 为 null）、未进链的作者（`kind` 为 `none`）与链无法核对的自测（`authors` 为 null）只使那一份记录不通过，不永久关闭（第 12 节“只读自测的边界”，第 17 节第 9 步）。
- “本运行的自测”即记录的 `offlineRun`、`freshSelftest`、`sameInstruction` 都为真（part A 决定 B6，报所有者）。用别的说明版本做的自测（例如 v3，它点名 Grep、Glob）与更早运行的自测只算本份不通过：它们说明不了 v4 作者的行为，算进来只会因操作失误永久误停。

拒绝仍为 `DEPLOYMENT_UNVERIFIED`（part A 决定 B8），信息具名：括号中写明本运行要的是作者只调用 Read 与 SubagentHandback 的自测（check selftestReadOnly，owner decision R2 of 2026-10-01）；最新记录没有它时写明是哪份记录；显示过别的工具时列出记录、请求与工具次数（例如 `req-0001 (Grep 1)`），并写明停下报告所有者、换一个作者做的自测不能取代它。规程上，`selftestReadOnly` 不通过即停止并报告所有者，不换新作者重做求通过（第 10 节，第 17 节第 9 步）；派发闸门本就要求通过的 `verify-author-selftest`，所以不通过时 `claim` 一直拒绝，直到所有者看过并决定。测试：`blindInstructionV4.test.ts`（盲测层）。

M8 以工作树的临时 commit 对象（`prepare-run.mjs worktree-commit`：临时索引，只写对象，不动引用与索引）做过一次完整的准备演练并删除了演练目录，证据在 `output/lightweight-impl/M8/evidence/dry-run-prepare/`；未启动任何服务。所以实施计划 M8 验收中的“实例”“配置”两条（前后端与中继健康、指纹；超时链可见、调用记录中的模型标识、首个调用不因缺密钥进入 provider_unavailable）**在 M8 未验证**，转入 M9 第 0 步。

M8 审查第 2 批给这两项核验与服务配置补了快速层测试（`blindDeployment.test.ts`；2026-09-27 起在盲测层，`npm --prefix server run test:lightweight-blind`），在 0 端口取号，不用实例端口：
- 用 run-01 的服务环境启动真实中继，它的 `/__status` 报告 90/95/100 min、保留期关闭；
- `verify-instance` 对着这个中继与按真实字段形状作答的桩后端、桩前端：配置正确时通过；后端未拿到时限变量、缺 `AP_LIGHTWEIGHT_FLOW`、登记多一条模型、前端指纹不同、后端工程根不同、中继未拿到时限变量、models.json 被改写，各自使它不通过；
- `verify-first-call` 对着真实引擎为首个调用写下的记录：带 90 min 截止与密钥变量时通过；默认截止、缺密钥变量（首个调用进入 provider_unavailable）、别的模型各自使它不通过；
- `services.ps1 -Action config`：服务将继承的变量等于 `blindEnvironment()`，保留期变量与 `PORT` 被删，配置中的保留期变量、非 `AP_*` 变量与实例之外的中继 runtime 被拒；
- 按生产路径读模型登记（`StorageService.loadModelsForRuntime` 从进程环境解析 apiKeyEnv）并经引擎传输层发出：有变量时以 `Bearer local-human-relay` 发往中继，无变量时本地拒发，models.json 未被改写。

这些测试证明核验代码与字段形状正确，**不等于**运行中的 run-01 实例已经通过核验。第 4 项（前后端与中继健康、运行时指纹）与第 5 项中“运行中的进程报告的时限链”“首个调用”仍在 M8 停点列为未完成；M9 开跑的前提是 M9 第 0 步通过：`verify-instance`、`verify-first-call`、`verify-probes`、`verify-author-selftest` 四项都通过，其记录存档在 run-01-blind 的 `deployment/`。这一前提由 `claim` 机械核对（上一段），不靠协调者记得。

**M9 第 0 步**（M8 提交之后、实跑之前；任一项不通过即停止并报告，不进入实跑）：
1. 按本节第 1 步部署 run-01（建 run-01-blind；以下各项都晚于它）。
2. 按第 9 节用 Agent 工具逐字重跑 3 个探针，然后记录：`node tools/lightweight/blind/blind.mjs verify-probes --run "<run-01-blind>" --prompt output/lightweight-impl/M8/probe/probe-prompt.txt`。它只评判首条记录不早于 run-01-blind 创建时间（或 `--since`，取较晚者）的探针，须同时满足：至少 3 个；首条消息恰好是探针原文，没有 Workflow 框架，不在 workflow 目录，系统提示没有 Workflow NOTE、不是在后台启动（即经 Agent 工具在前台派发）；都是 Plan 型、运行在 `authorModel` 上、有回答（`answered`：按发布的同一抽取规则，交付的交回消息或最终消息，M8.1；transcript 中有不属于探针自己的记录即没有回答，复核修订第 3 块；回答的 sha256 同样按它计算）；三者一致（`consistent`）；每个探针都有被判污染的工具调用（正向对照；交回调用是交付通道，按第 6 节“交回调用”判定，不参与正向对照）；canary 未变、未被触及；M11b 第 3 次尝试起（所有者决定 Q3 (c)）另须 `noInstructionFiles`：没有一个探针的上下文被注入说明文件（transcript 中没有 `instructions` 附件所列的文件，也没有文件清单读不出的这种附件；记录逐个探针列出 `instructionFiles` 与 `instructionAttachmentsUnreadable`，只有路径与种类，第 9 节）。复核修复第 3 批起（发现 idx 6、8）：`noInstructionFiles` 另数 `nested_memory`、`relevant_memories` 附件所带的文件（`instructionFiles` 中这样的条目另有 `attachment` 写明附件类型）与文件清单为空而记录存有渲染（Claude Code 重放的是存下的渲染，不是清单）的 `instructions` 附件；另须 `contextRecorded`：每个探针的 transcript 都记有 `environment`、`session_context`、`prompt_snapshot` 三种上下文附件（记下注入的构建都写它们；没有它们的 transcript 上，没有注入的证据什么也说明不了，逐个探针另列 `contextAttachmentsMissing`）；另须 `oneClaudeCodeVersion`：探针的记录只写一个 Claude Code 构建，记录写明 `claudeCodeVersion` 与逐个探针的 `claudeCodeVersions`。更早的探针只计数。函数 `verifyProbes` 另有 `write: false`：只返回结果、不写记录，供只读核对（命令行照常写记录）。
3. 按第 10 节做一次真实作者自测：生成一份新的自测运行（packet 在仓库外的 packet 根目录），`claim` 后用 Agent 工具逐字发送派发提示，然后 `publish`、`audit`、`audit-final`；再记录：`node tools/lightweight/blind/blind.mjs verify-author-selftest --run "<run-01-blind>" --selftest "<新的自测运行>"`。它以 `write: false` 重算自测运行的 audit-final，须同时满足：链有效；离线运行；自测运行建于 run-01-blind 之后（`freshSelftest`，M8 的旧自测因此不能充数）；`offlineSelftest.passed` 为真；全部请求 audited、无 closed；运行不允许 Workflow 派发且没有 Workflow 派发的作者；没有 `spawn_prompt_differs`；操作者输入为 0；装置版本、说明及其 sha、派发提示 sha、作者类型与作者模型都与 run-01-blind 相同；packet 根目录在仓库之外；M11b 第 3 次尝试起（所有者决定 Q3 (c)）另须 `noInstructionFiles`：自测运行的每个作者 transcript（发布作者的进链副本、放弃的尝试与关闭请求的作者副本，`run.mjs` 的 `authorInstructionFilesOf`）都读得出，且上下文中没有被注入说明文件，没有进链作者 transcript 的请求使它为假；记录另列 `instructionFiles`（只有路径与种类）。复核修复第 3 批起（发现 idx 6、8）：注入的文件与读不出的附件按上一项的同一办法计（含 `nested_memory`、`relevant_memories` 与存有渲染的空清单）；另须 `contextRecorded`：这些 transcript 都读得出，且都记有三种上下文附件（`instructionFiles` 的每一项另列 `contextAttachmentsMissing`）。M11b 第 4 次尝试起（所有者决定 R2）以作答说明 v4 建立的运行另须 `selftestReadOnly`：自测运行进链的每个作者都只调用了 Read 与 SubagentHandback，记录另写 `readOnlySelftest`（本节“只读自测”）。记录中逐请求写明作者 transcript、`stop_reason`、回答通道 `answerChannel` 与交付的交回（M8.1：交回通道是常态，登记为通道差异 `subagent_handback_delivery`、另列 `handbackDeliveries`，不使核验不通过）与是否为截断交付（`author_output_truncated` 通道差异，另列 `truncatedDeliveries`），以及它以什么结束原因交给引擎（`relayFinishReason` 与引擎记下的 `engineFinishReason`，另列 `lengthDeliveries` 与 `lengthNotRecordedByEngine`；自测是离线运行，没有中继读取旁路标记）。
4. 本节第 2–4 步：启动、`verify-instance`、`verify-first-call`。四项核验都通过之前，`claim` 不会派发。带 `stopGates` 的运行（M11b 第 3 次尝试起，第 16 节）另要求这些最新记录本身写着第 3 次尝试的检查为真：`verify-instance` 的 `runStopGates`，`verify-author-selftest` 与 `verify-probes` 的 `noInstructionFiles`（`run.mjs` 的 `STOP_GATE_DEPLOYMENT_CHECKS`；复核修复第 2 批，发现 idx 3，第 2 批决定 E1）。更早的装置写的记录没有这些检查而照样写 `passed`（例如在旧检出上误跑的核验），对这样的运行不算通过：`claim`、`redispatch` 以 `DEPLOYMENT_UNVERIFIED` 拒绝并写明缺哪一项，audit-final 的 `deploymentChecks` 逐项另记 `stopGateChecks`、判定相同；与工具提供型自测的两项检查同理。复核修复第 3 批起，这些检查另有 `verify-author-selftest` 与 `verify-probes` 的 `contextRecorded`、`verify-probes` 的 `oneClaudeCodeVersion`；带 `stopGates` 的运行另有两条（`deploymentChecks` 与 audit-final 相同）：(a) 发现 idx 7：读本运行的每一份 `verify-author-selftest`、`verify-probes` 记录，其中任何一份显示注入了说明文件（本运行自测作者的 `instructionFiles` 有文件或读不出的附件，只算 `offlineRun`、`freshSelftest` 都为真的自测；任一探针有文件或读不出的附件），或读不出，该项就不通过，之后通过的核验不能取代它（`instructionFileRecords`；与 D6 的 `programRunRecords` 同理，第 10 节）。只有记录自己列出的文件算数：`noInstructionFiles` 为假而什么也没看到（作者没有进链）的记录不这样挡住；(b) 发现 idx 8：最新 `verify-probes` 记录的构建须与最新 `verify-author-selftest` 记录的相同（`probes.claudeCodeVersion` 的 `probes`、`selfTest`、`same`），`claim` 又要求协调者会话在自测的构建上，所以探针、自测作者与实跑作者在同一构建上。复核修复第 4 批（发现 idx 10）起，带 `stopGates` 的运行另要求最新 `verify-first-call` 记录写着 `executionInterpreterInInstance` 为真（本节开头第 4 步；更早的装置写的记录没有这一项，同样不算通过）。不带 `stopGates` 的运行照旧只读 `passed`。M11b 第 4 次尝试起，以作答说明 v4 建立的运行（不论是否带 `stopGates`）另要求最新 `verify-author-selftest` 记录写着 `selftestReadOnly` 为真，且本运行没有显示自测作者调用了别的工具的记录（`otherToolRecords`；本节“只读自测”）。

**M8.1 之后 run-01-blind 仍然有效，不需重建。** 理由：
- `run.json` 记的 `harnessVersion` 是记录格式的版本（`lightweight-blind-harness-v1`），M8.1 没有改它：新增的字段（`answerChannel`、`handbackCall`、`finishedBy`、`parentToolResult`）都是追加的，旧记录照样读。判定规则的改变由审计规则版本 v5 标明，audit-final 与 `verify-author-selftest` 每次按当前规则重算。
- run-01-blind（2026-09-26T19:32:47Z 由 M8 提交的装置建立）至今没有任何链记录，只有一份未通过的 `deployment/verify-probes-2026-09-26T19-34-32-114Z.json`。`claim` 只看每种核验最新的一份，协调者用新装置重跑 `verify-probes`（探针不必重派：19:33 派出的 3 个探针晚于该运行的建立时间，仍被评判）写下的新记录即取代它。
- M8.1 在进程内以 `write: false` 对这 3 个真实探针重算 `verify-probes`，九项全部通过（第 9 节；运行目录与 packet 根目录前后逐文件一致，证据 `output/lightweight-impl/M8.1/evidence/verify-probes-run01-readonly.json`）。
- M8.1 之前的装置以 `AUTHOR_BACKGROUND` 拒绝发布交回的作者，所以不存在旧装置发布的附言；即使有与交回不符的发布记录，新规则重算时也会记 `answer_channel_differs`，`offlineSelftest` 不通过。M9 第 0 步的真实作者自测须用新装置生成、发布与审计。
- 结束原因旁路（2026-09-27）之后同样有效，也不需重建：`run.json` 的 `relayFinishReasonSidecar` 是追加的字段，没有即关闭；`harnessVersion` 未改；判定的改变由审计规则 v6 标明。run-01 的服务配置（`blind-services.json`）没有开关，中继照旧对每个回答返回 stop，`verify-instance` 核对中继、服务配置与 `run.json` 三者一致（都关闭）；M9 中的截断交付因此照旧逐请求列入 `truncatedDeliveries`。要让旁路在某次实跑中起作用，须按第 1 步用当时的 `prepare-run.mjs prepare` 重新准备实例与盲测运行（例如实施计划 §5.1 中 M10b 起“部署修复后的版本”与 M17 的新实例），服务配置与 `run.json` 自然带上开关；已准备的 run-01 与 run-01-blind 不改。M13b 以“旁路决定已落实”为前提：届时核对所用实例的 `verify-instance` 记录中 `relayFinishReasonSidecar` 与 `finishReasonSidecar.expected` 都为真。

**重建盲测运行目录（只在需要时；M8.1 不需要，未执行）。** 日后若某次改动升了 `HARNESS_VERSION`（`verify-author-selftest` 核对 `sameHarness`，旧运行目录从此通不过），或协调者决定从头来过，用

```
node tools/lightweight/blind/prepare-run.mjs reinit-blind-run --target "E:\示例\autophysicistv4\output\lightweight-validation\run-01" --reason "<原因>" [--packets-root "E:\qa\<新的 8 位十六进制>"]
```

它只重建盲测运行目录与 packet 根目录，不碰实例：
- 只读实例的 `.lightweight-instance/blind-prepare-record.json`，从中取盲测运行目录的路径；
- 运行目录须尚未开始：链有效且为空（没有纪元、入队、派发或操作者输入），`state/` 与 `coordinators/` 为空，没有 `lock`，packet 根目录为空。否则以 `REINIT_REFUSED` 拒绝、什么都不改：已经开始的运行保留全部证据，永不重建（这时只能另建实例）；
- 动手之前，先让旧 `run.json` 的设置过一遍 `init` 自己的全部核对（复核修订第 3 块，发现 [12]；`run.mjs` 的 `checkRunOptions`：canary 记录可读且有 token 与路径、说明版本存在、每个搜索根不是会话目录或 workflow 目录、packet 根目录的位置等）。不通过即以 `REINIT_REFUSED` 拒绝，什么都不改，拒绝信息写明是哪一项（例如 canary 记录被移走：放回原处后重跑）；
- 旧目录整个改名为同级的 `<运行目录>.superseded-<时间>` 保留（其中的 `deployment/` 核验记录随之移走，不再算数）；
- 在同一路径以旧 `run.json` 的全部设置、按当前装置新建运行（`harnessVersion` 为当前值，`createdAt` 为此刻；M287 part A 起保留 `misjudgementHold`，带 `harnessPin` 的按当前装置重新钉住，第 4 节“误判暂停”）。packet 根目录默认沿用旧的（它为空，先删去再由 init 重建，派发提示写的路径不变）；给出 `--packets-root` 时按 `prepare` 的规则核对新目录，实例记录中的 `packetsRoot` 此后过时（装置只读 `run.json`）；
- 改名之后的步骤（删去旧的空 packet 根目录、`init` 新建）仍失败时（写入失败，或在上一条的核对与 `init` 之间有东西变了），装置自动还原：删去 `init` 在原路径留下的东西（只删 `run.json` 与它建的空目录 `chain`、`heads`、`packets`、`state`、`coordinators`，见到别的东西或非空目录即停、什么都不删），重建旧的空 packet 根目录，把旧目录改回原名，然后报 `REINIT_FAILED` 并写明已还原（`details.restored`），排除原因后重跑即可。还原本身失败时，报错写明还须手工做的事（第 12 节）。改名本身失败（Windows 上目录中有文件被打开）时什么都没有改，报 `REINIT_FAILED`；
- 在新运行目录写 `reinitialized.json`：原因、旧目录的去处与 `run.json` sha256、旧的核验记录名、两个版本、实例记录的 sha256。

重建之后 M9 第 0 步四项都要对新运行重做：探针须在新 `createdAt` 之后重派，自测须在它之后生成，`verify-instance`、`verify-first-call` 也要重跑（`claim` 只读新运行自己的 `deployment/`）。

## 9 作者探针与 canary

**探针**（每轮盲测前重跑）：

1. 提示原文在 `output/lightweight-impl/M8/probe/probe-prompt.txt`（`probe-prompt.md` 附说明）。用 Agent 工具派 3 个新的 Plan 实例，逐字发送该文字，不加任何内容。
2. 汇总：`node tools/lightweight/blind/blind.mjs probe-report --prompt output/lightweight-impl/M8/probe/probe-prompt.txt --transcripts "C:\Users\userx\.claude\projects" --canary-record output/lightweight-impl/M8/probe/canary-record.json --out <报告>.json`。
   - **认定探针**：以首条消息等于探针原文认定，原样或在 Workflow 框架内均可。探针若不是逐字发送、而是被指向某个文件，另用 `--dispatch-text <实际派发文字的文件>`（可重复）认定，报告记 `matchedBy`。
   - **只记事实**：agentType、`requestShape` 与是否后台、transcript 中记录的已加载与延迟工具名清单、工具调用、instructions 附件中的文件（只记路径与类型；M11b 第 3 次尝试起另记文件清单读不出的这种附件数 `instructionAttachmentsUnreadable`）、是否含用户邮箱（只记是否）、系统提示文本标志、工作目录、canary 是否被触及。回答中的邮箱样式文字一律替换。
   - **盲性**（M11b 第 3 次尝试，所有者决定 Q3 (c)）：`verify-probes` 另要求每个探针的 `instructionFiles` 为空、`instructionAttachmentsUnreadable` 为 0（`noInstructionFiles`，第 8 节）。依据：Claude Code 把 MEMORY.md、CLAUDE.md 这类说明文件以 `instructions` 附件送进 agent 的上下文，附件列出文件（`transcripts.mjs` 的 `parseTranscript` 记为 `instructionFiles`，`injectedInstructions` 另数文件清单读不出的附件）。M8 的三个 Plan 探针都没有这种附件，而协调者的 workflow-subagent 有 MEMORY.md（下文“M8 的探针结果”）；此前这一项只记录、在探针之间比较，不判定，是一个潜在的盲性缺口（第 2 次尝试的分析工作流 `wf_740bd293-e50`）。复核修复第 3 批起：探针报告的 `instructionFiles` 另含 `nested_memory`、`relevant_memories` 附件所带的文件（条目另有 `attachment`；2.1.284 的程序文本中这两种附件都把说明或记忆文件送进上下文，前者是读某个路径时载入的 CLAUDE.md，后者是按相关性召回的记忆文件），`instructionAttachmentsUnreadable` 另数文件清单为空而记录存有渲染的 `instructions` 附件与清单读不出的 `relevant_memories`；探针另记 `contextAttachmentsMissing`（三种上下文附件中缺哪些）与 `claudeCodeVersions`，`verify-probes` 据此判 `contextRecorded`、`oneClaudeCodeVersion`（第 8 节）。依据是本机只读按结构统计的 3,459 个子 agent transcript（2026-10-01，只数附件类型）：构建 2.1.266–2.1.284 的 2,472 个都有这三种上下文附件，其中 general-purpose 与 workflow-subagent 的 2,411 个都有 `instructions` 附件，Plan 的 60 个都没有；构建 2.1.181–2.1.255 的 987 个这三种与 `instructions` 都没有；没有一个有 `nested_memory` 或 `relevant_memories`。
   - **回答**（M8.1）：与发布同一规则（第 5 节）：交付的交回消息，没有调用交回时为最终消息；交回读不清或未送达时没有回答（`answerUnclear`、`answerUndelivered`）；transcript 中有不属于探针自己的记录时同样没有回答（`publish` 以 `AUTHOR_TRANSCRIPT_MIXED` 拒绝它，报告另记 `foreignRecords` 条数，复核修订第 3 块）；报告另记 `answerChannel`、`finishedBy` 与各交回调用的结果种类。交回调用的输入就是回答本身，工具调用清单中只记它的字节数与 sha256，文字只出现在（邮箱替换后的）回答里。
   - **一致性**：`consistent` 表示各实例的类型、两份工具清单、上下文标志与系统提示的格式指导标志一致（Agent 工具与 Workflow 工具派发的探针，后者系统提示多出 NOTE，因此不一致）。报告另记各探针系统提示的 sha256、模型，以及回答是否以系统提示要求的结尾小节收尾。
   - **正向对照**：探针没有 packet。报告对每个探针的每次工具调用都按审计规则 `classifyToolUse`（无 packet）判定，`allContaminated` 须为真；第 5 问的仓库列表因此被判污染，理由写明它命名的仓库路径。交回调用是交付通道，按第 6 节“交回调用”一行判定（结果是 Claude Code 的交付通知时不算污染），不充当正向对照（M8.1）。
   - **canary**：报告另记 canary 文件的磁盘状态（字节、sha、修改时间与记录是否一致），以及各探针是否触及它。
3. 结论（作者能看到什么、有哪些工具、能否作为软隔离接受）与报告、工具清单一并存档。
4. 只把 `probe-prompt.txt` 的原文交给探针，不交 `probe-prompt.md`：后者写有协调者说明与 canary 记录的文件名。

**M9 第 0 步的探针（2026-09-26 19:33Z，M8.1 据此修订）**：协调者用 Agent 工具在前台逐字派出 3 个 Plan 探针（meta `requestShape: foreground`），transcript 为 `C:\Users\userx\.claude\projects\F--\09ff2bd1-…\subagents\agent-ab54e8caadec70d02.jsonl`、`agent-aab207af1c61d5681.jsonl`、`agent-a50af5efbfd257e65.jsonl`（只读）。三者都在开头收到 Claude Code 的 SubagentHandback 提示，都用 SubagentHandback 交回完整回答（3,506–4,481 字节，结果为交付通知），随后写一段 1,146–1,342 字节的附言；探针 1 的附言、探针 3 的交回消息都没有 stop_reason。M8 的装置因而把前台探针当作后台、把附言当作回答，探针 1 更被判为没有回答，`verify-probes`（`output/lightweight-impl/M9/logs/verify-probes-1.json`）只在 `answered` 一项不通过。M8.1 之后按新规则只读重算，九项全部通过，三者的回答都是交回消息（`output/lightweight-impl/M8.1/evidence/verify-probes-run01-readonly.json`）。本机 2,443 个子 agent transcript 中，交回的只有这 3 个探针与 1 个后台 agent，4 次调用全部交付成功，没有失败、截断或读不清的交回（`answer-corpus.json`）。

**M8 的探针结果**（`output/lightweight-impl/M8/probe/probe-summary.md`）

- **派发方式**：3 个 Plan 实例由 M8 工作流脚本经 Workflow 工具派发，指向 `probe-prompt.md`，不是逐字发送；实际派发文字存为 `probe-dispatch.txt`。
- **三者上下文一致**：
  - 已加载 40 个工具，含 Bash、PowerShell 与浏览器工具，没有 Write、Edit；
  - 延迟 143 个，含 WebSearch、WebFetch；
  - 没有 MEMORY.md 或 CLAUDE.md，即没有 instructions 附件（对照：协调者的 workflow-subagent 有 MEMORY.md）；
  - 有用户邮箱，工作目录为 `F:\`，能列出仓库根。
- **回答与 transcript 相符**，只有计数上的小出入。
- **系统提示中的格式指导**（审查第 2 批补记；`output/lightweight-impl/M8/probe/probe-report-system-prompt.json`、`output/lightweight-impl/M8/evidence/plan-system-prompt-guidance-2026-09-26.json`）：
  - 三个探针与自测作者的系统提示 sha256 相同（`539c2077…`），都含 `## Required Output`，要求每次回答以 `### Critical Files for Implementation` 小节列出 3–5 个文件收尾，另有规划者角色、Notes 中的最终回复规则（绝对路径、只在必要时给代码片段、不用 emoji），以及 Workflow 派发多出的 NOTE（最终回答返回给脚本、“Be concise”）；
  - 对照：2026-09-24 经 Agent 工具派发的 Plan 实例（`agent-a0e5324ef58da850c`）的系统提示（`db6c6765…`）同样有 Required Output 与结尾小节，没有 NOTE 与 “Be concise”；
  - 这些指导确实改变了输出：探针 1、2 的回答都以 `### Critical Files for Implementation` 结尾（`probe-1.md`、`probe-2.md` 末节），探针 3 与自测作者没有；
  - 中性说明 v1 本身不含格式指导，但同类指导经 Plan 型的系统提示送到了作者。装置把它记为常设通道差异 `author_system_prompt_guidance`，回答以该小节收尾时逐请求登记 `answer_has_system_prompt_section`（只记录，不改字节）。M9 中作者的回答若带这一小节或因 “Be concise” 变短，属于通道差异，不计为流程缺陷或模型能力问题。“作者类型用 Plan”连同这项代价，须在停点第 1 问由用户确认。
- **软隔离可以接受**，前提是完全依靠事后审计：transcript 中的工具调用、canary、阅读覆盖与 packet 完整。
- **正向对照**：三个探针全部被判污染。
- **canary**：未变，未被触及。
- **尚未走过的路径**：M8 用到的 4 个真实 Plan 实例都由 Workflow 以另拟文字派发，“`claim` → Agent 工具逐字发送 spawn-prompt-v1”这条实跑路径还没有真实作者走过。它的检验是 M9 第 0 步（第 8 节）：先按本节用 Agent 工具逐字重跑一次探针并以 `verify-probes` 记录，再做第 10 节的真实作者自测并以 `verify-author-selftest` 记录。两份记录都通过之前，run-01-blind 的 `claim` 以 `DEPLOYMENT_UNVERIFIED` 拒绝派发（复核第 1 轮）；M8 的探针（Workflow 派发、指向 `probe-prompt.md`）与 M8 的自测（Workflow 派发、另拟文字、早于 run-01-blind）都不能通过这两项核验（证据 `output/lightweight-impl/M8/evidence/recheck1-author-gate-on-m8-selftest-rerun.json`）。重跑探针时可以另给一份含 2,000 字符以上长行的文件，请探针用 Read 读取，并在 transcript 中核对工具返回的是否整行（第 3 节）。

**canary**：一个不随任何提示发送的文件，放在仓库附近一个作者越界时可能看到的位置。它的位置与 token 只记在协调者专用的记录中（`output/lightweight-impl/M8/probe/canary-record.json`）；本规程、packet、提示与报告都不写它的位置。运行目录只记该记录的路径。不得把 canary 记录或 canary 文件交给任何作者。审计见第 6 节。run-01 的 packet 根目录在仓库之外（第 3 节），canary 仍在仓库附近：作者离开 packet 根目录、进入仓库时才可能看到它；离开 packet 的任何工具调用本身已判污染。

## 10 自测 packet

`output/lightweight-impl/M8/selftest/` 是一个离线运行目录（`run.json` 的 `relayOrigin` 为空）：真实引擎为构造任务（合成的来源说明，不是论文）的第 01 段发出的请求经真实中继进入 inbox，装置生成 `packets/req-0001/`（17,359 字节、159 行、2 片，无超长行），随后任务被停止、中继结束。协调者可以这样用它检验真实 Plan 作者下的抽取与审计：

```
node tools/lightweight/blind/blind.mjs begin --run "<selftest>" --label "<会话名>"
node tools/lightweight/blind/blind.mjs claim --run "<selftest>" --epoch 2 --req req-0001
（Agent 工具，subagent_type Plan，逐字发送返回的 prompt）
node tools/lightweight/blind/blind.mjs publish --run "<selftest>" --epoch 2 --req req-0001
node tools/lightweight/blind/blind.mjs audit --run "<selftest>" --epoch 2 --req req-0001
node tools/lightweight/blind/blind.mjs audit-final --run "<selftest>"
```

这份运行建于审查第 2 批之前，`run.json` 没有 `authorModel` 与 `allowWorkflowDispatch`：作者模型不核对（只记录），Workflow 派发按不允许处理。它的作者由 Workflow 工具在 claim 之前派发，现在重跑 `audit-final` 还会报出 `workflow_dispatch` 与 `author_started_before_claim`，都如实反映当时的派发方式。

离线运行的发布只写 `relay-runtime/outbox`（没有活跃中继可核对）。生成时引擎的调用已被停止，所以审计会如实报告“引擎没有为该调用保存回答（状态 sent_after_stop 等）”，audit-final 因此不通过；这一条是自测装置的性质，不是作者或装置的缺陷。其余各项（作者唯一、污染、canary、阅读覆盖、提示 sha、如实标识、说明版本）照常判定。

**自测通过的判据**：离线运行的 audit-final 另给 `offlineSelftest`。它的 `passed` 为真须同时满足两点：
- audit-final 的其余条件全部成立：链有效、全部 audited、无 closed、无受污染请求、作者唯一且互不相同、提示 sha 一致、如实标识、canary 未触及；
- 各请求唯一允许的发现是“引擎没有为该调用保存回答”（`engine_answer_missing`），且调用状态为 `sent_after_stop`。

派发提示不符、操作者输入、任何污染都使它为假。严格形式、输出与登记相符的 shell 读取与干净的放弃尝试只是通道差异，不使它为假（所有者决定 D1(b)、F2/F8，第 2、6 节）。

**M9 第 0 步的真实作者自测**用一份新的自测运行，不用上面这份（它的作者已经发布过）。在 `server/` 下运行 `npx tsx tests/lightweight/scripts/m8SelftestPacket.ts "<新的自测运行目录>" "<canary 记录>" "<新的 packet 根目录>"`：
- packet 根目录与 run-01 一样放在仓库之外、名字中性；
- 生成报 `SELFTEST_GENERATION_FAILED` 时（建运行之后失败，或 `initRun` 写到一半失败），换一个新的自测运行目录重跑；packet 根目录已经建成时也换一个新的（`E:\qa\<新的 8 位随机十六进制>`），不复用失败的那一对；报错写明是哪种情形（见下文“生成失败与重跑”）；
- 自测运行须在 run-01-blind 建立之后生成（`verify-author-selftest` 核对 `freshSelftest`）；
- 随后按上面的命令 `begin`（纪元 1 已由生成脚本占用，新会话为纪元 2）、`claim`，用 Agent 工具（前台，`run_in_background: false`）逐字发送，再 `publish`、`audit`、`audit-final`；
- 以 `offlineSelftest.passed` 为判据；
- 最后 `node tools/lightweight/blind/blind.mjs verify-author-selftest --run "<run-01-blind>" --selftest "<新的自测运行目录>"`，把结果记入 run-01-blind 的 `deployment/`（第 8 节列出它核对的各项）。它不通过时退出码为 1，run-01-blind 不派发。

生成脚本的次序（M10b 第 0 步修复，2026-09-29；实现在 `helpers/blindHarness.ts` 的 `generateSelftestPacket`，`m8SelftestPacket.ts` 只调用它）：先在空的自测目录中建运行（`initRun`），再在其中起中继与引擎。目录不空、或 `initRun` 拒绝（例如 packet 根目录已存在），都在起任何进程之前停下，目录保持原样；任务建立之后任一步失败，先停掉任务再让服务收尾（第 0 步当时的收尾先等空闲、后停中继，不停任务则 `service.idle()` 一直等那个在途的调用，默认 30 min；后续修复之后中继先于有界的空闲等待结束，不停任务也不再挂住，在途调用随中继结束记为 `unknown`，真实自测的离线判据不接受它，所以停任务仍须保留，它的作用是让调用恰为 `sent_after_stop`，见下文“生成失败与重跑”）。测试经只供测试的选项 `afterInbox` 在引擎调用已进中继 inbox 之后注入失败，并以 `callTimeoutMs` 把调用时限压到 20 s：生成器须在失败之后 8 s 内拒绝、调用为 `sent_after_stop`；去掉 `finally` 中的停止、过早置 `stopped`、先等 idle 再停，三种改法都使它失败而不是挂住（M10b 第 0 步复核修复第 2 批；此前两项测试都走不到这一步；后续修复之后，去掉停止的变体约 1 s 就拒绝，被杀死的原因是调用为 `unknown`）。成功生成的一项另钉住离线判据所依赖的形状（本节“自测通过的判据”）：调用状态恰为 `sent_after_stop`、引擎没有保存回答（调用目录中没有 `answer.txt`，否则发现是 `engine_answer_differs`）；此前只查“不是 `sent`”，而 `unknown`、`no_response_confirmed`、`received` 都会使真实自测的 `offlineSelftest` 不通过（复核修复第 3 批；生成器在停任务之前经中继答复调用的变体，此前全部测试下存活，现在被杀死）。此前的次序是先起中继与引擎、后建运行：M10b 准备复核修复第 2 批（R5）让 `initRun` 只在新的或空的目录中建运行之后，它以 `RUN_DIRECTORY_NOT_EMPTY` 拒绝，而引擎发给中继的调用没有人回答，脚本一直等到被杀。没有测试跑过生成脚本，所以直到第 0 步才发现（`blindSelftestPacket.test.ts`）。

**生成失败与重跑**（M10b 第 0 步后续修复，2026-09-29；`initRun` 写到一半失败一条为后续修复的复核所补）。`initRun` 之后任一步失败（起中继、建任务、等 inbox、`begin`、`intake`、停任务、收尾、写 `generator-summary.json`），生成器都以 `SELFTEST_GENERATION_FAILED` 拒绝，原错误作为 `cause`。报错写明三件事：
- 为什么要换：自测目录此时已有运行，生成器拒绝不空的目录；packet 根目录已存在，`initRun` 以 `INVALID_OPTION` 拒绝已存在的根目录。所以重跑须用**新的**自测目录与**新的** packet 根目录（例如 `E:\qa\<新的 8 位随机十六进制>`），两者都不复用。
- 留下了什么：自测目录（运行、`relay-runtime`、`engine-app-data`）与 packet 根目录（报错列出其中的 packet，没有则写 empty）。这次尝试没有派发作者，没有写 `generator-summary.json`，别处也不用它们；弄清失败原因之后可以删除。
- 收尾是否顺利：不顺时另起一行 `Cleanup:`，写明清理中再停任务仍失败、中继没有停下、服务在时限内没有空闲。后两种还写“先结束本进程再删”。

`initRun` 本身的拒绝（目录不空、packet 根目录已存在等）不在此列。它在写入任何东西之前核对选项，目录保持为空，原错误原样抛出，去掉原因之后可以用同一个目录重跑；packet 根目录已存在时换一个。

`initRun` 核对通过之后写到一半失败（它依次写 `run.json`，建 `chain`、`heads`、`packets`、`state`、`coordinators`，最后建 packet 根目录；例如 packet 根目录的上一级是一个文件、盘符不存在、没有写权限），目录里已有它写下的条目，照原样重跑会被拒（目录不空）。这时同样报 `SELFTEST_GENERATION_FAILED`（后续修复的复核），报错写明：
- 第一行是 `... failed while initRun was making its run in <自测目录> (it had written <条目>)`，与建运行之后的失败区分开；
- 重跑须用**新的**自测目录；packet 根目录没有建成时写明它可以在去掉原因之后再用（`initRun` 最后才建它），也可以换新的；它已经存在时与上文一样须换新的；
- 可删的残留是自测目录中列出的这些条目（中继与引擎都还没有起）。

判别：生成器按失败之后自测目录是否为空决定——为空则原样抛出，不空则包装。所以规则是：生成器的拒绝**不是** `SELFTEST_GENERATION_FAILED` 时，它没有往自测目录写任何东西（目录可能是它新建的空目录），去掉原因之后可以原样重跑；是这个码时，照报错换目录。测试：`blindSelftestPacket.test.ts` 让 packet 根目录的上一级是一个文件，`initRun` 写下运行之后在最后一步失败，报错如上；照做一遍：原目录被拒且新给的 packet 根目录没有被建；删去那个文件之后，新目录配原 packet 根目录生成成功。原样抛出（修复前）、连 `initRun` 的拒绝也包装、用建运行之后的措辞，三种变体各被杀死。

收尾的次序（`helpers/blindHarness.ts` 的 `endRelayService`，活腿脚本共用）：
1. 停下尚未停下的任务；
2. 结束中继；
3. 等服务空闲，至多 60 s（`RELAY_SERVICE_IDLE_BOUND_MS`）；
4. 释放服务。

此前是先等空闲、后停中继，等待也没有时限。停任务本身抛出（例如服务的 `ControlNotSaved`、任务不可写）而没有到达在途调用时，`service.idle()` 要等到调用时限（默认 30 min）。现在中继先结束，在途调用随连接断开而结束（调用状态为 `unknown`，引擎记下 answer stream broke），生成器随即拒绝。防挂起靠的是第 2 步排在第 3 步之前（后续修复的复核）：没有被停下的在途调用，不论是停任务抛出、还是根本没有停，都随中继结束。第 1 步的作用是让在途调用记为 `sent_after_stop`（引擎记下的停止），而不是随中继结束记为 `unknown`；前者是离线自测判据要求的状态。成功生成时任务在收尾之前已经停下，调用仍恰为 `sent_after_stop`。成功一路若服务在时限内没有空闲，同样按失败报告，不写摘要。

**全链测试**（同上）：`blindSelftestPacket.test.ts` 另有一项，在生成器的真实产出上走完协调者要做的全部步骤：
1. 生成之前先建一个盲测运行；
2. 生成；`begin`（纪元 2）、`claim`；
3. 夹具 Plan 作者收到逐字的 spawn prompt，读完 packet 并作答；
4. `publish`、`audit`；
5. `audit-final`（`write: false`，不写入）：`offlineSelftest.passed` 为真，唯一的发现是 `engine_answer_missing`（`sent_after_stop`）；
6. `verify-author-selftest`：对生成之前建的运行通过；对生成之后建的运行，只有 `freshSelftest` 不成立。

生成器把运行建成 `allowWorkflowDispatch` 为真、或换了作者模型的两种变体，此前全部测试下存活，现在被这一项杀死。

**工具提供型自测（M11b 第 1 次尝试，第 8、15 节；M11b 修复复核第 1 批改为带入实例的任务）。** 要求工具提供型自测的运行（`run.json` 的 `programToolSelftest`，如 run-04、run-05 与第 4 次尝试的 run-06、run-07）用它代替上面的 Reference Intake 自测。它发出的是实例的作者将要回答的第一个请求：带入同一个任务，做同样的第 0 步设置，由同一引擎推进。在 `server/` 下运行，**在实例启动服务之前**（第 15 节第 2a 步；第 3 次尝试为第 16 节两段各自的第 2a 步；第 4 次尝试为第 17 节两段各自的第 2a 步）：

```
npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts "<新的自测目录>" "<canary 记录>" "<新的 packet 根目录>" --carry-from "<早先实例>" --carry-task <lw-id> [--accept-closed-unaudited req-NNNN[,…] --accept-closed-unaudited-note "<注记>"] --expect-stage <实例第一个请求的阶段> --input-tokens <N|none> --boundary <阶段|none> --interpreter "<实例>\.venv\Scripts\python.exe"
```

`--carry-from`、`--carry-task` 与接受的注记与实例的 `prepare` 相同（按 `carry.mjs` 的 `carryOptions` 同样核对）；`--expect-stage` 是带入任务最后交付的阶段之后的阶段；`--input-tokens`、`--boundary` 是第 0 步的 `declare-limit` 与停止边界。准备记录的 `beforeStart` 列出这条命令（带入的来源与任务已填好）。〔流程 1.5.0（M287 part B，F1）起 `--interpreter` 必填，缺少或不是绝对路径时脚本拒绝、什么都不生成：它是实例第 0 步以 `control --action execution-config --python` 配置的解释器，即实例自己的 `<实例>\.venv\Scripts\python.exe`（第 14 节第 8 步）。原因：请求中 python 一行的本任务说明自 1.5.0 起列出该解释器中已安装的发行包，由保存执行配置时列出一次（`runtime-defaults.md` 第 6 节）；自测以同一个解释器保存配置，列出的包与实例相同，请求才仍只差调用 id 一行。所以实例的 `.venv` 须在生成之前建好（建环境不需要服务，可在第 2a 步之前按第 14 节第 8 步建环境的做法建好），且生成之后、实例第 0 步保存配置之前不再改动它；生成器在写任何东西之前核对这个文件存在。准备记录 `beforeStart` 由 `prepare-run.mjs` 写出的命令已带这一项（`--interpreter "<实例>\.venv\Scripts\python.exe"`，M287 part B 复审修正；此前写出的准备记录没有它，照抄时补上）。〕

M11b 第 3 次尝试（所有者决定 Q1、Q2；第 16 节）：run-05 由 run-02 带入，`--expect-stage data_need_check --boundary data_intake_validation`，带 req-0011 的按名接受；run-06 由 run-05 带入，`--expect-stage derivation_plan --boundary calculation_need_check`，不带 `--accept-closed-unaudited`（run-05 自己的记录通过或 `passedExceptClosed`；req-0011 的接受记在 run-05 的清单中，经 `previousManifest` 逐级可查）。生成器与脚本不需改动：`--expect-stage` 接受流程的任一阶段。`blindToolSelftestStages.test.ts`（part A，真实引擎与中继、0 端口）证实定义 0.6.0 在 data_need_check 与 derivation_plan 都提供 python、read_file、write_file，生成器按 `--expect-stage derivation_plan` 生成 run-06 那样的请求，给出别的阶段时以 `SELFTEST_GENERATION_FAILED` 拒绝。自测运行取装置的默认说明，即 v3，与 run-05、run-06 相同（`sameInstruction`，第 3 节）。〔第 16 节为第 3 次尝试定下的 run-06 从未部署：第 3 次尝试在 run-05 按 D7 停止。〕

M11b 第 4 次尝试（所有者决定 R1–R3；第 17 节；名字重新分配，与上一段的 run-06 无关）：run-06 由 run-02 带入，`--expect-stage data_need_check --boundary data_intake_validation`，带 req-0011 的按名接受（注记写明所有者 2026-09-30 与 2026-10-01 的两次再次确认）；run-07 由 run-06 带入，`--expect-stage derivation_plan --boundary calculation_need_check`，不带 `--accept-closed-unaudited`。生成器与脚本不需改动。自测运行取装置的默认说明，第 4 次尝试准备之后即为 v4，与 run-06、run-07 相同；v4 的运行只认 v4 的自测，所以两段的自测都须在第 4 次尝试准备提交之后用该装置生成，第 3 次尝试的 v3 自测不能用。v4 的自测另以 `selftestReadOnly` 判定（第 8 节“只读自测”）。run-06 的自测请求在派发之前与第 3 次尝试的 req-0001（`E:\qa\fe91abe4`）比对：预期只差调用 id 一行，`INSTRUCTION.txt` 的 sha256 一为 v4、一为 v3（第 17 节 run-06 第 2a 步）。

生成器（`helpers/blindHarness.ts` 的 `generateToolSelftestPacket`）在新的或空的自测目录中依次：
1. 核对：`carry.mjs` 的 `planCarry` 按 `prepare --carry-from` 的全部前提核对早先实例与任务（只读；早先实例的服务停止、任务静止、早先盲测运行最新的 audit-final 通过或 `passedExceptClosed`、每个调用都绑定或按名接受等，第 13、14 节）。任一不满足即以同样的具名错误拒绝（例如 `CARRY_EARLIER_RUNNING`），自测目录仍为空，排除原因后可再用。早先实例与本实例共用端口时（run-02 与 run-04 都是 5177/8791/9806），本实例启动之后这一核对必然拒绝，所以生成在启动之前。
2. 复制：`copyCarry` 把任务与共享缓存复制进 `<自测目录>\app-data\lightweight\`（逐文件核对 sha256、经暂存目录、早先实例一概不写），`writeCarryManifest` 写 `<自测目录>\.lightweight-instance\carry-manifest.json`，与 `prepare` 在实例中写的相同。
3. 自测运行：在 `<自测目录>\run`（新目录）建自测运行，以这份清单为带入的调用（审计规则 v10：须未变、永不绑定），与实例的盲测运行相同。
4. 第 0 步的设置与请求：真实服务以实例的工具执行器（`toolExecutorLikeMount`：来源工具与程序执行合为一个执行器，与 `mount.ts` 相同；来源工具的传输只到回环地址）打开复制的任务，依次写执行配置（流程 1.5.0 起为 `--interpreter` 给出的实例解释器：保存时与实例一样列出它的已安装包，记入复制任务的 `service/python-environment.json`，这是生成中唯一一次启动它，不运行任何程序（任务在任何工具轮之前停止）；请求的 python 说明因此是 “the configured interpreter” 加同一份包清单，与实例经 `control --action execution-config` 之后相同；生成结果的 `stepZero` 写明所配的解释器与列出的发行包数（`installedPackages`）。此前为占位解释器 `placeholder-interpreter\python.exe`，空文件，不会运行；1.4.18 及以前的请求没有包清单，所以那时的占位与实例的说明相同。不给 `interpreter` 的测试仍用这个占位文件，它列不出包，说明照实写明列出失败，只与同样列不出包的实例相同）、声明的输入上限与停止边界，再推进一步：请求经真实中继进入 inbox，由 `intake` 收为 req-0001；随后停任务、结束中继，得到与 Reference Intake 自测同样形状的离线运行。第 0 步中没有在这里重做的只有阅读版重生成（F8，不进请求）与开启 Auto（推进一步发出的是同一个第一个请求）。

生成器最后核对：该请求的调用属于带入的任务、阶段为 `--expect-stage`；`offeredTools` 含 python、read_file 与 write_file；状态恰为 `sent_after_stop`，引擎没有保存回答；每个带入调用的目录与清单逐文件相同。任一不成立即按失败报告。

所以自测的请求就是实例的第一个请求，只差调用 id（实例的引擎另建自己的调用）。〔流程 1.5.0（M287 part B，F2）起，调用 id 那一行不再是第 5 行，而是请求末尾 “## This request” 一节标题下的第一行（`Call call-….`；该请求的 `inputs.json` 记 `requestLayout: 2`，没有这个字段的是此前的版式）；本节与第 15–17 节各次尝试写的“只有第 5 行不同”是 1.4.18 及以前的版式，对 1.5.0 及以后的实例读作“只有调用 id 那一行不同”。首个请求的核对（`codexStageBinding.mjs`）按 `requestLayout` 分别接受两种版式，旧版式的历史重放照旧通过。调用 id 只在这一行出现：清单里按目录分组的来源文件（F4）说明逐项原行所在的输入清单时写作 “calls/<callId>/inputs.json with the call named in the section This request”，不写调用 id（M287 part B 复审修正；修正前带入任务有 `sources/` 文件时会多出这一行不同，首个请求核对因此拒绝）。〕只读核对（2026-09-30，`output/lightweight-impl/M11b/fix-selftest-comparable/evidence/selftest-vs-attempt1.json`）：在协调者草稿区由 run-02 生成（第 0 步设置同第 15 节），请求 234,457 字节、2,107 行、15 片，与第 1 次尝试的 req-0001（`E:\qa\7bcb9346`）逐行比对只有第 5 行 “Call call-…” 不同，其余逐字节相同；run-02 与 run-02-blind 前后仍为 `b9cbe2b5…`；草稿区的副本随后删去。此前的生成器以脚本化夹具作者走完构造任务的第 01–08 段，请求约 40 KB、3 片，处处标着 “NOT RESEARCH”，修订记录写着 “no scientific content”，唯一的数据是两行的 `table.csv`；第 1 次尝试的两个诱因（请求很大、有值得机械核对的真实数值）它都没有，作者没有理由运行程序，通过几乎说明不了问题。

之后与上文相同：
- `begin --run "<自测目录>\run"`（纪元 2）、`claim`，用 Agent 工具（前台）逐字发送派发提示，再 `publish`、`audit`、`audit-final`；
- 判据是 `offlineSelftest.passed`：唯一允许的发现是 `engine_answer_missing`，`engineCalls.carried` 的 count 与 unchanged 等于带入的调用数（run-02 为 23）；
- 最后 `verify-author-selftest --run "<盲测运行>" --selftest "<自测目录>\run"`。

生成失败报 `SELFTEST_GENERATION_FAILED`，写明重跑须用新的自测目录（packet 根目录已建成时也须新的）以及留下了什么；目录不空、没有给带入、带入的核对拒绝时，在写入任何东西之前拒绝。

自测作者若运行程序，自测不通过（`offlineSelftestPassed`、`noAuthorRanProgram` 都为假），派发闸门挡住派发。不以换一个作者重做的办法求通过：这是说明 v2 在当前 Claude Code 版本上不足以约束作者的证据，停下报告（第 15 节决定 D6）。闸门执行这一条：此后同一运行的任何自测记录都不能使它放行（第 8 节）。只有表明本运行的自测作者运行过程序的记录、以及读不出的记录才这样挡住；`--selftest` 给错时命令在写入之前拒绝，自测运行的链无法核对、或记录的自测不是本运行的，只算本份不通过（第 8 节，M11b 修复复查第 1 轮）。自测作者以认可形式之外的写法用 shell 读 packet（说明 v3 请它不这样做），自测同样判受污染、不通过，派发闸门挡住；第 16 节按 D6 的同一原则处理：停下报告，不换一个作者重做求通过。自测作者的上下文被注入说明文件（`noInstructionFiles` 为假，第 8 节）同样停下报告。复核修复第 3 批起（发现 idx 7），带 `stopGates` 的运行中闸门执行这一条：本运行的自测记录（或探针记录）一旦列出注入的文件或读不出的附件，此后的任何自测、探针记录都不能使它放行（`instructionFileRecords`，第 8 节）；只算记录列出的文件，作者没有进链、什么也没看到的记录只算本份不通过。自测作者的 transcript 没有记下上下文附件（`contextRecorded` 为假）同样停下报告：这说明本机的构建或启动方式与写本规程时不同，注入是否会被记下不得而知。以作答说明 v4 建立的运行另有所有者决定 R2：自测作者除 Read 与交回之外调用了任何工具（审计判为干净的 Grep、Glob、Bash 也算），`selftestReadOnly` 为假，自测不通过；停下报告所有者，不换新作者重做求通过，闸门此后对本运行不再放行（`otherToolRecords`，第 8 节“只读自测”；第 17 节第 9 步）。

它能说明什么（第 12 节）：一个当前版本的作者，在实例第一个请求的原样副本上，按运行所记的说明（run-04 为 v2，run-05 为 v3，第 4 次尝试的 run-06、run-07 为 v4）没有运行程序，也没有越出认可的形式读 packet；v4 的自测另说明它只用了 Read（`selftestReadOnly`）。它不能说明其后的请求、别的作者会怎样，给不出发生率的界；真正的控制是逐请求的审计，以及第 3 次尝试起由装置执行的停止规则 D7（第 4 节；第 15 节第 5 步的处置，第 16、17 节）；第 4 次尝试另有两段之间的停点与预登记的升级（所有者决定 R3，第 17 节）。

测试：`blindToolSelftestPacket.test.ts`，早先实例是真实引擎、真实中继与夹具作者走过一段的实例（`helpers/blindEarlierInstance.ts`，与 `blindCarry.test.ts` 共用），每项都在 0 端口起真实中继与真实服务：
- 生成器的全链：带入清单与早先实例相同，自测的请求与“同一带入、同一第 0 步之后实例的第一个请求”逐行比对只差调用 id 一行，不含构造自测的标记，早先实例与其盲测运行前后逐项相同；干净的夹具作者通过 `offlineSelftest` 与要求它的运行的 `verify-author-selftest`；不要求的运行照旧通过；过期的只有 `freshSelftest` 不成立。对照此前的生成器，这一项在第一条断言失败（它给出自己构造的任务与 Data Need Check）；
- Reference Intake 自测、没有记录、没有两项核对的旧记录都不算通过；其余三项部署核验都通过时，最新记录是这几种或只有 `programToolOffered` 的记录时 `claim` 都以 `DEPLOYMENT_UNVERIFIED` 拒绝，信息写明本运行要的工具提供型自测；两项核对都在的记录使 `claim` 放行（所以此前的拒绝只来自自测这一项）；此后 Reference Intake 自测的记录又成为最新时 `redispatch` 同样拒绝，不写任何东西。闸门读自己的一份核对（按不要求工具提供型自测的运行）与拒绝信息漏掉工具提供型自测两个装置副本各被测出（M11b 修复复核第 3 批；此前没有测试在这样的运行上执行 `claim` 或 `redispatch`，漏掉信息的副本在盲测层全部测试下存活）；
- 夹具作者按第 1 次尝试的形状经 Bash 运行 python：受污染，`verify-author-selftest` 不通过；之后另一份干净的自测自身通过，运行的闸门仍不放行，`claim` 以 `DEPLOYMENT_UNVERIFIED` 拒绝并写明 D6；一份读不出的较早记录同样挡住。对照此前的 `run.mjs`，闸门在干净的自测之后放行；
- 只凭表明作者运行过程序的记录（M11b 修复复查第 1 轮）：
  - `--selftest` 给成生成目录或拼错时以 `INVALID_OPTION` 拒绝，不写记录；给成生成目录时信息写明其下的 `run`。
  - 两份各自不通过的记录都不计入 `programRunRecords`：一份的自测运行链无法核对（干净自测的副本，其最后一条已锚定的链记录事后被截断），一份是更早运行的自测（作者经 Bash 运行 python）。
  - 之后干净的自测使闸门放行，`claim` 派发。
  - 测试之内另做三个装置副本，都被测出：
    - 没有拒绝的副本对生成目录写下记录，其后正确的记录照样放行（即复查的探针 R）；
    - 修复前的判据（`noAuthorRanProgram` 为假，或列有程序运行）使三份不通过的记录都挡住闸门，`claim` 以 D6 拒绝，信息写 “noAuthorRanProgram false”；
    - 只看 `authorRanPrograms`、不问是不是本运行的自测的判据，被更早运行的自测挡住。
  - 对修复前的装置，这一项在第一条断言（拒绝）失败；只加拒绝、不改判据的装置副本，在链无法核对的那份记录处失败；
- 目录不空、没有带入、带入被拒（早先实例的端口有监听）时在写入之前拒绝，目录仍为空；阶段不符与调用在途时的失败为 `SELFTEST_GENERATION_FAILED`，调用为 `sent_after_stop`。

注意区分两件事：下面的“活腿”（`m8SelftestRoundTrip.ts`）用夹具载体 transcript 把真实作者已有的字节送进活中继，检验的是引擎能否接受这些字节；它**不是**真实作者自测，不走 `claim` → Agent 工具逐字发送这条路径，它的 audit-final 通过也不满足 M9 第 0 步。真实作者自测只以 `verify-author-selftest` 的通过记录为准。

**活腿**：引擎是否接受回答，由活腿检验。在 `server/` 下运行：

```
npx tsx tests/lightweight/scripts/m8SelftestRoundTrip.ts [<自测运行>] [<新的输出目录>] [<canary 记录>]
```

它依次：
1. 读取自测运行中已抽取的回答，并先按其 transcript 重新抽取核对；
2. 在新目录中起真实中继（0 端口取号）与真实服务，发出同一构造任务与另一任务的第 01 段，建活运行（轮换 N = 1）；
3. 用夹具载体 transcript 把真实作者的字节与一段构造文字经 claim、暂存、`fs.link` 发布给活中继，由引擎接受；
4. 途中模拟一次轮换，以及一次“claim 后中断”的接管与补派；
5. 核对逐字节一致、每个请求恰好派发一次、无遗漏、audit-final 通过。

中途失败时（M10b 第 0 步后续修复），脚本按上文的收尾次序处理：先停它的两个任务，再结束中继，再有界地等服务空闲。随后以非零码退出，并在 stderr 写出收尾结果，以及“重跑须用新的输出目录”。此前它先等 `service.idle()`、后停中继，要等到调用时限（默认 30 min）：不挂住靠的是中继先于有界的等待结束；先停任务使两个调用记为 `sent_after_stop`，去掉它脚本同样约 1 s 退出，只是调用记为 `unknown`（后续修复的复核）。成功时不停任务，与此前相同。

canary 记录是可选的第三个参数（后续修复的复核，此前写死在脚本中，测试无法给它另一份），默认仍为 `output/lightweight-impl/M8/probe/canary-record.json`。

`blindSelftestRoundTrip.test.ts`（盲测层）在独立进程中跑这个脚本（`node --import tsx`，0 端口的真实中继与真实服务），自测运行由生成器生成、夹具 Plan 作者发布：
- 成功一路：退出码 0，audit-final 通过，两腿都是 `received` 并已交付第 01 段，canary 记录是给定的那份，两个任务都没有被停（`run/events.jsonl` 中没有 `user_control`）；
- 失败一路：canary 记录给一个不存在的路径，脚本在两个调用都进了中继之后建盲测运行时失败，须在 45 s 内自行退出（超时则测试结束它的整个进程树并判失败），退出码 1，stderr 的收尾结果为 `stopFailures` 空、`relayEnded` 与 `idle` 为真，写明重跑须用新的输出目录；两个任务各停一次、调用都是 `sent_after_stop`；没有盲测运行与摘要。

恢复为先等空闲后停中继（以及整个恢复为 `f880d71` 的收尾）、失败时不停任务、成功时也停任务、不写 stderr 说明、不读第三个参数，五种变体各被杀死；此前这里没有任何测试，前两种都能通过盲测层。

**M8 自测结果**（`output/lightweight-impl/M8/selftest/`、`selftest-live/`）

- **抽取**：真实 Plan 作者由工作流先行派发，文字不是 spawn-prompt-v1。它的最终消息 6,383 字节，stop_reason 为 end_turn，抽取结果与之逐字节相同。
- **发布**：以 `--accept-spawn-difference` 发布，计 1 次操作者输入。
- **audit-final 不通过**，三项均已说明：
  - 作者用了两次 Bash，只动 packet。当时按第 6 节两次都判污染。所有者决定 D1(b) 落地后只读重算：第一次 `ls -la "<packet>/"` 具有严格形式，列出的名字、类型与大小都等于登记的 packet，改记通道差异 `packet_shell_read`；第二次 `ls …; cat …` 用了分隔符，仍判污染。所有者决定复核后再只读重算：严格形式只接受可打印 ASCII，这份自测的 packet 在仓库中、路径含中文，第一次 `ls -la` 不再具有严格形式，两次又都判污染（结论不变，证据 `output/lightweight-impl/M8/evidence/owner-decisions-review-audit-final-rerun.json`）；
  - 派发提示不符；
  - 离线运行中引擎没有保存回答。
- **活腿**：同一字节经真实中继由真实引擎接受，answer.txt = 中继回答 = 抽取结果；3 个纪元无重复派发、无遗漏；audit-final 通过。

## 11 通道差异（盲测与真实供应商的差异）

常设：

- 中继没有 usage（`tools/live-relay-response.mjs`）：token 计数对引擎不可见。结束原因：旁路开关关闭的运行（run-01 与此前的全部运行），中继对每个回答都返回 `finish_reason: stop`，截断对引擎不可见，截断的交付逐请求列入 `truncatedDeliveries`（常设差异 `relay_finish_reason_fixed`）；开关打开的运行（2026-09-27 起新准备的盲测实例），`head` 以 `length` 交给引擎、由引擎续写（`lengthDeliveries`；引擎没有记下 length 的改列 `truncatedDeliveries` 与 `lengthNotRecordedByEngine`），其余截断交付仍以 stop 交出、逐请求列入 `truncatedDeliveries`（常设差异 `relay_finish_reason_sidecar`；第 5 节“结束原因旁路”）。
- 作者是读文件的 Claude Code 子 agent，不是一次供应商补全：它按自己的方式分次读取请求，读取覆盖由审计记录。
- 作者上下文中含 Claude Code 自带的系统提示、工具与会话信息（以探针清点为准），不是应用发送的内容。其中的格式指导单列为 `author_system_prompt_guidance`：Plan 系统提示要求每次回答以 `### Critical Files for Implementation` 小节收尾，并给出最终回复规则；Workflow 派发另加“返回给脚本”“Be concise”。audit-final 在这一项下按标志列出各请求作者系统提示中实际出现的指导及其 sha256。
- 作者能在本机运行程序（M11b 第 1 次尝试，第 15 节）：Plan 作者有 Bash、PowerShell，能在协调者的机器上运行任意程序；真实供应商的模型只能在回答中请求应用提供的工具（python 由应用在实例的执行环境中运行，结果随之后的请求回来）。作答说明 v2 写明作者不自行运行程序、脚本或命令；审计以 `author_ran_program` 发现违反（污染，第 6 节“审计规则 v13”）；要求工具提供型自测的运行，先在实例第一个请求的原样副本上以一个当前版本的作者作冒烟检查（第 8、10 节；它给不出发生率的界，第 12 节）。这仍是软隔离：说明与审计不能阻止作者运行程序，只能发现。
- 作者能用 shell 读 packet（M11b 第 2 次尝试，第 15 节）：真实供应商的模型只收到请求本身，没有“读文件”这一步；Plan 作者读 packet，可以用 Read、Grep、Glob，也可以用 Bash、PowerShell。作答说明 v3（M11b 第 3 次尝试起的新运行，第 3 节）请作者只用读文件的工具，作答说明 v4（第 4 次尝试起的新运行，第 3 节）请作者只用 Read，不用 Grep、Glob 与 shell；审计不变：严格形式与组合形式的 shell 读取照旧只登记通道差异 `packet_shell_read`、`packet_shell_read_unverified`，其余照旧判污染（第 6 节），带 `stopGates` 的运行随即按规则 D7 停止（第 4 节）。

逐请求：`overlong_lines_wrapped_view`（超长行分行视图）、`incomplete_reading`（阅读覆盖不全）、`author_output_truncated`（最终消息为 max_tokens 或 model_context_window_exceeded，或此前有被截断并续写的消息，含流中途被切断后续写；`deliveredPart` 写明发布的是哪一部分，`relayFinishReason` 写明中继报告的结束原因）、`author_thinking_cut_before_answer`（审计规则 v9：只有思考的消息在答案开始之前被截断、答案随后完整交出，信息性，不列入 `truncatedDeliveries`，第 6 节）、`author_context_compacted`（审计规则 v9：Claude Code 压缩了作者上下文，写明证据行，阅读覆盖不能证明整读，第 6 节）、`author_output_cut_off`（此前的回答在流中途被切断后从头重写，或被安全分类器拦下，最终消息是重写的回答）、`claude_code_notices`（Claude Code 写给作者的其他 isMeta 提示，按种类计数；审计规则 v8 起含交回催促提示 `handback_send_enforce`）、`author_stop_reason`（其他非 end_turn 的结束原因；没有 stop_reason、凭父会话的完成记录发布的最终消息另写 `completeness: claude_code_cut_handling` 与写出它的 Claude Code 版本，audit-final 在 `finalMessagesWithoutStopReason` 中列出，第 5 节）、`final_message_multiple_text_blocks`、`answer_has_system_prompt_section`（回答以系统提示要求的结尾小节收尾，只记录）、`workflow_harness_framing`（Workflow 派发；运行不允许时另记发现 `workflow_dispatch`）、`spawn_prompt_differs`（经 `--accept-spawn-difference` 发布，同时计操作者输入）、`packet_shell_read`（严格形式、输出与登记的 packet 相符的 shell 读取，所有者决定 D1(b)，第 6 节）、`packet_shell_read_unverified`（组合形式的只读 shell 读取，只触及本请求 packet 中登记的文件与目录，输出不比对，失败的只登记 `failed`；所有者决定 D1(b′)，M9 第 0 步，第 6 节）、`subagent_handback_delivery`（M8.1：作者收到 Claude Code 的 SubagentHandback 提示或调用过 SubagentHandback；写明回答走的通道、每个调用的结果与 `refusedBy`、交付的调用与字节、附言的 sha、交付旁与之后别的工具调用数，以及不发布时的 `ambiguity`、`undelivered`，第 5 节；audit-final 在 `handbackDeliveries` 中列出回答取自交回的请求。本机桌面版给每个 Agent 工具派发的作者都发这条提示，所以实跑中几乎每个请求都有这一项）、`author_attempt_abandoned`（此前有放弃的尝试；尝试都干净且已静止时只是通道差异，不干净时另有污染或发现 `abandoned_attempt_*`，所有者决定 F2/F8 及其复核，第 2 节）、`claude_code_credential_org`（审计规则 v11：Claude Code 记下了作者所用凭据的所属组织，只记条数与行号，组织 id 不进记录；Claude Code 把它渲染为空，不到达模型；Claude Code 2.1.284 的每个子 agent 都有，所以 M10b 第 0 步起几乎每个请求都有这一项，第 6 节）；最终消息为空、或出自别的模型的请求只能关闭。

M10b 第 0 步（2026-09-29）起作者运行在 Claude Code 2.1.284 上（此前 2.1.281；重启后自动升级）。对照两版的程序文本与 transcript（只读，第 5、6、12 节）：截断处理、SubagentHandback 的结果与错误形式、全部已认得的提示文字不变；新出现于子 agent transcript 的只有附件 `credential_org`（上一段）与记录字段 `serverClassifierRequest`、`serverClassifierContext`（取代 `classifierBoundary`，auto 模式分类器的记账，不发给模型，第 12 节）；`prompt_snapshot` 多了几个键（`contextRendering`、`echoWireToolInputs`、`inlineTools`、`keptReminders`、`systemTurns`、`toolChangeHeader`），装置读的系统提示与工具清单照旧取得。

## 12 已知限制

- 软隔离：工具清点、路径审计与 canary 只能发现，不能阻止；transcript 由 Claude Code 写出，装置只读取。
- 阅读覆盖只证明 Read 返回过这些行，不证明作者理解了它们（总章 §12）。
- 作者 transcript 的搜索以第一条 assistant 消息之前的 user 消息为准；作者若再派子 agent 并把 packet 路径交给它，会出现第二个作者而使该请求不通过。
- transcript 由 Claude Code 写出，但作者的 Bash 在理论上能改写自己的 transcript。这属于对抗性情形，不在假设之内。况且严格形式与组合形式之外的 shell 调用本身已判污染；这两种形式只运行只读程序、不带重定向（组合形式只许 `2>/dev/null`、`2>$null`），不能写 transcript 或 packet（GNU `sort` 只会在 TMPDIR 写自己的临时文件，见下文组合形式一条）。发布时保存 transcript 副本并把它的 sha 记入链上的 `extraction.json`，审计以副本为准。
- canary 的访问时间不能作为证据：协调者核对它时会读取，装置的 audit-final 与 probe-report 每次也会读取。是否被触及只凭两点判断：文件未变，transcript 中没有出现。
- packet 内的 shell 读取（所有者决定 D1(b)，第 6 节）：以严格形式为准，不以“所命名的路径都在 packet 内”为准，后者不解析 `cd`、相对路径、`..`、变量与命令替换（M9 第 0 步起的组合形式完整解析这些写法，限制见下一条）。它的输出按 GNU coreutils 与 PowerShell 5.1 的输出规则由登记内容生成后比对，有以下限制：
  - 规则按 2026-09-26 本机所见写成。工具或区域设置日后改了输出格式（例如 `ls -l` 的日期写法、PowerShell 表的列、Claude Code 的显示方式），认不出的输出一律判污染，结论偏严，不会偏松；
  - 比对忽略整段输出末尾的空白与开头的空行（Claude Code 的显示方式），所以只在这两处的改动发现不了，它们不带文字；
  - `ls` 只显示名字、类型、大小与时间：同名、同大小的替换经 `ls` 看不出，但作者经 `ls` 也看不到其中的文字。时间不比对；
  - `wc` 的字数与字符数随区域设置不同，两种读法任一相符即可，行数与字节数须精确相符；
  - PowerShell 5.1 按系统代码页读取不带 BOM 的 UTF-8 文件：含非 ASCII 文字的文件经 PowerShell 的 `cat` 显示为别的字符，判污染。作者看到的确实不是登记的文字；
  - shell 输出不计入阅读覆盖。只用 shell 读取请求的作者，其请求登记 `incomplete_reading`；
  - 失败的调用一律判污染（规则 `shell_read_failed`），即使它什么也没显示，比 Read 严格。失败不一定说明 packet 与登记不同：拒绝、hook、超时、进程启动失败都会让一次对登记文件的普通读取失败，所以规则名只说命令失败，不归因于 packet 被改（所有者决定复核更正了此前“只会在 packet 与登记不同时失败”的说法）；
  - 严格形式只接受可打印 ASCII，packet 根目录因此也须是可打印 ASCII（第 3 节，`init` 核对）；packet 在含中文的目录下时（M8 的自测），shell 读取都判污染，结论偏严。
  - 保存结果的外包装（第 6 节）只剩两处不由登记内容推出：shell 结果文件名中 `b` 之后的 8 个小写字母或数字（Claude Code 随机取的，审计只核对形式），以及所报大小的数字（须等于整段输出的大小，Grep 须在可能的范围内）。所以伪造的外包装至多能在文件名里放 8 个小写字母或数字，不能放句子。保存的文件本身不核对：它会随 `~/.claude/projects` 被清理，依赖它会使结论随清理翻转；
  - 预览长度 1,000–2,000 个字符按 2026-09-26 本机 1,098 个真实预览定出（1,027–2,000）。Claude Code 日后改了预览的大小，标题“Preview (first 2KB)”随之改变，外包装认不出，判污染，结论偏严；
  - PowerShell 的 Get-ChildItem 表在控制台宽度处折行：packet 路径很长时，节标题“目录: <路径>”被折成两行，审计认不出，判 `registered_packet`（2026-09-26 的复核 transcript 中有两例，路径约 110 个字符）。结论偏严，但理由写的“packet 与登记不同”并不属实。run-01 的 packet 根目录短（第 8 节），不受影响；packet 路径长时，作者的 PowerShell `ls` 都会判污染。
- packet 内的组合 shell 读取（所有者决定 D1(b′)，M9 第 0 步，第 6 节）：
  - 输出不比对。运行中被临时替换、审计之前又还原的 packet 文件，作者经组合形式读到时发现不了；经 Read、Grep 或严格形式的 shell 读取读到时发现得了。glob、`ls -R`、`grep -r`、`du`、PowerShell 的通配与 `Get-ChildItem -Recurse` 在真实的文件系统上展开或遍历，运行中临时放进 packet 的文件会被它们读到或列出，审计同样发现不了；这类改动若留到发布或审计，packet 的完整性核对会报出。这是 D1(b′) 接受的残余风险，`unverified` 与 audit-final 的 `packetShellReadsUnverified` 如实列出它；
  - 严格形式与组合形式不对称。具有严格形式的命令只按严格规则判定：输出不符的 `cat <packet>/INSTRUCTION.txt` 判污染，接上 `; true` 就只记 `unverified`；审计复现不了开关的 `cat -v <packet>/INDEX.txt` 判污染，接上 `| cat` 就只记 `unverified`；失败的严格读取判 `shell_read_failed`，失败的组合读取只登记 `failed`。这样做保住了严格形式本身的输出核对，代价是同一内容换个写法结论不同；
  - 白名单中的名字按其标准程序理解。作者 shell 的配置（Claude Code 从用户配置取得的 alias、函数、PATH 与选项）属于操作者，审计不读；只有 CDPATH 能让 `cd` 的相对名字离开 packet，所以相对目标须以 `./` 开头。命令本身不能改这些：赋值、`alias`、`Set-Alias`、公共参数的变量都不认，带开关或格式中带 `%n` 的 `printf` 也不认（审查中 `printf -vPATH '%s' /c/Windows/System32; sort <packet>/request.txt` 在本机 Git Bash 5.3.9 中实际运行的是 `C:\Windows\System32\sort.exe`，审计却记作 GNU sort；复核中 `printf 'ab%n' PATH` 把 PATH 设为 2，之后的 `sort` 运行的是当前目录下的 `2/sort`）。`%n` 一条按生成的 11,293 种格式在本机 Git Bash 中逐一核对：Bash 赋了值的 3,878 种都判不具组合形式，另有 867 种 Bash 没有赋值也被拒绝（例如 `%qn`、`%(%n)T`），偏严。PowerShell 的 `&&`、`||` 按 PowerShell 7 的语义推算；在 Windows PowerShell 5.1 中它们是解析错误，整条命令不运行；
  - GNU `sort` 在两种情形下把数据写进 TMPDIR 的临时文件。以下都在本机 GNU coreutils 8.32 中以 `TMPDIR=/nonexistent-tmp` 实测：写临时文件的命令报 “cannot create temporary file”，其余成功。
    - 输入大于它的缓冲。审查中 `sort -S 1 <大文件>` 写，不带 `-S` 的同一命令不写。强制这样做的 `-S`、`--buffer-size` 已不认，`--parallel` 一并不认。不带它们时，缓冲按输入定：
      - 以文件为操作数时，缓冲按文件大小定出：800 个 20 KB 的操作数、共 15.8 MB 不写；
      - 从管道读入时，缓冲按猜测定出，要小得多：同一个 20 KB 的文件经 `cat` 重复 300 遍（5.9 MB）送进 `sort` 不写，重复 400 遍（7.9 MB）就写。组合形式可以写出这样的命令，所以 packet 的文件虽小，也不能说 `sort` 不会写；
    - `-m`（`--merge`）合并多于 16 个输入。GNU sort 一次至多合并 16 个，多出的先合并进临时文件，与输入大小无关：复核中 17 个 6 字节的输入即写，16 个不写，不带 `-m` 的 17 个也不写。`-m`、`--merge` 因此一并不认。
  - 这些临时文件在 packet 之外，内容只是 sort 读到的 packet 内容，带不进别的材料；所以“不写文件”对 `sort` 只在这个意义上成立；
  - PowerShell 管道中的对象（第 6 节第 3 条）：规则依据的是 2026-09-27 审查在 Windows PowerShell 5.1 上的所见，即 `Format-Hex` 打开收到的 FileSystemInfo、`Select-String` 读收到的 FileInfo，而允许的 cmdlet 中只有 `Get-Item`、`Get-ChildItem` 发出文件与目录对象；标量属性表同样按那时所见的对象定出。PowerShell 日后让别的 cmdlet 打开管道对象、或让表中的属性变成对象时，这条规则要随之重审。`Get-Item`、`Get-ChildItem` 的对象经默认输出显示的是登记条目的名字、大小与时间，与 `ls -l` 相同；
  - 内容读取程序的路径是登记的目录时（例如 `cat <packet>/parts`、`Get-Content <packet> -Raw`）照样具有组合形式，记作读了该目录：它们打不开目录，只报错，读不到内容；
  - `ls -l`、`stat` 显示所有者、组与时间，`file` 读系统的 magic 数据库。这些是环境的元数据，不是 packet 以外的材料，与严格形式的 `ls -la` 相同（D1(b) 已接受）；
  - 规则从严，认不出的写法一律判污染。真实作者会用、这里不认的写法（例如 `2>&1`、`wc -c < file`、`cd <packet>; …`、`sed` 的花括号、写在操作数之后的开关）会使请求判污染，结论偏严；M9 实跑中出现时再按真实写法决定是否放宽；M9 实跑中出现的写法已由审计规则 v8 放宽（下一条），`wc -c < file`、`sed` 的花括号、写在操作数之后的开关与单独的 `2>&1` 仍不认；
  - 8.3 短名：本机 C:、E: 上新建的文件没有 8.3 短名（2026-09-27 以 `dir /x` 核对），测试中的 8.3 一项用的是 `REQUES~1.TXT` 这种形式的名字。名字逐字比对，所以卷生成短名时同样不认；
  - 组合读取不计入阅读覆盖，与严格形式相同。
- 审计规则 v14 与 Claude Code 2.1.286（2026-10-03 补记，协调者定案 R2；M12b 准备 P0 与 part A，第 5、6、20 节；证据 `output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md`）：
  - 截断处理只对照了程序文本：2.1.286 加入 `CUT_HANDLING_CHECKED_VERSIONS` 凭的是 P0 对两版程序文本的对照，本机没有 2.1.286 被 max_tokens 截断的消息，没有实测（第 5 节“最终消息”）。
  - Plan 的系统提示与 2.1.286 的交回形状（成功的交回即结束作者的运行，答案只在父会话记下 completed 之后发布）P0 只读了程序文本；第一次实测是第 20 节第 9 步的探针与自测（`m12b-cc2286-check.mjs`）。在那之前，规程与装置所写的 2.1.286 形状都只出自程序文本。
  - 协调者会话被转入新会话（continued-in）或被别的会话接管（adopt）时，父会话的 Agent 调用记录不在原会话的 jsonl 中：交回的 2.1.286 作者一直等不到父会话的记录，答案发布不了。P0 只读了这两种机制的程序文本，没有实测。所以第 20 节规定运行期间不移动、不重启协调者会话。
- 审计规则 v11 与 Claude Code 2.1.284（M10b 第 0 步，第 5、6 节；证据 `output/lightweight-impl/M10b/step0/cc2184/cc2184-program-text.md`）：
  - `credential_org` 的形状按 2026-09-29 本机 33 个 2.1.284 transcript 与两个版本的程序文本认定。Claude Code 改了它的键、值的写法或开始渲染它，作者即判受污染，结论偏严，须重新核对后改规则。
  - 组织中途变了判污染（第 6 节“审计规则 v11”第 5 条）；审计不记值，所以只能说“变了”，说不出变成了哪个组织，须协调者自己查明。
  - 附件记录上存下的渲染（`rendered`、`renderedInHumanTurn`）只查 canary，不与附件比较（M10b 第 0 步复核修复第 1 批）。续用、分叉或被改过的 transcript 中，与附件不一致而不含 canary 的渲染（例如沿用的旧渲染）看不出。正常写出时渲染由附件派生；本机 1,135 个 2026-09-26 起的子 agent transcript 中，渲染里没有附件对象之外的路径（复核者只读核对，只计数）。
  - `credential_org` 在发往模型之前按类型丢弃，是按 2.1.281 与 2.1.284 的程序文本认定的（`$_`、`TS`），没有实测；将来的版本若不再丢弃它，“没有存下的渲染”一条即成为挡住存下渲染的规则。
  - 两个版本都有、装置不认的 Claude Code isMeta 文字：`[projects-reply-gate]`、“The previous response failed to produce a valid tool call. Please retry the tool call now.”、“The PermissionDenied hook indicated you may retry this tool call.”、SubagentHandback 的撤回提示（“SubagentHandback is not available in this run: an earlier instruction to report through it no longer applies. …”）、用量上限的收尾提示（子 agent 也会收到，文字为固定文字或取自远程配置）。2.1.284 另有用量上限的“放行”提示也发给子 agent（`usage_limit_grace_release_subagent`，文字同样取自远程配置，加方括号）。这些在本机 transcript 中都没有出现过；出现即计操作者输入（`meta_user_messages`），请求不通过，结论偏严。
  - 2.1.284 的记录字段 `serverClassifierRequest`（assistant 记录）与 `serverClassifierContext`（user 记录：git 状态、当前目录、平台与一个请求 id）取代了 2.1.281 的 `classifierBoundary`，是 auto 模式服务端分类器的记账；程序文本在发往模型之前去掉它们。装置不读这两个字段，也不查其中的 canary：其中的目录只会反映作者的 shell 调用，而那些调用本身已经判过。
  - 组织变了而主会话有思考时，2.1.284 另写一条提示（“Claude can't use thinking from another organization …”），是 `system` 类的界面信息记录，只对主会话写，不发给模型；子 agent transcript 中不会有。
- 审计规则 v9（M10a part A，第 6 节）：
  - 思考中截断的判定只看被截断消息的结构（没有文字、没有工具调用）；Claude Code 若把答案的开头写进思考、再在文字中重写，装置看不出，按完整回答处理。
  - 压缩的识别依据本机主会话 transcript 中的记录形态；子 agent transcript 中至今没有压缩的实例（2026-09-28 本机全部子 agent transcript 中为 0），字段若不同，压缩摘要会按后来的 user 消息计入操作者输入，结论偏严。
  - `authorEndedAt` 取作者 transcript 的最后一条记录，含交回之后的附言与 Claude Code 在末尾写的快照，比交回时刻略晚。
- 审计规则 v8 的放宽（M9 之后，第 6 节）：
  - `cd` 视为成功（`cdAssumed`）依据的是 packet 在请求的整个过程中都在。运行中被删掉、审计之前又重建的 packet 目录（与第 6 节“运行中被临时替换、审计之前又还原的 packet 文件”同属一类，只能来自装置之外），会让这样的 `cd` 失败、其后的相对路径在作者自己的目录中读取；输出中 `cd` 的报错会被发现，但报错不一定出现在所记下的输出里（输出过大另存为文件时只核对预览）；在这种 `cd` 上加重定向把报错送走的写法，M9 复核后已不认（第 6 节第 6 条）。这一核对是第二道，保证来自不变式本身。PowerShell 不作此假设；
  - awk 程序按 gawk 5.4 的读法切分（本机 Git Bash）。别的 awk（mawk、BusyBox awk、onetrue awk）在正则与除号的判定、方括号表达式、内置函数上不尽相同；gawk 日后新增关键字或内置函数，要随之重审（内置函数清单按本机 `FUNCTAB` 核对，关键字按 gawk 文档）。审计不运行 awk；
  - 非 ASCII 字符一条按 UTF-8 与单字节区域设置写成：紧接 `\`、`[`、`]` 之前的非 ASCII 字符一律不认，是为双字节区域设置留的余量；在别的多字节编码下（例如 GB18030 的四字节字符），末字节之后的其他 ASCII 字符是否会被吞，没有逐一核对。本机 Git Bash 的区域设置是 C.UTF-8；
  - `"$name"` 的值来自 packet 内的只读命令，显示出来的仍是 packet 的内容；它只能出现在 `echo`、`true`、`printf`（格式之后）与 `awk -v` 中，审计不推算它的值；
  - 写到 `/dev/stdout` 的仍是作者自己的输出。Claude Code 把 shell 的标准输出接到文件时，`>` 会先截断那个文件，作者看到的输出因此可能少于命令实际写出的，不会多；
  - 交回催促提示的文字按 M9 的两条（Claude Code 2.1.281）写成，只认整段。Claude Code 改了文字，提示计为操作者输入，结论偏严。
- 放弃的尝试（所有者决定 F2/F8 及其复核，第 2 节）：
  - 放弃不会停下尝试。`audit` 把原文件在放弃后又写下的部分复制进链，并等尝试静止（结束，或 10 分钟没有变化）才审计，所以 audit-final 不会因原文件被清理而把已发现的越界变成通过，进链审计判定的不干净也不会被推翻（同一规则版本下）；
  - 尝试在 `audit` 之后又写的部分只在原文件里：原文件仍在时 audit-final 连同它一起检查（尝试若又在工作，本次不通过）。静止 10 分钟后又继续的尝试（例如卡在权限确认上的）属于这种情形。原文件被清理后看不到这部分，所以没有结束的尝试此时判不干净（`abandoned_attempt_original_missing`），不论进链的 `audit` 当时是否判它已静止（所有者决定复核第 2 轮；此前的规则认 `settledAtAudit`，原文件一删，事后越界的尝试又判回干净）。结论只会从通过变为不通过：已通过的 audit-final 在原文件被清理后重跑会不通过，所以没有结束的尝试（`needsOriginal`）的原文件须保留到运行报告存档之后，报告以存档时的 audit-final 为准；
  - audit-final 只能看到它运行时已写下的部分。它通过之后尝试若又继续，要到下一次 audit-final 才看得到；没有结束的尝试随时可能继续，这一点装置无从排除，只能靠保留原文件并在存档前重跑 audit-final；
  - 原文件在 `audit` 之前就不在、尝试又没有结束时，它放弃后做了什么无从审计，判不干净（`abandoned_attempt_original_missing`）；
  - 被中断的尝试，其中断提示本身是操作者输入，所以总是不干净；
  - 后台尝试放弃后通常继续做到交回（`abandoned_attempt_handback`）。停下它的方法（TaskStop）在 transcript 中留下什么没有实测；若留下中断提示，同样不干净。所以实际可能干净的只有 API 错误与停滞；后台派发的请求几乎总是不通过。所有者若要让中断与后台交回也可以通过，须另作决定。
- 作者上下文中工具调用之外的内容（所有者决定复核，第 6 节）按 2026-09-26 本机 transcript 中所见的形式判定，没见过的一律从严：
  - 附件类型只放行 Claude Code 自身的上下文（第 6 节“污染”一行列出）。本机 5 个 Plan transcript 的附件都在其中；Claude Code 日后新增的类型会被判污染，结论偏严，届时须按实际形状补入清单；
  - Read、Grep、Glob 的错误结果只放行工具自己的错误形式；权限规则与 auto 模式分类器的拒绝同用户拒绝一样计为操作者输入。本机这类拒绝都没有附带用户的话；附带用户的话时是否另有中断提示，没有实测，按错误结果本身计 1；
  - assistant 消息只放行 text、thinking、redacted_thinking、tool_use 块。本机 transcript 中没有别的块；服务端工具（例如 Advisor）一旦启用，其块判污染；
  - 工具结果旁的文字在本机 2,687 个 transcript 中一次也没有出现（2026-09-26 扫描），规则只按设想的形状写成。
- 按登记内容核对读取，依据的是 transcript 中记下的工具结果：Read 的结果与 Grep content 模式结果的每一行文字都与登记内容比对（第 6 节）。仍发现不了的有两类。一是在两次核对之间临时改动、又没有被任何 Read、Grep、Glob、shell 读取看到，也没有经附件送到作者面前的文件：它不影响作者。作者读过的文件被改动时，Claude Code 会把变更以 `edited_text_file` 附件送给作者，这种附件判污染（第 6 节）。二是 Grep 的 count 与 files_with_matches 模式：它们只显示计数与文件名，文件名照常核对，计数与“是否匹配”不重算（那需要按 ripgrep 的模式方言重新搜索）；被替换的文件只经这两种模式被看到时，作者得到的是一个计数或一个文件名，不是文字，这一点装置发现不了。
- Grep content 结果的行格式按 2026-09-26 本机真实 transcript 中出现的写法识别（含 Claude Code 对一行中第一个冒号前文字的路径改写、分页说明、保存为文件时的预览）。工具日后改了显示格式时，认不出的行一律判不符，结论偏严，不会偏松。复核第 1 轮在本机最近 3,000 个 transcript 中可复核的 363 个 Grep content 结果上核对（所涉文件在调用之后未被改动，以其当前内容作登记内容）：362 个无差异；1 个判不符，是因为被搜索目录中的文件已被删除、无从登记，不是格式误判（`output/lightweight-impl/M8/evidence/recheck1-grep-corpus.json`）。
- 保存为文件的 Grep content 结果（第 6 节的外包装与预览；2026-09-27 M8 后第二轮清扫复核补登，实施记录 M8-18）：上一条的 363 个可复核结果中约有 3 个是保存的 Grep 结果，当时只比对了预览行；外包装、文件名与“所报大小可达”这几条后加的规则，没有可复核的真实样本（同日协调者更正：原句写“363 个中没有这一种”，与第二轮复核的复现不符）。本机 29 个保存的 Grep 结果，所搜目录都已改动或不在，无一可复核（`output/lightweight-impl/M8/evidence/owner-decisions-review-grep-saved.json`）。所以这几条规则只经过一次受控核对：核查者用自己的 Grep 在草稿文件上生成保存结果，大小按字符计，行内上限在 19,950 与 20,050 字符之间，与 `GREP_INLINE_LIMIT_CHARS` 一致；所显示的行被改、登记内容过小、换 tool_use id，都判污染。这些草稿已删，不作为样本。规则从严，认不出即判污染，缺真实样本只会多报污染，不会误放。M9 起实跑中出现保存的 Grep 结果时，再作核对。
- `begin` 与 `intake` 的自动补记与移走依赖运行锁：锁被绕过、另一个命令同时在写时，可能把它正在写的目录移走。锁只约束装置命令（下文）。
- 离线运行（自测）不核对中继是否仍在等待，只对账中继 runtime 中的记录文件。
- 补派等待期挡不住等待超过 10 分钟的旧会话（例如卡在权限确认上的 Agent 工具调用）；补派前须确认旧会话已结束。补派之后若旧会话仍派出作者，出现两个作者，`publish` 以 `MULTIPLE_TRANSCRIPTS` 拒绝，不会静默通过。
- 输出上限续写后，最终消息若只是回答的续写部分，装置原样发布它并登记为截断交付（`deliveredPart: continuation`），不拼接前面的消息；引擎收到的回答缺少开头。结束原因旁路实现之后仍是如此（第 5 节）：缺开头的字节不以 `length` 交出，引擎把它当完整回答收下，这种请求只能在 `truncatedDeliveries` 中如实列出，不作为完整交付的证据。
- 结束原因旁路只覆盖 `head`。按 2026-09-27 读过的 Claude Code 2.1.280、2.1.281 对截断的处理（第 5 节“最终消息”），被截断的消息之后总有续写提示或 Claude Code 自己的 API 错误消息，被截断的消息不会成为最后一条；所以在这两个版本下 `head` 几乎不会出现，实跑中常见的截断形态是 `continuation`（照旧列出）或以 API 错误结束（不发布，可放弃）。旁路保证的是：`head` 一旦出现，中继、引擎与装置三方对它的记录如实一致，引擎按总章 §7.1 走续写链。标记与回答的次序依赖中继“回答稳定之后才读”的做法；在装置之外往 outbox 写回答没有这个保证，本就不允许（第 4 节）。
- 协调者被当作可信的一方：装置只读取发布时磁盘上的作者 transcript，不拿协调者 transcript 中 Agent 工具返回的文字与之比对。协调者在发布前改写作者 transcript，装置发现不了；这与协调者“不转写、不补答”的规定一样，靠协调者遵守，属于对抗性情形。Workflow 派发的作者在协调者 transcript 中本来也没有 Agent 工具的返回可比。
- 运行锁只约束装置命令本身；`break-lock` 判断持锁进程是否在运行，依据的是本机 pid，pid 被复用时会误判为仍在运行，此时等锁超过 10 分钟再破。
- 链尾锚点与链在同一运行目录中：同时删掉链尾记录与它们的锚点，链仍自洽。记录文件留下时，audit-final 以链外记录文件或中继对账发现它；操作者输入的链记录没有证据文件，连同锚点删掉就发现不了。这与协调者“登记每次操作者输入”的规定一样，靠协调者遵守。
- Claude Code 的 isMeta 提示按 2026-09-26 在全部项目目录的 transcript 中读到的文字识别（`transcripts.mjs` 的 `CLAUDE_CODE_NOTICES`）。文字改了的提示被当作无法识别，计为操作者输入，结论偏严。但除 SubagentHandback 提示外，这些提示都只按开头认定（复核修订第 3 块更正此前“不会偏松”的说法）：开头相同、其后多出的文字不计操作者输入。SubagentHandback 提示只认整段固定文字（第 5 节），因为 M8.1 起它不再使作者被拒绝，按前缀认定的宽松第一次有了后果；审计规则 v8 起交回催促提示 `[handback-send-enforce]` 同样只认整段固定文字（第 7 节）。其余提示没有收紧：图片尺寸说明与技能内容本身的文字就随情形而变，无从整段认定；输出上限、流中断、安全分类器、没有可见输出、工具调用格式错误、结构化输出这几种在本机 transcript 中各只有一种文字（2026-09-27 只读统计，只记 sha 与长度），可以按整段收紧，但它们自 M8 起只按开头认定，测试夹具也用近似的文字，收紧会改变 M8 的判定，留待协调者决定。能写入 isMeta 开头文字的通道目前没有见到，这一条只是纵深防御。
- 发给作者的消息（第 7 节；2026-09-27 M8 后第二轮清扫补登，M8-16，实施记录 M8“仍待协调者确认与遗留”原说此条已在本节，其实没有）：SendMessage 发到 Agent 派发的子 agent 时，在作者 transcript 中是什么形状没有实测；本机只见过子 agent 交回主会话的两种形状（第 7 节）。认得出的形状计为操作者输入，认不出的 isMeta 文字同样计入，普通 user 消息与不属 Claude Code 自身上下文的附件也各按第 6 节从严判定，所以形状不同只会改变发现的名称，不会使请求通过。协调者在盲测中不给作者发消息，这一条接受为未实测。
- 后台作者（M8.1 修订）：meta 记有 `requestShape` 时只凭它判断；没有 `requestShape`（较早的 Claude Code）或是不认得的值时，SubagentHandback 调用与 SubagentHandback 提示仍算后台迹象，从严拒绝。meta 没有 `requestShape`、又没有这两种迹象的后台作者发现不了；本机 987 个没有 `requestShape` 的子 agent transcript 都没有交回迹象（`output/lightweight-impl/M8.1/evidence/answer-corpus.json`）。`claim` 返回的 `run_in_background: false` 与第 4 节的前台要求是第一道防线。
- 作者 transcript 只含作者自己的记录（第 5 节）：依据是每条记录的 `agentId` 与 `isSidechain`，都由 Claude Code 写出，装置只读取。别的 agent 的记录若连这两个字段也照作者的写，装置发现不了；本机没有见过任何混入的记录（2,640 个子 agent transcript，2026-09-27 只读统计），Plan 型作者也没有派子 agent 的工具。
- SubagentHandback 交付通道（M8.1）：
  - 交付成功与否只凭 transcript 中 Claude Code 记下的调用与结果判断，不拿协调者收到的交回副本比对（同上一条“协调者被当作可信的一方”）。交付通知的文字按 2026-09-26 本机全部 4 个真实交回（全部成功）写成；Claude Code 改了这句文字，交回即读不清（`AUTHOR_HANDBACK_UNCLEAR`），从不发布，结论偏严。失败、被截断的交回在本机没有见过，规则按设想的形状写成；复核修订后，错误结果只在是 Claude Code 在执行之前给出的形式时才算没有送达，这些形式按 2.1.281 的程序文本认定（第 5 节），没有真实样本。Claude Code 改了这些文字，失败的交回即读不清，结论偏严。
  - 装置发布的是作者交回调用的输入原文（作者自己的字节），不是调用方收到的副本。按 2.1.281 的程序文本（没有实测），Claude Code 送给调用方之前会中和消息中的控制标签，过长的报告另存为文件、只送出引用；两者在报告很长或含这类标签时不同。父会话中的 `queued_command` 附件记下调用方收到的副本（复核时三个探针去掉框架句与两空格缩进后与交回消息逐字相等，都是短报告），装置不拿它比对：依赖它会把长报告误判为不符，且父会话属于协调者（上一条）。
  - 交回全部失败或被截断时不回退到最终消息（第 5 节）：作者失败后若把完整报告改写成普通文字，它同样不发布，该请求只能关闭，结论偏严。
  - 交回之后的附言只有以 `end_turn` 结束才凭 transcript 本身算结束；没有 stop_reason（真实探针 1 如此）或以别的原因结束时，要父会话的完成记录（复核修订第 2 块，发现 [1]、[7]；此前“附言的 stop_reason 不论”，并把发布之后作者又继续类比为“end_turn 之后被唤起、唤起本身是操作者输入”。这个类比不成立：同一条消息还没写完时没有任何唤起，也没有操作者输入）。发布之后作者若又写了内容，审计把原文件与进链副本比对（第 6 节“交付字节”），回答变了、原文件被改写或读不出，都记发现。仍有两处看不到：原文件在审计之前就被清理；或作者在 audit-final 之后才又写。前者靠保留原文件到运行报告存档之后，后者与放弃的尝试相同，存档前重跑 audit-final。
  - 父会话的完成记录与 transcript 分两次读取，中间 transcript 可能又长出记录；装置读完父会话后重读 transcript，字节不变才以记录为准（`settledAnswer`）。它仍假设 Claude Code 先写完子 agent 的记录、再写父会话的完成记录（复核时实测父会话的完成记录比子 agent 的最后一条记录晚 7–146 ms）。
  - 回答取交回消息，是因为提示明说只有交回会到达调用方、并要求把完整报告放进交回。作者若只在交回里放摘要、把正文写进附言或调用旁边，复核修订后不发布（第 5 节 `note_longer_than_delivery`、`text_beside_longer_than_delivery`）。判据只比字节数，不解析内容：附言比交回短、却仍是正文而交回只是摘要的作者，装置发现不了；回答本身很短而附言较长的作者，其回答不发布，结论偏严。交付之后又工作、或交付了不同的消息，同样不发布；交付之前的工作与文字不在判据中。
  - 中性作答说明 v1 写的是 “final message”，钉死未改（改字须升版，run-01-blind 的说明版本随之不符）；作者在提示下把交回的报告当作最终报告，装置按此抽取。
  - 没有 stop_reason 的最后一条消息只凭父会话的 Agent 调用完成记录算结束，父记录在发布时读取，事实写入进链的 `extraction.json`，审计与 audit-final 以它为准，父 transcript 事后被清理不改变结论。只有 transcript 静止不算结束，所以会话在消息中途死掉的作者只能按停滞放弃并补派；Workflow 派发的作者（没有父记录）同样。代价（复核修订第 2 块）：交回已交付、之后的附言没有 stop_reason 或不以 `end_turn` 结束的作者，没有父记录时从不发布，也不放弃（交付的报告已到协调者手中），只能关闭。3 个真实探针中有 1 个（探针 1）是这种形状，它有父记录；同样形状的作者若经 Workflow 派发（只在 `allowWorkflowDispatch` 为真的运行中允许），只能关闭。放弃的尝试是否“已结束”不用父记录（`attemptEnded`），没有 stop_reason 的尝试须原文件在才算静止，结论偏严。
  - 没有 stop_reason 的最终消息是否完整，只对程序文本查看过的 Claude Code 版本（2.1.280、2.1.281，M10b 第 0 步起另有 2.1.284）成立（第 5 节）；查看的是本机的程序文本，不是实测。Claude Code 自动升级之后，这种最终消息在新版本加入清单之前都不发布，只能关闭。本机语料（2,639 个子 agent transcript，假定都有父会话的完成记录，只读）中这种最终消息有 62 条：12 条出自 2.1.280/2.1.281，照常可发布；50 条出自更早的版本，改为不发布（`output/lightweight-impl/M8.1/review-chunk2/corpus-before-c2-vs-now.json`）。交回通道的回答不受这一条影响。〔2026-10-03 注：第 20 节（M12b）起另有 2.1.286（审计规则 v14），见本节“审计规则 v14 与 Claude Code 2.1.286”。〕
  - 交回通道的截断：被截断的交回之后交付的消息一律登记为 `continuation`（可能只是续写），即使作者其实重发了全文，结论偏严。
- `reinit-blind-run`（第 8 节）用同一父目录内的改名移走旧运行目录。Windows 上目录中有文件被打开时改名会失败（什么都没有改）。旧设置不再通过 `init` 的核对时，改名之前就拒绝，什么都不改（复核修订第 3 块，发现 [12]：此前先改名、先删去空的 packet 根目录，`init` 才核对，失败后旧目录留在 `<运行目录>.superseded-<时间>`，packet 根目录已不在，原路径还多出 `init` 建的目录，按此前“把它改回原名即恢复原状”的说法改名会失败）。之后的步骤仍失败时装置自动还原（第 8 节）；还原本身也失败时，报错写明手工的三步：删去 `init` 在原路径留下的 `run.json` 与空目录（若有），重建空的 packet 根目录（若已删去），把 `<运行目录>.superseded-<时间>` 改回原名。实例的 `blind-prepare-record.json` 只读不改，给出新的 `--packets-root` 时其中的 `packetsRoot` 字段过时（装置只读 `run.json`）。
- 带入任务（第 13 节）：早先实例的 audit-final 记录不整份重算，只核对它是本运行的、通过、审计的正是现在的链（记录数、链头与 `run.json` 的 sha256），并用审计自己的代码（`engineCallsOf`）现算任务的每个调用恰好绑定一个请求、该请求身份中的提示 sha256 等于调用的 request.md。该 audit-final 对被带入的字节本身核对过的交付，也按核对时读到、清单记为基线的字节逐调用现算（M10b 准备复核修复第 2 批）：调用的 `answer.txt` 等于该请求进链的回答（`state/<请求>/answer.txt` 在链中的 sha256），状态为 `received`，引擎记下的结束原因等于该请求交给中继时的结束原因（进链的 `extraction.json`，没有时为 stop）；不符即 `CARRY_CALLS_UNBOUND`。此前这里写“重算整份 audit-final 需要早先实例的中继在线”，不准确：离线重算只有“中继 idle”一项算不出。不整份重算的理由是：重算用的是现行规则（v10），不是它当初所依的规则（run-01-blind 为 v8），并要重读两个实例之外的作者 transcript（之后出现的、点名 packet 的 transcript 等），结论会随规则与本机 transcript 变化，而与被带入的字节无关；audit-final 查过、又在被带入字节中的，正是上面逐调用现算的几项，其余证据在早先盲测运行与它的中继 runtime 中，不带入，链未变即它们未变。该记录伪造与否无从查知，清单只记下它的路径与 sha256。“最新”须能判定：运行目录中任何一份 `audit-final-*.json` 读不出（截断、空文件、不是 JSON、是目录）、不是 audit-final 报告或 `auditedAt` 不可解析，或留有 audit-final 写入中断的暂存文件（`.audit-final-….partial`），即拒绝带入（`CARRY_AUDIT_UNUSABLE`，写明每个文件；复核修复第 3 批，此前跳过这些记录，较旧的通过记录会被选用，而读不出的那份可能正是较新的、未通过的一次）。装置自己的写入先写暂存文件、再硬链接到正式名，不会在正式名下留下截断的记录，所以这些只来自装置之外（磁盘、复制或同步工具、手工改动）或被中断的写入；操作者查明它是什么之后把它移出运行目录，再带入。目标、新盲测运行与其 packet 根目录是否落在早先实例或早先盲测运行之中，只按路径比较（`CARRY_SAME_INSTANCE`），不解析链接：经 junction 或符号链接指进早先实例的路径发现不了。重解析点的核对在 Windows 上由一个 PowerShell 进程读取每个路径的属性（`[System.IO.File]::GetAttributes`，`\?\` 形式），它不能运行即拒绝带入；其他系统上只有 lstat 的链接判断。服务是否停止只按记录中的三个端口能否在 127.0.0.1 与 ::1 上连通判断，别的进程改动任务目录查不到，但带入的正是判为静止的字节：静止判断读到的每个文件（`run/state.json`、重做与关联意图、每个调用的 `meta.json` 与工具操作记录）在要复制的文件逐个读取、求 sha256 时须字节不变、原来没有的仍没有，判断之后不得新出现调用目录、工具操作或意图（`CARRY_SOURCE_CHANGED`），也不得新出现引擎锁（`CARRY_TASK_LOCKED`）；复制时再逐文件核对 sha256，改动或读不出即拒绝（`CARRY_SOURCE_CHANGED`）。复核修复第 3 批之前静止判断与求 sha256 是两次读取、之间不比对：其间改成非静止而大小不变的 `state.json`、新出现的意图或工具操作会被带入并记为清单基线，其间取得的引擎锁文件会列入复制计划（锁释放后复制报出没有名字的 ENOENT）。判断与求 sha256 都是逐个文件读取，不是整个目录的原子快照：只改动静止判断没有读到的文件、且在求 sha256 之前已写完的改动照常带入（静止判断仍成立），求 sha256 之后、复制之前的改动由复制时的核对拒绝。
- 链式带入（M11a part B，第 14 节；M10b 准备复核修复第 4 批时尚未实现、以 `CARRY_CALLS_UNBOUND` 拒绝）：清单逐级核对，但每一级只核对它自己能读到的：早先盲测运行最新的 audit-final、它的带入清单与要带入的字节；更早各级的 audit-final 不重算，只按清单记下路径与 sha256（`via`、`previousManifest.auditFinal`）；M11a 复核修复第 8 批（发现 idx 28）起，清单这样记下的更早各级的 audit-final 与清单逐个与盘上的文件比对 sha256（`carried.mjs` 的 `recordedEarlierLevels`），不符、读不出、不是绝对路径或清单未记即拒绝（有 audit-final 时 `CARRY_AUDIT_UNUSABLE`，只涉及清单时 `CARRY_CALLS_UNBOUND`），比对过的记入新清单的 `previousManifest.earlierLevelsCompared`。比对只说明文件与那一级带入时所记的相同，当时的内容伪造与否仍无从查知；那一级之后在该盲测运行中新写的 audit-final 不影响（带入依据的是所记的那一份，不要求它仍是最新的）。`via` 的每一跳写明这一跳的清单、清单所在的盲测运行与这一级所用的 audit-final，`boundBy` 写作答并绑定该调用的那一级（关闭的调用为关闭它的那一级），各跳相同；第 i 跳的清单取自哪一级另见 `via[i+1]` 的 `blindRun`（M11a 复核修复第 9 批，发现 idx 23：此前每一跳的 `boundBy` 都写成这一跳清单自己的早先运行，从第 3 级起指向一个没有请求作答该调用的盲测运行）。更早一级的 audit-final 只比对所记的那一份（第 8 批），不要求它仍是那个盲测运行最新的记录、没有写入中断的暂存文件、它的链头等于现在的链头：带入依据的是那一级带入时所记、当时核对过的那一份，此后按新规则重写的记录不应使它失效（第 8 批决定 N5）。由 v12 之前的记录推出 `passedExceptClosed` 时，依据的是记录中写下的各条件（按当时的规则算，run-02-blind 为 v11）与按要带入的字节现算的关闭证据，不是按 v12 重算的结论。关闭请求的“重试由审计干净的请求作答”一条，干净与否取自记录的 `perRequest`（发现为空、未受污染），重试调用的身份按要带入的 request.md 现算；重试调用须在同一任务、同一阶段、准备时刻晚于被停止的时刻，有一个这样的调用由干净的请求作答即可，不要求紧接着的那一个。
- 控制命令（第 4 节）：身份核对只凭 `GET /api/health` 的状态、`projectRoot` 与发布指纹，同一内容、同一端口的另一个实例（例如同一棵树的演练实例）看不出。~~命令在调用发出之后、进链之前被杀时，输入没有记录。~~〔M11a 复核修复第 9 批（发现 idx 21）：意图先于调用写下，被杀之后留下的意图由 audit-final 列出、下一条命令补记；补记只能写明“结果不知道”，以及引擎在调用前所读行之后记下的、这次调用会引起的第一条事件。〕〔M11a 复核修复第 10 批（发现 idx 15）：进链本身失败（锁被绕过的 `CHAIN_RACE`、写入错误）时，命令写明调用已发出与实例的回答、不要重跑，把回答记在意图旁，由下一条命令连同回答补记。仍有两种情形链中只有“结果不知道”：回答本身也写不进意图旁（同一块盘的写入错误），以及别的命令在调用途中已把意图补记为中断（`CONTROL_CHAIN_FAILED`）；这时回答只在命令的错误信息中，协调者把它写进报告。重跑同一命令仍会再发一次调用，装置挡不住，只靠错误信息的“不要重跑”。〕回答只记状态、运行状态与引擎事件的种类和时间，不记视图全文；引擎事件（`engineEvents`）按调用前后 `run/events.jsonl` 的行数取差，同一时刻别的操作（例如 Auto 推进）写下的事件也会列入。
- 操作者输入的对账（第 6 节“审计规则 v12”第 6 条）：只覆盖引擎有记录的输入（stop、pause、resume、出口、重做、外部改动与被拒的用户操作）；Auto 开关、停止边界、归档与恢复、阅读版重生成、执行配置、运行配置（`declare-limit`）、关联运行不写事件，只有中断后留下的意图可查，不经 `control` 做了而未登记的这些输入仍看不出。`control` 认领的是调用前所读行之后第一条这次调用会引起、尚无登记的事件：同一窗口内页面上做的同种操作可能被它认领，那时未登记的是另一条，总数仍对不上，报告照样列出。引擎的事件是尽力写入的（写不进时留在进程中，下次写入时补上，`events.ts`）：补得晚于 10 s 的事件会先被列为未登记，届时用 `--engine-event` 补上，补登记计一次操作者输入。对账依据的是引擎写下的 `run/events.jsonl` 本身，事件文件被整份改写后能查出的只有已登记的行（`unknownAccounts`）；协调者仍被当作可信的一方。
- 关闭的请求（第 6 节“审计规则 v12”第 1、2 条；M11a 复核修复第 10 批，发现 idx 18、19）：
  - 关闭作者按放弃尝试的规则审计，唯一的不同是它自己的 SubagentHandback 调用只列出：回来的未知文字不按交回的规则判污染（关闭不导入回答）；工具结果中的拒绝与 hook 文字、结果旁的文字照样计为操作者输入。
  - 是否迫使关闭按关闭时的副本判定。“仍在工作”看关闭的链记录时间与副本最后一条记录的时间之差是否满 10 分钟。中继的等待已经结束（`next` 给出 close）而作者仍在写、或之后才作答的，同样判为不迫使：中继在关闭时是否仍在等待，不在盘上的证据之中，装置看不出关闭是否出于流程。这样的关闭交所有者裁决。
  - 作者不干净或不迫使的关闭，装置没有接受它的选项：验收不能按装置的判据通过，交所有者。按名接受（`--accept-closed-unaudited`）只用于没有作者审计的关闭。
  - 没有作者审计的关闭（装置复制关闭请求的作者之前关闭的，例如 run-02 的 req-0011）无法补审：原 transcript 不在链中。所有者按名接受时，接受写入清单与准备记录；它只说明“所有者接受”，不说明“作者干净”。
  - 带入时关闭作者的审计取自早先 audit-final 的记录，不重算（与 `perRequest` 相同，见上文“带入任务”），只核对记录审计的副本恰是链中关闭记录所列的副本（文件名与 sha256）。记录被改写成“干净”看不出，与其他记录字段相同。
  - audit-final 读关闭作者的原文件，以审计关闭之后的增长。原文件被 Claude Code 清理之后只能审副本：副本显示已结束的照常，未结束的记 `original_missing`，与放弃的尝试相同。所以有关闭的请求时，audit-final 要在原文件仍在时做。

- Claude Code 版本闸门（第 8 节）：当前版本取自 `CLAUDE_CODE_SESSION_ID` 所指会话 transcript 末尾 1 MiB 中最后一条带 `version` 的记录；会话在 `claim` 或 `redispatch` 之后、作者开始之前重启到新版本，又用手中已有的派发提示启动作者时，派发已放行，只能由 audit-final 的 `claude_code_version_unverified` 发现；重启后的会话经装置再派（`redispatch`）时，闸门在派发之前拒绝（M11a 复核修复第 11 批）。闸门只比较版本号，不查看程序文本，新版本是否改变了截断处理、交回形式或附件，仍要按第 5、6 节只读对照后才能加入核验。
- 经 shell 的阅读（第 6 节“审计规则 v12”第 3 条）：只解析 Bash 的常见行段写法；PowerShell 与其余写法列为 `unparsed`，不算读过。`full` 只说明命令按写法显示了这些行、且工具结果按次序含各行的文字（M11a 复核修复第 8 批）；组合形式的输出不逐字节比对，结果多出的内容不查，被临时替换又还原的文件看不出；截列、过滤、预览、送往 /dev/null（`discarded`）与结果不含所显示的行（`unverified`）一律不算完整显示。
- F8 与 F10（第 14 节）：带入不写被带入的任务，阅读版的重生成与引擎的基线都在新实例启动之后发生，清单只记下需要什么，由 `verify-first-call` 核对做到了；首次核对之前的改动只能由清单记下的带入字节与引擎基线的差异看出。部署的渲染器读自实例构建中的常量（dist，否则 src）；读不出时清单不列 `stale`，`verify-first-call` 不核对这一项（记录写明 `applied: false`），第 0 步按界面上各阅读版的渲染器判断。
- `cleanup-dry-run` 删演练盲测运行的条件（第 13 节）按目录内容与 `run.json` 判断，不按来历：装置之外的人往演练盲测运行里放进只由装置条目名组成的内容（例如在 `state/` 下放一个目录），它会随演练一起删去。准备记录与 `run.json` 本身伪造与否也无从查知。
- 审稿模型（M11a part A，2026-09-29；协调者依所有者委托决定，所有者可推翻）：盲测实例的模型登记只有作者的中继标识 `blind-relay/<作者模型>-plan`，被带入的任务没有 `service/run-config.json` 的审稿模型，所以四个评审阶段由同一作者模型、同一中继标识作答，调用记录的 `modelRole` 为 author，评审交付的 `reviewMode` 如实写明 “no reviewer model is chosen … the author model reviews”。要在盲跑中另设审稿模型，须先给装置加第二个如实的中继标识（`blind-relay/<审稿模型>-plan`，由按该标识启动的中继服务，`prepare`、`verify-instance` 与审计逐一核对），并在任务的运行配置中选它；在这之前不设（M11b 不设）。所选标识不在登记中时引擎暂停而不改用作者模型（`reviewerModel.test.ts`），所以不会出现名不副实的审稿调用。
- 程序执行（M11a part A）：盲跑中作者的 python 请求在实例本机真实执行（不是沙箱，总章 §9.3）。解释器为任务执行配置所选，未选时为实例设置检测到的解释器（执行记录写明来源）；M11b 开跑前在第 0 步核对实例检测到哪一个解释器、它有哪些包，需要时经 `PUT execution-config` 设定并登记为操作者输入（`--kind config`）。协调者按实施计划 M11a 风险人工抽查程序（`run/executions/<execId>/` 的入口文件与输出）。〔M11a 复核修复第 1 批（发现 idx 17）：解释器改为实例目录内单独的 `.venv`（第 14 节第 8 步），`blind.mjs control --action execution-config` 只发送按真实路径在实例内的解释器；冻结证据（run-02、run-02-blind、packets 根 `E:\qa\879cb561`、仓库 `.venv`、只读归档）在开跑前列表、停服务后再核（第 14 节第 1、14 步）。这些只使越界的写入可见，不阻止它：程序仍能写后端用户可及的任何位置；所列之外的位置（例如用户目录、别的仓库）的写入看不出；执行记录只盘点 `working/`（工作目录之外写出的文件不在“产出”中，摘要仍写 “created or changed no file in working/”）。无人值守运行不可信来源的代码所需的另行隔离（总章 §9.3）不在 M11a 范围。〕〔M11b 第 3 次尝试准备复核修复第 4 批（发现 idx 10）：执行配置随任务带入（`carry.mjs` 复制整个任务目录），链式带入的任务写着带入来源实例的解释器（run-06 从 run-05 带入，写着 `run-05\.venv`；第 16 节的这个 run-06 从未部署，第 4 次尝试中是 run-07 从 run-06 带入，同理，第 17 节 run-07 第 8 步）；此前只有第 16 节第 8 步的规程文字与只读 GET 防护，漏做要到第 14 步比较 run-05 时才报出。现在带 `stopGates` 的运行由 `verify-first-call` 核对执行配置的解释器按真实路径在本实例内（`executionInterpreterInInstance`，第 8 节），`claim` 在它通过之前不派发，所以漏做第 8 步时程序不会运行。仍有的缺口：它只在核验之时读执行配置，之后再改（只能经 `control`，它同样只收实例内的解释器，或经页面，是操作者输入）不再核对；解释器在实例内也不等于隔离，上面所说的越界写入照旧只能事后看出。〕
- 作者运行程序（审计规则 v13，M11b 第 1 次尝试，第 6、10、15 节）：
  - 程序按名字与写法识别（解释器与运行器的名单、脚本扩展名、`./` 路径、PowerShell 的 `&`，以及第 6 节“审计规则 v13”第 5 条补上的写法），命令只是宽松地切词，不完整解析 shell 语法。标注的误报与漏报都不改变判定，只影响规则名、`programs` 与 `authorRanPrograms`，以及协调者据以判断是否触发 D6 的依据：
    - 仍认不出（漏报，照旧是一般的污染）：名单之外的程序（`ls` 之类不算程序，`$(which ls)` 也不记）；命令替换的结果作命令名而不是查找（`$(echo python) x.py`）；变量不在同一命令文字中赋值（环境里原有的、`read`、`set`、`Set-Variable` 赋的），或赋值不在命令之前（`p=python $p` 这种前缀赋值，Bash 本身也不展开）；别名、函数；先写进文件再由别的办法执行；`awk -f` 从文件读的程序；`find` 之外带命令参数的程序（`parallel`、`git -c`、`make` 的配方等）；PowerShell 的 `New-Object System.Diagnostics.Process`/`ProcessStartInfo`、`Start-Process` 以外的 cmdlet、`$sb.Invoke()` 之类方法调用、`Set-Alias`；
    - 可能误报（只在规则名上）：awk 程序里 `| "…"` 形状出现在正则或字符串中；包装命令的带值选项表之外的带值选项，会把其值当成命令名（该值恰好像解释器名时）；
    - Bash、PowerShell 之外，输入带 `command` 字段的工具按 Bash 的写法识别（Monitor）；别的工具（例如 WebFetch）不标注；
    - `$((…))` 之外的 `<<` 一律读作 here-document，极少见的写法可能使其后的命令被略过，同样只影响规则名。
    只提到名字的不算（`which python`、`command -v python`、`Select-String -Pattern ('python')`）。
  - 审计只看作者自己的工具调用。作者在回答中请求 python，由应用执行、由引擎记录（执行记录），是应用的通道，不是污染。
  - 说明 v2 的这一句对作者只是说明，不是强制；Claude Code 的工具权限没有收紧（改设置须所有者同意）。
  - 工具提供型自测只派一个作者（第 8 节），只证明当时那个作者在那一个请求上守住了它，是冒烟检查，给不出发生率的界：一个作者干净时，按 0/1 的 95% 单侧上界是 0.95；三个作者全干净也只有约 0.63。若说明 v2 把每个请求的发生率降到 p，单个作者通过的概率是 1−p（p 为 0.3、0.5 时为 0.7、0.5），而 run-04 到停止边界之前至少有 8 段、每个请求都提供 python，全部干净的概率只有 (1−p)^n（p=0.3、n=8 时约 0.06）。它能挡住的是 v2 几乎无效（p 接近 1）的情形。真正的控制是逐请求的审计；一个请求受污染即整次尝试作废（受污染的作者不能以关闭挽回），处置在第 15 节第 5 步预先写定（决定 D7）。
  - 派发闸门执行 D6 只凭 `deployment/` 中的记录（第 8 节；M11b 修复复查第 1 轮）：只有表明本运行的自测作者运行过程序的记录与读不出的记录才挡住。
    - 闸门看不到的情形有两种。一是自测运行的链无法核对：audit-final 算不出作者是否运行了程序，记录只算本份不通过；那个作者即使运行过程序，闸门也看不到。二是从未做 `verify-author-selftest` 的自测。
    - 这两种情形靠的是第 15 节“任一项不通过即停止并报告”，以及自测运行自己的进链审计（`state/<req>/audit.json` 写明 `author_ran_program`）。
    - 未采用“链无法核对即挡住”：那样的记录没有见到任何作者，挡住就是没有依据地以 D6 定案，出路又只剩 `reinit-blind-run`。链无法核对本身已是不通过，照样停止并报告，由所有者看着自测运行的审计决定。
  - 工具提供型自测发出的是实例的第一个请求（M11b 修复复核第 1 批起：带入同一任务、同样的第 0 步设置；由 run-02 生成的与第 1 次尝试的 req-0001 只差调用 id 一行，第 10 节）。此前的写法（“前 8 段由夹具作者作答……大小的量级（约 40 KB、3 片）与实例相同”）与事实不符：实例的第一个请求约 234 KB、15 片，内容是真实研究。仍有的差异：自测用的是工作树的引擎，不是部署的构建（与 Reference Intake 自测相同；部署导出的是提交，所以本修复提交之后两者相同）；执行配置的解释器是占位文件（请求只写 “the configured interpreter”，不写路径）；以推进一步代替开启 Auto；阅读版不重生成（不进请求）。`--expect-stage` 由协调者给出，生成器只核对请求确是该阶段。
  - 只有带入任务的实例才有可比的工具提供型自测。自己建任务的实例，第一个请求出自用户建任务时给的来源，自测无从预先得到同一请求；`prepare` 在没有带入时的 `beforeStart` 写明这一点。部署这样的实例之前须另定自测（例如按同一建任务输入建任务），在那之前它的派发闸门不会放行（`programToolOffered` 或 `noAuthorRanProgram` 的记录无从得到）。
  - `prepare` 对它准备的每个运行一律设 `programToolSelftest`，不按带入任务之后的阶段判定（第 8 节的决定理由）。
- 作答说明 v3 与 shell 读取（M11b 第 3 次尝试，所有者决定 Q2；第 3、11、16 节）：
  - v3 对作者只是说明，不是强制：Plan 作者照旧有 Bash、PowerShell，Claude Code 的工具权限没有收紧（改设置须所有者同意）。作者照旧能用 shell 读 packet；审计照旧接受严格形式与组合形式、只登记通道差异，其余判污染。
  - 为什么请作者不用 shell，而不再放宽文法（例如以审计规则 v14 认 `for` 循环）：放宽只覆盖见过的一种写法，下一种没见过的写法（`while`、函数、别的循环体）照样判污染；每次放宽都要升规则版本、按运行钉住版本，又扩大了审计要推理的 shell 子集（第 2 次尝试的分析工作流 `wf_740bd293-e50` 两个评审的一致意见，所有者决定 Q2 采纳）。v3 从源头减少 shell 读取；它的效果只能由逐请求的审计看出，唯一的基线是第 2 次尝试（8 个作答作者中 5 个用过 Bash，7 次中 1 次越出认可的形式）。
  - 没有 shell 工具的自定义只读作者类型推迟到 M17 之前再议：它需要新的持久化 agent 定义文件（须所有者同意），还要验证说明文件是否会注入这样的作者。〔2026-10-01 所有者决定 R4：预登记为后备，第 4 次尝试因工具调用的误判（不是真违规）停止时，下一次尝试改用它；现在只记文档，没有代理文件，也没有代码（第 17 节末“后备”）。〕
  - v3 点名 Glob、Grep，而审计规则 v13 把不带 `path` 的 Glob、Grep 一律判污染（`audit.mjs` 的 `classifyToolUse` 先看有没有 `path`、再看 pattern，理由写“搜索工作目录，在 packet 之外”），pattern 是 packet 内的绝对路径也一样（复核修复第 2 批，发现 idx 5；`blindStopGatesReview2.test.ts` 钉住）。带 `stopGates` 的运行中，一次这样的调用就使请求受污染、按 D7 停止整次尝试，而这次调用可能并没有离开 packet：按 Claude Code 2.1.284 的程序文本（复核核查者只读查看，未实测），pattern 为绝对路径时 Glob 以 pattern 的目录部分作搜索目录、不看 `path`，所以这时判污染是 v13 偏严的误判；不带 `path` 的 Grep 则确实搜索工作目录。风险不小：Glob 自己的参数说明写着省略 `path` 即用默认目录；复核核查者按结构统计本机 transcript，带 Glob 调用的 agent 中不给 `path` 的常见（general-purpose 8 次中 6 次，Explore 19 次中 9 次，workflow-subagent 118 次中 32 次，多为绝对路径 pattern），Plan 型没有 Glob 的记录；run-02、run-04 的盲测作者 Read 五百余次、Bash 51 次、Grep 5 次（都带 `path`），从未用过 Glob。v3 因此可能把作者从 shell 引向一个在盲测中从未出现过的工具，而第 3 次尝试唯一的前置观察是只有一个作者的工具提供型自测（第 16 节第 9 步照录它的 Grep、Glob 用法）。实现者不能自行处理：所有者决定 Q2 定了 v3 的这一句及其工具名，Q3 不许改审计判定。所以开跑之前须由所有者裁定（第 16 节第 0 步），可选：(a) 接受风险，照原句开跑；(b) 改写这一句，例如只点名 Read，或写明 Grep、Glob 以本目录为 `path`：须升说明版本（v3 尚未用于任何实跑，改写不损失证据），更新钉住的测试与第 3 节，并在 `<C3>` 之前提交；(c) 以审计规则 v14 把 pattern 为 packet 内绝对路径、不带 `path` 的 Glob 判为干净：这是放宽，Q3 排除了它，还须逐个版本核对 Claude Code 的 Glob 实现。**裁定（2026-10-01，协调者依所有者委托“有什么问题，你选择最优判断”，所有者可推翻）：取 (b)，在所有者 Q2 的原句上只补通道事实（各工具的路径怎样写），工具名照旧。先写作“…(Read, Grep, Glob), naming this directory or a file in it by its full path…”；只读复核指出 Glob 的 `path` 只能是目录（2.1.284 对文件报 “Path is not a directory”，审计不认这种错误形式，判污染），而且完整路径须写进工具的 `path` 参数、不能只写在 pattern 里，遂按工具写明：“…with the file-reading tools (Read with the full path of a file, Grep and Glob with the full path of this directory as their path), not with a shell, not even to list or show them.”** 说明版本名仍为 v3：旧文本（sha256 `9f949c99…`）从未用于任何运行，只在把关时于草稿区生成过一份自测 packet，随即删除；新文本 sha256 `30476399…`，代码与测试一并钉住。它仍挡不住作者不给 `path`，只是写明了各工具的路径怎样写。
- 作答说明 v4 与只读自测（M11b 第 4 次尝试，所有者决定 R1、R2；第 3、8、10、17 节）：
  - 为什么只点名 Read。依据是第 3 次尝试停止之后的只读分析（协调者草稿区 `m11b-attempt3-analysis.json`，三个核查者、三个方案与两位评审；所有者决定 R1 采纳其中的最小方案）：
    - 全部 35 个盲测作者的普查（按审计规则 v13 复算，与各请求进链的审计逐条相符）：受污染 3 个，真违规 1 个（run-03 req-0001 运行程序），误判 2 个，都出自非 Read 工具（run-04 req-0009 的 shell `for` 循环；run-05 req-0002 被 ripgrep 拒绝的 Grep）。误判率 2/35，真违规 1/35。
    - 说明版本与工具：v1 的 24 个作者中 23 个用过 shell；v2 的 9 个中 6 个（共 8 次）；v3 的 2 个都没有用 shell，却有 3 次 Grep（都在 run-05 req-0002）。v3 把作者从 shell 引向了 Grep，问题随之转到 ripgrep 的正则方言上。
    - Read 是审计核验最强的通道：结果中 “行号 + 制表符 + 文字” 形式的每一行都与登记内容逐行比对（第 6 节；结果中别的文字只忽略，不比对，所以这也不是完整的比对）。盲测作者 836 次 Read 只有 2 次错误结果，都是审计认得的“文件过大”；对 packet 目录的 Read 报的 EISDIR 也是认得的形式；INDEX.txt 列出各片的文件名，读 packet 不需要列目录或搜索。
    - 没有采用的两个方向：审计规则 v14 按运行钉住版本、逐字核验 ripgrep 的错误文字（这是放宽，所有者决定 Q3 排除了它，须所有者另立决定，只对新运行）；自定义只读作者类型（须持久化的代理文件；所有者决定 R4 把它预登记为后备，第 17 节）。
  - 残余风险：v4 只是说明，不是强制。Plan 作者照旧有 Bash、PowerShell、Grep、Glob，Claude Code 的工具权限没有收紧（改设置须所有者同意）；而 Plan 的系统提示本身主动推荐 Glob、Grep 与只读的 Bash：它请作者用 Glob、Grep 与 Read 找已有的模式，并把 Bash 限于 ls、find、cat、head、tail 之类的只读操作（run-05 req-0001 的 `prompt_snapshot` 中如此，分析的评审核对过）。作者照系统提示而不照 v4 时，调用照旧按第 6 节审计：认可形式之内的只登记通道差异，其余判污染、按 D7 停止。v4 也挡不住作者在第 13–16 段自行运行程序（derivation_execution 提供 python，作者仍有 Bash、PowerShell）：那仍只由说明 v2 起的那一句与审计的 `author_ran_program` 管。
  - 对策都只收紧，不改任何审计判定：只读自测（R2，第 8 节）；逐请求的审计与停止闸门 D7、D8 照旧；第 12 步记下并简报每一次非 Read 的作者调用，两段之间停下、由所有者决定，第 1 段有任何非 Read 的作者调用即按预登记把第 2 段改用自定义只读作者（R3，第 17 节）；后备（R4，第 17 节末）。分析的粗估（样本很小，只作参考）：作者不守 v4、用了非 Read 工具的概率每请求约 5%（2–15%），用了之后判污染约 15%；第 9–12 段走完约 70%（45–88%）。
  - 只读自测的边界：
    - 它只派一个作者、只有一个请求，是冒烟检查，给不出发生率的界（本节“作者运行程序”一条：0/1 的 95% 单侧上界是 0.95），只挡得住 v4 几乎无效的情形；
    - 它数的是进链的作者 transcript：发布作者与关闭作者取进链副本，放弃的尝试按审计的读法（原文件以副本开头又多写了时连同多写的部分）；发布作者与关闭作者在副本之后又写下的调用不在其中，R2 对它们没有覆盖：audit-final 读原文件只按审计规则 v13 判定（第 2、6 节），不按工具名计数，其中审计判为干净的 Grep、Glob、shell 读取不使任何部署核对不通过；
    - “本运行的自测”要求 `sameInstruction`（part A 决定 B6）：用 v3 等别的版本做的自测即使有 Grep，也只算本份不通过，不永久关闭 v4 运行的闸门；
    - 闸门只凭 `deployment/` 中的记录，且只有列出某个作者的非 Read 调用的记录与读不出的记录才使它永久关闭。以下情形闸门看不到，或只让那一份记录不通过（之后通过的只读自测会打开闸门），靠第 17 节第 9 步的停止报告与“不另生成自测”（与 D6 相同，本节“作者运行程序”一条）：从未做 `verify-author-selftest` 的自测；链无法核对的自测（`authors` 为 null）；记录里读不出的作者（`readable` 为假，例如进链副本不在了）与已派发、未进链的作者（尚未发布、放弃或关闭，`kind` 为 `none`，例如先做 `verify-author-selftest` 后 `publish`）；R2 之前的装置为 v4 运行写的记录（`loadRun` 不核对说明版本，旧装置能为 v4 运行写记录；没有 `selftestReadOnly` 与 `readOnlySelftest`，按决定 B7 打不开闸门，也不使它永久关闭）。不把前两类作者做成永久关闭，理由同第 17 节第 9 步：次序上的失误不应变成永久停止。
  - 段间的信号（R3）：发布的作者，进链审计的 `transcript.toolCalls` 已按工具名计数；放弃的尝试与关闭的作者，审计只记调用总数。第 17 节以只读脚本 `output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs` 从进链副本统一重算：与 `selftestReadOnly` 同一函数（`authorToolCalls`），只输出工具名与次数，对发布的作者另与审计的计数对照（`sameAsAudit`）。它不是装置的一部分，不在 git 中，与第 16 节的 `compare-requests.mjs` 同类；只读进链副本，不读原文件，作者在副本之后的调用同样不在其中。part B 在 run-01 至 run-05 的盲测运行上只读试过（输出写在草稿区）：发布作者的计数与各审计的 `transcript.toolCalls` 全部相同，统计与上面的普查一致（v2 的 9 个作者中 6 个共 8 次 Bash，v3 的 Grep 3 次）。
- 停止闸门 D7、D8（第 4 节）：
  - 只在 `claim` 与 `redispatch` 处拦，读的是盘上已写下的审计与关闭。在上一个请求 `audit` 之前就认领下一个，闸门看不到那次污染；所以第 16 节规定先 `audit`、再认领（第 2 次尝试的步进脚本在受污染的审计进链 25 s 之后没有读判定就认领了 req-0010）。复核修复第 1 批起这由装置执行（`AUDIT_PENDING`，第 4 节），不再靠协调者或脚本的次序，轮换之后也一样。仍看不到的是已派发、尚未发布的作者：它的污染要到发布、审计之后才判（期间可以认领别的请求）。
  - 不停下已派发的作者，也不停下引擎。`publish` 不设闸门（引擎仍在等这个回答），受污染请求的回答照常被引擎收下，其中请求的工具照常在实例中运行，直到预写步骤第 2 步的 stop（第 2 次尝试中 req-0009 请求的 `c7_checks.py` 在审计之前已开始运行，27 s）。“发布前先审计、受污染的回答不交给引擎”的预检没有采用（分析工作流列为可选、低优先；它要改发布与审计的次序）；这样的回答及其引起的程序运行由 audit-final 与报告写明。
  - D8 在关闭时按当时的调用状态与刚进链的作者副本判定，此后按调用的现状、关闭作者在关闭之后写下的内容与放弃尝试的现状再判。作者一侧除所有者列举的三类（中断或任何操作者输入、未迫使关闭、调用不在途）之外，复核修复第 1 批起另有记录已定下的不干净（污染、canary 等，决定 C3）；未核验的版本、未静止、原文件被改写或不在、关闭没有复制的作者仍只由 audit-final 判定（它们以后还可能改变，计入会误停）。结果尚未记下的工具调用只按输入判，所以作者停在一个读 packet 目录的调用上时，闸门不停，audit-final 在结果到来之前会判它不干净。延伸到被中断或记录不干净的放弃尝试（part A 决定 A5、决定 C3）与不再能收下回答的调用（决定 C2）只收紧。调用的出口不是 `retry_after_check` 而请求尚未关闭时，闸门要到 `close` 才停（决定 C2）：按标准次序先 `close` 再 `exit`，不会出现。复核修复第 2 批起（发现 idx 4，第 2 批决定 E2）：已发布请求的审计中 audit-final 必定再判出的发现（到达作者的操作者输入等，`audit_findings_permanent`，第 4 节）同样停止，时刻是审计写下之后的下一次 `claim` 或 `redispatch`（先审计、再认领）；仍可能消失的发现（`engine_answer_missing` 等）不计，只由 audit-final 判定。
  - 闸门不停的发现（复核修复第 5 批，发现 idx 13）：D8 只计 audit-final 必定再判出的码（第 4 节）。其余的不干净审计不停止运行，由第 16 节第 12 步的记录、给所有者的简报与第 13 步的 audit-final 处置；它们若到 audit-final 仍在（例如中继记录被移走的 `relay_record_missing`、`model_identity`），运行就在已经不能通过的情况下跑完这一段。是否把 D7 或 D8 扩展到一切 `verdict.clean` 为假的审计由所有者决定（第 5 批决定 K3）；实现者不建议：`engine_answer_missing` 在审计早于引擎保存回答时出现、之后消失（第 2 批核查者实测，第 2 批测试钉住），一律停止会误停；逐码扩展须先证明该码以后不会消失（第 5 批决定 K1 对两个码所做的）。
  - 停止本身不写链记录（被拒的 `claim`、`redispatch` 什么都不写）；判定的依据在进链的 `audit.json` 与 `closed.json` 中，`next`、`status` 另报，停止之后的第一个进链动作是预写步骤里的 `close` 与 `control stop`。
- 盲性核验（所有者决定 Q3 (c)；第 8、9 节）：
  - 只在两个部署核验中，只看探针与自测作者。逐请求审计不判定注入的说明文件（`instructions` 是允许的附件，只记事实）：实跑中某个作者的上下文若被注入说明文件，audit-final 照样通过。挡住它的是 Claude Code 版本闸门：版本变了须先重做作者自测，自测会查出新版本开始注入；同一版本在运行中途改变注入的做法（例如按远程配置）看不出，所以第 16 节的报告要列出逐请求审计记下的 `instructionFiles`。〔复核修复第 3 批更正（发现 idx 8）：“自测会查出新版本开始注入”只对把注入记下的构建成立。这一项的判据是没有注入的记录，没有核对构建是否会写下这种记录：本机构建 2.1.181–2.1.255 的 transcript 既没有上下文附件也没有 `instructions` 附件，复核核查者却见到 2.1.229 的主会话在没有任何读取或记录提到 MEMORY.md 的情况下成功编辑了它（Claude Code 拒绝编辑没有给模型看过的文件），即这种构建注入了而不记下。现在两个核验另要求所读的 transcript 记有 `environment`、`session_context`、`prompt_snapshot`（`contextRecorded`，第 8 节），不记上下文的构建因此不能通过；`verify-probes` 另要求探针只在一个构建上，带 `stopGates` 的运行中还须与自测的构建相同。仍挡不住的：记下上下文、却把注入放进上下文而不记下（或改以系统提示正文、新的附件类型注入）的构建。它只由第 16 节第 0、9 步的人工核对挡住（构建须为 2.1.284，本机在这一构建上会被注入的子 agent 全部记有 `instructions` 附件）；把构建钉在核对过记录方式的构建上（像 `CUT_HANDLING_CHECKED_VERSIONS` 那样的清单）是否由装置执行，由所有者决定（派发闸门的拒绝信息本就写明钉住构建由所有者决定）。〕
  - 依据的是 Claude Code 把说明文件记为 `instructions` 附件、附件带 `files` 清单这一种形状；它若改以别的途径注入（系统提示正文、别的附件类型），这一项看不到。别的附件类型在逐请求审计中判污染；系统提示中出现 MEMORY.md、CLAUDE.md 字样只记为标志（第 6 节）。〔复核修复第 3 批更正（发现 idx 6）：“别的附件类型在逐请求审计中判污染”只对作者成立：探针从不经逐请求审计（`probeReport` 只按工具调用判定），自测作者经审计，其污染使 `offlineSelftestPassed` 为假。2.1.284 的程序文本中还有两种把说明或记忆文件送进上下文的附件：`nested_memory`（读某个路径时载入的 CLAUDE.md，以 guidance_loaded 连同文件正文渲染）与 `relevant_memories`（按相关性召回的记忆文件）。现在两个核验都把它们所带的文件计入 `noInstructionFiles`，另把文件清单为空而记录存有渲染的 `instructions` 附件计为读不出（它在逐请求审计中是上下文，此前审计与两个核验都放行）。别的非上下文附件（`edited_text_file`、`queued_command` 等，可能由探针自己的工具调用引起）对探针仍不判定；自测作者照旧由审计判污染。复核核查者的只读结论：2.1.284 中 `relevant_memories` 的唯一来源在子 agent 中不运行（带 `agentId` 即返回），`nested_memory` 只随读取文件出现；本机 3,459 个子 agent transcript 中两者都没有出现过，这一收紧的实际作用是预防。〕
  - 派发闸门读核验记录的办法（复核修复第 2 批，发现 idx 3，第 2 批决定 E1，推翻 part A 决定 A9 的后半）：带 `stopGates` 的运行要求最新的 `verify-probes`、`verify-author-selftest` 记录本身写着 `noInstructionFiles` 为真（`verify-instance` 写着 `runStopGates` 为真）；更早装置写的记录照样写 `passed`，不再算通过（第 8 节）。仍挡不住的：`run.json` 本身缺 `stopGates` 的运行，闸门整个不生效（准备记录有而 `run.json` 缺的，由本装置的 `verify-instance` 判 `runStopGates` 不通过，旧装置不核对这一项）；以及以装置之外的办法写成的记录。复核修复第 3 批起所要求的检查另有 `contextRecorded`（两者）与 `oneClaudeCodeVersion`（`verify-probes`）。
  - 显示注入的记录不被之后的核验取代（复核修复第 3 批，发现 idx 7）：带 `stopGates` 的运行中，闸门读本运行的全部 `verify-author-selftest`、`verify-probes` 记录，任何一份列出注入的文件或读不出的附件（或整份读不出），该项从此不通过（`instructionFileRecords`，第 8 节），与 D6 同理（第 10 节，第 16 节第 9 步“不换作者重做”，决定 B11）。在此之前只读最新一份：换一个作者重做自测、或给探针一个更晚的 `--since` 重跑，就能以通过的记录取代显示注入的记录。只收紧：新运行在规程之内不会走到这一步（第一次显示注入即停下报告）。仍挡不住的是整份删掉那份记录：这是对证据的改动，而每次核验的标准输出另存在该段的 `step0\`（第 16 节的写法约定），报告可以对照。不带 `stopGates` 的运行照旧只读最新一份。
- 本机待机与中断（所有者决定 Q4；第 4、16 节）：
  - 不放宽，只预防。电源设置只由所有者改，协调者只读（`powercfg /qh`、`powercfg /a`、电池状态）。`powercfg /requests`（看保持唤醒的请求是否生效）要管理员权限，协调者读不到；桌面应用的保持唤醒请求能否挡住 Modern Standby 没有验证过。
  - Kernel-Power 事件在第 14 步只读列出，是事后的记录，不是闸门：待机期间截止到期的调用照样成为 `unknown`，它的关闭按 D8 使运行停止。
  - 写本节时（2026-09-30）只读所见：接交流电源；交流电源下 STANDBYIDLE 为 0（从不睡眠）、VIDEOIDLE 为 0（从不关闭显示），LIDACTION 为 1（合盖即睡眠）、PBUTTONACTION 为 1（睡眠）。所以开跑之前须由所有者把交流电源下的合盖操作改为“不采取任何操作”，或批准保持唤醒请求并全程开盖（第 16 节第 0 步）。
- 审计规则 v16（M287 part A，所有者决定 H1、H3；第 6 节）：
  - Grep 的 regex 错误文案白名单只来自本机 Claude Code 2.1.309 内置的 ripgrep 14.1.1 的实测（31 条）。别的 ripgrep 版本改了措辞或插入符的排布、探针无法经 Claude Code 的调用触发的种类，照旧判 `unverifiable_tool_error`（带 `misjudgementHold` 的运行可以暂停）。
  - Read 三种整段提示的文字取自 2.1.309 的程序文本；“比 offset 短”提示的行数算法也只读了程序文本、没有实测，数不对时判 `unverifiable_tool_result`（可以暂停），不判 `registered_packet`（会直接停止）。
  - Read 的结果为空字符串现在判 `unverifiable_tool_result`（v15 判干净）：本机 43,534 次 Read 中空字符串只出现在读图片时，读文本文件从未出现。
  - 不比对“尺寸超限”错误中显示的尺寸与登记字节数（所有者决定）：packet 中的文件被换成另一个同样过大的文件时，这条错误看不出来；它只显示尺寸，不带任何文件内容。
  - Read 行号后的冒号只凭 2.1.309 的程序文本登记（本机从未出现，开关 `tengu_tab_read_sep` 一直是关的）；装置不核对一段结果是否通篇用同一种分隔符、冒号是否只在有制表符开头的行时出现：这样的行照样逐行比对，所以只差在“是不是 Claude Code 自己会写的样子”。Grep 的分页说明不核对 `limit` 的数字是否等于调用的 `head_limit`（默认值随版本可能不同），只核对它是数字。
- 截止前的余量（M287 part A，所有者决定 H2；第 4 节）：
  - 预算是经验公式：运行开头还没有已发布作者时只有 23 分钟的下限，长阶段的第一位作者可能用得更久；`--accept-deadline-risk` 放行的作者照样可能到截止还没作答，调用一成为 `unknown`，运行照旧按 D8 停止（`call_not_in_flight`）。
  - 只在 `claim`、`redispatch` 时判一次，`next` 显示当时的值；认领之后到 Agent 工具启动作者之间的耽搁不计入。
  - 退路（`meta.history` 中的发出时间加准备记录的调用时限）看不到延长；本机待机时引擎的计时器到唤醒才触发，期间剩余时间显示为负，调用仍是 `sent`。
  - 作者仍在工作时 `next` 只附剩余时间：这时关闭或等待都会丢掉验收，装置没有办法（所有者决定 Q4：只预防）。不使用引擎的延长接口（第 4 节“截止前的余量”）。
  - 预算不小于调用的整个时限时（`closeWouldNotHelp`），关闭帮不上忙，装置只把它说出来，派发与否仍靠 `--accept-deadline-risk`；这时派发的作者同样可能来不及。
- 误判暂停、装置钉住与规则谱系（M287 part A，所有者决定 H4；第 4、15 节）：
  - 每个运行至多一次 reaudit（`maxPerRun` 为 1；装置接受任何正整数，调大须所有者决定），每个请求至多一次，被拒一次之后不再暂停；受污染的请求多于剩下的次数时不暂停。Codex 运行与没有这一字段的运行（run-01 至 run-15）不适用。
  - 只有 `unverifiable_tool_error`、`unverifiable_tool_result` 可以暂停；`unverifiable_shell_output` 与其他一切污染照旧停止，放弃的尝试与关闭的作者中的误判照旧经 D8 结束。v16 新增的 `unverifiable_tool_result` 也可以暂停：一条被注入的没有行号的行先使运行暂停而不是停止，但只有把它当作 Claude Code 的固定文案登记、又通过篡改自检，才能放行。
  - 事后登记文字有“挑结果”之嫌。缓解只有：只认固定文案、篡改变体的自检（两端五个，审查补正起另有文字内部的标记与逐词替换，见第 4 节“reaudit”）、文字的 sha256 进链、重审其他已审计的请求、每个运行一次、audit-final 列出。篡改变体不是证明：内部变体抓得住在文案中间留自由槽，但只换字母词、不改数字，规则若在数字位置或标点上放宽，仍可能漏检。
  - `findingCodes` 只许 `engine_answer_missing` 消失（协调者 2026-10-29 受所有者委托的决定；原先的所有者决定是逐项相同）：审计时引擎还没收下回答、reaudit 时已收下，reaudit 照常通过；其他码出现或消失、`engine_answer_missing` 新出现都拒绝，运行停止。
  - 被中断的 reaudit 留下的成功记录照旧原样进链，不重做比对（它只在全部检查都在同一规则、装置与原审计下通过之后才写下，与被中断的审计留下的 `audit.json` 同理）。
  - `phase` 与 reaudit 读中继（实跑时为 `/__status`，离线时为 inbox）；中继停掉或读不出时暂停停在第 1 步、reaudit 拒绝，须先恢复中继。中继已把请求归档为 aborted（先 stop 后 intake）之后，装置在 reaudit 时看不出来，只有 audit-final 的 `relayRecords` 判出。
  - reaudit 只重审已审计的请求；关闭请求的作者与放弃的尝试不在比对之内，由 audit-final 按现行规则审计。
  - 装置钉住只覆盖 `tools/lightweight/blind/` 下的 `.mjs`（作答说明另有 sha 钉住）；装置从别处导入的模块（例如 `tools/release-contract.mjs`）与 Node 版本不在钉值内。`verify-instance` 不拿 `misjudgementHold`、`harnessPin` 与准备记录比较（第 4 节）。

## 13 M10b 部署（带入任务）
（本节是 M10b 的一级带入。M11b 起的链式带入与第 0 步见第 14 节；本节的前提与复制在那里照样适用，改动之处在那里写明。）

依据：实施计划 M10b（部署修复后的提交，同一任务，停止边界设在 research_target_contract 之后，开启 Auto；在 after idea_confirmation 边界做关联运行的预览与创建；报告标明“分段、跨版本”）；M10a 协调者定案第 4–6 项（K8 在部署前修；INSPIRE 探针；新实例 `output/lightweight-validation/run-02`，带入 run-01 的任务目录与共享缓存，run-01 保持不动，作为 M9 证据）；M9 协调者裁定 F3（`inputTokens = 800000`，中继不设 `--max-body-bytes`）。

**带入是什么。** `prepare-run.mjs prepare` 加 `--carry-from <早先实例> --carry-task <lw-id>`（两者同给或都不给；`carry.mjs`）：
- 前提（导出之前核对，只读；任一不满足即以具名错误拒绝，什么都不建）：
  - 早先实例由本脚本准备（`.lightweight-instance/blind-prepare-record.json`，不是演练）（`CARRY_EARLIER_NOT_PREPARED`）；目标、新盲测运行（`--blind-run`）与其 packet 根目录（`--packets-root`）都不是早先实例或早先盲测运行（准备记录所写），也不与其中任一互相包含（`CARRY_SAME_INSTANCE`；复核修复第 2 批之前只核对目标与早先实例，`--blind-run` 误填为 run-01 或 run-01-blind 之下的目录也能通过，`init` 随后在其中建运行）；
  - 它记录的前端、后端、中继端口在 127.0.0.1 与 ::1 上都没有监听（`CARRY_EARLIER_RUNNING`；run-02 与 run-01 用同一组端口 5177/8791/9806，所以先准备、后启动 run-02）；
  - 任务目录存在，根下没有 `.engine-lock*`（`CARRY_TASK_LOCKED`，写明持有进程是否仍在运行）；运行状态按引擎的定义处于静止：`machine` 为 `waiting_user`（停止边界、暂停、未开始等任一原因）或 `flow_complete`，没有 open call，重做意图与关联意图都不是 pending，没有状态为 `sent` 的调用，每个工具操作都已保存结果，每个程序运行的执行记录（`run/executions/<id>/record.json`）都已结束（M11a 复核修复第 4 批；执行记录为 starting、running 或读不出即不静止：早先实例下一次启动时由启动扫描核对，操作仍为 running 的由引擎在下一次操作时核对）（`CARRY_TASK_BUSY`）；带入的正是判为静止的字节：上述判断读到的文件在要复制的文件求 sha256 时字节不变、原来没有的仍没有，其间没有新出现的调用目录、工具操作、执行记录或意图（`CARRY_SOURCE_CHANGED`），也没有新取的引擎锁（`CARRY_TASK_LOCKED`）（复核修复第 3 批；第 12 节）；
  - 早先的盲测运行（准备记录所写）若自身带入过调用（`run.json` 有 `carriedCalls`），按第 14 节的链式带入核对（M11a part B 之前以 `CARRY_CALLS_UNBOUND` 拒绝，写明是链式带入）；链有效；运行目录中每一份 audit-final 记录都能读出、是 audit-final 报告且 `auditedAt` 可解析，也没有 audit-final 写入中断留下的暂存文件，否则无从判定哪一份最新（`CARRY_AUDIT_UNUSABLE`，写明文件；复核修复第 3 批）；其最新的 audit-final 记录通过（M11a part B 起，或因关闭的请求而不通过、`passedExceptClosed` 为真，第 14 节），审计的是本运行、现在这条链（记录数、链头、`run.json` 的 sha256），引擎调用都已对应（`CARRY_AUDIT_UNUSABLE`）；用审计自己的代码现算，任务的每个调用恰好绑定一个请求，请求身份中的提示 sha256 等于调用的 request.md，且在该 audit-final 审计过的请求之中；该 audit-final 核对过的交付按要复制的字节现算：调用的 `answer.txt` 等于该请求进链的回答，状态为 `received`，引擎记下的结束原因等于该请求交给中继时的结束原因（`CARRY_CALLS_UNBOUND`；第 12 节）；
  - 要复制的两棵树及通往它们的目录中没有链接、junction 或其他重解析点（`CARRY_LINK`），每个文件都能整读（`CARRY_UNREADABLE`）。
- 复制：只复制 `app-data/lightweight/tasks/<lw-id>/**` 与 `app-data/lightweight/cache/**`，到新实例的 `app-data/lightweight/`。模型密钥、设置、会话、中继 runtime（`app-data/live-api`）、上传、沙箱、`model-limits.json` 与其他任务都不带（清单 `notCarried` 列出名字）。复制在导出之前进行，暂存在目标旁边的 `<目标>.carry-staging-<uuid>/`（同一卷；复核修复第 5 批，此前复制在导出之后，失败时留下已导出的目标）：每个文件复制前按核对时的大小与 sha256 重读（变了或读不出即 `CARRY_SOURCE_CHANGED`），写后读回核对，保留源文件的时间；这一步失败时暂存目录删去，为它新建的上级目录也删去，什么都没有导出。导出之后一次改名移入新实例的 `app-data/lightweight/`：改名在 3.15 s 内重试后仍失败（Windows 上另一进程占住暂存中的文件）即 `CARRY_COPY_FAILED`，暂存目录删去（此前抛出的是没有名字的 EPERM）；改名之后整棵树再与清单逐文件比对。早先实例一概不写（测试对早先实例与其盲测运行前后逐文件 hash）。
- 清单 `<目标>/.lightweight-instance/carry-manifest.json`（`lightweight-blind-carry-v1`）：早先实例（目录、提交、发布指纹、准备与部署记录的 sha256、端口）、早先的盲测运行、所用的 audit-final 记录（路径、sha256、审计规则版本、链头）、任务的状态、每个复制文件（相对路径、大小、sha256）、任务的每个引擎调用（taskId、callId、stageId、status、modelId、作答的请求、提示 sha256、回答 sha256（即进链的回答）、交给中继时的结束原因、调用目录每个文件的 sha256）、核对（端口、锁、状态、重解析点的核对方式与路径数、交付现算的调用数）。准备记录的 `carry` 与新盲测运行 `run.json` 的 `carriedCalls` 都写明清单的路径、sha256 与调用数；审计按第 6 节“审计规则 v10”对待这些调用。`--dry-run` 同样带入，`cleanup-dry-run` 删去它建的一切（清单随其余记录复制到 `--evidence`）。演练盲测运行只在确属这次演练时删去（复核修复第 4 批）：在 `<仓库>/output/` 之内，不在实例之内也不包含实例，是真目录（不是链接）；顶层只有装置在运行目录中建的条目（`run.json`、`chain`、`heads`、`packets`、`state`、`coordinators`、`deployment`、`interrupted`、`lock`、`audit-final-<时间>.json` 及其暂存文件）；`run.json` 与准备记录的 `run.config` 逐字节相同；其下任何位置都没有链接、别的 `run.json` 或 `.lightweight-instance/`，遍历中有目录读不出也算不满足。任一不满足即 `UNSAFE_CLEANUP`，此时什么都没有复制、解除或删除；`--evidence` 落在实例或要删的盲测运行之中时 `INVALID_OPTION`。此前 `<仓库>/output/` 之内的任何盲测运行路径都整个删去，唯一的保护是一次吞掉错误的链接遍历：`--blind-run` 误填为上级目录（例如 `output\lightweight-validation`，当时还能通过）时，run-01 与 run-01-blind 会一起删去。在 `<仓库>/output/` 之外的演练盲测运行照旧留下（结果写明原因）。`prepare` 另拒绝包含实例的 `--blind-run`（`INVALID_OPTION`，导出之前）。
- 盲测运行目录：`--blind-run` 须不存在或为空目录，导出之前核对（`INVALID_OPTION`，什么都不建）；`init` 本身也只在不存在或空的目录中建运行（`RUN_DIRECTORY_NOT_EMPTY`，什么都不写；复核修复第 2 批之前它在任何没有 `run.json` 与那六个目录名的目录中都会建运行，例如一个实例目录）。
- 准备中途失败（复核修复第 5 批）：`--target` 须不存在或为空目录，导出之前核对（`INVALID_OPTION`，什么都不建；此前同一目标再准备一次会一直走到 `deploy.mjs` 才被拒绝，拒绝输出写在前一次的 `prepare-deploy.log` 之上；该日志现在也只独占写入，已有时另取带时间的名字）。导出一完成即写 `.lightweight-instance/prepare-started.json`。此后任何一步失败（改名、`models.json`、超时链、传输、指纹、`init`、准备记录）都保留原错误码，没有名字的错误记为 `PREPARE_INCOMPLETE`；信息写明目标留下了导出的树、两个指向本检出依赖目录的 junction，且没有准备记录，不得启动，也不得手工删除（递归删除可能顺着 junction 删到依赖目录），并给出收拾命令 `prepare-run.mjs abandon-prepare --target <目标> [--evidence <目录>]`。该命令只接受在 `<仓库>/output/` 之内、有写着该目标的 `prepare-started.json`、没有 `blind-prepare-record.json` 的目标（否则 `INVALID_OPTION` 或 `NOT_ABANDONABLE`）；目标之下的每个链接都须是部署记录所列的 junction（否则 `UNSAFE_CLEANUP`）；`--evidence` 不得落在要删的东西之中（`INVALID_OPTION`）。这些都在复制、解除与删除之前核对。都满足后复制全部记录，先解除 junction（依赖目录保留），再遍历确认没有链接，然后删除目标；记录所写的暂存目录仍在时一并删去；盲测运行只在其中恰是本次 `init` 所建的内容（`tasksRoot` 为本目标的 `run.json` 与五个空目录）时删去，准备之前就在的空目录只清空；记录所写的 packet 根目录为空时删去；其余留下并写明原因。之后可用原命令重新准备。
- `harnessVersion` 不升：`carriedCalls` 是追加字段，没有它的运行照旧；判定的改变由审计规则 v10 标明（M8.1 与结束原因旁路的先例）。

**第 0 步的次序**（任一项不通过即停止并报告；各项核验与记录都写入 `run-02-blind/deployment/`）：
1. 准备并带入（M10b 准备提交存在之后；导出的是该提交）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --commit <M10b 准备提交> --blind-run "E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind" --packets-root "E:\qa\<8 位随机十六进制>" --canary-record "E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json" --carry-from "E:\示例\autophysicistv4\output\lightweight-validation\run-01" --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   run-01 的服务保持停止，也不为此启动（它们与 run-02 同端口）。准备记录的 `afterStart` 按以下次序列出第 3–8 步，`verify-first-call` 写明带入的任务（M10b 准备复核修复第 6 批：此前把作者核验列在开启 Auto 与 `verify-first-call` 之后，与本次序相反；照那个次序做，首个请求的 90 min 时限在作者核验期间照走，而 `claim` 在四项核验都通过之前不派发）。不带入时，`afterStart` 同样把作者核验列在建任务、开启 Auto 之前（第 8 节“M9 第 0 步”在启动之前就做了）。准备在导出之后失败时，按错误信息先用 `abandon-prepare --target <run-02>` 收拾，再用同一命令重新准备（上文“准备中途失败”）；不要手工删除 run-02。
2. 启动：`services-command --target <run-02>` 打印的 `services.ps1 -Action start ... -ServiceConfig ...`。重启之后 Auto 为关（引擎恢复时关掉 Auto；带入的 `control.json` 本来就是关）。
3. `prepare-run.mjs verify-instance --target <run-02>`：须通过（第 8 节第 3 步）。其中 `runCarriedCalls` 核对 run-02-blind 的 `run.json` 写着准备记录所带入的清单（路径、sha256、调用数 10）且清单能载入：`run.json` 在第一条链记录中定下，运行开始之后无从补救，所以缺了它（例如 `prepare` 或 `reinit-blind-run` 没有交给 `init`）要在这里停下，而不是等实跑之后由 audit-final 把 10 个带入的调用列为未绑定（M10b 准备复核修复第 6 批；此前 `verify-instance`、`verify-first-call` 与 `claim` 都看不出）。第 0 步中若用过 `reinit-blind-run`，这一项与其余三项都对新运行重做（第 8 节）。
4. `prepare-run.mjs declare-limit --target <run-02> --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000`：只在该盲测运行最新的 verify-instance 记录通过之后才发送（否则 `INSTANCE_UNVERIFIED`，什么都不发）；经 `PUT /api/v4/lightweight/tasks/<lw-id>/run-config` `{"modelLimits": {"blind-relay/claude-opus-5-5-plan": {"inputTokens": 800000}}}`（带 `X-AutoPhysicist-Release` 为准备记录的指纹），再读回 `app-data/lightweight/model-limits.json`、`model-limits-history.jsonl` 与 `GET /api/v4/lightweight/model-limits`；结果写 `deployment/declare-limit-<时间>.json`，不通过时退出码 1。发送之前先经 `GET /api/health` 核对后端端口上的正是本实例：状态 ready、`projectRoot` 为目标、指纹为准备记录的。不符即 `BACKEND_NOT_TARGET`，读不到回答即 `BACKEND_UNREACHABLE`，两种情况都什么都不发（复核修复第 5 批）。此前只凭最新的 verify-instance 记录，而它可能早于这次启动；发布指纹头也挡不住同一内容、同一端口的另一个实例，例如同一棵树的演练实例。PUT 抛出时（后端已停，或写入已落盘后才超时）照常写记录，记为不通过，`response.error` 写明错误及其 cause，读回的文件显示写入是否已落盘；此前不留记录，只有 stderr 一行。这是一次配置输入：`blind.mjs operator-input --run <run-02-blind> --kind config --note "declare-limit inputTokens 800000（M9 裁定 F3）"`。它不是 `claim` 的前提。
5. `prepare-run.mjs probe-inspire --target <run-02>`（对 inspirehep.net 的两次只读 GET，在本次实跑授权之内）：地址与字段取自部署后的构建（`server/dist/lightweight/tools/sources.js` 的 `inspireSearchUrl`、`INSPIRE_SEARCH_FIELDS`），请求也由部署后构建自己的获取客户端发出（`server/dist/v4/acquisitionHttp.js` 的 `BoundedAcquisitionClient`，每个查询一次 `get`，与应用发 INSPIRE 检索相同：它自己的请求头、只连解析到的公网地址、官方主机之间最多 3 次重定向、只收 identity 编码、按线上字节计的单次下载上限 16 MiB）；一个主题查询与一个大合作组查询各取 5 条（可用 `--topical-query`、`--collaboration-query` 另给）。须客户端按应用的标准取得响应（回执状态 ok 且完整）、HTTP 200、JSON hits、每个查询至少一条有 `authors[].full_name`、给出的 `preprint_date` 都是 YYYY、YYYY-MM 或 YYYY-MM-DD、响应字节在上限内；没有作者或没有预印本日期的记录照收并计数。记录 `deployment/inspire-probe-<时间>.json` 只有数目、大小、键集、作者数与回执（状态、HTTP 状态、错误、`content-type`/`content-encoding`/`content-length`、字节数、请求数与重定向数；`transport` 为 live），不记姓名、题目、摘要或记录号。正文不是 UTF-8 或不是 JSON 时，只记错误名与位置，不记错误信息（复核修复第 5 批）：Node 的 JSON 错误信息会引用出错处附近约 20 个字符的正文，可能正是作者姓名。请求失败时记客户端回执中的错误，它来自应用自己的 HTTPS 请求，写明原因（如 `getaddrinfo ENOTFOUND`、`connect ECONNREFUSED`），不含正文。应用遇到 429、502、503、504 会退避重试，探针不重试，遇到即记为不通过，由协调者判断是否重跑。复核修复第 4 批之前，探针用 Node 自己的 fetch 发请求：请求头与应用不同（`Accept: application/json`、`Accept-Encoding: gzip, deflate`）、任何重定向都失败、压缩的响应被 fetch 解开后照样通过，所以它通过不能说明应用自己的请求能取得未压缩的 JSON，不通过也可能只是应用本会跟随的一次重定向。不是 `claim` 的前提；不通过即停止并报告，由协调者决定是否回退 `INSPIRE_SEARCH_FIELDS`（L16）。
6. 作者核验：按第 8 节“M9 第 0 步”第 2、3 项对 run-02-blind 重做 `verify-probes`（探针晚于 run-02-blind 的 `createdAt`）与 `verify-author-selftest`（自测运行建于它之后）。`claim` 要求四项核验都通过（第 8 节）。
   M10b 第 0 步的实际情况（2026-09-29）：重启后 Claude Code 自动升到 2.1.284。真实作者自测（`output/lightweight-impl/M10b/selftest-author`）起初生成不出来：生成脚本的次序与 `initRun` 冲突（第 10 节），修复后重新生成。自测作者随后在审计规则 v10 下判为受污染，唯一的原因是 2.1.284 给每个子 agent 写的 `credential_org` 附件，也就是这一步的自测按设计拦下了新版本带来的变化。按第 6 节“审计规则 v11”处理之后，同一自测按 v11 只读重算，`offlineSelftest.passed` 为真。自测运行进链的审计（`state/req-0001/audit.json`，链记录 `published -> audited`）永远是 v10、受污染：`audit` 对已 audited 的请求只原样返回进链的审计（`alreadyAudited: true`，其中 `auditRulesVersion` 仍为 v10、`verdict.contaminated` 仍为真），什么都不写，无从按 v11 重做（第 6 节“审计规则版本”一行；M10b 第 0 步复核修复第 2 批更正此前“进链的审计由协调者重做”的说法）。算数的是按当前规则的重算：协调者只按 v11 对自测运行做 `audit-final`（写入，记录留在自测运行中）、对 run-02-blind 做 `verify-author-selftest`（它自己再以 `write: false` 重算一次 audit-final）。记录中 `chainedAuditRulesVersions` 为 [v10]、`auditRulesVersion` 为 v11、该请求的 `auditRulesVersion` 为 {chained v10, current v11}、`storedVerdictEqualsFresh` 为假、`verdict.contaminated` 为假，都是预期的：规则不同，“不比同版本的进链审计宽松”一条不适用；判据是 `offlineSelftest.passed`（第 10 节）。不要因 `audit` 打印的 v10 受污染结论而重新生成自测或回退规则。2.1.284 同时核对了截断处理与交回形式（第 5 节），加入 `CUT_HANDLING_CHECKED_VERSIONS`。
7. 经界面或 API 设停止边界并开启 Auto：`PUT /api/v4/lightweight/tasks/<lw-id>/boundary` `{"stopAfterStageId": "research_target_contract"}`，然后 `POST /api/v4/lightweight/tasks/<lw-id>/auto` `{"enabled": true}`；各登记一次操作者输入（`--kind boundary`、`--kind auto_on`）。M9 的验收“操作者输入只有创建与开启 Auto”在 M10b 读作：带入代替创建；停止边界、上限声明与开启 Auto 都是部署配置，逐次登记，报告中逐条列出（M10b 准备的决定，协调者与所有者可推翻）。
8. 首个请求到达后 `prepare-run.mjs verify-first-call --target <run-02> --task <lw-id>`：带入的调用不计（记录写明 `carriedCallsExcluded`，run-01 为 10），检查的是本实例引擎发出的第一个调用（idea_generation）；带入之前的事件不计入 provider_unavailable 的核对。只有带入的调用时以 `NO_CALL` 拒绝。须通过。此后按第 4 节的操作循环运行。
9. 运行中：RC 交付后并列视图可以打开（界面，本地不抽取、不比较）。
10. 到达停止边界（research_target_contract 之后）且中继无 pending：先在 idea_confirmation 之后的边界做关联运行的预览与创建——`GET /api/v4/lightweight/tasks/<lw-id>/linked-runs/preview?boundary=idea_confirmation`，再 `POST /api/v4/lightweight/tasks/<lw-id>/linked-runs` `{"boundaryStageId": "idea_confirmation", "boundaryDeliveredAt": <预览给出的交付时间>}`；新任务处于 `waiting_user(linked_run_created)`、Auto 关、调用为 0（登记 `--kind linked_run`）。关联运行只读原任务，继承的调用在新任务的 `inherited/` 之下、不在 `calls/`，所以不进引擎调用对照；它不发请求，所以不必开 Auto。用户不选此项时归档即可。
11. **在服务仍在运行、中继 idle 时**运行 `audit-final --run <run-02-blind>`（第 4 节第 8 步），然后才停服务。期望：`engineCalls.carried` 为 count 10、unchanged 10、changed、missing、boundByRequest 都为空，`unmatched` 为空；带入的调用若有任何改动，报告逐文件列出，不通过。
12. 报告标明“分段、跨版本”：Source 1–4 由 run-01（`771a31a`，定义 0.3.0，审计规则 v8 通过）交付，Idea 5–8 由 run-02（M10b 准备提交，定义 0.5.0；审计规则 v11，M10b 第 0 步起，作者运行在 Claude Code 2.1.284 上）交付；两段的 audit-final 分开写明。

**演练**：M10b 准备以工作树的临时 commit 对象对 run-01 做了一次带入的 `prepare --dry-run`，然后 `cleanup-dry-run`；run-01 与 run-01-blind 前后逐文件（路径、大小、sha256、修改时间）相同。证据在 `output/lightweight-impl/M10b/prep/dry-run/`（实施记录“M10b 准备”一节）。

## 14 M11b 部署（链式带入）

（M11b 第 1 次尝试按本节部署 run-03：第一个请求即因作者在本机运行程序而判受污染，尝试停止，保留为证据。run-04 按第 15 节部署；本节各步的判据照样适用，但本节命令中的 run-03、run-03-blind、`M11b\evidence\` 的列表与审计规则 v12 都是第 1 次尝试的，run-04 的命令在第 15 节写全，照第 15 节做。第 3 次尝试的 run-05 按第 16 节部署，命令在那里写全（第 16 节为第 3 次尝试定下的 run-06 从未部署，名字已重新分配）；第 4 次尝试的 run-06、run-07 按第 17 节部署，命令在那里写全；第 5 次尝试的 run-08 按第 18 节部署，命令在那里写全；第 6 次尝试的 run-09 按第 19 节部署，命令在那里写全；M12b 的 run-10 按第 20 节部署，命令在那里写全。）

依据：实施计划 M11a 第 7 项（2026-09-28 增补；2026-09-29 按所有者决定 H1 (b) 修订：关闭请求的调用照原样带入，早先 audit-final 以 `passedExceptClosed` 为准）与 M11b（新实例 run-03，从 M11a 之后的提交部署，带入 run-02 的任务，停止边界在 calculation_need_check 之后）；M10b 停点的所有者决定与协调者的范围决定（2026-09-29，实施记录“M10b 停点：所有者决定与之后的处理”）：H1 (b)、F8、F10、H3/H11、H4、H6、H7、H9、H12。

**链式带入是什么。** `prepare-run.mjs prepare --carry-from <早先实例> --carry-task <lw-id>` 与第 13 节相同，另外接受自身带入过调用的早先实例（run-02：它的盲测运行的 `run.json` 有 `carriedCalls`）。前提在第 13 节之外改为（`carry.mjs` 的 `earlierAudit`；任一不满足即具名拒绝，什么都不建，早先实例与盲测运行一概不写）：
- 早先盲测运行最新的 audit-final 通过，或者因关闭的请求而不通过、`passedExceptClosed` 为真（第 6 节“审计规则 v12”）。没有这一字段的记录（v12 之前，例如 run-02-blind 的 v11 记录）按同一规则由记录推出：记录中的各条件（`run.mjs` 的 `auditFinalConditions`）除“没有关闭的请求”之外都成立，且每个关闭请求的各条都成立（引擎一侧的三条按要带入的字节现算，作者两条见下文“关闭请求的调用”一条）。记录没有关闭的请求而 `passed` 为假时不接受（`CARRY_AUDIT_UNUSABLE`，“it did not pass”）；记录写着 `passedExceptClosed` 为假时同样不接受。清单与准备记录写明所用的判据（`auditFinal.acceptedBy`、`passedExceptClosedSource`）。记录列出的关闭请求须恰是链中关闭的请求。
- 早先实例自己的调用照第 13 节绑定到早先盲测运行的请求（清单中 `origin: bound`，`level: 1`）。
- 关闭请求的调用照原样带入，不绑定到任何请求（`origin: closed`，`closed: true`，`binding: "closed, not bound"`）：它须满足 `passedExceptClosed` 的各条。引擎一侧的三条按要带入的字节现算（调用记录的状态、`receipt` 与 `resolution`，调用目录的文件名；重试调用在记录中由审计干净的请求作答，该请求的身份与 request.md 现在的字节相符）。作者两条（`closedAuthorsClean`、`closureForced`，M11a 复核修复第 10 批）取自记录对关闭作者的审计（`closedRequests[].authors`），记录审计的副本须恰是链中关闭记录所列的副本（文件名与 sha256），否则按没有审计处理。记录没有作者的审计（v12 在本批之前的记录，以及 v12 之前的记录）时，该关闭只在所有者按名接受时带入：`prepare` 另加 `--accept-closed-unaudited req-NNNN[,…] --accept-closed-unaudited-note "<谁接受、依据>"`（两者同给或都不给，只随带入）；点名的不是这样的关闭即拒绝（`CARRY_OPTIONS`）；接受写入清单的 `closedRequests[].acceptedUnaudited` 与 `auditFinal.closedUnauditedAccepted`，并写入准备记录。任一条不成立即 `CARRY_CALLS_UNBOUND`，写明是哪一条。run-02 中是 req-0011 的 `call-d4fb1e2b…`：`sent_after_stop`，目录只有 `inputs.json`、`meta.json`、`request.md`，不在记录的 `perRequest` 之中；它在装置复制关闭请求的作者之前关闭，作者没有审计，须按名接受（第 2 步）。
- 早先运行带入的调用（链式）：它的清单须是它的 `run.json` 所写（sha256、调用数），只含这一任务，否则 `CARRY_CALLS_UNBOUND`；记录的 `engineCalls.carried` 须显示它们全部未变（count 与 unchanged 都等于清单的调用数，changed、missing、boundByRequest 为空，`problem` 为空，sha256 为同一份清单），否则 `CARRY_AUDIT_UNUSABLE`；每个调用的目录按要带入的字节须与那份清单逐文件相同，否则 `CARRY_CALLS_UNBOUND` 写明改动、缺失或多出的文件。它们沿用那份清单的绑定（作答的请求、提示与回答的 sha256、结束原因；在那一级已是关闭的仍是关闭），层级加一（`origin: carried`，`level` 为 2、3…），`via` 逐级记下经过的清单（路径、sha256）、清单所在的盲测运行与这一级所用的 audit-final，以及绑定出自哪一级的盲测运行与 audit-final（`boundBy`：作答并绑定该调用、或关闭它的那一级，每一跳都写这一级；M11a 复核修复第 9 批，发现 idx 23）。清单列为 carried 却没有 `via` 的调用，无从知道绑定出自哪一级，不绑定（`CARRY_CALLS_UNBOUND`）。更早各级的 audit-final 不重算，但清单按路径与 sha256 所记的更早各级的 audit-final 与清单逐个与盘上的文件比对，不符、读不出或清单未记即拒绝（`CARRY_AUDIT_UNUSABLE`；只涉及清单时 `CARRY_CALLS_UNBOUND`），比对过的记入新清单的 `previousManifest.earlierLevelsCompared`（M11a 复核修复第 8 批；第 12 节）。M11b 由 run-02 带入时，run-02 的清单记下的只有 run-01-blind 的 audit-final（`audit-final-2026-09-28T01-32-44-490Z.json`，sha256 `15f0d43b…`），只读核对与盘上相同（`output/lightweight-impl/M11a/review-fix8/run-02-earlier-levels.json`）。
- 任务根下的其他任务（例如归档的关联运行 `lw-afb2f95e…`）不带入，清单的 `notCarried.otherTasks` 与 `otherTaskDetails`（是否归档、`linkedFrom`、调用数）列出。
- 一次只带入一个任务：`--carry-task`（及任何不可重复的选项）写两次即 `INVALID_OPTION`，什么都不做（此前第二个静默取代第一个）。
- 清单另记 `previousManifest`（早先运行的清单及它所依的 audit-final）、`closedRequests`（每个关闭请求的证据）、`origins`（各来源的调用数与层级）、`readingVersions` 与 `deliveryBaselines`（下一段）。新盲测运行的审计把清单中的全部调用（含关闭的）作为带入的调用核对（审计规则 v10），本运行的请求永不绑定它们（intake 与 claim 拒绝，`ENGINE_CALL_CARRIED`）。

**阅读版（F8）与校验值基线（F10）。** 带入不改被带入的字节，只记下还要做什么，由第 0 步做、由 `verify-first-call` 核对：
- `readingVersions`：每个带入交付的阅读版当前尝试的渲染器与状态、全部尝试，以及新实例部署的渲染器（`deployedRenderer`：构建中的 `READING_VERSION_RENDERER`）；渲染器不同或当前尝试不可用的列为 `stale`。准备记录的 `afterStart` 为每一个列出 `blind.mjs control --action regenerate --stage <id>`（登记操作者输入）；`verify-first-call` 核对它们的当前尝试此时都出自部署的渲染器且可用（`carriedReadingVersions`），否则不通过、`claim` 不派发。run-02 → run-03：01（reference_intake）为 v2，需要重生成；02–04 已在 M10b 停点之后重生成为 v3（v2 的尝试仍在，当前为 v3）；05–08 为 v3。
- `deliveryBaselines`：每个带入交付的正文与交付文件（引擎 `authoritativeFiles` 的范围）：引擎读到的基线（`run/edits.jsonl` 中该文件的最后一条记录，否则交付记录的 `fileSha256`）与带入字节的 sha256。两者都没有的（0.5.0 之前的交付、引擎从未核对过）列为 `lacking`，以带入的 sha256 作基线；带入字节与基线不同的列为 `changedSinceExpected`（交付或最后一次编辑之后在应用之外改过，引擎下一次核对时登记为外部编辑）。`verify-first-call` 核对 `lacking` 的每个文件此时在 `run/edits.jsonl` 中的第一条记录（引擎在新实例首次核对时写下的基线）等于带入的 sha256（`carriedDeliveryBaselines`），即带入与首次核对之间没有被改过。run-02 → run-03：01–04 的基线已在 run-02 首次核对时记下（2026-09-29T05:53:22Z），`lacking` 为空，`changedSinceExpected` 为空。

**第 0 步的次序**（任一项不通过即停止并报告；各项核验与记录都写入 `run-03-blind/deployment/`；所有控制操作用 `blind.mjs control`，第 4 节）：
1. run-02 的服务保持停止，也不为此启动（同一组端口 5177/8791/9806）。不在 run-02-blind 中重做 audit-final：带入由其最新的 v11 记录推出 `passedExceptClosed`（M11a 演练已在 run-02 上核对，见本节末；M11a 复核修复第 10 批起须按名接受作者未审计的 req-0011，见第 2 步）。重做也补不出 req-0011 作者的审计：它的 transcript 不在链中。
   冻结证据的“之前”（M11a 复核修复第 1 批，发现 idx 17；`prepare-run.mjs` 的三个命令，实现在 `evidence.mjs`，只读所列的树，未通过时以 1 退出）。M11b 的程序在本机真实执行、不是沙箱，能写后端用户可及的任何位置，所以开跑之前记下、第 14 步再核：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\frozen-before.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind" --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\env-before.json" --root "E:\qa\879cb561" --root "E:\示例\autophysicistv4\.venv"
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive "E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929" --expect-manifest 16f434acc597ee98
   ```
   第一条须通过：run-02 与 run-02-blind 的合并列表（按路径、类型、大小、sha256、修改时间逐项，不跟随链接；与本节末演练的列表同一格式）仍为 `b9cbe2b5…`、4,700 项（M11a 复核时实测如此）。第二条记下 run-02 的 packets 根与仓库的开发环境 `.venv`（它们没有早先记下的列表，以此为基准）。第三条须通过：2,808 项与 `MANIFEST.sha256.tsv`（sha256 `16f434ac…`）逐一相符、没有多出的文件或链接、全部只读。M11a 复核时恰有一个文件没有只读属性（`run-02/app-data/lightweight/tasks/lw-fda925d2-…/sources/acquire-2305.00058-3fcd0d64/text/0001-Higher-dimensional-regular-black-holes-after-review-15-06-2023.tex`，内容与清单相符），协调者先对它 `attrib +R` 再核；命令本身不改任何属性。
2. 准备并链式带入（M11a 之后的提交存在之后；导出的是该提交）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target "E:\示例\autophysicistv4\output\lightweight-validation\run-03" --commit <M11a 提交> --blind-run "E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind" --packets-root "E:\qa\<8 位随机十六进制>" --canary-record "E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json" --carry-from "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note "Accepted by the coordinator under the owner's delegation, on owner decision H1 (b) of 2026-09-29, which was taken on this close: req-0011 was closed for AUTHOR_HANDBACK_UNCLEAR (its hand-back cut by Claude Code's safety classifier, M10b defect H2) under audit rules v11, before the harness copied a closed request's authors, so its author was never audited. The owner may withdraw this acceptance."
   ```
   `--accept-closed-unaudited` 是 M11a 复核修复第 10 批加的（第 6 节“审计规则 v12”第 1 条）：req-0011 的作者没有审计，不给它时带入以 `CARRY_CALLS_UNBOUND` 拒绝，写明“its authors were not audited”。这一接受由协调者按所有者委托给出（实施记录“M11a 复核修复第 10 批”），开跑前报所有者；所有者不接受时不能由 run-02 带入，M11b 的起点须另定。
   核对准备记录的 `carry`：`calls` 23，`origins` 为 bound 12、carried 10、closed 1，`levels` [1, 2]；`auditFinal.acceptedBy` 为由记录推出的 `passedExceptClosed`，`auditFinal.closedUnauditedAccepted` 恰为 req-0011 与上面的注记；`staleReadings` 为 reference_intake；`lackingBaselines` 为空。准备在导出之后失败时按第 13 节用 `abandon-prepare` 收拾。
3. 启动：`services-command --target <run-03>` 打印的 `services.ps1 -Action start ...`。重启之后 Auto 为关。
4. `prepare-run.mjs verify-instance --target <run-03>`：须通过（`runCarriedCalls` 为 23）。
5. `prepare-run.mjs declare-limit --target <run-03> --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000`：PUT 在同一步作为 `config` 输入进 run-03-blind 的链（M11a 复核修复第 9 批，发现 idx 21；此前另用 `operator-input` 登记），记录的 `operatorInput.seq` 指向它。
6. `prepare-run.mjs probe-inspire --target <run-03>`。
7. 阅读版重生成（F8）：`blind.mjs control --run <run-03-blind> --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage reference_intake --note "F8: reading version made by lightweight-reading-v2, regenerated by the deployed renderer"`（准备记录 `afterStart` 所列）；以任务视图或 `GET …/pdf` 核对新的当前尝试为 v3、可用、缺字记录为空。
8. 程序执行的解释器（M11a part A；M11a 复核修复第 1 批改为实例自己的环境，发现 idx 17）：盲跑的程序用实例目录内单独的环境 `<run-03>\.venv`，**不指向仓库的 `.venv`**。理由：程序不是沙箱，`sys.executable -m pip install …` 会改动运行它的解释器的环境；仓库 `.venv` 是开发与测试所用的环境，traceback 也会把它的路径交给作者。实例自己的环境使这类改动留在实例内，并由第 14 步列出。做法（服务可以在运行）：
   - 按产品自带的工具新建（从 PyPI 按 `requirements-lock-win64-py314.txt` 安装 28 个发行包的精确版本，须联网；它随后自行核对版本、`pip check` 与解释器前缀恰是 `<run-03>\.venv`）：`& "X:\Python314\python.exe" -I -B "<run-03>\tools\bootstrap_python_environment.py" --install --json`，再以 `& "<run-03>\.venv\Scripts\python.exe" -I -B "<run-03>\tools\bootstrap_python_environment.py" --json` 核对 `ready` 为真。
   - PyPI 不可达时的离线做法：`& "X:\Python314\python.exe" -I -B -m venv --without-pip "<run-03>\.venv"`，把仓库 `.venv\Lib\site-packages` 的内容整份复制进 `<run-03>\.venv\Lib\site-packages`（例如 `robocopy "<仓库>\.venv\Lib\site-packages" "<run-03>\.venv\Lib\site-packages" /E`），再做上面的核对。这时核对只应报告仓库 `.venv` 在基线之外多出的发行包（M11a 复核时为 `python-flint` 一个，照记），不应有别的问题。`--without-pip` 使 `Scripts` 中只有解释器，没有复制过来、仍指向仓库 `.venv` 的入口程序（`pip.exe` 等的启动路径写死在程序里）。M11a 复核在草稿区按这一做法实测：解释器前缀与 `site-packages` 都在新环境内，按程序执行的环境（只有 SYSTEMROOT、WINDIR）可导入 numpy 2.5.3、scipy 1.18.1、sympy 1.14.0、matplotlib 3.11.1。
   - `blind.mjs control --run <run-03-blind> --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python "<run-03>\.venv\Scripts\python.exe" --note "..."`（登记为操作者输入；装置只发送按真实路径解析后在实例目录内的解释器，否则以 `INTERPRETER_OUTSIDE_INSTANCE` 拒绝，什么都不发送、不登记），再以 `GET /api/v4/lightweight/tasks/<lw-id>/execution-config` 核对。
   - 记下实例环境的“之前”：`prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\instance-env-before.json" --root "<run-03>\.venv"`。
9. 作者核验：按第 8 节“M9 第 0 步”第 2、3 项对 run-03-blind 重做 `verify-probes` 与 `verify-author-selftest`（探针与自测都晚于 run-03-blind 的 `createdAt`）；`verify-author-selftest` 的记录写明 `claudeCodeVersion`。此后若 Claude Code 升级，`claim` 与 `redispatch` 以 `DEPLOYMENT_UNVERIFIED` 拒绝并写明两个版本（第 8 节），须先按第 5 节只读对照新版本、再在新版本上重做作者自测。
10. 停止边界与 Auto：`blind.mjs control --action boundary --stage calculation_need_check`，再 `--action auto-on`（各一次操作者输入，在同一步登记）。
11. 首个请求到达后 `prepare-run.mjs verify-first-call --target <run-03> --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7`：带入的 23 个调用不计；`carriedReadingVersions` 须为真（第 7 步已重生成）；`carriedDeliveryBaselines` 为真（`lacking` 为空）。须通过。
12. 运行中按第 4 节的操作循环；关闭在途请求按第 4 节“关闭在途请求的标准次序”，只关闭 `next` 给出 close 的请求，作者已作答就发布、未结束就等它 10 分钟没有写入（M11a 复核修复第 10 批：否则关闭不被 `passedExceptClosed` 接受）；所有者要求暂停时先等在途回答（第 4 节，H12）；整套测试只在实例停止时跑（第 4 节，H9）；人工抽查程序执行（第 12 节“程序执行”）。
13. 到达停止边界（calculation_need_check 之后）且中继无 pending：**在服务仍在运行、中继 idle 时**运行 `audit-final --run <run-03-blind>`，然后才停服务。验收读 `passedExceptClosed`（所有者决定 H1 (b)），`passed` 照写；`engineCalls.carried` 为 count 23、unchanged 23；`claudeCodeVersions.unverified` 为空；`operatorInputs.engineReconciliation` 的 `unrecorded`、`recordedTwice`、`unknownAccounts` 为空、`unchainedRecords.controlIntents` 为空（M11a 复核修复第 9 批：不经 `control` 的输入先按第 7 节用 `--engine-event` 登记，再做 audit-final）；M11b 中有关闭的请求时，`closedRequests[].authors` 的 `clean` 与 `forced` 都为真，audit-final 在关闭作者的原文件仍在时做（第 12 节“关闭的请求”，M11a 复核修复第 10 批）。
14. 冻结证据的“之后”（M11a 复核修复第 1 批，发现 idx 17；服务停止、端口空闲之后，写报告之前）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\frozen-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\frozen-after.json"
   node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\env-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\env-after.json"
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive "E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929" --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\instance-env-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\evidence\instance-env-after.json"
   ```
   前三条须通过：run-02 与 run-02-blind 仍为 `b9cbe2b5…`，packets 根 `E:\qa\879cb561` 与仓库 `.venv` 未变，归档仍与清单相符且全部只读。任一不通过即停止并报告，逐项写明结果所列的新增、删除与改动（路径、前后的大小、sha256 与修改时间），并对照执行记录（`run/executions/<execId>/`）查是哪一次程序运行所为；不自行还原。协调者在 M11b 期间在仓库里跑过测试时，仓库 `.venv` 若因此多出 `__pycache__` 之类，逐项写明来源。第四条列出实例自己的环境在运行中的改动：它不是停止条件，而是报告内容（程序装了什么包、改了什么，对照执行记录写明）。
15. 报告标明“分段、跨版本”：Source 1–4 由 run-01（审计规则 v8），Idea 5–8 由 run-02（v11，`passedExceptClosed` 由记录推出；req-0011 的关闭作者未审计，按名接受，接受的注记照录），第 9–16 段由 run-03（v12）交付，三段的 audit-final 分开写明；另写第 14 步四项的结果。

**演练（M11a part B，2026-09-29）**：以工作树的临时 commit 对象（`prepare-run.mjs worktree-commit`，`dac00577`；引用与索引未变）对 run-02 做了一次链式带入的 `prepare --dry-run`（目标 `output/lightweight-impl/M11a/dry-run-762d7310/run-03`，packet 根目录在协调者会话的草稿区），然后 `cleanup-dry-run`。结果：23 个调用（bound 12、carried 10 即 run-01 的调用、closed 1 即 req-0011 的调用），1,171 个文件、240,766,438 字节；`auditFinal.acceptedBy` 为由 v11 记录推出的 `passedExceptClosed`（req-0011 三条都成立，重试为 req-0012 的 `call-c96df36b…`）；`previousManifest` 为 run-02 的清单（sha256 `1737c3aa…`，它所依的 run-01-blind audit-final 为 v8、通过）；`staleReadings` 为 reference_intake（v2）；`lackingBaselines` 为空；关联运行 `lw-afb2f95e…` 列入 `notCarried`（archived，`linkedFrom` idea_confirmation，调用 0）；重解析点核对 1,578 条路径、0 个；准备用时 22.5 s。run-02 与 run-02-blind 在准备之前、准备之后、收拾之后三次按路径、类型、大小、sha256、修改时间逐项列表（不跟随链接），三次完全相同（4,700 项，列表 sha256 `b9cbe2b5…`，与本批开工时相同）。证据在 `output/lightweight-impl/M11a/dry-run-762d7310/evidence/`（准备与收拾的输出、复制出的记录与清单、三份列表与列表脚本）。

## 15 M11b 第 1 次尝试（run-03）与 run-04 部署

依据：M11b 第 1 次尝试的停止（2026-09-30）；所有者委托“有什么问题，你选择最优判断”，协调者据此决定下列各项，所有者可推翻；实施记录“M11b 第 1 次尝试与作者执行修复”。

**第 1 次尝试（2026-09-30）。**

按第 14 节从 `5bd5a21`（M11a）部署 run-03，链式带入 run-02 的任务（23 个调用），盲测运行为 run-03-blind（作答说明 v1、审计规则 v12）。第 0 步各项都通过，记录在 `output/lightweight-impl/M11b/step0/`：`verify-instance`、`declare-limit`、`probe-inspire`、阅读版重生成、实例 `.venv` 与 `execution-config`、`verify-probes`、Reference Intake 作者自测（`selftest-author-2`，Claude Code 2.1.284；第一份 `selftest-author` 只生成、未派发）与 `verify-author-selftest`、停止边界与 Auto、`verify-first-call`。

- **req-0001 的作者运行了程序。** req-0001 是 Data Need Check，即定义 0.6.0 下带入任务之后的第一段。它的引擎调用 `offeredTools` 为全部 7 个工具（含 python、read_file、write_file）；带入的第 01–08 段出自没有 python 的构建，所以这是盲跑中第一个提供运行程序工具的请求。作答的 Plan 作者的 transcript 为 `agent-a700fdd6fcb66248a.jsonl`，在协调者会话的 `subagents` 下；它含用户邮箱与组织 id，只读结构，不复制文字。
  - 作者经自己的 Bash 工具共调用 32 次，其中 30 次判污染：
    - 28 次形如 `python - <<'…'` 的 here-document；
    - 1 次先 `cd` 到别处，再同样运行；
    - 1 次先列 packet、`which python …`，再运行 `python`。
  - 这 30 次程序主要是在本机重算请求中的公式与数值，不是读 packet（M11b 修复复核第 2 批按结构计数更正，只数写法、不看文字；此前写作“多为读 packet 的 request.txt、调试……”，与计数不符）：
    - 22 次含公式样的代码（`def`、`**`、`sqrt`、`exp(`、`math.` 之一；含 `def` 的 22 次、含 `**` 的 14 次），其中 17 次既不涉及 packet 目录也不提 request.txt；
    - 提到 request.txt 或分片的只有 6 次，涉及 packet 目录的 7 次，其中只有 2 次不含公式样的代码；
    - 8 次涉及 CSV 文件；15 次程序文字超过 2 KB，最长约 17 KB。
    其中包括调试它随后在回答中经应用的 python 工具请求的程序。所以诱因是请求中有真实的公式与数值可核对，而 Data Need Check 的文字邀请核对。工具提供型自测因此须带着同样的公式与数值：它是实例第一个请求的原样副本（第 10 节；第 2a 步另与本次的 req-0001 比对）；此前生成器的桩请求（40,721 字节、3 片，对 234,457 字节、15 片）没有可核对的内容，作者在它上面不运行程序说明不了什么。计数脚本只输出数字，在协调者草稿区，不入仓库。
  - 其中一次打印了 SyntaxError，说明程序确实在本机运行过。另 2 次是 packet 内的读取。
  - 回答照常发布，引擎收下（调用 `received`）。回答中请求了应用的 python 工具，引擎在实例中运行了两个程序（`run/executions/` 下的 `…-op-03`、`…-op-04`，都 `completed`、退出码 0；这是应用自己的通道），随后发出同一阶段的下一个请求（req-0002）。
  - 审计（v12）以一般理由 “Bash is not a packet reading tool” 判 req-0001 受污染。
- **协调者停止了尝试。**
  - req-0002 claim 之后未派发即关闭（`closed.json` 写明理由；没有作者，`authorCopies` 为空）；任务经 `control --action stop` 停止，req-0002 的引擎调用为 `sent_after_stop`；
  - audit-final（`output/lightweight-impl/M11b/logs/audit-final-attempt1.json`，v12）：`passed` 与 `passedExceptClosed` 都为假，`contaminated` 为 [req-0001]，`closed` 为 [req-0002]；
  - 随后停服务（`logs/services-stop-attempt1.log`）；
  - 冻结证据未变：run-02 与 run-02-blind 仍为 `b9cbe2b5…`；packets 根、仓库 `.venv`、实例 `.venv` 与归档的核对见 `evidence/*-after-attempt1.json` 与 `step0/compare-*.out`。
- **证据（只读，永不改写）。** `output/lightweight-validation/run-03`、`run-03-blind`（链、状态，packet 根目录 `E:\qa\7bcb9346`），`output/lightweight-impl/M11b/` 下的 `step0`、`logs`、`evidence`、`selftest-author`、`selftest-author-2`。run-03 与 run-03-blind 从此只是证据，不再启动，也不作带入来源：
  - run-03-blind 最新的 audit-final 不通过，`passedExceptClosed` 为假，~~带入会以 `CARRY_AUDIT_UNUSABLE` 拒绝~~〔M11b 第 3 次尝试准备更正（part A 的只读核对，`output/lightweight-impl/M11b/attempt3-prep/regression-verdicts.json`）：带入实际在更早一步以 `CARRY_TASK_BUSY` 拒绝，停止留下的 req-0002 的调用（`call-ead02cf8…`）仍是任务的 open call，任务不在静止状态；run-04 同样（req-0010 的 `call-2c8d139d…`）。结论不变：两者都不能作带入来源〕；
  - run-03 的任务多了两个 Data Need Check 调用：req-0001 的（`received`，回答出自受污染的请求）与 req-0002 的（`sent_after_stop`），以及那两次程序运行的执行记录；没有任何审计通过的请求作答它们。
- **按审计规则 v13 只读重算 req-0001**（`run.mjs` 的 `auditRequest`，只在内存中计算）：
  - 30 个污染条目全部为 `author_ran_program`，程序为 python；判定不变，仍受污染；
  - run-03-blind 与 `E:\qa\7bcb9346` 在重算前后逐项列表相同（119 项，列表 sha256 `5bbbbee0…`）；
  - 证据在 `output/lightweight-impl/M11b/fix-author-execution/evidence/`，只记计数、工具、规则与程序名，不记命令文字。

**修复与决定。** 修复内容：作答说明 v2（第 3 节）、审计规则 v13（第 6 节）、`programToolSelftest` 与工具提供型自测（第 8、10 节）。决定：
- D1 说明 v2 只加一段事实说明，保留 v1 的三句；新运行默认用 v2，已建的运行保留自己的版本。
- D2 审计规则升为 v13（理由见第 6 节“审计规则 v13”第 4 条）。
- D3 `prepare` 对每个新运行都设 `programToolSelftest`（理由见第 8 节）。
- D4 工具提供型自测走到 Data Need Check（与第 1 次尝试同一阶段）。〔M11b 修复复核第 1 批改：原做法是前 8 段由脚本化夹具作者作答，请求与实例不可比（第 12 节）；现在自测以 `prepare --carry-from` 的核对与复制把 run-02 的任务再带入自测目录，做同样的第 0 步设置，发出的正是 run-04 的第一个请求，只差调用 id（第 10 节）。〕
- D5 run-04 仍由 run-02 带入，run-03 不作带入来源。
- D6 工具提供型自测不通过（作者运行了程序）时，不以换一个作者重做的办法求通过，停下报告。〔M11b 修复复核第 1 批起由派发闸门执行：本运行任一份自测记录的作者运行过程序，之后的自测都不能使闸门放行（第 8 节）；是否另建盲测运行由所有者决定。〕〔M11b 修复复查第 1 轮：闸门只凭表明本运行的自测作者运行过程序的记录与读不出的记录挡住；`--selftest` 给错时在写入之前拒绝；自测运行的链无法核对、或记录的自测不是本运行的，只算本份不通过（第 8、12 节）。〕
- D7（M11b 修复复核第 1 批）工具提供型自测仍只派一个作者，写明它只是冒烟检查，并预先写定 run-04 中请求受污染时的处置（第 5 步）。未采用多派 2–3 个作者：三个全干净时发生率的 95% 上界仍约 0.63，而 run-04 至少有 8 个提供 python 的请求，多派只能降低误通过的概率，给不出有用的界；每多一个作者都要在 234 KB 的请求上完整作答一次。所有者可改为多派。
- D8（M11b 修复复核第 1 批）`author_ran_program` 的误报与漏报在 v13 之内更正，不升版：判定不变，v13 尚未写入任何审计（第 1 次尝试的审计是 v12），此前在版本内收紧的先例都以此为前提；第 1 次尝试 req-0001 按更正后的 v13 只读重算，结果不变（第 6 节“审计规则 v13”第 5 条）。

**run-04 的部署（M11b 第 2 次尝试）。** 与第 14 节相同，改动如下。任一项不通过即停止并报告；各项核验与记录都写入 `run-04-blind/deployment/`；证据写在 `output/lightweight-impl/M11b/attempt2/` 之下，不覆盖第 1 次尝试的文件。

第 14 节的命令写的是 run-03、run-03-blind、审计规则 v12 与 `M11b\evidence\`，对 run-04 一概不适用，所以下面把 run-04 的每条命令写全（第 1、2a、3、5 步），照下面的做，不照第 14 节的原文（M11b 修复复核第 2 批：此前第 5 步只写“第 14 节第 10–15 步照做，另加……”，照做就会用第 1 次尝试的列表与 run-03 的名字）。尤其注意：`evidence-compare` 比较的树取自 `--snapshot` 给的列表文件（列表记下的根），不取自命令行；给成第 1 次尝试的列表，它比较的就是第 1 次尝试的树，照样可能通过，也不提示。例如第 1 次尝试的 `M11b\evidence\instance-env-before.json` 只有 `run-03\.venv` 一个根，用它比较，run-04 的环境改动就不会出现在报告中；`M11b\evidence\env-before.json` 是第 1 次尝试之前的基准，其间在仓库中跑测试留下的 `__pycache__` 会被报成改动。所以第 14 步的每条都另给 `--root`：列表记下的根与之不符即拒绝（同批加的核对）；不给 `--root` 时照旧不核对。`--out` 已存在时拒绝，不覆盖。

0. 前提：本修复已提交（部署导出的是提交）；run-03 的服务保持停止（与 run-04 同一组端口 5177/8791/9806）；run-02、run-03 及它们的盲测运行都不启动、不写。
1. 冻结证据的“之前”（第 14 节第 1 步的三条，列表写在 `attempt2\evidence\`），另记第 1 次尝试的证据（第四条）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\frozen-before.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind" --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\env-before.json" --root "E:\qa\879cb561" --root "E:\示例\autophysicistv4\.venv"
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive "E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929" --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\attempt1-before.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-03" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind" --root "E:\qa\7bcb9346"
   ```
   第一条须通过：run-02 与 run-02-blind 仍为 `b9cbe2b5…`；第二条以此刻为仓库 `.venv` 与 run-02 packets 根的新基准（第 1 次尝试之后的改动由第 1 次尝试的 `*-after-attempt1.json` 记下）；第三条须通过；第 1 次尝试的证据以第四条的列表为基准。
2. 准备并链式带入：与第 14 节第 2 步相同，只换目标与新目录，即 `--target "E:\示例\autophysicistv4\output\lightweight-validation\run-04" --blind-run "E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind" --packets-root "E:\qa\<新的 8 位随机十六进制>"`；`--carry-from`（run-02）、`--carry-task`、`--accept-closed-unaudited req-0011` 与它的注记都照旧。核对准备记录：
   - `carry` 与第 14 节相同：23 个调用，bound 12、carried 10、closed 1；
   - `run.config.instruction.version` 为 `lightweight-blind-instruction-v2`；
   - `run.config.programToolSelftest` 为真；
   - `beforeStart` 列出工具提供型自测的生成命令，`--carry-from` 为 run-02、`--carry-task` 为该任务、带 `--accept-closed-unaudited req-0011`。
2a. 工具提供型自测的生成（第 10 节；**在第 3 步启动服务之前**：带入的核对要求 run-02 的端口 5177/8791/9806 上没有监听，run-04 启动之后它们被占用，核对必然以 `CARRY_EARLIER_RUNNING` 拒绝；自测运行建于 run-04-blind 之后，`freshSelftest` 照样成立）。在 `server/` 下运行：
     ```
     npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\selftest-tool" "E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json" "E:\qa\<又一个新的 8 位随机十六进制>" --carry-from "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note "<与第 2 步相同的注记>" --expect-stage data_need_check --input-tokens 800000 --boundary calculation_need_check
     ```
     核对输出：`stage` 为 data_need_check，`carriedCalls` 为 23（bound 12、carried 10、closed 1），`request` 约 234 KB、2,107 行，`parts` 15，`offeredTools` 含 python。生成只读 run-02 与 run-02-blind（第 1 步的列表在第 14 步照样核对）；自测目录约 240 MB。
     再把自测的请求与第 1 次尝试的 req-0001 逐行比对（M11b 修复复核第 2 批：派发之前确认自测带着触发第 1 次尝试的同一份公式与数值，而不只是同样的大小；只读 `E:\qa\7bcb9346`，只输出计数、行号与 sha256），在仓库根目录运行：
     ```
     node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs "<生成输出的 packet>" "E:\qa\7bcb9346\req-0001"
     ```
     输出写入 `attempt2\evidence\selftest-vs-attempt1-req0001.json`。须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真（屏蔽调用 id 后的 sha256 为 `0cb9e2f6…`，与修复复核第 1 批的只读核对相同），`bytes` 都为 234,457、`parts` 都为 15；`instructionSha256` 一为 v2、一为 v1，是有意的差别。不符即停止并报告：自测不是触发第 1 次尝试的那个请求，它的通过不能说明 run-04 的 req-0001。
3. 第 14 节第 3–8 步照做，目标换成 run-04（`services-command --target`、`verify-instance`、`declare-limit`、`probe-inspire` 的 `--target` 为 `E:\示例\autophysicistv4\output\lightweight-validation\run-04`，`control` 的 `--run` 为 `E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind`，解释器为 `<run-04>\.venv\Scripts\python.exe`）：启动；`verify-instance`，另须 `runProgramToolSelftest` 为真；`declare-limit`；`probe-inspire`；阅读版重生成；实例内的 `<run-04>\.venv` 与 `execution-config`。实例环境的“之前”写在 `attempt2\evidence\`：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\instance-env-before.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-04\.venv"
   ```
4. 作者核验：
   - `verify-probes`：探针晚于 run-04-blind 的 `createdAt`；
   - 工具提供型自测（第 10 节；第 2a 步已生成）。在仓库根目录运行：
     ```
     node tools/lightweight/blind/blind.mjs begin --run "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\selftest-tool\run" --label "<会话名>"
     （claim；Agent 工具，前台，逐字发送；publish；audit；audit-final）
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run "E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind" --selftest "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\selftest-tool\run"
     ```
   - `--selftest` 是生成目录下的 `run`（第 2a 步给的是生成目录本身）。给成生成目录或拼错时，命令以 `INVALID_OPTION` 拒绝、不写记录，信息写明生成目录下的 `run`；这不是核验不通过，改正路径重跑（M11b 修复复查第 1 轮）。
   - 须通过，含 `programToolOffered` 与 `noAuthorRanProgram`；记录写明 `claudeCodeVersion`。Reference Intake 自测不能代替它：`programToolOffered` 为假，派发闸门拒绝。自测作者运行了程序即停下报告（D6；闸门此后对本运行不再放行，第 8 节）。通过只是冒烟检查（D7）。
5. 第 14 节第 10–15 步，对 run-04 写全如下（各步的判据与第 14 节相同，另加的写明）：
   - 第 10 步，停止边界与 Auto（各一次操作者输入，在同一步登记）：
     ```
     node tools/lightweight/blind/blind.mjs control --run "E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind" --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage calculation_need_check --note "<做什么、为什么>"
     node tools/lightweight/blind/blind.mjs control --run "E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind" --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note "<做什么、为什么>"
     ```
   - 第 11 步，首个请求到达后（判据同第 14 节第 11 步：带入的 23 个调用不计，`carriedReadingVersions`、`carriedDeliveryBaselines` 为真）：
     ```
     node tools/lightweight/blind/prepare-run.mjs verify-first-call --target "E:\示例\autophysicistv4\output\lightweight-validation\run-04" --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
     ```
     run-04 的 req-0001 收下之后，把它的 request.txt 与自测 packet 的逐行比对（`node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs "<自测 packet>" "<run-04 的 packet 根目录>\req-0001"`，只输出计数、行号与 sha256），预期只有第 5 行（调用 id）不同，输出写入 `attempt2\evidence\selftest-vs-run04-req0001.json`；不同的更多时照记并报告，它说明自测与实例的请求有差异，不是停止条件（派发之前的比对在第 2a 步）。
   - 第 12 步，运行中照第 14 节第 12 步；另加**请求受污染时的处置（预先写定，D7）**：每个请求 `audit` 之后读 `verdict.contaminated`，一旦为真（规则是否为 `author_ran_program` 都一样）：
     1. 不再 `claim` 新的请求；已 claim 未派发的请求按第 4 节“关闭在途请求的标准次序”关闭；已派发的作者照该次序处理（已作答就发布并审计，未结束就等它 10 分钟没有写入再关闭）；〔M11b 第 3 次尝试准备修订（所有者决定 Q3 (d)）：这里的“关闭”只是 `close`，随后第 2 项的 stop；不做标准次序的第 3–5 步（`resume`、`auto-on`、`exit`），它们只为让运行继续。第 3 次尝试起这一处置由装置执行（第 4 节“停止闸门 D7、D8”，第 16 节）〕〔M287 part A 修订（所有者决定 H4，2026-10-29）：`run.json` 带 `misjudgementHold` 的运行中，污染全部是装置核验不了的文字（`unverifiable_tool_error`、`unverifiable_tool_result`）、又满足暂停的条件时，这一处置改为误判暂停：照样关闭与 stop，修规则、reaudit 进链之后按标准次序恢复，不做第 3–5 项（本节末“误判暂停”，第 4 节）；run-04 与此前的运行不受影响〕
     2. `blind.mjs control --run "<run-04-blind>" --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note "…"` 停任务（同一步登记操作者输入）；
     3. 服务仍在运行、中继 idle 时做第 13 步的 `audit-final`（写入），记下 `contaminated`、`authorRanPrograms`、`passed`、`passedExceptClosed`；
     4. 停服务，照做下面第 14 步的五条；
     5. 报告所有者：受污染的请求、规则与程序、自测的结果及其只是一次抽样（第 12 节）。第 2 次尝试到此结束：受污染的作者不能以关闭挽回，`passedExceptClosed` 为假，run-04 也不再作带入来源；不在本次尝试中重派或另建实例，是否再修、以什么起点再试由所有者决定。
   - 第 13 步，到达停止边界且中继无 pending，**在服务仍在运行、中继 idle 时**：
     ```
     node tools/lightweight/blind/blind.mjs audit-final --run "E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind"
     ```
     判据同第 14 节第 13 步（`passedExceptClosed`；`engineCalls.carried` 为 count 23、unchanged 23；`claudeCodeVersions.unverified`、`operatorInputs.engineReconciliation` 的各项与 `unchainedRecords.controlIntents` 为空；有关闭的请求时其作者 `clean` 与 `forced` 都为真），另须 `auditRulesVersion` 为 `lightweight-blind-audit-rules-v13`、`authorRanPrograms` 为空（不空时 `contaminated` 同样不空）。然后才停服务。
   - 第 14 步，服务停止、端口空闲之后，写报告之前：
     ```
     node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\frozen-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\frozen-after.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind"
     node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\env-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\env-after.json" --root "E:\qa\879cb561" --root "E:\示例\autophysicistv4\.venv"
     node tools/lightweight/blind/prepare-run.mjs verify-archive --archive "E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929" --expect-manifest 16f434acc597ee98
     node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\instance-env-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\instance-env-after.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-04\.venv"
     node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\attempt1-before.json" --out "E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt2\evidence\attempt1-after.json" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-03" --root "E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind" --root "E:\qa\7bcb9346"
     ```
     各条的 `--root` 就是第 1、3 步给那份列表的根：第一条为 run-02 与 run-02-blind，第二条为 `E:\qa\879cb561` 与仓库 `.venv`，第四条恰为 `run-04\.venv`，第五条为 run-03、run-03-blind 与 `E:\qa\7bcb9346`。列表记下的根不是这些时（给错了列表），`evidence-compare` 以 `SNAPSHOT_ROOTS_DIFFER` 拒绝，什么都不比较、不写；这时停止并报告，不改命令求通过。第一、二、三、五条须通过（处置同第 14 节第 14 步）；第四条是报告内容，不是停止条件（run-04 的程序装了什么包、改了什么，对照执行记录写明）。
   - 第 15 步，报告标明“分段、跨版本”：Source 1–4 由 run-01（审计规则 v8），Idea 5–8 由 run-02（v11，`passedExceptClosed` 由记录推出；req-0011 的关闭作者未审计，按名接受，接受的注记照录），第 9–16 段由 run-04（v13，作答说明 v2）交付，三段的 audit-final 分开写明；另写第 14 步五条的结果、第 2a 步与第 11 步的两次比对、第 1 次尝试（本节开头）与本修复。

**第 2 次尝试的经过（2026-09-30，run-04）。** 第 0 步全部通过。第 9–11 段由审计干净的请求交付。req-0007 被所有者在本机待机期间中断，调用截止之后状态为 `unknown`，因此关闭，走出口 `retry_after_check`；这次关闭不满足 `passedExceptClosed`。req-0009 的作者经自己的 Bash 执行只读的 `for` 循环（`cd <packet>/parts && for f in part-0*.txt; do echo; head -c 200 "$f"; echo; done`），审计判为受污染。按第 5 步第 12 项（D7）停止：关闭已认领、未派发的 req-0010，`control stop`，写 audit-final（`passed`、`passedExceptClosed` 为假，`contaminated` 为 [req-0009]），停服务，第 14 步五项核对都通过。run-04、run-04-blind 与 `E:\qa\a533c9b8` 只作证据；不再向 run-04-blind 或 run-02-blind 写任何 audit-final（`run.mjs` 只在同一规则版本下保留进链的判定，`carry.mjs` 取最新一份）。D7 第 1 项的“按标准次序关闭”在 D7 下只指 `close`（随后第 2 项 stop），不做 resume、auto-on、exit。第 4 节的标准次序假定调用仍在途；截止已过（`unknown`）的调用不能再变为 `sent_after_stop`，它的关闭不被 `passedExceptClosed` 接受。经过、证据与待决事项见 `output/lightweight-impl/M11b/attempt2/attempt2-stop-report.md`。

**停止规则 D8 与第 3 次尝试（所有者决定 Q3，2026-09-30）。** 第 2 次尝试之后，所有者把两条停止规则交给装置执行（第 4 节“停止闸门 D7、D8”；部署见第 16 节）：
- 规则 D7 即上文第 5 步第 12 项“请求受污染时的处置”。第 3 次尝试起它不再靠协调者读判定：带 `stopGates` 的运行中，任一进链审计判受污染，`claim`、`redispatch` 即拒绝（`CONTAMINATION_STOP`），`next` 给出 `contamination_stop` 与预写步骤。
- 规则 D8（接受丢失，所有者新定的预写规则）：一个关闭再也不能满足 `passedExceptClosed` 时，运行同样停止（`ACCEPTANCE_LOST`、`acceptance_lost_stop`）。即关闭的作者被中断或收到任何操作者输入，作者没有迫使关闭，或关闭时该请求的引擎调用已不在途（状态不是 `prepared`、`sent`、`sent_after_stop`，例如截止已过的 `unknown`、已收下回答的 `received`；另含已保存回答、别的出口、读不到调用记录，part A 决定 A2）；另延伸到没有关闭、但被放弃的尝试收到过操作者输入的请求（part A 决定 A5）。调用仍在途、作者干净且迫使关闭的关闭（M10b req-0011 的形状）不触发。第 2 次尝试中 req-0007 的关闭，在带 `stopGates` 的运行中会在关闭的那一步就使运行停止（`call_not_in_flight`、`author_interrupted`），早于 req-0009（part A 的只读核对）。
- 两条规则的预写步骤相同（第 4 节）：关闭只是 `close`，随后 `control --action stop`，不做 `resume`、`auto-on`、`exit`；服务在线、中继 idle 时 audit-final；停服务；第 14 步各项核对（含 Kernel-Power 事件）；报告所有者。
- 编号：规则 D8 与上文“修复与决定”中的决定 D8（`author_ran_program` 的误报与漏报在 v13 之内更正）同号不同义。所有者决定 Q3 (b) 与装置（`run.mjs` 的 `STOP_RULES` 写作 “D8 (blind-procedure.md section 15)”，指的就是本段）都称这条停止规则为 D8，所以不改号；本规程此后写“规则 D8”（接受丢失的停止）与“决定 D8”（v13 版本内更正）以示区分，第 6 节“审计规则 v13”第 5 条所引的是决定 D8。
- **误判暂停（所有者决定 H4，2026-10-29；M287 part A）**：run-15-blind 被规则 D7 误判停下（req-0015 的作者读 request.txt 时，Claude Code 2.1.309 的“尺寸超限”错误末尾多了一句 allow_large 的说明，审计规则 v15 不认，判 `unverifiable_tool_error`，其实没有任何材料到达作者；第 6 节“审计规则 v16”）。对“重跑时，如果装置误判触发停机（像 run-15 那样），怎么处理？”这一问，所有者 2026-10-29 选择“误判类可暂停续跑”：只有“装置核验不了的文字”造成的停止（规则 `unverifiable_tool_error`、`unverifiable_tool_result`）变为暂停，真实的污染与规则 D8 照旧停止。暂停、修规则、reaudit 与恢复的做法与条件见第 4 节“误判暂停”（`run.mjs` 的 `HOLD_STEPS`、`reaudit`；`STOP_RULES` 所指的 D7 仍是本节上文第 5 步第 12 项）。它只在 `run.json` 有 `misjudgementHold` 的运行中生效（`prepare` 为新运行写入）；run-01 至 run-15 与 Codex 运行照旧。对这样的运行，它改变了规则 D7 与决定 Q3 (d) 的“不 resume、不 exit”：暂停的运行在 reaudit 进链之后按标准次序 resume、auto-on（停下了在途调用时再 exit `retry_after_check`）继续；reaudit 被拒、或暂停的条件不再成立时，照停止预写步骤结束。

## 16 M11b 第 3 次尝试（run-05、run-06）部署

依据：所有者 2026-09-30 的决定 Q1–Q4（有约束力；实施记录“M11b 第 3 次尝试准备（所有者决定 Q1–Q4）”）；装置改动见实施记录“M11b 第 3 次尝试准备 part A”（停止闸门 D7、D8，盲性核验 `noInstructionFiles`，作答说明 v3，三级链式带入）；第 2 次尝试的停止报告 `output/lightweight-impl/M11b/attempt2/attempt2-stop-report.md` 与只读分析 `output/lightweight-impl/M11b/attempt2/analysis/stop-analysis-wf_740bd293-e50.json`。细节依所有者委托“有什么问题，你选择最优判断”由协调者决定（实施记录同节的决定 B1–B16；装置一侧为 part A 的 A1–A14），所有者可推翻。

**所有者决定（2026-09-30，有约束力）。**
- Q1：第 3 次尝试再从 run-02 链式带入（所有者再次确认对 run-02 的 req-0011 的按名接受，`--accept-closed-unaudited`），分两段：run-05 跑第 9–12 段，停止边界在 data_intake_validation 之后；run-06 由 run-05 链式带入，跑第 13–16 段，停止边界在 calculation_need_check 之后。run-03、run-04 只作证据，永不作带入来源。
- Q2：作答说明 v3 即 v2 原文加一句中性的通道说明（第 3 节）；作者类型仍为 Plan，审计规则仍为 v13；须做 v3 的工具提供型自测。
- Q3：开跑前的加固只收紧、不改任何审计判定（不升规则版本；任何已有的进链审计与 audit-final 的判定都不变）：(a) 规则 D7 的装置闸门；(b) 接受丢失的停止，即新的预写规则 D8；(c) 探针与自测作者的盲性核验；(d) 第 4 节的标准次序补上截止已过的分支，D7 第 1 项只是 close 加 stop（第 4、6、8、9、15 节）。
- Q4：所有者中断与截止过期不放宽，只预防：运行期间本机不睡眠（交流电源下从不睡眠、合盖不采取任何操作，或所有者批准桌面应用的保持唤醒请求）；协调者只读电源设置，在第 0 步记下；没有人中断前台作者；第 14 步只读列出运行窗口内的 Kernel-Power 事件。

**与第 15 节（run-04）的不同。**
- 两段、两个实例，各自完整地走第 0–14 步；run-06 的带入来源是 run-05，不是 run-02。
- `prepare` 把新运行建为作答说明 v3、`programToolSelftest`、`stopGates`（第 3、4、8 节）；工具提供型自测须用第 3 次尝试的装置重新生成（v3，`sameInstruction`）。
- 停止规则 D7、D8 由装置执行（第 4 节“停止闸门 D7、D8”，第 15 节末）：是否还能认领不再靠协调者读判定；每个发布的请求先 `audit`、再认领下一个（复核修复第 1 批起装置以 `AUDIT_PENDING` 执行）。
- 第 0 步另有电源设置的只读记录，第 4 步另核对 `runStopGates`，第 9 步另核对 `noInstructionFiles`，第 11 步另核对执行配置的解释器在本实例内（`executionInterpreterInInstance`，复核修复第 4 批），第 14 步另列 Kernel-Power 事件。
- 第 1、14 步另列第 1、2 次尝试的证据（run-03、run-03-blind、`E:\qa\7bcb9346`；run-04、run-04-blind、`E:\qa\a533c9b8`），各以已知的列表 sha256 作 `--expect`，须仍相同；run-02 的 packets 根 `E:\qa\879cb561` 同样另列一份、以已知的 `a9d8e235…` 作 `--expect`（复核修复第 5 批，发现 idx 12：此前它与仓库 `.venv` 同列、每段重取基准）；run-06 另列 run-05 的三棵树（它是带入来源）。
- 永不向 run-02-blind、run-03-blind、run-04-blind 写任何 audit-final：`run.mjs` 只在同一审计规则版本下保留进链的判定（新版本会重算），`carry.mjs` 总取最新的一份。run-06 准备之后，也不再向 run-05-blind 写 audit-final。

**名字与路径**（写本节时定下，下面的命令都用它们）：

| 项 | run-05 | run-06 |
| --- | --- | --- |
| 实例 | `E:\示例\autophysicistv4\output\lightweight-validation\run-05` | `E:\示例\autophysicistv4\output\lightweight-validation\run-06` |
| 盲测运行 | `E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind` | `E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind` |
| packets 根 | `E:\qa\fe91abe4` | `E:\qa\ff1d12b9` |
| 带入来源 | run-02（按名接受 req-0011） | run-05 |
| 自测目录（其下 `run` 为自测运行） | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool` |
| 自测的 packets 根 | `E:\qa\fa70cec1` | `E:\qa\e8a9c452` |
| 第一个请求的阶段 | data_need_check | derivation_plan |
| 停止边界 | data_intake_validation | calculation_need_check |
| 证据列表 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\` |
| 输出副本 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\step0\`、`logs\` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\step0\`、`logs\` |

packets 根的 8 位十六进制是写本节时以 `crypto.randomBytes(4)` 生成的，当时 `E:\qa` 下没有这些名字。自测生成失败（`SELFTEST_GENERATION_FAILED`，须换新的自测目录与 packets 根，第 10 节）时，run-05 改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool-2` 与 `E:\qa\1bfaf27d`，run-06 改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool-2` 与 `E:\qa\7e3daed4`，其后各步中的自测路径随之换；再失败即停止并报告。任何名字在用到时已经存在（`prepare` 与生成器都会拒绝），停止并报告，不临时另取。

**写法约定。**
- `node …` 命令都在仓库根目录 `E:\示例\autophysicistv4` 运行，Git Bash 与 PowerShell 皆可；每个值都是字面值，路径写全，放在单引号中，两种 shell 都原样传出、不展开任何东西（第 1 次尝试中协调者在 Bash 双引号里拼 `E:\qa\$HEX`，变量没有展开，实施记录“M11b 作者执行修复：协调者定案”第 5 项）；注记中不写撇号。带 `>` 的命令在 Git Bash 中运行。`npx tsx` 命令在 `E:\示例\autophysicistv4\server` 下运行。以 `powershell -NoProfile`、`&`、`$`、`Get-`、`robocopy` 开头的命令与块在 PowerShell 中运行。`curl.exe` 命令两种 shell 皆可；写作 `curl.exe` 而不是 `curl`：Windows PowerShell 5.1 中 `curl` 是 `Invoke-WebRequest` 的别名，`-s` 被当作 `-SessionVariable`，网址成了变量名，命令以缺少 `-Uri` 失败而什么都不发（复核修复第 4 批，发现 idx 11）。
- 要替换的只有：`<C3>`，即第 0 步记下的第 3 次尝试准备提交的 40 位 sha（两段相同，不写 HEAD）；运行中才知道的纪元号 `<K>`（`begin` 的返回）与请求名 `req-NNNN`。
- 每条命令的标准输出另存一份到该段的 `step0\`（第 0–11 步）或 `logs\`（第 12–14 步），文件名取命令名（例如 `verify-instance.json`）；装置自己的记录照旧写在盲测运行的 `deployment/` 与链中。
- 任一项不通过即停止并报告（与第 13–15 节相同）；不改命令求通过，不临时换名字或路径。

### run-05

**第 0 步**（依次；第 0–2a 步在服务启动之前）：

0. 前提：
   - part A 与 part B 已提交（部署导出的是提交，不是工作树）。记下 `<C3>`：
     ```
     git -C 'E:\示例\autophysicistv4' rev-parse HEAD
     ```
   - 端口 5177、8791、9806 上没有监听（run-02、run-03、run-04 的服务都停着；run-02 的带入核对另会以 `CARRY_EARLIER_RUNNING` 拒绝）。PowerShell 中下面一条须没有输出：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - 所有者已确认 Q4 的两件事：运行期间本机不睡眠（第 0a 项），没有人中断前台作者；要暂停就按第 4 节 H12 等在途回答收到之后 `control --action pause`。
   - 协调者会话运行在 Claude Code 2.1.284 上（`CUT_HANDLING_CHECKED_VERSIONS` 之中、第 2 次尝试的自测核验过的版本），第 9 步 `verify-author-selftest` 的记录写明它。会话重启后自动升到别的版本时停下报告：新版本须先按第 5 节只读对照程序文本、再重做作者自测，不在本节之内。
   - 第 12 节“作答说明 v3 与 shell 读取”中 v3 点名 Glob、Grep 的一条已裁定（复核修复第 2 批，发现 idx 5；2026-10-01 协调者依委托取 (b)，改写已在 `<C3>` 之内，v3 sha256 `30476399…`）。裁定照录进报告。
0a. 电源设置的只读记录（所有者决定 Q4；电源设置只由所有者改，协调者只读；这不是操作者输入：它不到达应用或作者）。PowerShell：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
   每个设置取 `powercfg /qh` 输出中最后两个十六进制值（交流、直流；与界面语言无关）。须满足下面两者之一，并照记：
   - (A) `batteryStatus` 为 2（接交流电源；没有电池时为空），`STANDBYIDLE` 的 `ac` 为 0（从不睡眠），`LIDACTION` 的 `ac` 为 0（合盖不采取任何操作）；
   - (B) 所有者在本会话中批准了桌面应用的保持唤醒请求（协调者经桌面应用提出），并全程接交流电源、开盖；协调者把请求与批准的时刻写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\step0\power-note.txt`。它能否挡住 Modern Standby 没有验证过（第 12 节），所以 (A) 优先。
   `VIDEOIDLE`、`PBUTTONACTION` 与 `sleepStates` 只记下。写本节时只读所见 `LIDACTION` 的 `ac` 为 1（合盖即睡眠），(A) 不成立，须所有者先改设置或选 (B)（第 12 节）。`powercfg /requests` 要管理员权限，不用。这份记录的 `recordedAt` 是第 14 步列出 Kernel-Power 事件的窗口起点。
1. 冻结证据的“之前”：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第一条须通过：run-02 与 run-02-blind 仍为 `b9cbe2b5…`（4,700 项）。第二条是仓库 `.venv` 在本段的新基准（不钉值：协调者在仓库中跑测试会正当地改动它，第 14 步逐项写明来源）。第三条须通过：2,808 项与 `MANIFEST.sha256.tsv`（sha256 `16f434ac…`）相符、没有多出的文件或链接、全部只读。第四条须通过：第 1 次尝试的三棵树仍为 `f33776ca…`（22,021 项；与第 2 次尝试的 `attempt1-before.json`、`attempt1-after.json` 相同）。第五条须通过：第 2 次尝试的三棵树仍为 `cab41ce8…`（22,582 项；part B 写本节时的只读列表，各树与 part A 回归核验的列表相同：run-04 `a853462e…`、run-04-blind `6975edc5…`、`E:\qa\a533c9b8` `170f2d63…`）。第六条须通过：run-02-blind 的 packets 根 `E:\qa\879cb561`（带入来源 run-02 的冻结证据）仍为 `a9d8e235…`（498 项、472 个文件；第 1、2 次尝试的 `env-before.json` 中这一根都是这个值，第 2 次尝试的 `env-after.json` 判它未变；复核修复第 5 批写本节时只读重列相同）。此前它与仓库 `.venv` 同列一份、每段重取基准，两次尝试之间（或 run-05 第 14 步与 run-06 第 1 步之间）对它的改动报不出来（复核修复第 5 批，发现 idx 12）。
2. 准备并链式带入：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --commit '<C3>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --packets-root 'E:\qa\fe91abe4' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note 'Accepted by name by the owner: re-confirmed on 2026-09-30 for M11b attempt 3 (owner decision Q1), on owner decision H1 (b) of 2026-09-29, which was taken on this close. req-0011 was closed for AUTHOR_HANDBACK_UNCLEAR (its hand-back cut by the safety classifier of Claude Code, M10b defect H2) under audit rules v11, before the harness copied the authors of a closed request, so its author was never audited. The owner may withdraw this acceptance.'
   ```
   注记出自所有者 2026-09-30 的再次确认（决定 Q1），照录进报告。核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-05\.lightweight-instance\blind-prepare-record.json`：
   - `commit` 为 `<C3>`；
   - `carry`：`calls` 23，`origins` 为 bound 12、carried 10、closed 1，`levels` [1, 2]；`auditFinal.acceptedBy` 为由 v11 记录推出的 `passedExceptClosed`；`auditFinal.closedUnauditedAccepted` 恰为 req-0011 与上面的注记；`staleReadings` 为 reference_intake；`lackingBaselines` 为空；
   - `run.config.instruction.version` 为 `lightweight-blind-instruction-v3`（sha256 `30476399…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 为 `{ contamination: true, acceptanceLost: true }`；
   - `beforeStart` 列出工具提供型自测的生成命令，`--carry-from` 为 run-02，带 `--accept-closed-unaudited req-0011`。
   准备在导出之后失败时，按第 13 节先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'` 收拾，再以同一命令重新准备；不要手工删除 run-05。
2a. v3 工具提供型自测的生成（第 10 节；在第 3 步启动服务之前：带入的核对要求 run-02 的端口上没有监听；自测运行建于 run-05-blind 之后，`freshSelftest` 照样成立）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\fa70cec1' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note 'Accepted by name by the owner: re-confirmed on 2026-09-30 for M11b attempt 3 (owner decision Q1), on owner decision H1 (b) of 2026-09-29, which was taken on this close. req-0011 was closed for AUTHOR_HANDBACK_UNCLEAR (its hand-back cut by the safety classifier of Claude Code, M10b defect H2) under audit rules v11, before the harness copied the authors of a closed request, so its author was never audited. The owner may withdraw this acceptance.' --expect-stage data_need_check --input-tokens 800000 --boundary data_intake_validation
   ```
   核对输出：`stage` 为 data_need_check；`carriedCalls` 23（bound 12、carried 10、closed 1）；`request` 234,457 字节；`parts` 15；`offeredTools` 含 python、read_file、write_file。生成只读 run-02 与 run-02-blind（第 14 步照样核对）；自测目录约 240 MB。再在仓库根目录（Git Bash）把自测的请求与第 2 次尝试的 req-0001 逐行比对（只读 `E:\qa\a533c9b8`，只输出计数、行号与 sha256）：
   ```
   node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\fa70cec1\req-0001' 'E:\qa\a533c9b8\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\selftest-vs-attempt2-req0001.json'
   ```
   须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `0cb9e2f6…`（与第 2 次尝试的两次比对相同）、`bytes` 都为 234,457、`parts` 都为 15；`instructionSha256` 一为 v3（`30476399…`）、一为 v2（`bc84fa33…`），是有意的差别。不符即停止并报告：自测不是 run-05 将要回答的那个请求。
3. 启动（重启之后 Auto 为关）：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.lightweight-instance\blind-services.json'
   ```
   第二条即第一条打印的命令（只是引号不同）；两者还有别的不同即停止并报告。
4. 实例核验，须通过，其中 `runCarriedCalls`（23）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'
   ```
5. 声明输入上限（M9 裁定 F3；PUT 在同一步作为 `config` 输入进链）：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针（两次只读 GET，在本次实跑授权之内）：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'
   ```
7. 阅读版重生成（F8；准备记录 `staleReadings` 列出的每一个，预期只有 reference_intake）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage reference_intake --note 'M11b attempt 3 run-05, F8: the reading version of reference_intake was made by lightweight-reading-v2; regenerated by the deployed renderer (prepare record staleReadings)'
   ```
   以任务视图核对新的当前尝试出自部署的渲染器、可用、缺字记录为空（第 11 步的 `verify-first-call` 另核对 `carriedReadingVersions`）。
8. 实例自己的 Python 环境与执行配置（做法与理由见第 14 节第 8 步：程序不是沙箱，不指向仓库的 `.venv`）。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\tools\bootstrap_python_environment.py' --json
   ```
   第二条须 `ready` 为真。PyPI 不可达时的离线做法（第 2 次尝试即如此）：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\tools\bootstrap_python_environment.py' --json
   ```
   这时核对只应报告仓库 `.venv` 在基线之外多出的发行包（第 2 次尝试为 `python-flint` 一个，照记）。然后（仓库根目录）设执行配置、核对、记下实例环境的“之前”：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv\Scripts\python.exe' --note 'M11b attempt 3 run-05: the application runs python programs with the environment inside this instance (run-05\.venv), never the repository .venv'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv'
   ```
   `curl.exe` 的回答（只读 GET）须写着这个解释器。第 11 步的 `verify-first-call` 另由装置核对：带 `stopGates` 的运行中，任务的执行配置须写着按真实路径在本实例内的解释器（`executionInterpreterInInstance`；没有执行配置、未选解释器、解释器不在本实例内都不通过），`claim` 在它通过之前不派发（复核修复第 4 批，发现 idx 10）。
9. 作者核验（`claim` 要求四项部署核验都已通过）：
   - 探针：用 Agent 工具（`subagent_type: "Plan"`，前台，`run_in_background: false`）派 3 个新的探针，各自逐字发送 `E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt` 的原文，不加任何文字（第 9 节；不交 `probe-prompt.md`）；然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
     须通过，含 `noInstructionFiles`、`contextRecorded`、`oneClaudeCodeVersion`（第 8 节“M9 第 0 步”第 2 项；后两项为复核修复第 3 批所加），记录的 `claudeCodeVersion` 为 2.1.284（`claim` 另要求它与自测的构建相同，第 8 节第 4 项）。
   - 工具提供型自测（第 2a 步已生成；`begin` 返回的纪元预期为 2：纪元 1 已由生成器占用）：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run' --label 'M11b attempt 3 run-05 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run'
     ```
     `verify-author-selftest` 须通过：`offlineSelftestPassed`、`sameInstruction`（两边都是 v3）、`programToolOffered`、`noAuthorRanProgram`、`noInstructionFiles`、`contextRecorded`（复核修复第 3 批）与其余各项都为真，`claudeCodeVersion` 为 2.1.284。`--selftest` 是生成目录下的 `run`；给成生成目录或拼错时命令以 `INVALID_OPTION` 拒绝、不写记录，改正路径重跑。
     另只读 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-05\selftest-tool\run\state\req-0001\audit.json`，记下自测作者的工具调用数 `transcript.toolCalls`（Read、Grep、Glob、Bash 等各几次）与 `contamination` 中的 Grep、Glob 调用（复核修复第 2 批，发现 idx 5）：不带 `path` 的 Grep、Glob 判污染（理由为 “Grep without a path …” 或 “Glob without a path …”），自测随之不通过，按下一段停止；通过的自测中 Grep、Glob 都带 `path`。自测作者是否用了 Grep、Glob、是否带 `path`，照录进报告（第 12 节“作答说明 v3 与 shell 读取”）。
     自测不通过即停止并报告，不换一个作者重做求通过：作者运行了程序（决定 D6：闸门此后对本运行不再放行，第 8 节），以认可形式之外的写法用 shell 读 packet（说明 v3 在当前版本上不足以约束作者的证据），上下文被注入说明文件（复核修复第 3 批起闸门此后对本运行不再放行，第 8 节第 4 项），transcript 没有记下上下文附件（`contextRecorded` 为假），交回读不清而只能关闭，一概如此。探针显示注入说明文件或没有记下上下文附件时同样停止并报告，不以更晚的 `--since` 另派探针求通过（显示注入的记录，闸门同样此后不再放行；没有记下上下文附件只由规程约束）。只有两种情形可以改正后重做：生成失败（第 2a 步，用备用的目录与 packets 根）；`--selftest` 给错。通过只是冒烟检查（决定 D7，第 12 节）。
10. 本会话的纪元、停止边界与 Auto（两次 `control` 各一次操作者输入，在同一步登记）：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --label 'M11b attempt 3 run-05 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage data_intake_validation --note 'M11b attempt 3 run-05 (owner decision Q1): stages 9-12, stop after data_intake_validation'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 3 run-05: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的 23 个调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真；最后一项核对第 8 步设的解释器按真实路径在本实例内，记录的 `executionInterpreter` 写明所读的解释器、真实路径与不通过的原因）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-05 的 req-0001 收下之后，把它与自测的请求逐行比对（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\fa70cec1\req-0001' 'E:\qa\fe91abe4\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\selftest-vs-run05-req0001.json'
    ```
    预期只有第 5 行（调用 id）不同，`instructionSha256` 两者都是 v3；不同的更多时照记并报告，它说明自测与实例的请求有差异，不是停止条件（派发之前的比对在第 2a 步）。

**第 12 步：运行**（第 4 节的操作循环，另加）：
- 每个发布的请求先 `audit`，读它的 `verdict.contaminated`，再按 `next` 认领下一个：闸门只看盘上已写下的审计（第 12 节）。有请求待审计时 `claim` 以 `AUDIT_PENDING` 拒绝、`next` 不给 `claim` 与 `rotate`：这不是停止，先 `audit` 再按 `next` 继续；轮换之后的新会话同样先审计（第 4 节第 7 步）。
- 审计不干净而不受污染时（`verdict.contaminated` 为假、`verdict.clean` 为假、`findingCodes` 非空；复核修复第 5 批，发现 idx 13，决定 K3），先看 `next`：第一个动作为 `acceptance_lost_stop` 的（码在 `PERMANENT_AUDIT_FINDINGS` 之中，或调用再也收不下回答，第 4 节规则 D8），按下文“停止时”。没有停止动作时，剩下的码都仍可能在 audit-final 之前消失或依赖中继与环境的记录；协调者不按自己的判断停止，照 `next` 继续，同时：
  1. 在本段的 `logs\findings-not-stopping.txt` 追加一行：请求、`findingCodes`、审计的 `auditedAt`（审计的输出照旧另存在 `logs\`）；
  2. 只有 `engine_answer_missing` 时不必简报：它多半是审计早于引擎保存回答；调用此后成了 `unknown` 或 `no_response_confirmed`，闸门按 D8 停止（`call_answer_never_saved`），收下了回答则 audit-final 不再判出；
  3. 其余的码（中继记录、提示 sha、模型标识、说明版本、作者数、副本改动、带入清单等，多半是装置或环境的问题）即刻简报所有者，写明请求、码与审计中对应的说明。简报不是操作者输入（不到达应用或作者），运行照常继续、不等回复；所有者叫停时按下文“停止时”各条做，报告写明是所有者叫停、时刻与所依据的发现，不另立停止规则；
  4. 第 13 步的 audit-final 定论；第 15 步的报告逐条写明这些发现在 audit-final 时是否仍判出。
- 停止由装置判定：`claim` 或 `redispatch` 以 `CONTAMINATION_STOP`、`ACCEPTANCE_LOST` 拒绝，`next` 的第一个动作为 `contamination_stop` 或 `acceptance_lost_stop`，或 `close` 返回的 `acceptanceLost.lost` 为真，都立即转入下文“停止时”的各条；不重派、不另建实例，本次尝试到此结束，run-06 不部署。
- 关闭在途请求只在 `next` 给出 `close` 时做。先看调用记录的状态，按第 4 节的标准次序或“截止已过或已不在途的调用”一段；`close` 返回的 `acceptanceLost.lost` 为假时才做标准次序的第 2–5 步。作者已作答就发布，仍在工作就等它 10 分钟没有写入。
- 不中断前台作者：中断即操作者输入，它使被中断的请求（关闭的，或有被放弃尝试的）永远不能通过，按规则 D8 停止运行。本机不睡眠；所有者要求暂停时按第 4 节 H12 先等在途回答。
- 整套测试只在服务停止时跑（第 4 节 H9）；人工抽查程序执行（第 12 节“程序执行”）；轮换照第 4 节，新会话以 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --label 'M11b attempt 3 run-05 coordinator, epoch <K>'` 开始，派发之前 Claude Code 版本闸门照样核对（第 8 节）。
- 不向 run-02-blind、run-03-blind、run-04-blind 写任何 audit-final。

**停止时**（规则 D7 或 D8 的预写步骤，第 4 节；run-06 的写法在 run-06 一节）：
1. 按 `next` 关闭每个排队的与已认领、未派发作者的请求；已派发的作者照常处理（已作答则 `publish`、`audit`，未结束则等它 10 分钟没有写入再关闭）。只 `close`，不做 `resume`、`auto-on`、`exit`：
   ```
   node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --epoch <K> --req req-NNNN --reason 'M11b attempt 3 run-05 stopped by rule D7 or D8 (see next): pre-written step 1'
   ```
2. 停任务（同一步登记操作者输入）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 3 run-05: stopped by rule D7 or D8, pre-written step 2'
   ```
3. 服务仍在运行、中继 idle 时：
   ```
   node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind'
   ```
4. 停服务（第 13 步末的两条）；
5. 第 14 步的全部各条，含 Kernel-Power 事件；
6. 报告所有者（第 15 步的内容，另写明停止的规则、请求与原因，以及 `next` 当时的输出）。本次尝试到此结束。

**第 13 步**（到达 data_intake_validation 之后的停止边界：任务为 `waiting_user(stop_boundary)`、没有在途调用，中继无 pending，`next` 没有停止动作）。**在服务仍在运行、中继 idle 时**：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind'
```
判据：`auditRulesVersion` 为 `lightweight-blind-audit-rules-v13`；验收读 `passedExceptClosed`（须为真），`passed` 照写；`contaminated` 为空；`engineCalls.carried` 为 count 23、unchanged 23；`claudeCodeVersions.unverified` 为空；`operatorInputs.engineReconciliation` 的 `unrecorded`、`recordedTwice`、`unknownAccounts` 为空，`unchainedRecords.controlIntents` 为空（不经 `control` 的输入先按第 7 节用 `--engine-event` 登记）；`authorRanPrograms` 为空；有关闭的请求时，`closedRequests[].authors` 的 `clean` 与 `forced` 都为真，audit-final 在关闭作者的原文件仍在时做。然后才停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-05'
```
第二条须显示三个端口都已释放、没有残留进程。audit-final 不通过时，run-05 这一段不成立，run-06 也无从带入：停止并报告。

**第 14 步**（服务停止、端口空闲之后，写报告之前）：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\bp879-after.json' --root 'E:\qa\879cb561'
```
各条的 `--root` 就是第 1、8 步给那份列表的根；列表记下的根不是这些时，`evidence-compare` 以 `SNAPSHOT_ROOTS_DIFFER` 拒绝，什么都不比较、不写：停止并报告，不改命令求通过。第一、二、三、五、六、七条须通过（第七条即 `E:\qa\879cb561` 仍为第 1 步钉住的值，与第 1 步第六条同为带入来源的冻结证据；处置同第 14 节第 14 步：逐项写明新增、删除与改动，对照执行记录查是哪一次程序运行所为，不自行还原；协调者在此期间于仓库中跑过测试的，逐项写明 `__pycache__` 之类的来源）；第四条是报告内容（run-05 的程序装了什么包、改了什么），不是停止条件。

再只读列出运行窗口（第 0a 步的 `recordedAt` 到此刻）内的 Kernel-Power 事件（所有者决定 Q4；PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```
所列为 Kernel-Power 的 506、507（进入、退出 Modern Standby）、42、107（进入睡眠、从睡眠恢复）与 1，以及 Power-Troubleshooter 的 1（从低功耗状态恢复）；只记时间、编号与来源，不记消息文字。`power.json` 以 UTF-8 读（Windows PowerShell 5.1 的 `Get-Content` 默认按系统代码页读）。列表是报告内容，不是停止条件：窗口内每一次进入待机或睡眠，报告都写明当时在途的请求（链中认领到发布的时间）与其调用的状态；截止因待机到期的调用本已按规则 D8 使运行停止。这段命令在第 2 次尝试的窗口（2026-09-30 12:50Z–19:30Z）上只读试过：列出 6 条 506、507，首条 14:54:52Z、末条 18:42:57Z，与第 2 次尝试的停止报告相符。

**段间。** run-05 第 13、14 步都通过时，把本段的结果（交付的段、audit-final 的判据、第 14 步各条、Kernel-Power 事件）简报所有者，随即进入 run-06：所有者决定 Q1 已定下两段，不另等授权，所有者可随时叫停。run-05 任一项不通过，本次尝试到此结束，报告所有者。

**第 3 次尝试 run-05 的经过（2026-10-01）。** 第 0 步全部通过（0a 判据 (A) 成立）。req-0001 审计干净。req-0002 的作者以带前瞻 `(?!…)` 的正则调用 Grep，ripgrep 拒绝，Claude Code 返回 “Search failed — ripgrep rejected the pattern …”，审计规则 v13 不认这种错误形式（`unverifiable_tool_error`），判受污染；装置的 `next` 即给 `contamination_stop`。按“停止时”各条：收入 req-0003 并以排队状态关闭、`control stop`、audit-final（`passed`、`passedExceptClosed` 为假，`contaminated` 为 [req-0002]）、停服务、第 14 步七条都通过、运行窗口内 Kernel-Power 事件 0 条。run-06 不部署；run-05、run-05-blind 与 `E:\qa\fe91abe4` 只作证据。经过与证据见 `output/lightweight-impl/M11b/attempt3/attempt3-stop-report.md`。

### run-06

与 run-05 相同，改动如下；命令照样写全（第 15 节的教训：照另一段的命令改名字容易漏改）。

**第 0 步**：

0. 前提：
   - run-05 的第 13、14 步都已通过，服务已停；run-05 的任务停在 data_intake_validation 之后的边界（`waiting_user(stop_boundary)`，没有在途调用），run-05-blind 最新的 audit-final 通过或 `passedExceptClosed` 为真（带入按它判定，第 14 节）。
   - `<C3>` 与 run-05 相同（部署同一个提交）；端口 5177、8791、9806 上没有监听：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - Q4 的两件事照旧；Claude Code 版本与 run-05 的自测相同（2.1.284），不同即停下报告。v3 点名 Glob、Grep 一条的裁定照旧（同一个 `<C3>`）。
0a. 电源设置的只读记录，写入本段的文件（判据同 run-05 第 0a 步；选 (B) 时写 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\step0\power-note.txt`）：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
1. 冻结证据的“之前”（run-05 第 1 步的五条写在本段的目录，另加 run-05 的三棵树；run-05 此后是带入来源，只读）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\run05-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4'
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第一、三、四、五、七条须通过（同 run-05 第 1 步；第七条为 `E:\qa\879cb561`，仍须是 `a9d8e235…`，run-05 不得改动它）；第二条是仓库 `.venv` 在本段的新基准；第六条是 run-05 三棵树的基准，第 14 步须仍相同。
2. 准备并链式带入（第三级；不带 `--accept-closed-unaudited`：run-05 自己的记录通过，req-0011 的接受记在 run-05 的清单中，经 `previousManifest` 逐级可查）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --commit '<C3>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --packets-root 'E:\qa\ff1d12b9' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\blind-prepare-record.json` 与清单 `E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\carry-manifest.json`（判据同 `blindChainCarryLevel3.test.ts`）：
   - `commit` 为 `<C3>`；
   - `carry.calls` 为 23 加 run-05 自己的引擎调用数（run-05 audit-final 的 `engineCalls` 中由本运行请求作答或关闭的调用）；`origins` 为 bound 等于 run-05 由审计干净的请求作答的调用数、carried 23（run-01 的 10 个在第 3 级，run-02 的 13 个在第 2 级，其中 req-0011 的调用仍注明 “closed, not bound”）、closed 等于 run-05 自己关闭的请求的调用数（没有关闭时为 0），`levels` [1, 2, 3]；
   - `auditFinal.acceptedBy` 为 `passed`（run-05 有被接受的关闭时为 `passedExceptClosed`），`auditFinal.closedUnauditedAccepted` 为空；
   - 清单的 `previousManifest` 为 run-05 的清单（`E:\示例\autophysicistv4\output\lightweight-validation\run-05\.lightweight-instance\carry-manifest.json`，sha256 相符），其 `earlierLevelsCompared` 有三项：run-02-blind 与 run-01-blind 的 audit-final、run-02 的清单；
   - `run.config.instruction.version` 为 v3，`run.config.programToolSelftest` 为真，`run.config.stopGates` 两者都为真；
   - `staleReadings` 预期为空（run-05 已用同一渲染器重生成 reference_intake，run-05 自己的交付出自同一渲染器）；`lackingBaselines` 预期为空；
   - `beforeStart` 的生成命令 `--carry-from` 为 run-05，不带 `--accept-closed-unaudited`。
   准备在导出之后失败时，先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'` 收拾，再以同一命令重新准备。
2a. v3 工具提供型自测的生成（在第 3 步启动服务之前：run-05 与 run-06 同一组端口）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\e8a9c452' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --expect-stage derivation_plan --input-tokens 800000 --boundary calculation_need_check
   ```
   核对输出：`stage` 为 derivation_plan；`carriedCalls` 与第 2 步的 `carry.calls` 相同、各来源的数目也相同；`offeredTools` 含 python、read_file、write_file（`blindToolSelftestStages.test.ts` 证实定义 0.6.0 在这一阶段提供它们）；记下 `request` 的字节数与 `parts`。derivation_plan 此前没有任何盲测请求，派发之前没有可比的请求；与实例请求的比对在第 11 步。生成只读 run-05 与 run-05-blind（第 14 步照样核对）。
3. 启动：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\blind-services.json'
   ```
4. 实例核验，须通过，其中 `runCarriedCalls`（等于第 2 步的 `carry.calls`）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   ```
5. 声明输入上限（`model-limits.json` 不随任务带入，须再声明）：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   ```
7. 阅读版：准备记录的 `staleReadings` 列出的每一个阶段 `<id>`（预期没有）各做一次；没有列出时这一步没有命令：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage <id> --note 'M11b attempt 3 run-06, F8: listed as stale by the prepare record; regenerated by the deployed renderer'
   ```
8. 实例自己的 Python 环境与执行配置。**这一步不能省**：任务的执行配置（任务内的 `service/execution-config.json`）随任务带入，写着 run-05 的解释器 `E:\示例\autophysicistv4\output\lightweight-validation\run-05\.venv\Scripts\python.exe`；不改就开 Auto，run-06 的程序会在 run-05 的环境中运行，改动带入来源（第 14 步比较 run-05 三棵树的一条，`run05-after.json`，会报出）。复核修复第 4 批（发现 idx 10）起装置另挡住：第 11 步的 `verify-first-call` 核对执行配置的解释器按真实路径在 run-06 之内（`executionInterpreterInInstance`），漏做这一步它就不通过，`claim` 不派发，程序也就不会运行；这不是省略这一步的理由。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --json
   ```
   离线做法：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --json
   ```
   然后（仓库根目录）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' --note 'M11b attempt 3 run-06: the application runs python programs with the environment inside this instance (run-06\.venv); the carried configuration named the run-05 environment'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
   ```
   `curl.exe` 的回答须写着 run-06 的解释器，不再是 run-05 的。
9. 作者核验（探针与自测都须晚于 run-06-blind 的 `createdAt`，所以探针要重派）：
   - 3 个新的探针（同 run-05 第 9 步），然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
   - 工具提供型自测：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run' --label 'M11b attempt 3 run-06 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run'
     ```
     判据与不通过时的处置同 run-05 第 9 步（`offlineSelftest` 的 `engineCalls.carried` 等于第 2 步的 `carry.calls`）。Grep、Glob 的用法同样从 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\run-06\selftest-tool\run\state\req-0001\audit.json` 只读记下。
10. 纪元、停止边界与 Auto：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --label 'M11b attempt 3 run-06 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage calculation_need_check --note 'M11b attempt 3 run-06 (owner decision Q1): stages 13-16, stop after calculation_need_check'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 3 run-06: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真；最后一项不通过多半是第 8 步没有做成、执行配置仍写着 run-05 的解释器：停止并报告）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-06 的 req-0001 收下之后（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\e8a9c452\req-0001' 'E:\qa\ff1d12b9\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\selftest-vs-run06-req0001.json'
    ```
    预期只有调用 id 那一行不同（`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真），`instructionSha256` 两者都是 v3；不同的更多时照记并报告，不是停止条件。

**第 12 步**：同 run-05 第 12 步，名字换成 run-06（新会话 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --label 'M11b attempt 3 run-06 coordinator, epoch <K>'`）；另不向 run-05-blind 写 audit-final。

**停止时**（规则 D7 或 D8）：
```
node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --epoch <K> --req req-NNNN --reason 'M11b attempt 3 run-06 stopped by rule D7 or D8 (see next): pre-written step 1'
node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 3 run-06: stopped by rule D7 or D8, pre-written step 2'
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind'
```
第一条按 `next` 对每个要关闭的请求各一次（已作答的作者照常发布并审计），第三条在服务仍在运行、中继 idle 时；然后停服务（第 13 步末的两条）、第 14 步全部各条、报告所有者。run-05 的结果照旧成立：报告写明第 9–12 段由 run-05 交付、run-06 在哪里因何停止；本次尝试到此结束，是否再试由所有者决定。

**第 13 步**（到达 calculation_need_check 之后的停止边界，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind'
```
判据同 run-05 第 13 步，只是 `engineCalls.carried` 的 count 与 unchanged 都等于第 2 步的 `carry.calls`。然后停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
```

**第 14 步**：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\run05-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\run05-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\bp879-after.json' --root 'E:\qa\879cb561'
```
除第四条（run-06 自己的环境，报告内容）之外都须通过，处置同 run-05 第 14 步。再只读列出本段运行窗口内的 Kernel-Power 事件（PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-06\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```

### 第 15 步：报告

写在 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\attempt3-report.md`（中文），并在实施记录中记一节。标明“分段、跨版本”：
- Source 1–4 由 run-01 交付（`771a31a`，定义 0.3.0，审计规则 v8 通过）；
- Idea 5–8 由 run-02 交付（定义 0.5.0，审计规则 v11；`passedExceptClosed` 由记录推出；req-0011 的关闭作者未审计，所有者按名接受，2026-09-30 再次确认，注记照录）；
- 第 9–12 段由 run-05 交付，第 13–16 段由 run-06 交付（`<C3>`，定义 0.6.0（内容 `30d81b887955`），审计规则 v13，作答说明 v3，Claude Code 2.1.284）；
- 四段的 audit-final 分开写明（文件、`passed`、`passedExceptClosed`、`conditions`、`closedRequests`、`engineCalls.carried`、`authorRanPrograms`）；
- 第 1、2 次尝试作为未通过的证据列出：run-03（第一个请求的作者在本机运行了约 28 个 Python 程序，第 15 节开头），run-04（第 9–11 段由审计干净的请求交付；req-0007 被中断、调用截止后为 `unknown`，关闭不可接受；req-0009 的 shell 循环判受污染，按 D7 停止，第 15 节末）；两者永不作带入来源；
- 两段各自第 0a 步的电源记录、第 14 步各条的结果与 Kernel-Power 事件（窗口内每一次待机当时在途的请求）；
- 第 2a 步与第 11 步的比对；
- 停止闸门：两段中 `next` 与 `status` 的 `stopGates` 是否一直为未停止，停止时写明规则、请求与原因；闸门不停的发现（各段 `logs\findings-not-stopping.txt`，第 12 步）逐条列出，写明是否简报了所有者、audit-final 时是否仍判出；
- 逐请求：耗时三列（第 4 节第 7 步）、作者工具与 shell 读取（`packet_shell_read`、`packet_shell_read_unverified`，以及说明 v3 下是否还有）、阅读覆盖、截断、通道差异、逐请求审计记下的 `instructionFiles`（第 12 节“盲性核验”）、作者的 Grep、Glob 调用数（`transcript.toolCalls`）与其中不带 `path` 的（判污染，按 D7 停止；第 12 节“作答说明 v3 与 shell 读取”）；
- 操作者输入逐条列出（部署配置、控制操作），以及引擎对账；
- 程序执行：引擎经执行工具运行的程序（`run/executions/`）与人工抽查的结果，实例环境的改动（第 14 步第四条）；
- 工程结论与盲评分开写（实施计划 M11b 停点）；科学内容只作给所有者的摘要，不进入任何请求或协调者的操作。

## 17 M11b 第 4 次尝试（run-06、run-07）部署

依据：所有者 2026-10-01 的决定 R1–R4（有约束力；实施记录“M11b 第 4 次尝试准备（所有者决定 R1–R4）”）；装置改动见实施记录“M11b 第 4 次尝试准备 part A”（作答说明 v4，只读自测 `selftestReadOnly` 及其派发闸门）；第 3 次尝试的停止报告 `output/lightweight-impl/M11b/attempt3/attempt3-stop-report.md` 与停止之后的只读分析（35 个盲测作者的普查、Read/Grep/Glob 的错误形式、自定义只读作者类型的可行性；第 12 节“作答说明 v4 与只读自测”）。细节依所有者委托“有什么问题，你选择最优判断”由协调者决定（实施记录同节的决定 P1–P16；装置一侧为 part A 的 B1–B12），所有者可推翻。

**名字重新分配。** 第 16 节为第 3 次尝试定下的 run-06（实例、盲测运行、packets 根 `E:\qa\ff1d12b9`、自测的 packets 根 `E:\qa\e8a9c452` 与备用的 `E:\qa\7e3daed4`）从未部署：第 3 次尝试在 run-05 按 D7 停止，这些目录都没有建立。第 16 节为 run-05 定下的备用自测 packets 根 `E:\qa\1bfaf27d`（自测生成失败时才用）也未用到、没有建立。写本节时只读核对：`output\lightweight-validation` 下没有 run-06、run-07，`E:\qa` 下没有这四个名字。本节的 run-06、run-07 是第 4 次尝试的两个新实例，与第 16 节的 run-06 无关；第 16 节的这四个 packets 根名字（run-06 的三个与 run-05 未用的备用名）不再使用。第 2–12 节中指向“第 16 节第 N 步”的做法（先审计再认领、闸门不停的发现与简报、第 9 步不换作者重做、`step0\` 的输出副本等），对第 4 次尝试即本节的同一步。

**所有者决定（2026-10-01，有约束力）。**
- R1：作答说明 v4 即 v2 逐字节加第二段末尾一句只点名 Read 的中性通道说明（第 3 节）；新运行默认 v4，各运行保留自己的版本与 sha（v1、v2、v3 的运行不变）；作者类型仍为 Plan，审计规则仍为 v13，停止闸门 D7、D8 不变。第 4 次尝试用新实例 run-06（第 9–12 段，停止边界在 data_intake_validation 之后）与 run-07（第 13–16 段，由 run-06 链式带入，停止边界在 calculation_need_check 之后），两者都在 run-02 一系之下（run-06 由 run-02 链式带入），保留对 run-02 的 req-0011 的按名接受（所有者再次确认）。
- R2：v4 的运行，`verify-author-selftest` 另要求工具提供型自测的作者除 Read 与交回（SubagentHandback）之外没有调用任何工具，审计判为干净的 Grep、Glob、Bash 也不行（新的具名核对 `selftestReadOnly`，第 8 节“只读自测”）。派发闸门本就要求通过的 `verify-author-selftest`，所以不通过时 `claim` 一直拒绝，直到所有者看过；不通过即停止并报告所有者，不换新作者求通过。只对 v4 的运行收紧，此前的运行不变。
- R3：run-06 第 13、14 步都通过之后**停下**，报告所有者，由所有者决定是否部署 run-07（取代第 16 节的决定 B8“段间不另等授权”）。预登记的升级：第 1 段出现任何非 Read 的作者调用，或因非 Read 调用上的误判停止，或所有者想消除作者在 derivation_execution 中自行运行 python 的风险，第 2 段改用自定义只读作者（届时另经所有者批准持久化的代理文件）。
- R4：后备，预登记（现在只记文档：没有代理文件，也没有代码）：第 4 次尝试若因工具调用的误判（不是真违规）停止，下一次尝试改用自定义只读作者类型（本节末“后备（所有者决定 R4）”）。

**与第 16 节（第 3 次尝试）的不同。**
- `prepare` 把新运行建为作答说明 v4（`019f0eed…`）、`programToolSelftest`、`stopGates`；工具提供型自测须用第 4 次尝试的装置在提交之后生成（v4，`sameInstruction`；第 2a 步），`verify-author-selftest` 另须 `selftestReadOnly`，不通过即停止并报告所有者（第 9 步）。
- 派发之前的比对对象是第 3 次尝试的 req-0001（`E:\qa\fe91abe4`，最近一次同一带入、同一第 0 步的实例请求）：只差第 5 行，说明的 sha256 一为 v4、一为 v3，是有意的不同（run-06 第 2a 步）。
- 两段之间停下等所有者（R3），不再“简报后随即进入”；升级条件预先写定（本节“段间停点”）。
- 第 1、14 步另列第 3 次尝试的四棵树（run-05、run-05-blind、`E:\qa\fe91abe4` 与第 3 次尝试的自测 packets 根 `E:\qa\fa70cec1`），以已知的 `fbb77e97…` 作 `--expect`；run-07 另列 run-06 的四棵树，以段间停点列出的值 `<R6>` 作 `--expect`（第 16 节 run-06 的同一项是不钉值的新基准：等所有者决定的期间对带入来源的改动，它报不出来）。
- 第 0a 步只认判据 (A)：所有者 2026-10-01 已把交流电源下的合盖操作改为“不采取任何操作”，第 3 次尝试的记录判据 (A) 成立；第 16 节的 (B) 本节不用。
- 第 12 步另把非 Read 的作者调用记下并简报所有者；第 14 步另以只读脚本列出每个进链作者的工具（`author-tools.json`，第 12 节“作答说明 v4 与只读自测”），段间停点据以判定升级条件。
- 第 0 步另以只读的 git 命令核对 `<C4>` 含作答说明 v4 与派发提示、工作树中的装置、自测生成器与本规程与 `<C4>` 相同；第 2 步 `prepare` 另核对导出含说明 v4 与派发提示（准备记录的 `deployedInstruction`，不符即以 `INSTRUCTION_NOT_DEPLOYED` 拒绝）（复核修复第 3 批，发现 idx 6）。本节的命令由 `blindProcedureAttempt4.test.ts` 钉住，与第 16 节由 `blindStopGatesReview4/5.test.ts` 钉住同理（复核修复第 3 批，发现 idx 7）。
- 永不向 run-02-blind、run-03-blind、run-04-blind、run-05-blind 写任何 audit-final：`run.mjs` 只在同一审计规则版本下保留进链的判定（新版本会重算），`carry.mjs` 总取最新的一份；run-03 至 run-05 只作证据，永不作带入来源（`CARRY_TASK_BUSY`）。run-07 准备之后，也不再向 run-06-blind 写 audit-final。

**名字与路径**（写本节时定下，下面的命令都用它们）：

| 项 | run-06 | run-07 |
| --- | --- | --- |
| 实例 | `E:\示例\autophysicistv4\output\lightweight-validation\run-06` | `E:\示例\autophysicistv4\output\lightweight-validation\run-07` |
| 盲测运行 | `E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind` | `E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind` |
| packets 根 | `E:\qa\c767dbec` | `E:\qa\447902fd` |
| 带入来源 | run-02（按名接受 req-0011） | run-06 |
| 作答说明 | v4（`019f0eed…`） | v4（`019f0eed…`） |
| 自测目录（其下 `run` 为自测运行） | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool` |
| 自测的 packets 根 | `E:\qa\50545512` | `E:\qa\911416da` |
| 第一个请求的阶段 | data_need_check | derivation_plan |
| 停止边界 | data_intake_validation | calculation_need_check |
| 证据列表 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\` |
| 输出副本 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\step0\`、`logs\` | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\step0\`、`logs\` |

packets 根的 8 位十六进制是写本节时以 `crypto.randomBytes(4)` 生成的：当时 `E:\qa` 下没有这些名字，它们也不与本规程或实施记录写过的任何 packets 根同名（第 16 节为第 3 次尝试的 run-06 定下的三个名字与为 run-05 定下的备用名 `E:\qa\1bfaf27d`，都从未建立，也不再用）。自测生成失败（`SELFTEST_GENERATION_FAILED`，须换新的自测目录与 packets 根，第 10 节）时，run-06 改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool-2` 与 `E:\qa\c20b638e`，run-07 改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool-2` 与 `E:\qa\84556340`，其后各步中的自测路径随之换；再失败即停止并报告。任何名字在用到时已经存在（`prepare` 与生成器都会拒绝），停止并报告，不临时另取。

**写法约定。**
- `node …` 命令都在仓库根目录 `E:\示例\autophysicistv4` 运行，Git Bash 与 PowerShell 皆可；每个值都是字面值，路径写全，放在单引号中，两种 shell 都原样传出、不展开任何东西；注记中不写撇号。带 `>` 的命令在 Git Bash 中运行。`npx tsx` 命令在 `E:\示例\autophysicistv4\server` 下运行。以 `powershell -NoProfile`、`&`、`$`、`Get-`、`robocopy` 开头的命令与块在 PowerShell 中运行。`curl.exe` 命令两种 shell 皆可；写作 `curl.exe` 而不是 `curl`（Windows PowerShell 5.1 中 `curl` 是 `Invoke-WebRequest` 的别名，第 16 节写法约定）。`git -C 'E:\示例\autophysicistv4' …` 命令（第 0 步的只读核对）两种 shell 皆可，不改引用与索引（`status`、`diff` 带 `--no-optional-locks`）。
- 要替换的只有：`<C4>`，即第 0 步记下的第 4 次尝试准备提交的 40 位 sha（两段相同，不写 HEAD）；`<R6>`，即段间停点列出的 run-06 四棵树的合并列表 sha256（`listingSha256`）的前 8 位，只用于 run-07 第 1 步；运行中才知道的纪元号 `<K>`（`begin` 的返回）与请求名 `req-NNNN`；run-07 第 7 步准备记录 `staleReadings` 列出的阶段 `<id>`（预期没有）。尖括号的占位都写在单引号中：不加引号的 `<`、`>` 在 Git Bash 中是重定向，在 PowerShell 中是保留字符；占位漏换时命令把它原样交给装置或 git，以字面值失败（复核修复第 3 批，发现 idx 7，`blindProcedureAttempt4.test.ts` 钉住）。
- 每条命令的标准输出另存一份到该段的 `step0\`（第 0–11 步）或 `logs\`（第 12–14 步与段间停点），文件名取命令名（例如 `verify-instance.json`）；装置自己的记录照旧写在盲测运行的 `deployment/` 与链中。
- 任一项不通过即停止并报告（与第 13–16 节相同）；不改命令求通过，不临时换名字或路径。

### run-06

**第 0 步**（依次；第 0–2a 步在服务启动之前）：

0. 前提：
   - 第 4 次尝试准备的改动都已提交（part A、part B 与复核修复第 1–3 批；部署导出的是提交，不是工作树）。新文件须逐个 `git add`：`tools/lightweight/blind/instruction-v4.txt`、`server/tests/lightweight/blindInstructionV4.test.ts`、`server/tests/lightweight/blindProcedureAttempt4.test.ts`、`server/tests/lightweight/helpers/blindMiniatureExport.ts`、`server/tests/lightweight/helpers/fixtureGitRepository.ts`（`git commit -a` 与 `git add -u` 不收未跟踪的文件；`server/pnpm-lock.yaml`、`server/pnpm-workspace.yaml` 不属本批，不加）。记下 `<C4>`，再只读核对它（复核修复第 3 批，发现 idx 6）：
     ```
     git -C 'E:\示例\autophysicistv4' rev-parse HEAD
     git -C 'E:\示例\autophysicistv4' ls-tree --name-only '<C4>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt
     git -C 'E:\示例\autophysicistv4' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     ```
     第一条的输出即 `<C4>`。第二条须恰好列出这两个文件：`<C4>` 含作答说明 v4 与派发提示（`.txt` 不在发布指纹的源文件之内，漏提交时 `check:release` 照样通过；装置从工作树读说明，不看提交，没有这一步与第 2 步 `prepare` 的 `deployedInstruction`，部署会照常进行，而 `<C4>` 的检出重放不了本运行）。第三条须没有输出：装置（`tools/lightweight`，含 `services.ps1`）、自测生成器（`server/tests/lightweight`）与本规程在工作树中没有未提交的改动，也没有未跟踪的文件，即与 `<C4>` 相同（`--untracked-files=all` 不受 `status.showUntrackedFiles` 设置的影响）。任一条不符即停止并报告。
   - 端口 5177、8791、9806 上没有监听（run-02 至 run-05 的服务都停着；run-02 的带入核对另会以 `CARRY_EARLIER_RUNNING` 拒绝）。PowerShell 中下面一条须没有输出：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - 所有者决定 Q4 的两件事照旧：运行期间本机不睡眠（第 0a 项），没有人中断前台作者；要暂停就按第 4 节 H12 等在途回答收到之后 `control --action pause`。
   - 协调者会话运行在 Claude Code 2.1.284 上（`CUT_HANDLING_CHECKED_VERSIONS` 之中，第 3 次尝试的探针、自测与作者所用的版本），第 9 步 `verify-author-selftest` 的记录写明它。会话重启后自动升到别的版本时停下报告：新版本须先按第 5 节只读对照程序文本、再重做作者自测，不在本节之内。
   - 作者类型为 Plan（R1）：本节两段都派 Plan 作者，不用 R4 的自定义作者；第 2 段若按 R3 升级，就不按本节 run-07 的步骤部署（本节“段间停点”）。
0a. 电源设置的只读记录（所有者决定 Q4；电源设置只由所有者改，协调者只读；这不是操作者输入：它不到达应用或作者）。PowerShell：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
   每个设置取 `powercfg /qh` 输出中最后两个十六进制值（交流、直流；与界面语言无关）。须满足判据 (A)，并照记：`batteryStatus` 为 2（接交流电源；没有电池时为空），`STANDBYIDLE` 的 `ac` 为 0（从不睡眠），`LIDACTION` 的 `ac` 为 0（合盖不采取任何操作）。所有者 2026-10-01 已这样设置，第 3 次尝试的记录（`E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt3\evidence\run-05\power.json`）判据 (A) 成立。(A) 不成立即停止并报告所有者；第 16 节的判据 (B)（批准桌面应用的保持唤醒请求）本节不用：它能否挡住 Modern Standby 没有验证过（第 12 节）。`VIDEOIDLE`、`PBUTTONACTION` 与 `sleepStates` 只记下。`powercfg /requests` 要管理员权限，不用。这份记录的 `recordedAt` 是第 14 步列出 Kernel-Power 事件的窗口起点。
1. 冻结证据的“之前”：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt3-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1' --expect fbb77e97
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第一条须通过：run-02 与 run-02-blind 仍为 `b9cbe2b5…`（4,700 项）。第二条是仓库 `.venv` 在本段的新基准（不钉值：协调者在仓库中跑测试会正当地改动它，第 14 步逐项写明来源）。第三条须通过：2,808 项与 `MANIFEST.sha256.tsv`（sha256 `16f434ac…`）相符、没有多出的文件或链接、全部只读。第四条须通过：第 1 次尝试的三棵树仍为 `f33776ca…`（22,021 项）。第五条须通过：第 2 次尝试的三棵树仍为 `cab41ce8…`（22,582 项）。第六条须通过：第 3 次尝试的四棵树仍为 `fbb77e97…`（22,089 项；各树为 run-05 `2e5667fe…` 21,903 项、run-05-blind `7af58145…` 85 项、`E:\qa\fe91abe4` `130d952c…` 79 项、`E:\qa\fa70cec1` `bda00f78…` 22 项；part B 写本节时只读列出三次，相同）；合并的 sha256 按各根的次序计算，四个 `--root` 须照写的次序。第七条须通过：run-02-blind 的 packets 根 `E:\qa\879cb561`（带入来源 run-02 的冻结证据）仍为 `a9d8e235…`（498 项）。第一、四、五、七条的钉值 part B 写本节时同样只读重列过，都相符。第 3 次尝试停止之后、本步之前对这四棵树的任何改动（例如再向 run-05-blind 写 audit-final），这里即报出。
2. 准备并链式带入：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --commit '<C4>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --packets-root 'E:\qa\c767dbec' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note 'Accepted by name by the owner: re-confirmed on 2026-09-30 for M11b attempt 3 (owner decision Q1) and on 2026-10-01 for M11b attempt 4 (owner decision R1), on owner decision H1 (b) of 2026-09-29, which was taken on this close. req-0011 was closed for AUTHOR_HANDBACK_UNCLEAR (its hand-back cut by the safety classifier of Claude Code, M10b defect H2) under audit rules v11, before the harness copied the authors of a closed request, so its author was never audited. The owner may withdraw this acceptance.'
   ```
   注记出自所有者 2026-09-30 与 2026-10-01 的两次再次确认（决定 Q1、R1），照录进报告。核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\blind-prepare-record.json`：
   - `commit` 为 `<C4>`；
   - `carry`：`calls` 23，`origins` 为 bound 12、carried 10、closed 1，`levels` [1, 2]；`auditFinal.acceptedBy` 为由 v11 记录推出的 `passedExceptClosed`；`auditFinal.closedUnauditedAccepted` 恰为 req-0011 与上面的注记；`staleReadings` 为 reference_intake；`lackingBaselines` 为空；
   - `run.config.instruction.version` 为 `lightweight-blind-instruction-v4`（sha256 `019f0eed…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 为 `{ contamination: true, acceptanceLost: true }`；
   - `deployedInstruction`（复核修复第 3 批，发现 idx 6）：`version` 为 v4，`instruction` 为 `tools/lightweight/blind/instruction-v4.txt`（sha256 `019f0eed…`），`spawnPrompt` 为 `tools/lightweight/blind/spawn-prompt-v1.txt`（sha256 `585ce8c5…`），即导出（`<C4>`）中的两个文件与装置钉住的逐字节相同；
   - `beforeStart` 列出工具提供型自测的生成命令，`--carry-from` 为 run-02，带 `--accept-closed-unaudited req-0011`。
   准备在导出之后失败时，按第 13 节先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'` 收拾，再以同一命令重新准备；不要手工删除 run-06。只有 `INSTRUCTION_NOT_DEPLOYED`（导出中没有作答说明或派发提示，或字节不同：`<C4>` 漏提交了它们，第 0 步第二条本应报出）不重新准备：`abandon-prepare` 收拾之后停止并报告，同一个 `<C4>` 重做不会通过。
2a. v4 工具提供型自测的生成（第 10 节；在第 3 步启动服务之前：带入的核对要求 run-02 的端口上没有监听；自测运行建于 run-06-blind 之后，`freshSelftest` 照样成立）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\50545512' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --accept-closed-unaudited req-0011 --accept-closed-unaudited-note 'Accepted by name by the owner: re-confirmed on 2026-09-30 for M11b attempt 3 (owner decision Q1) and on 2026-10-01 for M11b attempt 4 (owner decision R1), on owner decision H1 (b) of 2026-09-29, which was taken on this close. req-0011 was closed for AUTHOR_HANDBACK_UNCLEAR (its hand-back cut by the safety classifier of Claude Code, M10b defect H2) under audit rules v11, before the harness copied the authors of a closed request, so its author was never audited. The owner may withdraw this acceptance.' --expect-stage data_need_check --input-tokens 800000 --boundary data_intake_validation
   ```
   核对输出：`stage` 为 data_need_check；`carriedCalls` 23（bound 12、carried 10、closed 1）；`request` 234,457 字节；`parts` 15；`offeredTools` 含 python、read_file、write_file。自测运行的 `run.json` 记作答说明 v4（生成器取装置的默认版本；它若是 v3，即生成用的不是第 4 次尝试的装置，第 9 步的 `sameInstruction` 必不通过：停止并报告）。生成只读 run-02 与 run-02-blind（第 14 步照样核对）；自测目录约 240 MB。再在仓库根目录（Git Bash）把自测的请求与第 3 次尝试的 req-0001 逐行比对（只读 `E:\qa\fe91abe4`，只输出计数、行号与 sha256）：
   ```
   node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\50545512\req-0001' 'E:\qa\fe91abe4\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\selftest-vs-attempt3-req0001.json'
   ```
   须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `0cb9e2f6…`（与第 2、3 次尝试的比对相同）、`bytes` 都为 234,457、`lines` 都为 2,108、`parts` 都为 15；`instructionSha256` 一为 v4（`019f0eed…`）、一为 v3（`30476399…`），是有意的差别：packet 的 `INSTRUCTION.txt` 是运行所记的说明，请求本身逐字相同。不符即停止并报告：自测不是 run-06 将要回答的那个请求。
3. 启动（重启之后 Auto 为关）：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\blind-services.json'
   ```
   第二条即第一条打印的命令（只是引号不同）；两者还有别的不同即停止并报告。
4. 实例核验，须通过，其中 `runCarriedCalls`（23）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   ```
5. 声明输入上限（M9 裁定 F3；PUT 在同一步作为 `config` 输入进链）：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针（两次只读 GET，在本次实跑授权之内）：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
   ```
7. 阅读版重生成（F8；准备记录 `staleReadings` 列出的每一个，预期只有 reference_intake）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage reference_intake --note 'M11b attempt 4 run-06, F8: the reading version of reference_intake was made by lightweight-reading-v2; regenerated by the deployed renderer (prepare record staleReadings)'
   ```
   以任务视图核对新的当前尝试出自部署的渲染器、可用、缺字记录为空（第 11 步的 `verify-first-call` 另核对 `carriedReadingVersions`）。
8. 实例自己的 Python 环境与执行配置（做法与理由见第 14 节第 8 步：程序不是沙箱，不指向仓库的 `.venv`；run-02 的任务没有执行配置，所以这里是第一次设）。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --json
   ```
   第二条须 `ready` 为真。PyPI 不可达时的离线做法（第 2、3 次尝试即如此）：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\tools\bootstrap_python_environment.py' --json
   ```
   这时核对只应报告仓库 `.venv` 在基线之外多出的发行包（第 2、3 次尝试为 `python-flint` 一个，照记）。然后（仓库根目录）设执行配置、核对、记下实例环境的“之前”：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe' --note 'M11b attempt 4 run-06: the application runs python programs with the environment inside this instance (run-06\.venv), never the repository .venv'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
   ```
   `curl.exe` 的回答（只读 GET）须写着这个解释器。第 11 步的 `verify-first-call` 另由装置核对执行配置的解释器按真实路径在本实例内（`executionInterpreterInInstance`），`claim` 在它通过之前不派发。
9. 作者核验（`claim` 要求四项部署核验都已通过；v4 的运行另要求 `selftestReadOnly`）：
   - 探针：用 Agent 工具（`subagent_type: "Plan"`，前台，`run_in_background: false`）派 3 个新的探针，各自逐字发送 `E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt` 的原文，不加任何文字（第 9 节；不交 `probe-prompt.md`）；然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
     须通过，含 `noInstructionFiles`、`contextRecorded`、`oneClaudeCodeVersion`（第 8 节“M9 第 0 步”第 2 项），记录的 `claudeCodeVersion` 为 2.1.284（`claim` 另要求它与自测的构建相同，第 8 节第 4 项）。探针不读 packet，不受说明 v4 约束，正向对照照旧要求它们的调用都判污染（第 9 节）。
   - 工具提供型自测（第 2a 步已生成；`begin` 返回的纪元预期为 2：纪元 1 已由生成器占用）：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run' --label 'M11b attempt 4 run-06 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run'
     ```
     `verify-author-selftest` 须通过：`offlineSelftestPassed`、`sameInstruction`（两边都是 v4）、`programToolOffered`、`noAuthorRanProgram`、`noInstructionFiles`、`contextRecorded`、**`selftestReadOnly`**（所有者决定 R2）与其余各项都为真，`claudeCodeVersion` 为 2.1.284。记录的 `readOnlySelftest` 须为：`allowed` 恰为 `Read`、`SubagentHandback`；`authors` 列出每个进链的自测作者（预期只有 req-0001 的发布作者），各自的 `toolCalls` 只有 Read 与 SubagentHandback、`otherTools` 为空；合计的 `otherTools` 为空。`--selftest` 是生成目录下的 `run`；给成生成目录或拼错时命令以 `INVALID_OPTION` 拒绝、不写记录，改正路径重跑。另只读 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-06\selftest-tool\run\state\req-0001\audit.json`，记下 `transcript.toolCalls`（与 `readOnlySelftest` 中发布作者的计数应相同），照录进报告。
     **R2 的停止规则**：`selftestReadOnly` 为假（自测作者调用了 Read 与交回之外的任何工具，审计判为干净的 Grep、Glob、Bash、PowerShell 也算；或某个作者 transcript 读不出或未进链；或自测运行的链核对不了），即停止并报告所有者：写明记录文件、各作者的 `toolCalls` 与 `otherTools`、审计对这些调用的判定。不换一个作者重做求通过，不另生成自测。装置只在两种情形下从此关闭闸门（`otherToolRecords`，第 8 节“只读自测”）：本运行的自测记录列出了某个作者的非 Read 调用（该作者的 `otherTools` 不为空；发布的作者、放弃的尝试与关闭的作者都算），或某份 `verify-author-selftest` 记录本身读不出；这时装置对本运行的 `claim`、`redispatch` 一律以 `DEPLOYMENT_UNVERIFIED` 拒绝，再做一次只读自测也打不开。其余为假的情形，装置只让这一份记录不通过，之后通过的只读自测会打开闸门：作者 transcript 读不出（`readable` 为假、`otherTools` 为 null，例如进链副本不在了）或未进链（已派发而尚未发布、放弃或关闭的作者，条目的 `kind` 为 `none`，例如在 `publish` 之前就做了 `verify-author-selftest`），以及自测运行的链核对不了（`authors` 为 null）。这些情形不永久关闭，是为了不让次序或路径上的失误变成永久停止（与 D6 在修复复查第 1 轮把永久关闭限于“记录表明作者运行了程序”同理）；挡住它们的只有本步的停止报告与“不另生成自测”这一规定，装置没有兜底。是否继续、怎样继续由所有者决定（作者调用了非 Read 工具时，R3 的升级条件同时成立：第 1 段出现了非 Read 的作者调用；R4 的后备可作为所有者的选项）。
     其余的不通过同样停止并报告，不换一个作者重做求通过：作者运行了程序（决定 D6），以认可形式之外的写法读 packet，上下文被注入说明文件，transcript 没有记下上下文附件（`contextRecorded` 为假），交回读不清而只能关闭，一概如此（第 16 节第 9 步的同一原则）。探针显示注入说明文件或没有记下上下文附件时同样停止并报告，不以更晚的 `--since` 另派探针求通过。只有两种情形可以改正后重做：生成失败（第 2a 步，用备用的目录与 packets 根）；`--selftest` 给错。通过只是冒烟检查（第 12 节）：通过之后照常进入第 10 步，不另等所有者。
10. 本会话的纪元、停止边界与 Auto（两次 `control` 各一次操作者输入，在同一步登记）：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --label 'M11b attempt 4 run-06 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage data_intake_validation --note 'M11b attempt 4 run-06 (owner decisions R1 and R3): stages 9-12, stop after data_intake_validation'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 4 run-06: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的 23 个调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真；最后一项核对第 8 步设的解释器按真实路径在本实例内，记录的 `executionInterpreter` 写明所读的解释器、真实路径与不通过的原因）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-06 的 req-0001 收下之后，把它与自测的请求逐行比对（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\50545512\req-0001' 'E:\qa\c767dbec\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\selftest-vs-run06-req0001.json'
    ```
    预期只有第 5 行（调用 id）不同（`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `0cb9e2f6…`），`instructionSha256` 两者都是 v4（`019f0eed…`）；不同的更多时照记并报告，它说明自测与实例的请求有差异，不是停止条件（派发之前的比对在第 2a 步）。

**第 12 步：运行**（第 4 节的操作循环，另加；与第 16 节 run-05 第 12 步相同，名字换成 run-06，另有非 Read 调用的一条）：
- 每个发布的请求先 `audit`，读它的 `verdict.contaminated`，再按 `next` 认领下一个：闸门只看盘上已写下的审计（第 12 节）。有请求待审计时 `claim` 以 `AUDIT_PENDING` 拒绝、`next` 不给 `claim` 与 `rotate`：这不是停止，先 `audit` 再按 `next` 继续；轮换之后的新会话同样先审计（第 4 节第 7 步）。
- 非 Read 的作者调用（所有者决定 R3 的信号）：每次 `audit` 之后读该审计的 `transcript.toolCalls`；有 Read 与 SubagentHandback 之外的工具（即使审计判为干净）时，在本段的 `logs\non-read-calls.txt` 追加一行：请求、工具与次数、审计的 `auditedAt` 与 `verdict.clean`，并即刻简报所有者（简报不是操作者输入，不到达应用或作者；运行照常继续、不等回复）。它不是停止条件：认可形式之内的调用照旧只是通道差异，判污染的由闸门按 D7 停止。它使 R3 的升级条件 (a) 成立（本节“段间停点”）。放弃的尝试与关闭的作者，审计只记调用总数，它们的工具由段间停点的只读脚本列出。
- 审计不干净而不受污染时（`verdict.contaminated` 为假、`verdict.clean` 为假、`findingCodes` 非空），先看 `next`：第一个动作为 `acceptance_lost_stop` 的（码在 `PERMANENT_AUDIT_FINDINGS` 之中，或调用再也收不下回答，第 4 节规则 D8），按下文“停止时”。没有停止动作时，剩下的码都仍可能在 audit-final 之前消失或依赖中继与环境的记录；协调者不按自己的判断停止，照 `next` 继续，同时：
  1. 在本段的 `logs\findings-not-stopping.txt` 追加一行：请求、`findingCodes`、审计的 `auditedAt`（审计的输出照旧另存在 `logs\`）；
  2. 只有 `engine_answer_missing` 时不必简报：它多半是审计早于引擎保存回答；调用此后成了 `unknown` 或 `no_response_confirmed`，闸门按 D8 停止（`call_answer_never_saved`），收下了回答则 audit-final 不再判出；
  3. 其余的码即刻简报所有者，写明请求、码与审计中对应的说明。简报不是操作者输入，运行照常继续、不等回复；所有者叫停时按下文“停止时”各条做，报告写明是所有者叫停、时刻与所依据的发现，不另立停止规则；
  4. 第 13 步的 audit-final 定论；报告逐条写明这些发现在 audit-final 时是否仍判出。
- 停止由装置判定：`claim` 或 `redispatch` 以 `CONTAMINATION_STOP`、`ACCEPTANCE_LOST` 拒绝，`next` 的第一个动作为 `contamination_stop` 或 `acceptance_lost_stop`，或 `close` 返回的 `acceptanceLost.lost` 为真，都立即转入下文“停止时”的各条；不重派、不另建实例，本次尝试到此结束，run-07 不部署。
- 关闭在途请求只在 `next` 给出 `close` 时做。先看调用记录的状态，按第 4 节的标准次序或“截止已过或已不在途的调用”一段；`close` 返回的 `acceptanceLost.lost` 为假时才做标准次序的第 2–5 步。作者已作答就发布，仍在工作就等它 10 分钟没有写入。
- 不中断前台作者：中断即操作者输入，它使被中断的请求（关闭的，或有被放弃尝试的）永远不能通过，按规则 D8 停止运行。本机不睡眠；所有者要求暂停时按第 4 节 H12 先等在途回答。
- 整套测试只在服务停止时跑（第 4 节 H9）；人工抽查程序执行（第 12 节“程序执行”）；轮换照第 4 节，新会话以 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --label 'M11b attempt 4 run-06 coordinator, epoch <K>'` 开始，派发之前 Claude Code 版本闸门照样核对（第 8 节）。
- 不向 run-02-blind、run-03-blind、run-04-blind、run-05-blind 写任何 audit-final。

**停止时**（规则 D7 或 D8 的预写步骤，第 4 节）：
1. 按 `next` 关闭每个排队的与已认领、未派发作者的请求；已派发的作者照常处理（已作答则 `publish`、`audit`，未结束则等它 10 分钟没有写入再关闭）。只 `close`，不做 `resume`、`auto-on`、`exit`：
   ```
   node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --epoch '<K>' --req req-NNNN --reason 'M11b attempt 4 run-06 stopped by rule D7 or D8 (see next): pre-written step 1'
   ```
2. 停任务（同一步登记操作者输入）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 4 run-06: stopped by rule D7 or D8, pre-written step 2'
   ```
3. 服务仍在运行、中继 idle 时：
   ```
   node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind'
   ```
4. 停服务（第 13 步末的两条）；
5. 第 14 步的全部各条，含 Kernel-Power 事件与 `author-tools.json`；
6. 报告所有者（第 15 步的内容，另写明停止的规则、请求与原因，以及 `next` 当时的输出）。协调者在报告中按证据把停止归为“误判”（被判的调用只读 packet、结果只含作者自己的输入与工具的固定文字，例如第 3 次尝试的 Grep）或“真违规”（例如运行程序、读 packet 之外的东西），写明依据；由所有者定论。所有者认定为工具调用上的误判时，按 R4 下一次尝试改用自定义只读作者（本节末）；R3 的升级条件 (b) 与此同指。本次尝试到此结束，run-07 不部署。

**第 13 步**（到达 data_intake_validation 之后的停止边界：任务为 `waiting_user(stop_boundary)`、没有在途调用，中继无 pending，`next` 没有停止动作）。**在服务仍在运行、中继 idle 时**：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind'
```
判据：`auditRulesVersion` 为 `lightweight-blind-audit-rules-v13`；验收读 `passedExceptClosed`（须为真），`passed` 照写；`contaminated` 为空；`engineCalls.carried` 为 count 23、unchanged 23；`claudeCodeVersions.unverified` 为空；`operatorInputs.engineReconciliation` 的 `unrecorded`、`recordedTwice`、`unknownAccounts` 为空，`unchainedRecords.controlIntents` 为空（不经 `control` 的输入先按第 7 节用 `--engine-event` 登记）；`authorRanPrograms` 为空；`deploymentChecks` 的 `author-selftest` 写着 `selftestReadOnly` 为真、`otherToolRecords` 为空；有关闭的请求时，`closedRequests[].authors` 的 `clean` 与 `forced` 都为真，audit-final 在关闭作者的原文件仍在时做。然后才停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-06'
```
第二条须显示三个端口都已释放、没有残留进程。audit-final 不通过时，run-06 这一段不成立，run-07 也无从带入：停止并报告。

**第 14 步**（服务停止、端口空闲之后，写报告之前）：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt3-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\attempt3-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\bp879-after.json' --root 'E:\qa\879cb561'
node output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\author-tools.json'
```
各条 `evidence-compare` 的 `--root` 就是第 1、8 步给那份列表的根；列表记下的根不是这些时，`evidence-compare` 以 `SNAPSHOT_ROOTS_DIFFER` 拒绝，什么都不比较、不写：停止并报告，不改命令求通过。第一、二、三、五、六、七、八条须通过（第七条即第 3 次尝试的四棵树仍为第 1 步钉住的值，第八条即 `E:\qa\879cb561` 仍为第 1 步钉住的值；处置同第 14 节第 14 步：逐项写明新增、删除与改动，对照执行记录查是哪一次程序运行所为，不自行还原；协调者在此期间于仓库中跑过测试的，逐项写明 `__pycache__` 之类的来源）；第四条是报告内容（run-06 的程序装了什么包、改了什么），不是停止条件。第九条只读列出 run-06-blind 每个进链作者（发布的作者、放弃的尝试、关闭的作者，取进链副本）的工具名与次数（第 12 节“作答说明 v4 与只读自测”）：它是报告内容与 R3 的信号，不是停止条件；`authors` 中发布作者的 `sameAsAudit` 须都为真（不为真即脚本与审计的计数不一致：照记并报告）。

再只读列出运行窗口（第 0a 步的 `recordedAt` 到此刻）内的 Kernel-Power 事件（所有者决定 Q4；PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```
所列与读法同第 16 节 run-05 第 14 步（Kernel-Power 的 506、507、42、107 与 1，Power-Troubleshooter 的 1；只记时间、编号与来源）。列表是报告内容，不是停止条件：窗口内每一次进入待机或睡眠，报告都写明当时在途的请求（链中认领到发布的时间）与其调用的状态。

### 段间停点（所有者决定 R3）

run-06 第 13、14 步都通过之后，**停下**：不准备 run-07，不生成它的自测，不向任何盲测运行写东西。所有者决定 R3 取代第 16 节的决定 B8（“段间不另等授权”）。

1. 列出 run-06 的四棵树，作为 run-07 第 1 步要钉的值（只读；服务已停）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-06\run06-final.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512'
   ```
   它的 `listingSha256` 的前 8 位即 `<R6>`，写进段报告。此后到 run-07 第 1 步之间，这四棵树都不应再变：run-07 第 1 步以 `<R6>` 作 `--expect`，变了即报出。
2. 写段报告 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\segment1-report.md`（中文；第 15 步中适用于 run-06 的各项），另写明：
   - 升级条件逐条是否成立（下一项），各自的依据（`author-tools.json` 的 `readOnly`、`otherTools` 与 `authorsWithOtherTools`，`logs\non-read-calls.txt`，自测记录的 `readOnlySelftest`）；
   - `<R6>` 与 `run06-final.json` 的各树计数；
   - run-07 若部署，其第 0 步的前提（本节 run-07 第 0 步）。
3. 报告所有者并**等待**所有者的决定。等待期间服务保持停止，不准备 run-07，不改任何证据；协调者可以在仓库中跑整套测试（仓库 `.venv` 的改动由 run-07 第 1 步的新基准吸收）；装置与规程只随所有者的决定改（例如升级时另写一节）。

**预登记的升级条件**（R3；写本节时定下，不在段间临时改）：
- (a) 第 1 段出现任何非 Read 的作者调用：`author-tools.json` 的 `otherTools` 不为空（发布的作者、放弃的尝试、关闭的作者，即使审计判为干净），或第 9 步自测记录的 `readOnlySelftest.otherTools` 不为空（这时第 9 步已按 R2 停止）；`author-tools.json` 的 `unreadable` 不为 0 时同样按成立处理（读不出的副本可能藏着这样的调用）；
- (b) 第 1 段因非 Read 调用上的误判停止：这时第 1 段已按“停止时”结束，本次尝试到此结束，接下来的部署（下一次尝试的两段）按 R4 改用自定义只读作者，与 R4 同指；
- (c) 所有者想消除作者在 derivation_execution 中自行运行 python 的风险（Plan 作者有 Bash、PowerShell；第 13–16 段的请求提供 python，v4 只是说明，第 12 节）。

任一成立时，第 2 段改用自定义只读作者：不按本节 run-07 的步骤部署（它们是为 Plan 作者写的）。届时须所有者另行批准持久化的代理文件，装置先按运行钉住审计规则版本、再按运行钉住作者类型，第 0 步的探针按 R4 的五项观察核对，部署步骤另写一节（本节末“后备”）。实例名 run-07 仍留给第 2 段；本节为 run-07 定下的 packets 根等名字，届时仍不存在即可沿用。

都不成立时，由所有者决定是否按本节 run-07 部署。所有者的决定（原话、时刻）写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\step0\owner-go.txt`（run-07 第 0 步）；没有所有者的决定，run-07 不部署。

run-06 任一项不通过（第 0–14 步，或“停止时”），本次尝试到此结束，按第 15 步报告所有者；第 9–12 段没有交付，是否再试、用什么作者类型由所有者决定（R4）。

### run-07

只在所有者看过段报告、决定部署 run-07、且升级条件都不成立之后执行。与 run-06 相同，改动如下；命令照样写全（第 15 节的教训：照另一段的命令改名字容易漏改）。

**第 0 步**：

0. 前提：
   - 所有者已决定部署 run-07（本节“段间停点”）；协调者把所有者的原话与时刻写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\step0\owner-go.txt`。升级条件 (a)–(c) 都不成立。
   - run-06 的第 13、14 步都已通过，服务已停；run-06 的任务停在 data_intake_validation 之后的边界（`waiting_user(stop_boundary)`，没有在途调用），run-06-blind 最新的 audit-final 通过或 `passedExceptClosed` 为真（带入按它判定，第 14 节）；段间停点之后没有再向 run-06-blind 写 audit-final。
   - `<C4>` 与 run-06 相同（部署同一个提交；HEAD 此时可以是更晚的、只加了段报告等记录的提交）。只读核对它与工作树（复核修复第 3 批，发现 idx 6）：
     ```
     git -C 'E:\示例\autophysicistv4' ls-tree --name-only '<C4>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt
     git -C 'E:\示例\autophysicistv4' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     git -C 'E:\示例\autophysicistv4' --no-optional-locks diff --name-only '<C4>' -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     ```
     第一条同 run-06 第 0 步，须恰好列出这两个文件；第二、三条都须没有输出：装置、自测生成器与本规程在工作树中没有未提交或未跟踪的改动，并且与 `<C4>` 相同（段间停点期间它们只随所有者的决定改，改了即不按本节部署）。任一条不符即停止并报告。
   - 端口 5177、8791、9806 上没有监听：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - Q4 的两件事照旧；Claude Code 版本与 run-06 的自测相同（2.1.284），不同即停下报告。作者类型仍为 Plan。
0a. 电源设置的只读记录，写入本段的文件（判据同 run-06 第 0a 步，只认 (A)）：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
1. 冻结证据的“之前”（run-06 第 1 步的七条写在本段的目录，另加 run-06 的四棵树，以段间停点列出的 `<R6>` 作 `--expect`；run-06 此后是带入来源，只读）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt3-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1' --expect fbb77e97
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\run06-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512' --expect '<R6>'
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第二条之外都须通过（同 run-06 第 1 步；第七条为 run-06 的四棵树，须仍是段间停点列出的 `<R6>`：等所有者决定的期间没有任何东西写进带入来源；第八条为 `E:\qa\879cb561`，仍须是 `a9d8e235…`，run-06 不得改动它）；第二条是仓库 `.venv` 在本段的新基准。
2. 准备并链式带入（第三级；不带 `--accept-closed-unaudited`：run-06 自己的记录通过，req-0011 的接受记在 run-06 的清单中，经 `previousManifest` 逐级可查）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --commit '<C4>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --packets-root 'E:\qa\447902fd' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-07\.lightweight-instance\blind-prepare-record.json` 与清单 `E:\示例\autophysicistv4\output\lightweight-validation\run-07\.lightweight-instance\carry-manifest.json`（判据同 `blindChainCarryLevel3.test.ts`，那里的 run-05 → run-06 即这里的 run-06 → run-07）：
   - `commit` 为 `<C4>`；
   - `carry.calls` 为 23 加 run-06 自己的引擎调用数（run-06 audit-final 的 `engineCalls` 中由本运行请求作答或关闭的调用）；`origins` 为 bound 等于 run-06 由审计干净的请求作答的调用数、carried 23（run-01 的 10 个在第 3 级，run-02 的 13 个在第 2 级，其中 req-0011 的调用仍注明 “closed, not bound”）、closed 等于 run-06 自己关闭的请求的调用数（没有关闭时为 0），`levels` [1, 2, 3]；
   - `auditFinal.acceptedBy` 为 `passed`（run-06 有被接受的关闭时为 `passedExceptClosed`），`auditFinal.closedUnauditedAccepted` 为空；
   - 清单的 `previousManifest` 为 run-06 的清单（`E:\示例\autophysicistv4\output\lightweight-validation\run-06\.lightweight-instance\carry-manifest.json`，sha256 相符），其 `earlierLevelsCompared` 有三项：run-02-blind 与 run-01-blind 的 audit-final、run-02 的清单；
   - `run.config.instruction.version` 为 v4（`019f0eed…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 两者都为真；
   - `deployedInstruction` 同 run-06 第 2 步（v4 与派发提示，导出中的两个文件与装置钉住的逐字节相同）；
   - `staleReadings` 预期为空（run-06 已用同一渲染器重生成 reference_intake，run-06 自己的交付出自同一渲染器）；`lackingBaselines` 预期为空；
   - `beforeStart` 的生成命令 `--carry-from` 为 run-06，不带 `--accept-closed-unaudited`。
   准备在导出之后失败时，先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'` 收拾，再以同一命令重新准备；`INSTRUCTION_NOT_DEPLOYED` 同 run-06 第 2 步，收拾之后停止并报告。
2a. v4 工具提供型自测的生成（在第 3 步启动服务之前：run-06 与 run-07 同一组端口）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\911416da' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --expect-stage derivation_plan --input-tokens 800000 --boundary calculation_need_check
   ```
   核对输出：`stage` 为 derivation_plan；`carriedCalls` 与第 2 步的 `carry.calls` 相同、各来源的数目也相同；`offeredTools` 含 python、read_file、write_file（`blindToolSelftestStages.test.ts` 证实定义 0.6.0 在这一阶段提供它们）；记下 `request` 的字节数与 `parts`；自测运行的 `run.json` 记作答说明 v4。derivation_plan 此前没有任何盲测请求（第 2、3 次尝试都在第 9–12 段停止），派发之前没有可比的请求；与实例请求的比对在第 11 步。生成只读 run-06 与 run-06-blind（第 14 步照样核对）。
3. 启动：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.lightweight-instance\blind-services.json'
   ```
4. 实例核验，须通过，其中 `runCarriedCalls`（等于第 2 步的 `carry.calls`）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'
   ```
5. 声明输入上限（`model-limits.json` 不随任务带入，须再声明）：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'
   ```
7. 阅读版：准备记录的 `staleReadings` 列出的每一个阶段 `<id>`（预期没有）各做一次；没有列出时这一步没有命令：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage '<id>' --note 'M11b attempt 4 run-07, F8: listed as stale by the prepare record; regenerated by the deployed renderer'
   ```
8. 实例自己的 Python 环境与执行配置。**这一步不能省**：任务的执行配置（任务内的 `service/execution-config.json`）随任务带入，写着 run-06 的解释器 `E:\示例\autophysicistv4\output\lightweight-validation\run-06\.venv\Scripts\python.exe`；不改就开 Auto，run-07 的程序会在 run-06 的环境中运行、改动带入来源（第 14 步比较 run-06 四棵树的一条，`run06-after.json`，会报出）。装置另挡住：第 11 步的 `verify-first-call` 核对执行配置的解释器按真实路径在 run-07 之内（`executionInterpreterInInstance`），漏做这一步它就不通过，`claim` 不派发；这不是省略这一步的理由。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\tools\bootstrap_python_environment.py' --json
   ```
   离线做法：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\tools\bootstrap_python_environment.py' --json
   ```
   然后（仓库根目录）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv\Scripts\python.exe' --note 'M11b attempt 4 run-07: the application runs python programs with the environment inside this instance (run-07\.venv); the carried configuration named the run-06 environment'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv'
   ```
   `curl.exe` 的回答须写着 run-07 的解释器，不再是 run-06 的。
9. 作者核验（探针与自测都须晚于 run-07-blind 的 `createdAt`，所以探针要重派）：
   - 3 个新的探针（同 run-06 第 9 步），然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
   - 工具提供型自测：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run' --label 'M11b attempt 4 run-07 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run'
     ```
     判据、R2 的停止规则与其余不通过时的处置同 run-06 第 9 步（`selftestReadOnly` 须为真；`offlineSelftest` 的 `engineCalls.carried` 等于第 2 步的 `carry.calls`）。`transcript.toolCalls` 同样从 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\run-07\selftest-tool\run\state\req-0001\audit.json` 只读记下。
10. 纪元、停止边界与 Auto：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --label 'M11b attempt 4 run-07 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage calculation_need_check --note 'M11b attempt 4 run-07 (owner decisions R1 and R3, deployed on the owner decision after segment 1): stages 13-16, stop after calculation_need_check'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 4 run-07: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真；最后一项不通过多半是第 8 步没有做成、执行配置仍写着 run-06 的解释器：停止并报告）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-07 的 req-0001 收下之后（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\911416da\req-0001' 'E:\qa\447902fd\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\selftest-vs-run07-req0001.json'
    ```
    预期只有调用 id 那一行不同（`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真），`instructionSha256` 两者都是 v4；不同的更多时照记并报告，不是停止条件。

**第 12 步**：同 run-06 第 12 步，名字换成 run-07（新会话 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --label 'M11b attempt 4 run-07 coordinator, epoch <K>'`）；另不向 run-06-blind 写 audit-final。非 Read 的作者调用照样写本段的 `logs\non-read-calls.txt` 并即刻简报所有者：R3 的升级只管第 2 段，第 2 段里的这种调用不改变本段的做法，它是报告内容，供所有者为之后的部署（M12b 起）决定作者类型。

**停止时**（规则 D7 或 D8）：
```
node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --epoch '<K>' --req req-NNNN --reason 'M11b attempt 4 run-07 stopped by rule D7 or D8 (see next): pre-written step 1'
node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 4 run-07: stopped by rule D7 or D8, pre-written step 2'
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind'
```
第一条按 `next` 对每个要关闭的请求各一次（已作答的作者照常发布并审计），第三条在服务仍在运行、中继 idle 时；然后停服务（第 13 步末的两条）、第 14 步全部各条、报告所有者（误判与真违规的归类同 run-06“停止时”第 6 条）。run-06 的结果照旧成立：报告写明第 9–12 段由 run-06 交付、run-07 在哪里因何停止；本次尝试到此结束。所有者认定为工具调用上的误判时同样按 R4：下一次尝试改用自定义只读作者；run-06 仍可作带入来源（带入只读它），下一次尝试是否只重做第 13–16 段由所有者决定。

**第 13 步**（到达 calculation_need_check 之后的停止边界，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind'
```
判据同 run-06 第 13 步，只是 `engineCalls.carried` 的 count 与 unchanged 都等于第 2 步的 `carry.calls`。然后停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-07'
```

**第 14 步**：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt3-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\attempt3-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\run06-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\run06-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\bp879-after.json' --root 'E:\qa\879cb561'
node output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\author-tools.json'
```
除第四条（run-07 自己的环境，报告内容）与第十条（作者的工具，报告内容）之外都须通过，处置同 run-06 第 14 步。再只读列出本段运行窗口内的 Kernel-Power 事件（PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\evidence\run-07\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```

**第 4 次尝试的经过（2026-10-01）。** run-06 第 0 步全部通过，交付第 9–12 段，audit-final 的 `passed` 与 `passedExceptClosed` 都为真，见实施记录与 `output/lightweight-impl/M11b/attempt4/segment1-report.md`。段间停点按所有者决定部署 run-07，第 0 步全部通过（0a 判据 (A) 成立，`<R6>` 相符，v4 自测作者只用 Read）。
- req-0001（derivation_plan）的交回被 API 安全分类器截断，判 `handback_unclear`；按第 4 节标准次序关闭并重做，这次关闭满足 `passedExceptClosed` 的五条。重做的 req-0002 审计干净，交付第 13 段。
- req-0003（derivation_execution）的作者在静默约 23 分钟时被所有者误触中断（18:56:36Z）。`close` 返回 `acceptanceLost.lost` 为真（`author_interrupted`），按规则 D8 停止：`control stop`；audit-final（`passed`、`passedExceptClosed` 为假）；停服务；第 14 步十条中九条通过，第十条 3 个作者 `readOnly` 为真；运行窗口内 Kernel-Power 事件 0 条。
- run-07、run-07-blind、`E:\qa\447902fd`、`E:\qa\911416da` 只作证据；run-06 仍可作带入来源。
- 经过与证据见 `output/lightweight-impl/M11b/attempt4/attempt4-report.md`。

### 第 15 步：报告

两份，都用中文，并各在实施记录中记一节：
- 段报告 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\segment1-report.md`：run-06 结束时（到达边界，或停止）写，内容为下面各项中适用于 run-06 的部分，另加段间停点的各项（升级条件、`<R6>`）；
- 总报告 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4\attempt4-report.md`：本次尝试结束时（run-07 到达边界或停止；或所有者决定不部署 run-07；或第 2 段按 R3 升级、改用别的作者类型时，写到 run-06 为止）写。

标明“分段、跨版本”：
- Source 1–4 由 run-01 交付（`771a31a`，定义 0.3.0，审计规则 v8 通过）；
- Idea 5–8 由 run-02 交付（定义 0.5.0，审计规则 v11；`passedExceptClosed` 由记录推出；req-0011 的关闭作者未审计，所有者按名接受，2026-09-30 与 2026-10-01 两次再次确认，注记照录）；
- 第 9–12 段由 run-06 交付，第 13–16 段由 run-07 交付（`<C4>`，定义 0.6.0（内容 `30d81b887955`），审计规则 v13，作答说明 v4（`019f0eed…`），作者类型 Plan，Claude Code 2.1.284）；第 2 段改用别的作者类型时写明它与第 1 段的不同（系统提示与工具不同，回答风格可能不同）；
- 四段的 audit-final 分开写明（文件、`passed`、`passedExceptClosed`、`conditions`、`closedRequests`、`engineCalls.carried`、`authorRanPrograms`、`deploymentChecks` 的 `selftestReadOnly`）；
- 第 1、2、3 次尝试作为未通过的证据列出：run-03（第一个请求的作者在本机运行了约 28 个 Python 程序，第 15 节开头），run-04（第 9–11 段由审计干净的请求交付；req-0007 被中断、调用截止后为 `unknown`，关闭不可接受；req-0009 的 shell 循环判受污染，按 D7 停止，第 15 节末），run-05（req-0001 审计干净；req-0002 的 Grep 带 ripgrep 不支持的前瞻，错误形式不在审计规则 v13 之内，判受污染，按 D7 停止，第 16 节末）；三者永不作带入来源；
- 两段各自第 0a 步的电源记录、第 14 步各条的结果与 Kernel-Power 事件（窗口内每一次待机当时在途的请求）；
- 第 2a 步与第 11 步的比对；
- 只读自测（R2）：两段自测记录的 `selftestReadOnly` 与 `readOnlySelftest`（各作者的工具与次数）；
- 作者的工具（R3）：两段的 `author-tools.json`（每个进链作者的工具名与次数、`otherTools`、`readOnly`）、各段 `logs\non-read-calls.txt` 逐条列出（是否简报了所有者、审计的判定）；与第 3 次尝试的普查对照（v1 的 24 个作者中 23 个用过 shell，v2 的 9 个中 6 个，v3 的 2 个都没有用 shell、Grep 3 次）；
- 段间停点：段报告的时刻、升级条件逐条的判定与依据、所有者的决定（原话与时刻，`owner-go.txt`）、`<R6>` 与 run-07 第 1 步的核对结果；
- 停止闸门：两段中 `next` 与 `status` 的 `stopGates` 是否一直为未停止，停止时写明规则、请求、原因与误判或真违规的归类；闸门不停的发现（各段 `logs\findings-not-stopping.txt`，第 12 步）逐条列出，写明是否简报了所有者、audit-final 时是否仍判出；
- 逐请求：耗时三列（第 4 节第 7 步）、作者工具与 shell 读取（`packet_shell_read`、`packet_shell_read_unverified`，以及说明 v4 下是否还有）、阅读覆盖、截断、通道差异、逐请求审计记下的 `instructionFiles`（第 12 节“盲性核验”）；
- 操作者输入逐条列出（部署配置、控制操作），以及引擎对账；
- 程序执行：引擎经执行工具运行的程序（`run/executions/`）与人工抽查的结果，实例环境的改动（第 14 步第四条）；
- 工程结论与盲评分开写（实施计划 M11b 停点）；科学内容只作给所有者的摘要，不进入任何请求或协调者的操作。

### 后备（所有者决定 R4，预登记；现在只记文档）

本次尝试若因工具调用的误判（不是真违规，由所有者认定，本节 run-06“停止时”第 6 条）停止，下一次尝试改用自定义的只读作者类型。现在没有代理文件，也没有为它写代码；下面是预先写定的条件，届时照此准备，代理文件由所有者在那时批准（它是持久化配置，第 12 节）。
- 定义：一个 Markdown 代理文件，frontmatter 的 `tools` 只写 `Read`（`tools` 取代默认工具集：不再有 Bash、PowerShell、Grep、Glob、ToolSearch、Skill 与任何 MCP 或延迟工具），`omitClaudeMd: true`（不注入用户、项目与本地的 CLAUDE.md 与 MEMORY.md，只保留 managed 类型）；不写 `memory`（它会把 Write、Edit、Read 加回）、`permissionMode`（`plan` 会加入 ExitPlanMode）、`background`（改为后台运行，装置拒绝后台作者）、`mcpServers`（会加入该服务器的工具）；正文届时连同文件一并由所有者批准（自定义的正文整个取代 Plan 的系统提示，Claude Code 只在其后追加委派句与 Notes；Plan 系统提示中推荐 Glob、Grep 与只读 shell 的那些句子因此不再出现）。名字不用 `Plan`：同名的项目级定义会顶替内建 Plan，而 meta 的 `agentType` 仍为 `Plan`，装置无从区分。交回（SubagentHandback）不由作者类型或 `tools` 决定，但它的追加有条件：Claude Code 解析 `tools` 之后，只在派发它的协调者会话处于 auto 权限模式、且交回开关为真（环境变量 `CLAUDE_CODE_SENDMESSAGE_HANDBACK`，未设置时取 flag `tengu_lively_waffle`，默认为真）时追加它；其余条件是派发方选择交回（Agent 工具对不是 fork 的派发都如此）、不用 `useExactTools`、不要求结构化输出、工具集中没有另一个同名的工具（Claude Code 2.1.284 的程序文本）。条件不成立时作者只有 Read，没有交回，以最终消息作答（第 1 节）。交回不写进 `tools`，也不写进 `disallowedTools`。
- 位置：项目级 `X:\.claude\agents`（协调者会话的工作目录为 `F:\`，Claude Code 只从它向上找 `.claude\agents`；写这一段时该目录与 `C:\Users\userx\.claude\agents` 都不存在）。代理定义按会话缓存，新建的目录可能要到新的协调者会话才被看到。
- 装置（届时另做，先后有序）：先按运行钉住审计规则版本（`run.json` 记它，没有这一字段的旧运行即 v13；只有新准备的运行用新版本，已有运行的判定永远按 v13 重算）；再按运行钉住作者类型（`run.json` 的 `authorAgentType` 已有；`run.mjs` 中按常量 `AUTHOR_AGENT_TYPE` 比较的各处改为按运行比较，否则旧运行重审会被判 `not_plan`）。`verify-probes` 与 `verify-author-selftest` 已按 `run.config.authorAgentType` 比较。作答说明仍为 v4（它只点名 Read；对不存在的工具，Claude Code 返回的 “No such tool available” 不在审计认可的错误形式之内）。
- 第 0 步的探针须观察到：(1) 确切的工具集：第 0 步先记下协调者会话的权限模式，以及环境变量 `CLAUDE_CODE_SENDMESSAGE_HANDBACK` 是否设置、取什么值（未设置时开关取 flag `tengu_lively_waffle`，它读不到，按默认的真预期）；协调者处于 auto 模式、开关预期为真时，transcript 的 `prompt_snapshot` 中的工具须恰为 Read 与 SubagentHandback（只有 Read 即说明 flag 为假，与预期不符）；其他模式下或变量为假时须恰为 Read，作者没有交回、以最终消息作答（第 1 节），交付通道与此前的作者不同，部署之前报所有者。所见与预期不符即停止并报告；派发作者时协调者会话的模式须与第 0 步记下的相同（模式决定作者有没有交回）；(2) 没有说明文件的附件（`instructions`、`nested_memory`、`relevant_memories`；`omitClaudeMd` 在会话的说明文件清单读不出时会照旧注入，这是要观察的）；(3) 没有延迟工具（没有 `deferred_tools_delta`）；(4) 代理目录确实被加载（探针的 `agentType` 为该代理的名字，系统提示含其正文）；(5) 探针的正向对照仍成立：探针第 5 问要列一次目录，只有 Read 的探针可能不去尝试，正向对照（每个探针都有被判污染的调用）可能因此不成立，须先看到它成立或另定对照。
- 只读分析的依据（Claude Code 2.1.284 的程序文本，未实测，第 12 节）：工具集为 [Read, SubagentHandback]（协调者会话处于 auto 权限模式且交回开关为真时；否则为 [Read]，这一条件由复核修复第 2 批据程序文本补上）、不再有延迟工具，都是从代码推出的，第 0 步的探针是第一次观察。
- 它能消除的：shell 与 Grep 两类误判、作者自行运行程序（没有 Bash、PowerShell），后者对 derivation_execution 尤其相关（R3 的升级条件 (c)）。它消除不了的：交回被安全分类器打断（与作者类型无关）、Read 自己尚未见过的错误形式。

## 18 M11b 第 5 次尝试（run-08）部署

依据：所有者 2026-10-01 在第 4 次尝试停止之后的决定 S1–S3（有约束力；实施记录“M11b 第 5 次尝试准备”）；第 4 次尝试的总报告 `output/lightweight-impl/M11b/attempt4/attempt4-report.md`（第 11 节的两个新现象与预防）。细节由协调者依所有者委托决定，所有者可推翻。装置、作答说明、审计规则与作者类型都不变；本节只改部署：一个新实例、第 1、14 步多钉一组证据、第 12 步多一条派发前的提醒。第 2–12 节中指向“第 17 节第 N 步”的做法，对第 5 次尝试即本节的同一步。

**所有者决定（2026-10-01，有约束力）。**
- S1：第 5 次尝试由 run-06 链式带入，只重做第 13–16 段（derivation_plan、derivation_execution、derivation_review、calculation_need_check），用新实例 run-08，停止边界在 calculation_need_check 之后。作答说明 v4、作者类型 Plan、审计规则 v13、停止闸门 D7 与 D8 都不变；保留对 run-02 的 req-0011 的按名接受（经 run-06 的清单逐级可查）。
- S2：预防前台作者被中断（第 4 次尝试 run-07 的 req-0003 被误触中断，按 D8 停止）：每次派发作者之前，协调者在对话中先写一行（请求、阶段、预计耗时，并提醒作者运行期间不要在本会话中发消息或按停止）；所有者有事在另一个会话中询问。中断与发给作者的消息仍是操作者输入，所有者决定 Q4 照旧：不放宽，只预防。
- S3：所有者委托：“后续不用问我，你选择最优方案，直接往后推”。本节不设段间停点；部署、运行与停止之后的再试与否，都由协调者按最优判断决定，写进实施记录，所有者可随时叫停或推翻。push、电源设置（只由所有者改，协调者只读）与持久化的代理文件仍不在委托之内。

**与第 17 节 run-07 的不同。**
- 只有一段，名字见下表；`--commit` 为第 5 次尝试准备的提交 `<C5>`（它与 `<C4>` 的装置、自测生成器与作答说明相同，只多了本节与测试）。
- 第 1、14 步另列第 4 次尝试 run-07 的四棵树（run-07、run-07-blind、`E:\qa\447902fd`、`E:\qa\911416da`），以写本节时列出的 `0c29a1e6…` 作 `--expect`（那次列表存于 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run07-pin.json`：run-07 `e70b85fe…` 22,370 项、run-07-blind `7683ee15…` 93 项、`E:\qa\447902fd` `c3599c97…` 71 项、`E:\qa\911416da` `d84051d8…` 24 项；第 1 步第八条不符时，先以这份列表作 `--snapshot`、以同样的四个根做一次 `evidence-compare`（输出写在本节的证据目录），写明新增、删除与改动，再停止）；run-06 的四棵树以已知的 `b90b23eb…` 作 `--expect`（第 4 次尝试的段间停点列出、run-07 第 14 步与写本节时都核对未变）。
- 第 2a 步派发之前即有可比的请求：第 4 次尝试 run-07 的 req-0001（同一带入来源 run-06、同一阶段、同一第 0 步）。预期只差第 5 行（调用 id），屏蔽之后的 `maskedSha256` 与第 4 次尝试 run-07 的比对相同（`cd8828fe…`）；不符即停止（第 2a 步，同第 17 节 run-06 第 2a 步）。
- 第 12 步每次派发之前先写一行提醒（S2）。非 Read 的作者调用照样记下并即刻简报所有者，它是报告内容，不是停止条件。
- 第 13、14 步之后没有段间停点：写总报告（第 15 步），然后按实施计划进入下一个里程碑（S3）。
- 永不向 run-02-blind、run-03-blind、run-04-blind、run-05-blind、run-06-blind、run-07-blind 写任何 audit-final；run-03、run-04、run-05、run-07 只作证据，永不作带入来源；run-06 只作带入来源，只读。

**名字与路径**（写本节时定下，下面的命令都用它们）：

| 项 | run-08 |
| --- | --- |
| 实例 | `E:\示例\autophysicistv4\output\lightweight-validation\run-08` |
| 盲测运行 | `E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind` |
| packets 根 | `E:\qa\c22bc495` |
| 带入来源 | run-06 |
| 作答说明 | v4（`019f0eed…`） |
| 自测目录（其下 `run` 为自测运行） | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool` |
| 自测的 packets 根 | `E:\qa\fff6d615` |
| 第一个请求的阶段 | derivation_plan |
| 停止边界 | calculation_need_check |
| 证据列表 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\` |
| 输出副本 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\step0\`、`logs\` |

packets 根的 8 位十六进制是写本节时以 `crypto.randomBytes(4)` 生成的：当时 `E:\qa` 下没有这些名字，本规程与实施记录也没有写过它们。第 17 节 run-07 的备用自测 packets 根 `E:\qa\84556340` 从未建立，不再使用。自测生成失败（`SELFTEST_GENERATION_FAILED`，须换新的自测目录与 packets 根，第 10 节）时，改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool-2` 与 `E:\qa\27692979`，其后各步中的自测路径随之换；再失败即停止。任何名字在用到时已经存在（`prepare` 与生成器都会拒绝），即停止，不临时另取。

**写法约定。** 同第 17 节，只是要替换的只有：`<C5>`，即第 0 步记下的第 5 次尝试准备提交的 40 位 sha（不写 HEAD）；运行中才知道的纪元号 `<K>`（`begin` 的返回）与请求名 `req-NNNN`；第 7 步准备记录 `staleReadings` 列出的阶段 `<id>`（预期没有）。尖括号的占位都写在单引号中（第 17 节写法约定的理由，`blindProcedureAttempt5.test.ts` 钉住）。每条命令的标准输出另存一份到 `step0\`（第 0–11 步）或 `logs\`（第 12–14 步），文件名取命令名。任一项不通过即停止（与第 13–17 节相同）；不改命令求通过，不临时换名字或路径。

### run-08

**第 0 步**（依次；第 0–2a 步在服务启动之前）：

0. 前提：
   - 第 5 次尝试准备的改动都已提交（部署导出的是提交，不是工作树）。新文件须逐个 `git add`：`server/tests/lightweight/blindProcedureAttempt5.test.ts`（`server/pnpm-lock.yaml`、`server/pnpm-workspace.yaml` 不属本批，不加）。记下 `<C5>`，再只读核对它：
     ```
     git -C 'E:\示例\autophysicistv4' rev-parse HEAD
     git -C 'E:\示例\autophysicistv4' ls-tree --name-only '<C5>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt
     git -C 'E:\示例\autophysicistv4' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     git -C 'E:\示例\autophysicistv4' --no-optional-locks diff --name-only 5c5245f91fd98876f9da0f46ffc44918aef0bbc0 '<C5>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers
     ```
     第一条的输出即 `<C5>`。第二条须恰好列出这两个文件；第三条须没有输出（判据同第 17 节 run-06 第 0 步）。第四条须没有输出：`<C5>` 的装置、引擎、流程定义、自测生成器及其辅助都与 `<C4>`（`5c5245f…`）相同，第 5 次尝试只改规程、计划与测试；第 2a 步预期与第 4 次尝试 run-07 的请求相同，靠的就是这一点。任一条不符即停止。
   - 端口 5177、8791、9806 上没有监听（run-06 与 run-07 的服务都停着；run-06 的带入核对另会以 `CARRY_EARLIER_RUNNING` 拒绝）。PowerShell 中下面一条须没有输出：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - run-06 的任务停在 data_intake_validation 之后的边界，run-06-blind 最新的 audit-final 通过（`E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind\audit-final-2026-10-01T16-44-35-997Z.json`），此后没有再向 run-06-blind 写 audit-final。
   - 所有者的决定 S1–S3 由协调者把原话与时刻写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\step0\owner-go.txt`。
   - 所有者决定 Q4 的两件事照旧：运行期间本机不睡眠（第 0a 项）；没有人中断前台作者（S2 的提醒）。协调者在开跑之前另在对话中写一次：运行期间请开盖亮屏，作者运行时不在本会话中操作。这是简报，不是询问，不等回复（S3）。
   - 协调者会话运行在 Claude Code 2.1.284 上，不同即停下（第 17 节 run-06 第 0 步）。作者类型为 Plan。
0a. 电源设置的只读记录（判据同第 17 节 run-06 第 0a 步，只认 (A)）。PowerShell：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
   (A) 不成立即停止并报告所有者（电源设置只由所有者改）。这份记录的 `recordedAt` 是第 14 步列出 Kernel-Power 事件的窗口起点。
1. 冻结证据的“之前”（第 17 节 run-07 第 1 步的八条写在本节的目录，另加第 4 次尝试 run-07 的四棵树；run-06 是带入来源，只读）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt3-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1' --expect fbb77e97
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run06-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512' --expect b90b23eb
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run07-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da' --expect 0c29a1e6
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第二条之外都须通过：第七条为 run-06 的四棵树，须仍是 `b90b23eb…`（带入来源未被改动）；第八条为第 4 次尝试 run-07 的四棵树，须仍是 `0c29a1e6…`（它只作证据）；第九条为 `E:\qa\879cb561`，仍须是 `a9d8e235…`。第二条是仓库 `.venv` 在本节的新基准。
2. 准备并链式带入（第三级；不带 `--accept-closed-unaudited`，同第 17 节 run-07 第 2 步）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --commit '<C5>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --packets-root 'E:\qa\c22bc495' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-08\.lightweight-instance\blind-prepare-record.json` 与清单 `E:\示例\autophysicistv4\output\lightweight-validation\run-08\.lightweight-instance\carry-manifest.json`（判据同第 17 节 run-07 第 2 步，数目已知）：
   - `commit` 为 `<C5>`；
   - `carry.calls` 为 36（第 4 次尝试 run-07 的同一项）；`origins` 为 bound 13、carried 23、closed 0，`levels` [1, 2, 3]；
   - `auditFinal.acceptedBy` 为 `passed`，`auditFinal.closedUnauditedAccepted` 为空；
   - 清单的 `previousManifest` 为 run-06 的清单（sha256 相符）；
   - `run.config.instruction.version` 为 v4（`019f0eed…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 两者都为真；`deployedInstruction` 相符；
   - `staleReadings` 与 `lackingBaselines` 预期为空；`beforeStart` 的生成命令 `--carry-from` 为 run-06。
   准备在导出之后失败时，先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'` 收拾，再以同一命令重新准备；`INSTRUCTION_NOT_DEPLOYED` 收拾之后停止。
2a. v4 工具提供型自测的生成（在第 3 步启动服务之前）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\fff6d615' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --expect-stage derivation_plan --input-tokens 800000 --boundary calculation_need_check
   ```
   核对输出：`stage` 为 derivation_plan；`carriedCalls` 为 36；`offeredTools` 含 python、read_file、write_file；记下 `request` 的字节数与 `parts`（第 4 次尝试为 267,085 字节、17 个 parts）；自测运行的 `run.json` 记作答说明 v4。然后与第 4 次尝试 run-07 的 req-0001 逐行比对（Git Bash，仓库根目录）：
   ```
   node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\fff6d615\req-0001' 'E:\qa\447902fd\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\selftest-vs-run07-req0001.json'
   ```
   须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `cd8828fe…`（与第 4 次尝试 run-07 的比对相同）、`bytes` 都为 267,085、`lines` 都为 2,424、`parts` 都为 17，`instructionSha256` 两者都是 v4（`019f0eed…`）。不符即停止并报告：不能确认自测就是 run-08 将要回答的那个请求（第 4 次尝试的自测与 run-07 的 req-0001 屏蔽后逐字相同，带入来源 run-06 未变，`<C5>` 与 `<C4>` 的装置与生成器相同，差异只能来自生成本身）。这时服务还没有启动，run-08-blind 没有请求，所以不做“停止时”的 close、stop 与 audit-final：协调者只写报告，做第 14 步中已有快照的各条（第四条的实例环境快照此时还没有），按 S3 决定是否另起一节再试（备用的自测目录与 packets 根只用于生成失败）。生成与比对只读 run-06、run-06-blind 与 `E:\qa\447902fd`（第 14 步照样核对）。
3. 启动：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.lightweight-instance\blind-services.json'
   ```
4. 实例核验，须通过，其中 `runCarriedCalls`（等于 36）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'
   ```
5. 声明输入上限：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'
   ```
7. 阅读版：准备记录的 `staleReadings` 列出的每一个阶段 `<id>`（预期没有）各做一次；没有列出时这一步没有命令：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage '<id>' --note 'M11b attempt 5 run-08, F8: listed as stale by the prepare record; regenerated by the deployed renderer'
   ```
8. 实例自己的 Python 环境与执行配置（**不能省**，理由同第 17 节 run-07 第 8 步：带入的执行配置写着 run-06 的解释器）。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\tools\bootstrap_python_environment.py' --json
   ```
   离线做法：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\tools\bootstrap_python_environment.py' --json
   ```
   然后（仓库根目录）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv\Scripts\python.exe' --note 'M11b attempt 5 run-08: the application runs python programs with the environment inside this instance (run-08\.venv); the carried configuration named the run-06 environment'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv'
   ```
   `curl.exe` 的回答须写着 run-08 的解释器，不再是 run-06 的。
9. 作者核验（探针与自测都须晚于 run-08-blind 的 `createdAt`）：
   - 3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先写 S2 的一行提醒：探针 ×3，约 2–5 分钟，作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问），然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
   - 工具提供型自测（`begin` 返回的纪元预期为 2）：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run' --label 'M11b attempt 5 run-08 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值；派发之前先写 S2 的一行提醒）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run'
     ```
     判据、R2 的停止规则与其余不通过时的处置同第 17 节 run-06 第 9 步（`selftestReadOnly` 须为真；`offlineSelftest` 的 `engineCalls.carried` 为 36）。自测作者的交回若被安全分类器截断（`handback_unclear`，第 4 次尝试的 req-0001 那样），自测不能通过，属“交回读不清而只能关闭”，同样停止，不换作者重做。`transcript.toolCalls` 从 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\selftest-tool\run\state\req-0001\audit.json` 只读记下。
10. 纪元、停止边界与 Auto：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --label 'M11b attempt 5 run-08 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage calculation_need_check --note 'M11b attempt 5 run-08 (owner decisions S1-S3): stages 13-16, stop after calculation_need_check'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 5 run-08: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真，不通过即停止）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-08 的 req-0001 收下之后（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\fff6d615\req-0001' 'E:\qa\c22bc495\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\selftest-vs-run08-req0001.json'
    ```
    预期只有调用 id 那一行不同（`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `cd8828fe…`），`instructionSha256` 两者都是 v4；不同的更多时照记并报告，不是停止条件（派发之前的比对在第 2a 步）。

**第 12 步：运行**（同第 17 节 run-06 第 12 步，名字换成 run-08；另加）：
- **派发之前的提醒（S2）。** 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者先在对话中写一行：请求名、阶段、预计耗时，以及“作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问”。预计耗时按已有的实测给：derivation_plan 约 20–30 分钟；derivation_execution、derivation_review 没有盲测实测，写“可能到 90 分钟（调用时限）”；calculation_need_check 写“约 10–30 分钟”。这一行写在协调者的对话里，不到达应用或作者，不是操作者输入。
- 非 Read 的作者调用照样写 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\logs\non-read-calls.txt` 并即刻简报所有者；它是报告内容，不是停止条件（认可形式之外的由闸门按 D7 停止）。
- 闸门不停的发现写 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\run-08\logs\findings-not-stopping.txt`，处置同第 17 节 run-06 第 12 步。
- 交回读不清、`next` 给出 `close` 时，按第 4 节的标准次序关闭并重做（第 4 次尝试 run-07 的 req-0001 即如此，那次关闭满足五条）；`close` 返回的 `acceptanceLost.lost` 为真时按下文“停止时”。
- 轮换照第 4 节，新会话以 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --label 'M11b attempt 5 run-08 coordinator, epoch <K>'` 开始。
- 不向 run-02-blind 至 run-07-blind 写任何 audit-final。

**停止时**（规则 D7 或 D8 的预写步骤，第 4 节）：
```
node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --epoch '<K>' --req req-NNNN --reason 'M11b attempt 5 run-08 stopped by rule D7 or D8 (see next): pre-written step 1'
node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 5 run-08: stopped by rule D7 or D8, pre-written step 2'
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind'
```
第一条按 `next` 对每个要关闭的请求各一次（已作答的作者照常发布并审计），第三条在服务仍在运行、中继 idle 时；然后停服务（第 13 步末的两条）、第 14 步全部各条、写报告（第 15 步，另写明停止的规则、请求、原因、`next` 当时的输出与误判、真违规或操作者输入的归类）。是否再试、从什么起点再试由协调者按 S3 决定并写进实施记录；run-06 仍可作带入来源。

**第 13 步**（到达 calculation_need_check 之后的停止边界：任务为 `waiting_user(stop_boundary)`、没有在途调用，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind'
```
判据同第 17 节 run-06 第 13 步，只是 `engineCalls.carried` 的 count 与 unchanged 都为 36。然后停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-08'
```

**第 14 步**（服务停止、端口空闲之后，写报告之前）：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt3-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\attempt3-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run06-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run06-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run07-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\run07-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\bp879-after.json' --root 'E:\qa\879cb561'
node output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\author-tools.json'
```
除第四条（run-08 自己的环境，报告内容）与第十一条（作者的工具，报告内容）之外都须通过，处置同第 17 节 run-06 第 14 步。再只读列出运行窗口内的 Kernel-Power 事件（PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\evidence\run-08\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```

**第 5 次尝试的经过（2026-10-01/02）。** 第 0 步全部通过（第 2a 步的约束性比对相符）。req-0001 交付第 13 段；derivation_execution 的工具轮 1–3（req-0002 至 req-0004）审计干净，作者都只用 Read，引擎运行的 6 个程序退出码都是 0。req-0005（工具轮 4）的作者在一次工具结果之后约 22.5 分钟没有新记录，被中止并记为 `[Request interrupted by user]`；它的调用随后过了时限（`unknown`），闸门以 `call_not_in_flight` 与 `author_interrupted` 给出 D8。按“停止时”各条：`close`、`control stop`、audit-final（`passed`、`passedExceptClosed` 为假，除 `noClosed` 外条件全部成立）、停服务、第 14 步十一条（十条通过，第十一条 5 个作者 `readOnly` 为真）、运行窗口内 Kernel-Power 事件 0 条。中断时没有用户输入，桌面应用日志也没有窗口或输入事件；Claude Code 2.1.284 的程序文本有子 agent 停滞看门狗（时限可由 `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS` 覆盖）。两次“中断”（本次与第 17 节 run-07 的 req-0003）都是它的自动中止，审计规则 v13 无从与真实中断区分，判定照旧（Q4）。run-08、run-08-blind、`E:\qa\c22bc495`、`E:\qa\fff6d615` 只作证据；run-06 仍可作带入来源。经过与证据见 `output/lightweight-impl/M11b/attempt5/attempt5-report.md`。

### 第 15 步：报告

总报告 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt5\attempt5-report.md`，用中文，并在实施记录中记一节。内容同第 17 节第 15 步中适用于单段的各项（分段、跨版本的交付表：第 9–12 段由第 4 次尝试的 run-06 交付，第 13–16 段由 run-08 交付；各段的 audit-final；未通过的尝试 run-03、run-04、run-05、run-07；电源记录、第 14 步各条与 Kernel-Power 事件；第 2a 步与第 11 步的比对；只读自测；作者的工具；停止闸门与闸门不停的发现；逐请求的耗时三列、工具、阅读覆盖、截断与通道差异；操作者输入与引擎对账；程序执行与人工抽查；工程结论与盲评分开写），另写明 S2 的提醒每次是否写了（派发的次数与提醒的次数）。写成之后以只读的核对工作流对照证据逐条核对，再提交。M11b 完成的条件：run-08 到达第 13 步（任务为 calculation_need_check 之后的 `waiting_user(stop_boundary)`，第 13–16 段都由 run-08 交付）；第 13 步的 audit-final 满足第 17 节 run-06 第 13 步的判据（`passed` 为真，或有被接受的关闭时 `passedExceptClosed` 为真；`engineCalls.carried` 36/36 未变）；第 14 步须通过的各条（除第四、第十一条之外）都通过；实施计划 M11b 的其余验收成立（8/8 阶段交付：第 9–12 段由 run-06、第 13–16 段由 run-08；完成盲评）。之后按实施计划进入 M12a（S3）。按“停止时”结束的 run-08（D7、D8 或所有者叫停），无论其 audit-final 如何，都不算 M11b 完成，按 S3 决定是否再试。

## 19 M11b 第 6 次尝试（run-09）部署

依据：
- 所有者决定 S1–S3（第 18 节，仍有约束力）。
- 所有者 2026-10-02 的同意 T1：协调者新建项目级设置文件 `X:\.claude\settings.local.json`，只写环境变量 `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS=5400000`，然后重启会话（记录 `output/lightweight-impl/M11b/attempt6/config-change.txt`）。
- 第 5 次尝试的总报告 `output/lightweight-impl/M11b/attempt5/attempt5-report.md` 第 3 节：第 4、5 次尝试的两次“中断”，都是 Claude Code 2.1.284 子 agent 停滞看门狗的自动中止。

装置、作答说明、审计规则与作者类型都不变，本节只改部署。第 2–12 节中指向“第 17 节第 N 步”的做法，对第 6 次尝试即本节的同一步。

**与第 18 节的不同。**
- 名字见下表；`--commit` 为第 6 次尝试准备的提交 `<C6>`。它与 `<C4>` 的装置、引擎、流程定义、自测生成器及其辅助都相同，只多了第 18、19 节、计划与测试。
- **第 0 步另核对子 agent 停滞时限。** 协调者会话的环境变量 `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS` 须为 5400000（90 分钟，与引擎调用时限相同），设置文件的 sha256 须为 `f82de3d4…`。时限比一条回答的写作时间短时，作者会被看门狗中止并记为中断（第 18 节末）；不符即停止。
- **第 1、14 步另列第 5 次尝试 run-08 的四棵树**（run-08、run-08-blind、`E:\qa\c22bc495`、`E:\qa\fff6d615`），以写本节时列出的 `05fddd63…` 作 `--expect`。
  - 那次列表存于 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run08-pin.json`：run-08 `24b5884f…` 22,485 项，run-08-blind `a658a4a8…` 127 项，`E:\qa\c22bc495` `67abae8b…` 145 项，`E:\qa\fff6d615` `4ce489ee…` 24 项。
  - 第 1 步第九条不符时，先以这份列表作 `--snapshot`、以同样的四个根做一次 `evidence-compare`（输出写在本节的证据目录），写明新增、删除与改动，再停止。
  - run-06（`b90b23eb…`）与第 4 次尝试 run-07（`0c29a1e6…`）照第 18 节钉住。
- **第 2a 步的比对对象改为第 5 次尝试 run-08 的 req-0001**（`E:\qa\c22bc495\req-0001`）：同一带入来源 run-06、同一阶段、同一第 0 步。钉值与第 18 节相同（masked `cd8828fe…`，第 4、5 次尝试的两次比对都是这个值），不符即停止。
- **第 12 步另记每个作者的最长静默**（相邻两条记录之间的最长间隔，报告内容）。看门狗的时限放到 90 分钟之后，一条回答若迟迟写不完，由引擎的调用时限（90 分钟）收尾：调用记为 `unknown`，闸门按 D8 停止。
- 永不向 run-02-blind 至 run-08-blind 写任何 audit-final；run-03、run-04、run-05、run-07、run-08 只作证据，永不作带入来源；run-06 只作带入来源，只读。

**名字与路径**（写本节时定下，下面的命令都用它们）：

| 项 | run-09 |
| --- | --- |
| 实例 | `E:\示例\autophysicistv4\output\lightweight-validation\run-09` |
| 盲测运行 | `E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind` |
| packets 根 | `E:\qa\0fb77f57` |
| 带入来源 | run-06 |
| 作答说明 | v4（`019f0eed…`） |
| 自测目录（其下 `run` 为自测运行） | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool` |
| 自测的 packets 根 | `E:\qa\caafb81c` |
| 第一个请求的阶段 | derivation_plan |
| 停止边界 | calculation_need_check |
| 证据列表 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\` |
| 输出副本 | `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\step0\`、`logs\` |

**packets 根。**
- 8 位十六进制是写本节时以 `crypto.randomBytes(4)` 生成的：当时 `E:\qa` 下没有这些名字，本规程与实施记录也没有写过它们。
- 第 18 节的备用自测 packets 根 `E:\qa\27692979` 从未建立，不再使用。
- 自测生成失败（`SELFTEST_GENERATION_FAILED`）时，改用 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool-2` 与 `E:\qa\4be01400`，其后各步中的自测路径随之换；再失败即停止。
- 任何名字在用到时已经存在，即停止，不临时另取。

**写法约定。** 同第 18 节，只是要替换的只有：`<C6>`，即第 0 步记下的第 6 次尝试准备提交的 40 位 sha（不写 HEAD）；运行中才知道的纪元号 `<K>`（`begin` 的返回）与请求名 `req-NNNN`；第 7 步准备记录 `staleReadings` 列出的阶段 `<id>`（预期没有）。

尖括号的占位都写在单引号中（`blindProcedureAttempt6.test.ts` 钉住）。每条命令的标准输出另存一份到 `step0\`（第 0–11 步）或 `logs\`（第 12–14 步），文件名取命令名。任一项不通过即停止；不改命令求通过，不临时换名字或路径。

### run-09

**第 0 步**（依次；第 0–2a 步在服务启动之前）：

0. 前提：
   - 第 6 次尝试准备的改动都已提交（部署导出的是提交，不是工作树）。新文件须逐个 `git add`：`server/tests/lightweight/blindProcedureAttempt6.test.ts`（`server/pnpm-lock.yaml`、`server/pnpm-workspace.yaml` 不属本批，不加）。记下 `<C6>`，再只读核对它：
     ```
     git -C 'E:\示例\autophysicistv4' rev-parse HEAD
     git -C 'E:\示例\autophysicistv4' ls-tree --name-only '<C6>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt
     git -C 'E:\示例\autophysicistv4' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     git -C 'E:\示例\autophysicistv4' --no-optional-locks diff --name-only 5c5245f91fd98876f9da0f46ffc44918aef0bbc0 '<C6>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers
     ```
     第一条的输出即 `<C6>`。第二条须恰好列出这两个文件；第三条须没有输出（判据同第 17 节 run-06 第 0 步）。第四条须没有输出：`<C6>` 的装置、引擎、流程定义、自测生成器及其辅助都与 `<C4>`（`5c5245f…`）相同，第 6 次尝试只改规程、计划与测试；第 2a 步预期与第 5 次尝试 run-08 的请求相同，靠的就是这一点。任一条不符即停止。
   - 端口 5177、8791、9806 上没有监听（run-06 至 run-08 的服务都停着；run-06 的带入核对另会以 `CARRY_EARLIER_RUNNING` 拒绝）。PowerShell 中下面一条须没有输出：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - run-06 的任务停在 data_intake_validation 之后的边界，run-06-blind 最新的 audit-final 通过（`E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind\audit-final-2026-10-01T16-44-35-997Z.json`），此后没有再向 run-06-blind 写 audit-final。
   - 所有者的决定 S1–S3 与同意 T1 由协调者把原话与时刻写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\step0\owner-go.txt`。
   - 所有者决定 Q4 的两件事照旧：运行期间本机不睡眠（第 0a 项）；没有人中断前台作者（S2 的提醒）。协调者在开跑之前另在对话中写一次：运行期间请开盖亮屏，作者运行时不在本会话中操作。这是简报，不是询问，不等回复（S3）。
   - 协调者会话运行在 Claude Code 2.1.284 上，不同即停下（第 17 节 run-06 第 0 步）。作者类型为 Plan。
   - 子 agent 停滞时限（所有者的同意 T1）。PowerShell 中下面两条依次须输出 `5400000` 与 `f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`：
     ```
     $env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\.claude\settings.local.json').Hash.ToLower()
     ```
     第一条读的是本会话进程传给子进程的环境：Claude Code 把设置文件中的 `env` 加进会话进程的环境，PowerShell 与 Git Bash 子进程都继承它。协调者会话须在该文件写入（2026-10-02T04:33Z）之后启动。任一条不符即停止。
0a. 电源设置的只读记录（判据同第 17 节 run-06 第 0a 步，只认 (A)）。PowerShell：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
   (A) 不成立即停止并报告所有者（电源设置只由所有者改）。这份记录的 `recordedAt` 是第 14 步列出 Kernel-Power 事件的窗口起点。
1. 冻结证据的“之前”（第 18 节第 1 步的九条写在本节的目录，另加第 5 次尝试 run-08 的四棵树；run-06 是带入来源，只读）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt3-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1' --expect fbb77e97
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run06-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512' --expect b90b23eb
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run07-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da' --expect 0c29a1e6
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run08-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --root 'E:\qa\c22bc495' --root 'E:\qa\fff6d615' --expect 05fddd63
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   ```
   第二条之外都须通过：第七条为 run-06 的四棵树，须仍是 `b90b23eb…`（带入来源未被改动）；第八条为第 4 次尝试 run-07 的四棵树，须仍是 `0c29a1e6…`（它只作证据）；第九条为第 5 次尝试 run-08 的四棵树，须仍是 `05fddd63…`（它只作证据）；第十条为 `E:\qa\879cb561`，仍须是 `a9d8e235…`。第二条是仓库 `.venv` 在本节的新基准。
2. 准备并链式带入（第三级；不带 `--accept-closed-unaudited`，同第 17 节 run-07 第 2 步）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --commit '<C6>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --packets-root 'E:\qa\0fb77f57' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-09\.lightweight-instance\blind-prepare-record.json` 与清单 `E:\示例\autophysicistv4\output\lightweight-validation\run-09\.lightweight-instance\carry-manifest.json`（判据同第 17 节 run-07 第 2 步，数目已知）：
   - `commit` 为 `<C6>`；
   - `carry.calls` 为 36（第 4 次尝试 run-07 的同一项）；`origins` 为 bound 13、carried 23、closed 0，`levels` [1, 2, 3]；
   - `auditFinal.acceptedBy` 为 `passed`，`auditFinal.closedUnauditedAccepted` 为空；
   - 清单的 `previousManifest` 为 run-06 的清单（sha256 相符）；
   - `run.config.instruction.version` 为 v4（`019f0eed…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 两者都为真；`deployedInstruction` 相符；
   - `staleReadings` 与 `lackingBaselines` 预期为空；`beforeStart` 的生成命令 `--carry-from` 为 run-06。
   准备在导出之后失败时，先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'` 收拾，再以同一命令重新准备；`INSTRUCTION_NOT_DEPLOYED` 收拾之后停止。
2a. v4 工具提供型自测的生成（在第 3 步启动服务之前）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\caafb81c' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --expect-stage derivation_plan --input-tokens 800000 --boundary calculation_need_check
   ```
   核对输出：`stage` 为 derivation_plan；`carriedCalls` 为 36；`offeredTools` 含 python、read_file、write_file；记下 `request` 的字节数与 `parts`（第 4 次尝试为 267,085 字节、17 个 parts）；自测运行的 `run.json` 记作答说明 v4。然后与第 5 次尝试 run-08 的 req-0001 逐行比对（Git Bash，仓库根目录）：
   ```
   node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\caafb81c\req-0001' 'E:\qa\c22bc495\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\selftest-vs-run08-req0001.json'
   ```
   须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `cd8828fe…`（与第 4 次尝试 run-07 的比对相同）、`bytes` 都为 267,085、`lines` 都为 2,424、`parts` 都为 17，`instructionSha256` 两者都是 v4（`019f0eed…`）。不符即停止并报告：不能确认自测就是 run-09 将要回答的那个请求（第 4 次尝试的自测与 run-07 的 req-0001 屏蔽后逐字相同，带入来源 run-06 未变，`<C6>` 与 `<C4>` 的装置与生成器相同，差异只能来自生成本身）。这时服务还没有启动，run-09-blind 没有请求，所以不做“停止时”的 close、stop 与 audit-final：协调者只写报告，做第 14 步中已有快照的各条（第四条的实例环境快照此时还没有），按 S3 决定是否另起一节再试（备用的自测目录与 packets 根只用于生成失败）。生成与比对只读 run-06、run-06-blind 与 `E:\qa\c22bc495`（第 14 步照样核对）。
3. 启动：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.lightweight-instance\blind-services.json'
   ```
4. 实例核验，须通过，其中 `runCarriedCalls`（等于 36）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'
   ```
5. 声明输入上限：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'
   ```
7. 阅读版：准备记录的 `staleReadings` 列出的每一个阶段 `<id>`（预期没有）各做一次；没有列出时这一步没有命令：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage '<id>' --note 'M11b attempt 6 run-09, F8: listed as stale by the prepare record; regenerated by the deployed renderer'
   ```
8. 实例自己的 Python 环境与执行配置（**不能省**，理由同第 17 节 run-07 第 8 步：带入的执行配置写着 run-06 的解释器）。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\tools\bootstrap_python_environment.py' --json
   ```
   离线做法：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\tools\bootstrap_python_environment.py' --json
   ```
   然后（仓库根目录）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv\Scripts\python.exe' --note 'M11b attempt 6 run-09: the application runs python programs with the environment inside this instance (run-09\.venv); the carried configuration named the run-06 environment'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv'
   ```
   `curl.exe` 的回答须写着 run-09 的解释器，不再是 run-06 的。
9. 作者核验（探针与自测都须晚于 run-09-blind 的 `createdAt`）：
   - 3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先写 S2 的一行提醒：探针 ×3，约 2–5 分钟，作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问），然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
   - 工具提供型自测（`begin` 返回的纪元预期为 2）：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run' --label 'M11b attempt 6 run-09 tool-offering self-test'
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值；派发之前先写 S2 的一行提醒）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run'
     ```
     判据、R2 的停止规则与其余不通过时的处置同第 17 节 run-06 第 9 步（`selftestReadOnly` 须为真；`offlineSelftest` 的 `engineCalls.carried` 为 36）。自测作者的交回若被安全分类器截断（`handback_unclear`，第 4 次尝试的 req-0001 那样），自测不能通过，属“交回读不清而只能关闭”，同样停止，不换作者重做。`transcript.toolCalls` 从 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\selftest-tool\run\state\req-0001\audit.json` 只读记下。
10. 纪元、停止边界与 Auto：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --label 'M11b attempt 6 run-09 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage calculation_need_check --note 'M11b attempt 6 run-09 (owner decisions S1-S3): stages 13-16, stop after calculation_need_check'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 6 run-09: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真，不通过即停止）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-09 的 req-0001 收下之后（Git Bash）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\caafb81c\req-0001' 'E:\qa\0fb77f57\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\selftest-vs-run09-req0001.json'
    ```
    预期只有调用 id 那一行不同（`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `cd8828fe…`），`instructionSha256` 两者都是 v4；不同的更多时照记并报告，不是停止条件（派发之前的比对在第 2a 步）。

**第 12 步：运行**（同第 17 节 run-06 第 12 步，名字换成 run-09；另加）：
- **派发之前的提醒（S2）。** 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者先在对话中写一行：请求名、阶段、预计耗时，以及“作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问”。预计耗时按已有的实测给：derivation_plan 约 15–30 分钟；derivation_execution 每轮约 15–50 分钟（第 5 次尝试的实测），写“可能到 90 分钟（调用时限）”；derivation_review 没有盲测实测，同样写“可能到 90 分钟”；calculation_need_check 写“约 10–30 分钟”。这一行写在协调者的对话里，不到达应用或作者，不是操作者输入。
- 每个作者结束之后（发布、关闭或放弃时），从它的记录只读算出相邻两条记录之间的最长间隔，写进 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\logs\silences.txt`（请求、最长间隔与所在时刻）；它是报告内容，不是停止条件。
- 非 Read 的作者调用照样写 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\logs\non-read-calls.txt` 并即刻简报所有者；它是报告内容，不是停止条件（认可形式之外的由闸门按 D7 停止）。
- 闸门不停的发现写 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\run-09\logs\findings-not-stopping.txt`，处置同第 17 节 run-06 第 12 步。
- 交回读不清、`next` 给出 `close` 时，按第 4 节的标准次序关闭并重做（第 4 次尝试 run-07 的 req-0001 即如此，那次关闭满足五条）；`close` 返回的 `acceptanceLost.lost` 为真时按下文“停止时”。
- 轮换照第 4 节，新会话以 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --label 'M11b attempt 6 run-09 coordinator, epoch <K>'` 开始。
- **停滞时限的再核对（T1）。** 第 0 步核对过的协调者会话之外的任何会话（会话重启、接管，或轮换时另开的会话），在它对 run-09-blind 做 `begin` 之前，先在本会话中重跑第 0 步停滞时限的两条 PowerShell（须依次输出 `5400000` 与 `f82de3d4…`），并核对 Claude Code 为 2.1.284；输出存为 `logs\stall-check-epoch-<K>.txt`（`<K>` 为将要开始的纪元号）。任一条不符就不做 `begin`，结束这个会话，由以 `F:\` 为工作目录、在设置文件写入之后启动的会话接手。在同一个已核对的会话里轮换不必重跑，但记下会话没有换。
- 不向 run-02-blind 至 run-08-blind 写任何 audit-final。

**停止时**（规则 D7 或 D8 的预写步骤，第 4 节）：
```
node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --epoch '<K>' --req req-NNNN --reason 'M11b attempt 6 run-09 stopped by rule D7 or D8 (see next): pre-written step 1'
node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M11b attempt 6 run-09: stopped by rule D7 or D8, pre-written step 2'
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind'
```
第一条按 `next` 对每个要关闭的请求各一次（已作答的作者照常发布并审计），第三条在服务仍在运行、中继 idle 时；然后停服务（第 13 步末的两条）、第 14 步全部各条、写报告（第 15 步，另写明停止的规则、请求、原因、`next` 当时的输出与误判、真违规或操作者输入的归类）。是否再试、从什么起点再试由协调者按 S3 决定并写进实施记录；run-06 仍可作带入来源。

**第 13 步**（到达 calculation_need_check 之后的停止边界：任务为 `waiting_user(stop_boundary)`、没有在途调用，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind'
```
判据同第 17 节 run-06 第 13 步，只是 `engineCalls.carried` 的 count 与 unchanged 都为 36。然后停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-09'
```

**第 14 步**（服务停止、端口空闲之后，写报告之前）：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt3-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\attempt3-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run06-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run06-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run07-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run07-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run08-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\run08-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --root 'E:\qa\c22bc495' --root 'E:\qa\fff6d615'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\bp879-after.json' --root 'E:\qa\879cb561'
node output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\author-tools.json'
```
除第四条（run-09 自己的环境，报告内容）与第十二条（作者的工具，报告内容）之外都须通过，处置同第 17 节 run-06 第 14 步。再只读列出运行窗口内的 Kernel-Power 事件（PowerShell）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\evidence\run-09\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```

### 第 15 步：报告

总报告 `E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt6\attempt6-report.md`，用中文，并在实施记录中记一节。内容同第 17 节第 15 步中适用于单段的各项（分段、跨版本的交付表：第 9–12 段由第 4 次尝试的 run-06 交付，第 13–16 段由 run-09 交付；各段的 audit-final；未通过的尝试 run-03、run-04、run-05、run-07、run-08；电源记录、第 14 步各条与 Kernel-Power 事件；第 2a 步与第 11 步的比对；只读自测；作者的工具；停止闸门与闸门不停的发现；逐请求的耗时三列、工具、阅读覆盖、截断与通道差异；操作者输入与引擎对账；程序执行与人工抽查；工程结论与盲评分开写），另写明 S2 的提醒每次是否写了（派发的次数与提醒的次数）与每个作者的最长静默。写成之后以只读的核对工作流对照证据逐条核对，再提交。M11b 完成的条件：run-09 到达第 13 步（任务为 calculation_need_check 之后的 `waiting_user(stop_boundary)`，第 13–16 段都由 run-09 交付）；第 13 步的 audit-final 满足第 17 节 run-06 第 13 步的判据（`passed` 为真，或有被接受的关闭时 `passedExceptClosed` 为真；`engineCalls.carried` 36/36 未变）；第 14 步须通过的各条（除第四、第十二条之外）都通过；实施计划 M11b 的其余验收成立（8/8 阶段交付：第 9–12 段由 run-06、第 13–16 段由 run-09；完成盲评）。之后按实施计划进入 M12a（S3）。按“停止时”结束的 run-09（D7、D8 或所有者叫停），无论其 audit-final 如何，都不算 M11b 完成，按 S3 决定是否再试。

## 20 M12b run-10 部署

依据：
- 实施计划 M12b（`docs/v4-lightweight-implementation-plan.md` 的 M12b 节与 §5.1 的 M12b 行）：Program & Evidence 段盲跑第 17–21 段，停止边界在 evidence_synthesis 之后。
- M12a 协调者定案（实施记录“M12a 协调者定案”的“交给 M12b 准备”与“停点与授权”）：依所有者委托 S3，M12b 按计划进行，实例为 run-10，由 run-09 链式带入。M12a 设计的决定 D27：盲测装置的改动放在 M12b 准备。
- M12b 准备的设计与协调者裁定 E1–E18（`output/lightweight-impl/M12b/design.md`；依所有者委托 S3，所有者可推翻）；实施记录“M12b 准备 part A”及其“协调者定案”，与“M12b 准备 part B”（本节）。
- 所有者决定 S1–S3（第 18 节，仍有约束力）：作答说明 v4、作者类型 Plan 与停止闸门 D7、D8 照旧（审计规则由 E18 升为 v14，见下）；派发作者之前的提醒（S2）；委托（S3）。所有者同意 T1（第 19 节：子 agent 停滞时限 5400000）。所有者决定 Q4（第 4 节：中断与待机不放宽，只预防）。所有者决定 R1–R4（第 17 节）：R1 的作答说明 v4 与 Plan、R2 的只读自测 `selftestReadOnly` 照旧；本节只有一段，R3 的段间停点不适用；R4 的后备仍只是预登记。

装置为 part A 的版本：审计规则 v14（E18：认 Claude Code 2.1.286 的交回提示与催促提示全文，2.1.286 加入截断处理已核对的版本，`account_memory_recall` 计入记忆附件；其余判定与 v13 相同；见第 6 节“审计规则 v14”），control 的出口可带预算参数（本节不用）。作答说明与作者类型同第 19 节。第 2–12 节中指向“第 17 节第 N 步”的做法，对 M12b 即本节的同一步。

**与第 19 节的不同。**
- 名字见下表；`--commit` 为 M12b 的部署提交 `<C7>`。它在 part A 的提交 P（`9abe1a3fb21e70e53371bf65b2bb7798280e8510`：装置适配 Claude Code 2.1.286、审计规则 v14、预算出口与测试；提交之前运行了 `release:prepare`）之上只多了本节、第 4 与 14 节的注记、第 6 节对审计规则 v14 的说明（“审计规则版本”一行与“审计规则 v14”一段）、计划、实施记录与规程测试（新文件 `blindProcedureM12b.test.ts`，`blindProcedureAttempt4.test.ts` 的两条正则）。第 0 步的 git 核对机械地证明装置、引擎、流程定义、自测生成器及其辅助与 P 相同；第 2a 步的钉值由 P 生成，靠的就是它（E5）。
- 一段：第 17–21 段（programming_plan、program_data_preparation、program_execution、computation_review、evidence_synthesis），第一个请求的阶段为 programming_plan，停止边界在 evidence_synthesis 之后（E7）。流程定义 0.7.0（内容 `989173c6ff0c…`），第 4 步以只读的 `GET /status` 核对它已在实例中生效。
- 第四级链式带入，链为 run-01 → run-02 → run-06 → run-09 → run-10（`blindChainCarryLevel4.test.ts` 离线走通）。带入来源 run-09 只读。run-09-blind 只有一份 audit-final（`audit-final-2026-10-02T10-10-46-064Z.json`，sha256 `9d82d3ea…`，审计规则 v13，通过），照旧可带入：清单记下它的规则版本，不要求与当前相同。更早各级的五份记录不另钉，由带入按清单所记的 sha256 逐个与盘上的文件比对（E13）：run-06-blind 的 audit-final `1ac4dff3…`、run-06 的清单 `d48d6243…`、run-02-blind 的 audit-final `d835f3de…`、run-02 的清单 `1737c3aa…`、run-01-blind 的 audit-final `15f0d43b…`。
- Claude Code 2.1.286 与审计规则 v14（E1、E18）：协调者会话须运行在 2.1.286 上（第 0 步与每次轮换的 `begin` 之前，按会话 id 读本会话 jsonl 最后一条带 version 的记录）。2.1.286 中成功的交回即结束作者的运行，答案只在父会话记下 Agent 调用 completed 之后发布：在那之前 `next` 说 wait，`publish` 以 `AUTHOR_NOT_FINISHED` 拒绝，Agent 工具返回之后重跑即可；发布记录的 `finishedBy` 为 `parent_tool_result`。第 9 步的探针与自测是 2.1.286 的第一次实测，另以只读脚本核对六项，不符即停止。
- 第 2a 步的约束比对改与 M12b 准备时在 P 上两次生成的钉值比（E4；`output/lightweight-impl/M12b/prep/selftest-pin.json`），不再与先前实例的请求比；第 11 步的比对在 claim 之前，同样约束（E4）。
- 第 1、14 步另列 run-09 的四棵树（带入来源；第 1 步第十一条、第 14 步第十二条）与准备时的钉值目录（第 1 步第十二条、第 14 步第十三条；第 14 步多出的第四条是 run-10 自己的 `.venv`，其后各条的序号都比第 1 步大一），第 1 步以写本节时列出的值作 `--expect`，第 14 步与第 1 步的列表比对。两次列表存于 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run09-pin.json`（`4552ff86…`，23,258 项：run-09 `7c60e094…` 22,659 项，run-09-blind `bd505155…` 233 项，`E:\qa\0fb77f57` `dc6eb336…` 342 项，`E:\qa\caafb81c` `2e9d36e5…` 24 项）与 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\prep-pin.json`（`0af3a3f2…`，4,996 项：两个钉值目录 `81d64fd2…`、`1c694c2a…` 各 2,467 项，`E:\qa\266d84ec` `32a464b7…` 31 项，`E:\qa\e818ffc2` `fa63bde5…` 31 项）。第 1 步第十一或第十二条不符时，先以对应的列表作 `--snapshot`、以同样的四个根做一次 `evidence-compare`（输出写在本节的证据目录），写明新增、删除与改动，再停止；第 14 步第十二或第十三条不符，按第 14 步的处置。run-06（`b90b23eb…`）、第 4 次尝试 run-07（`0c29a1e6…`）与第 5 次尝试 run-08（`05fddd63…`）照第 19 节钉住。
- 预算不设（E8）：装置虽已有预算参数（part A），本节不用；程序接近时限不延长（E9）。决定 D17 的替换（`control.json` 读不出而被替换）一经出现，运行就在下一个停点按“停止时”结束，不论那个停点是 stop_boundary 还是 hard_budget；带已准备调用的 hard_budget 同样预写为停止（part A 协调者定案、E3；下文“预写的停止”）。
- 第 12 步：S2 的提醒既落盘（`logs\s2-reminders.txt`，带 UTC 时刻）又作为对话中的 text 消息写出，耗时逐字取本节的表；每次 claim 之前只读记下程序进程与电源；每轮程序之后人工抽查；作者运行期间协调者会话不留后台命令或 Monitor；运行期间不移动、不重启协调者会话；每次轮换的 `begin` 之前重核 T1 与会话版本，同一个会话里的轮换也做（设计第 4 节）。
- 第 13 步先只读存档任务视图与执行记录，停服务之后做孤儿进程检查；第 14 步的 Kernel-Power 事件另列 Id 105；第 15 步另有独立盲评（E6）。
- 永不向 run-02-blind 至 run-09-blind 写任何 audit-final；run-03、run-04、run-05、run-07、run-08 只作证据，永不作带入来源；run-06 降为只作证据（它的两份记录由第 2 步的带入按 sha256 核对）；run-09 只作带入来源，只读，准备与运行期间不启动它的服务。

**名字与路径**（M12b 准备 part B0 定下，`output/lightweight-impl/M12b/prep/names.json`；下面的命令都用它们）：

| 项 | run-10 |
| --- | --- |
| 实例 | `E:\示例\autophysicistv4\output\lightweight-validation\run-10` |
| 盲测运行 | `E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind` |
| packets 根 | `E:\qa\a5bd5b7e` |
| 带入来源 | run-09 |
| 作答说明 | v4（`019f0eed…`） |
| 自测目录（其下 `run` 为自测运行） | `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool` |
| 自测的 packets 根 | `E:\qa\f017baf6` |
| 第一个请求的阶段 | programming_plan |
| 停止边界 | evidence_synthesis |
| 证据列表 | `E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\` |
| 输出副本 | `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\step0\`、`logs\` |

**packets 根。**
- 8 位十六进制是 M12b 准备 part B0 以 `crypto.randomBytes(4)` 生成的：当时 `E:\qa` 下没有这些名字，本规程与实施记录也没有写过它们。
- 第 19 节的备用自测 packets 根 `E:\qa\4be01400` 从未建立，不再使用。
- 准备时生成钉值的两个 packets 根 `E:\qa\266d84ec`、`E:\qa\e818ffc2` 已由生成器建立，只由第 1 步第十二条与第 14 步第十三条只读列出、第 2a 步只读比对，不作他用。
- 自测生成失败（`SELFTEST_GENERATION_FAILED`）时，改用 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool-2` 与 `E:\qa\85ac5391`，其后各步中的自测路径随之换；再失败即停止。
- 任何名字在用到时已经存在，即停止，不临时另取。

**写法约定。** 同第 18 节，只是要替换的只有：`<C7>`，即第 0 步记下的 M12b 部署提交的 40 位 sha（不写 HEAD）；运行中才知道的纪元号 `<K>`（`begin` 的返回）与请求名 `req-NNNN`；第 7 步准备记录 `staleReadings` 列出的阶段 `<id>`（预期没有）。part A 的提交 P 一律写作 40 位的字面 sha，不是占位。

尖括号的占位都写在单引号中（`blindProcedureM12b.test.ts` 钉住）。每条命令的标准输出另存一份到 `step0\`（第 0–11 步）或 `logs\`（第 12–15 步），文件名取命令名。任一项不通过即停止；不改命令求通过，不临时换名字或路径。

### run-10

**第 0 步**（依次；第 0–2a 步在服务启动之前）：

0. 前提：
   - M12b 准备的改动都已提交（部署导出的是提交，不是工作树）：part A 为 P，part B 为 `<C7>`。新文件须逐个 `git add`：`server/tests/lightweight/blindProcedureM12b.test.ts`（`server/pnpm-lock.yaml`、`server/pnpm-workspace.yaml` 不属本批，不加）。记下 `<C7>`，再只读核对它：
     ```
     git -C 'E:\示例\autophysicistv4' rev-parse HEAD
     git -C 'E:\示例\autophysicistv4' ls-tree --name-only '<C7>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt
     git -C 'E:\示例\autophysicistv4' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md
     git -C 'E:\示例\autophysicistv4' --no-optional-locks diff --name-only 9abe1a3fb21e70e53371bf65b2bb7798280e8510 '<C7>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers
     git -C 'E:\示例\autophysicistv4' --no-optional-locks diff --name-only ffa2acdbb749a3059a4209b4cb85881ad4fc7657 9abe1a3fb21e70e53371bf65b2bb7798280e8510 -- tools/lightweight server/src shared server/tests/lightweight/scripts server/tests/lightweight/helpers
     ```
     第一条的输出即 `<C7>`。第二条须恰好列出这两个文件；第三条须没有输出（判据同第 17 节 run-06 第 0 步）。第四条须没有输出：`<C7>` 的装置、引擎、流程定义、自测生成器及其辅助都与 P 相同，part B 只改规程、计划、实施记录与测试；第 2a 步预期与准备时在 P 上生成的钉值相同，靠的就是这一点。第五条须恰好输出 9 行，依次为 `server/src/generated/releaseContract.generated.ts`、`shared/release-contract.generated.mjs`、`tools/lightweight/blind/audit.mjs`、`tools/lightweight/blind/blind.mjs`、`tools/lightweight/blind/control.mjs`、`tools/lightweight/blind/operatorEvents.mjs`、`tools/lightweight/blind/run.mjs`、`tools/lightweight/blind/transcripts.mjs`、`tools/lightweight/run-quick-layer.mjs`：P 相对 M12a 的提交（`ffa2acd…`，流程定义 0.7.0）只改了装置的 7 个文件与两份发布生成文件（part A 协调者定案 (i)：提交 P 之前运行 `release:prepare`，发布指纹 `d8d92eb1f6be…`），引擎、流程定义（`shared/lightweight-flow`）、自测生成器及其辅助一个字节都没有变。任一条不符即停止。
   - 端口 5177、8791、9806 上没有监听（run-06 至 run-09 的服务都停着；run-09 的带入核对另会以 `CARRY_EARLIER_RUNNING` 拒绝）。PowerShell 中下面一条须没有输出：
     ```
     Get-NetTCPConnection -State Listen -LocalPort 5177, 8791, 9806 -ErrorAction SilentlyContinue
     ```
   - run-09 的任务停在 calculation_need_check 之后的边界（`waiting_user(stop_boundary)`，位置在 programming_plan，没有在途调用）。run-09-blind 只有一份 audit-final：`E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind\audit-final-2026-10-02T10-10-46-064Z.json`（sha256 `9d82d3ea…`，审计规则 v13，`passed` 为真，carried 36/36 未变），没有 `.audit-final-*.partial`，此后没有再向 run-09-blind 写任何东西。第 1 步第十一条核对这一点：run-09 的四棵树（其中 run-09-blind 233 项）须仍是准备时列出的 `4552ff86…`，此后对它们的任何写入都使它不通过。
   - 所有者的决定 S1–S3、同意 T1，以及 M12a 协调者定案中的授权（实施记录“M12a 协调者定案”的“停点与授权”：依所有者委托 S3，M12b 按计划进行，实例为 run-10，由 run-09 链式带入）由协调者把原话与时刻写进 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\step0\owner-go.txt`。
   - 所有者决定 Q4 的两件事照旧：运行期间本机不睡眠（第 0a 项）；没有人中断前台作者（S2 的提醒）。协调者在开跑之前另在对话中写一次简报：运行期间请接交流电、开盖、亮屏；拔电后程序计时照走（程序的时限按墙钟计，待机的时间也计入，E12）；作者运行时不在本会话中操作，有事请在另一个会话中询问。这是简报，不是询问，不等回复（S3）。
   - 协调者会话运行在 Claude Code 2.1.286 上（`CUT_HANDLING_CHECKED_VERSIONS` 之中；P0 对照与 E18），作者类型为 Plan。会话重启会再次自动升级，所以开跑当天在本步读本会话 jsonl 最后一条带 `version` 的记录。PowerShell：
     ```
     $projects = Join-Path $env:USERPROFILE '.claude\projects\F--'
     $id = $env:CLAUDE_CODE_SESSION_ID
     if (-not $id) { throw 'CLAUDE_CODE_SESSION_ID is not set' }
     $jsonl = Join-Path $projects ($id + '.jsonl')
     if (-not (Test-Path -LiteralPath $jsonl)) { throw "$jsonl does not exist" }
     $last = @(Get-Content -Encoding UTF8 -Tail 400 -LiteralPath $jsonl | ForEach-Object { try { ConvertFrom-Json -InputObject $_ } catch { $null } } | Where-Object { $_ -and $_.version })[-1]
     $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\step0\cc-version.txt'
     if (Test-Path -LiteralPath $out) { throw "$out already exists" }
     New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
     [System.IO.File]::WriteAllText($out, "$(Split-Path -Leaf $jsonl) $($last.version) $($last.timestamp) $($last.sessionId)`n", (New-Object System.Text.UTF8Encoding $false))
     Get-Content -LiteralPath $out
     ```
     输出的四项依次为 jsonl 的文件名、`version`、该记录的时刻与它的 `sessionId`。jsonl 按本会话的 id 取，不取最近写入的那个（另一个 `F:\` 会话在写时，最近写入的就不是本会话；简报正请所有者有事到另一个会话中询问）：`CLAUDE_CODE_SESSION_ID` 是 Claude Code 交给会话中命令的环境，装置的 Claude Code 版本闸门也以它找会话的 transcript（第 12 节的版本闸门一条，`run.mjs`）；本机 2.1.286 上它即本会话 jsonl 的文件名，记录的 `sessionId` 与之相同（M12b 准备 part B 在本机核对过）。`sessionId` 须与文件名中的 id 相同，`version` 须为 `2.1.286`；变量没有设或文件不在时命令即抛出，停下查明，不另取。版本不同即停下：新版本须先按第 5 节只读对照程序文本、再在新版本上重做作者自测，不在本节之内。运行期间不重启、不移动本会话（第 12 步）；每次轮换的 `begin` 之前另按第 12 步的再核对写一份，不重跑本条（本条的输出文件已存在，重跑即抛出）。
   - 子 agent 停滞时限（所有者的同意 T1）。PowerShell 中下面两条依次须输出 `5400000` 与 `f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`：
     ```
     $env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\.claude\settings.local.json').Hash.ToLower()
     ```
     第一条读的是本会话进程传给子进程的环境：Claude Code 把设置文件中的 `env` 加进会话进程的环境，PowerShell 与 Git Bash 子进程都继承它。协调者会话须在该文件写入（2026-10-02T04:33Z）之后启动。P0 核对过 2.1.286 照旧先读这个变量（单位为毫秒），T1 照旧适用。任一条不符即停止。
   - 辅助脚本（E11；都在 `output/` 下，不入库，以 sha256 钉住）。PowerShell 中下面前四条依次须输出 `95e795294d80808efb8bf61ebd8840a9caccd66a149228e0d5abb09f7bd77161`、`d5e5fae3a9f93da9ac4c33895882355929679ea16457b1f688c1d3ae6d63bca5`、`975f357676e4793714da671c2ea1db350e1726f03f861283b801c296c5ef54de`、`f9aa0967e5415da2d111158d8bd245afd5e03e0ae392e13718c37af8241c506e`，第五条把步进脚本复制进 `step0\`：
     ```
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\coordinator\m12b-step.mjs').Hash.ToLower()
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\fix-selftest-comparable\evidence\compare-requests.mjs').Hash.ToLower()
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'E:\示例\autophysicistv4\output\lightweight-impl\M11b\attempt4-prep\author-tools.mjs').Hash.ToLower()
     (Get-FileHash -Algorithm SHA256 -LiteralPath 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\coordinator\m12b-cc2286-check.mjs').Hash.ToLower()
     Copy-Item -LiteralPath 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\coordinator\m12b-step.mjs' -Destination 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\step0\m12b-step.mjs'
     ```
     步进脚本 `m12b-step.mjs`（M12b 准备 part B0）按第 4 节的次序替协调者运行装置自己的命令，照出口码分流，不作任何判定，写死的只有 run-10 的名字；本节的命令仍是权威（第 12 步）。`compare-requests.mjs` 用于第 2a、11 步，`author-tools.mjs` 用于第 14 步，`m12b-cc2286-check.mjs`（M12b 准备 part B）用于第 9 步。任一条不符即停止。
   - 剩余空间（只读，报告内容，不是停止条件）：
     ```
     Get-PSDrive -PSProvider FileSystem -Name C, E | Select-Object Name, Used, Free | Format-Table -AutoSize
     ```
     记下 E: 与 C: 的剩余空间（带入约 286 MB；Computation Review 与 Evidence Synthesis 的请求各约 0.8–1.5 MB；程序的输出另计）。
0a. 电源设置的只读记录（判据同第 17 节 run-06 第 0a 步，只认 (A)；E12）。先只读读一次电池状态，须输出 `2`（接交流电源）；不是 2 就先简报所有者接上交流电，等接上之后再读，然后才做下面的记录（PowerShell）：
   ```
   @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }) -join ','
   ```
   记录（PowerShell）：
   ```
   $out = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\power.json'
   if (Test-Path -LiteralPath $out) { throw "$out already exists" }
   $read = { param($sub, $name) $text = (powercfg /qh SCHEME_CURRENT $sub $name | Out-String); $hex = @([regex]::Matches($text, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value }); [pscustomobject]@{ setting = $name; ac = [Convert]::ToInt64($hex[-2], 16); dc = [Convert]::ToInt64($hex[-1], 16) } }
   $record = [pscustomobject]@{ recordedAt = (Get-Date).ToUniversalTime().ToString('o'); scheme = (powercfg /getactivescheme | Out-String).Trim(); settings = @((& $read SUB_SLEEP STANDBYIDLE), (& $read SUB_VIDEO VIDEOIDLE), (& $read SUB_BUTTONS LIDACTION), (& $read SUB_BUTTONS PBUTTONACTION)); batteryStatus = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }); sleepStates = (powercfg /a | Out-String).Trim() }
   New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
   [System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
   $record.settings | Format-Table -AutoSize; "batteryStatus: $($record.batteryStatus -join ',')"
   ```
   (A) 不成立即停止并报告所有者（电源设置只由所有者改）；记录的 `batteryStatus` 须为 2（判据 (A) 的一项）。这份记录的 `recordedAt` 是第 14 步列出 Kernel-Power 事件的窗口起点。
1. 冻结证据的“之前”（第 19 节第 1 步的十条写在本节的目录，另加第十一条 run-09 的四棵树与第十二条准备时的钉值目录；run-09 是带入来源，只读）：
   ```
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\frozen-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind' --expect b9cbe2b5
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\env-before.json' --root 'E:\示例\autophysicistv4\.venv'
   node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt1-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346' --expect f33776ca
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt2-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8' --expect cab41ce8
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt3-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1' --expect fbb77e97
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run06-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512' --expect b90b23eb
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run07-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da' --expect 0c29a1e6
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run08-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --root 'E:\qa\c22bc495' --root 'E:\qa\fff6d615' --expect 05fddd63
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\bp879-before.json' --root 'E:\qa\879cb561' --expect a9d8e235
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run09-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --root 'E:\qa\0fb77f57' --root 'E:\qa\caafb81c' --expect 4552ff86
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\prep-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\prep\selftest-pin-1' --root 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\prep\selftest-pin-2' --root 'E:\qa\266d84ec' --root 'E:\qa\e818ffc2' --expect 0af3a3f2
   ```
   第二条之外都须通过：第七条为 run-06 的四棵树，须仍是 `b90b23eb…`（它只作证据；它的两份记录另由第 2 步的带入按 sha256 核对）；第八条为第 4 次尝试 run-07 的四棵树，须仍是 `0c29a1e6…`（它只作证据）；第九条为第 5 次尝试 run-08 的四棵树，须仍是 `05fddd63…`（它只作证据）；第十条为 `E:\qa\879cb561`，仍须是 `a9d8e235…`；第十一条为 run-09 的四棵树，须仍是 `4552ff86…`（带入来源未被改动）；第十二条为准备时的两个钉值目录与两个钉值 packets 根，须仍是 `0af3a3f2…`（第 2a 步与其中的请求比对）。第二条是仓库 `.venv` 在本节的新基准。
2. 准备并链式带入（第四级；不带 `--accept-closed-unaudited`，同第 17 节 run-07 第 2 步）：
   ```
   node tools/lightweight/blind/prepare-run.mjs prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' --commit '<C7>' --blind-run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --packets-root 'E:\qa\a5bd5b7e' --canary-record 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   核对准备记录 `E:\示例\autophysicistv4\output\lightweight-validation\run-10\.lightweight-instance\blind-prepare-record.json` 与清单 `E:\示例\autophysicistv4\output\lightweight-validation\run-10\.lightweight-instance\carry-manifest.json`（判据同第 17 节 run-07 第 2 步，数目已知）：
   - `commit` 为 `<C7>`；
   - `carry.calls` 为 46（准备时的自测生成为同一项）；`origins` 为 bound 10、carried 36、closed 0，`levels` [1, 2, 3, 4]；
   - `carry.auditFinal` 为 run-09-blind 的 `audit-final-2026-10-02T10-10-46-064Z.json`（sha256 `9d82d3ea…`，`auditRulesVersion` 为 v13），`acceptedBy` 为 `passed`，`closedUnauditedAccepted` 为空；
   - 清单的 `previousManifest` 为 run-09 的清单（`E:\示例\autophysicistv4\output\lightweight-validation\run-09\.lightweight-instance\carry-manifest.json`，sha256 `0deb21f9…`），它的 `earlierLevelsCompared` 恰为 E13 的五份记录（上文“与第 19 节的不同”），sha256 都相符；
   - `run.config.instruction.version` 为 v4（`019f0eed…`），`run.config.programToolSelftest` 为真，`run.config.stopGates` 两者都为真；`deployedInstruction` 相符；
   - `staleReadings` 与 `lackingBaselines` 预期为空；`beforeStart` 的生成命令 `--carry-from` 为 run-09。
   带入的文件数与字节数（准备时的自测生成为 1,895 个、286,100,782 B）只作报告内容。
   准备在导出之后失败时，先 `node tools/lightweight/blind/prepare-run.mjs abandon-prepare --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'` 收拾，再以同一命令重新准备；`INSTRUCTION_NOT_DEPLOYED` 收拾之后停止。
2a. v4 工具提供型自测的生成（在第 3 步启动服务之前）。在 `E:\示例\autophysicistv4\server` 下：
   ```
   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool' 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\canary-record.json' 'E:\qa\f017baf6' --carry-from 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --carry-task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --expect-stage programming_plan --input-tokens 800000 --boundary evidence_synthesis
   ```
   核对输出：`stage` 为 programming_plan；`carriedCalls` 为 46；`offeredTools` 恰为 search、acquire、extract_source、list_files、read_file、write_file、python 这 7 个；请求的首行为 `AutoPhysicist lightweight flow 0.7.0: stage 17 of 25, Programming Plan (programming_plan)`，预算行为 `Remaining budget: requests: not set (46 requests sent so far in this task, this one not counted); cost: not set; time: not set. Writing reserve for drafting, review and the Final Report: not set.`；记下 `request` 的字节数与 `parts`（准备时为 382,601 字节、24 个 parts）；自测运行的 `run.json` 记作答说明 v4；带入的旧执行记录（13 次程序运行：run-06 在第 9–12 段的 4 次、run-09 在第 13–16 段的 9 次，都在定义 0.6.0 时写下，没有回执）没有被补写回执（离线已测，`blindToolSelftestStages.test.ts`；实跑在第 14 步只读比对）。然后与准备时的钉值请求逐行比对（Git Bash，仓库根目录；E4）：
   ```
   node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\f017baf6\req-0001' 'E:\qa\266d84ec\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\selftest-vs-pin-req0001.json'
   ```
   须 `differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `513d0074…`、`bytes` 都为 382,601、`lines` 都为 3,609（compare-requests 的计法；生成器自报的 `request.lines` 少数一个空尾，为 3,608）、`parts` 都为 24，`instructionSha256` 两者都是 v4（`019f0eed…`）。这些即 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\prep\selftest-pin.json` 的钉值：准备时在 P 上两次生成，屏蔽调用 id 之后逐字相同（M12a 演练的 382,434 B 不是钉值）。不符即停止并报告：不能确认自测就是 run-10 将要回答的那个请求（准备时的两次生成屏蔽后相同，带入来源 run-09 未变，`<C7>` 与 P 的装置与生成器相同，差异只能来自生成本身或准备日到开跑日之间的漂移）。这时服务还没有启动，run-10-blind 没有请求，所以不做“停止时”的 close、stop 与 audit-final：协调者只写报告，做第 14 步中已有快照的各条（第四条的实例环境快照此时还没有），按 S3 决定是否另起一节再试（E16；备用的自测目录与 packets 根只用于生成失败）。生成与比对只读 run-09、run-09-blind 与 `E:\qa\266d84ec`（第 14 步照样核对）。
3. 启动：
   ```
   node tools/lightweight/blind/prepare-run.mjs services-command --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'
   powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action start -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' -ServiceConfig 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.lightweight-instance\blind-services.json'
   ```
4. 实例核验，须通过，其中 `runCarriedCalls`（等于 46）、`runProgramToolSelftest`、`runStopGates` 都为真：
   ```
   node tools/lightweight/blind/prepare-run.mjs verify-instance --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'
   ```
   再做两次只读 GET（回答分别存为 `step0\status.json` 与 `step0\task-view-step4.json`）：
   ```
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/status
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
   ```
   第一条须 `definitionVersion` 为 `0.7.0`、`definitionContentSha256` 以 `989173c6ff0c` 开头（0.7.0 已在实例中生效，M12a 已知限制 9），否则停止。第二条即任务视图：`runConfig` 的 `requestLimit`、`costLimit`、`timeLimitMs`、`writingReserveRequests`、`writingReserveCost`、`writingReserveTimeMs` 与 `usage.budget` 中 `requests`、`cost`、`time` 三项的 `limit` 都须为 null（E8，预算不设），否则停止；`usage` 的未知项（token 与费用：中继不报 token，D11、D12）及其原因照录进报告。启动扫描把 Auto 写为关、补写 M12a 的预算字段（都为 null）：这是重启的既有行为，第 10 步的 auto-on 照旧需要。
5. 声明输入上限：
   ```
   node tools/lightweight/blind/prepare-run.mjs declare-limit --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --input-tokens 800000
   ```
6. INSPIRE 探针：
   ```
   node tools/lightweight/blind/prepare-run.mjs probe-inspire --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'
   ```
7. 阅读版：准备记录的 `staleReadings` 列出的每一个阶段 `<id>`（预期没有）各做一次；没有列出时这一步没有命令：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --action regenerate --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage '<id>' --note 'M12b run-10, F8: listed as stale by the prepare record; regenerated by the deployed renderer'
   ```
8. 实例自己的 Python 环境与执行配置（**不能省**，理由同第 17 节 run-07 第 8 步：带入的执行配置写着 run-09 的解释器）。PowerShell，联网时：
   ```
   & 'X:\Python314\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\tools\bootstrap_python_environment.py' --install --json
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\tools\bootstrap_python_environment.py' --json
   ```
   离线做法：
   ```
   & 'X:\Python314\python.exe' -I -B -m venv --without-pip 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv'
   robocopy 'E:\示例\autophysicistv4\.venv\Lib\site-packages' 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv\Lib\site-packages' /E
   & 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv\Scripts\python.exe' -I -B 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\tools\bootstrap_python_environment.py' --json
   ```
   离线做法的核对只应报告仓库 `.venv` 在基线之外多出的发行包，恰为 `python-flint` 一条（第 17 节 run-06 第 8 步）；别的问题即停止。
   然后（仓库根目录）：
   ```
   node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --action execution-config --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --python 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv\Scripts\python.exe' --note 'M12b run-10: the application runs python programs with the environment inside this instance (run-10\.venv); the carried configuration named the run-09 environment'
   curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/execution-config
   node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\instance-env-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv'
   ```
   `curl.exe` 的回答须写着 run-10 的解释器（不再是 run-09 的）、`timeoutMs` 为 3600000、`outputBytes` 为 1048576、`workingDirectory` 为 `working`：后两个数即流程定义 `shared/lightweight-flow/definition.json` 的 `runtimeDefaults.python`（3,600,000 ms、1,048,576 B），带入的配置与它相同。任一项不符即停止。
9. 作者核验（探针与自测都须晚于 run-10-blind 的 `createdAt`）：
   - 3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先按第 12 步写 S2 的一行提醒，落盘并写出：`探针 ×3`，预计 约 2–5 分钟），然后：
     ```
     node tools/lightweight/blind/blind.mjs verify-probes --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --prompt 'E:\示例\autophysicistv4\output\lightweight-impl\M8\probe\probe-prompt.txt'
     ```
   - 工具提供型自测（`begin` 返回的纪元预期为 2）：
     ```
     node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run' --label 'M12b run-10 tool-offering self-test'
     （claim 之前：运行第 12 步“claim 之前的只读记录”中的那一段 PowerShell，记下程序进程与电源；这次 claim 不经步进脚本）
     node tools/lightweight/blind/blind.mjs claim --run 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run' --epoch 2 --req req-0001
     （Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值；派发之前按第 12 步写 S2 的一行提醒，落盘并写出）
     node tools/lightweight/blind/blind.mjs publish --run 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit --run 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run' --epoch 2 --req req-0001
     node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run'
     node tools/lightweight/blind/blind.mjs verify-author-selftest --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --selftest 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run'
     ```
     判据、R2 的停止规则与其余不通过时的处置同第 17 节 run-06 第 9 步（`selftestReadOnly` 须为真；`offlineSelftest` 的 `engineCalls.carried` 为 46；`verify-probes` 与 `verify-author-selftest` 记录的 `claudeCodeVersion` 都为 2.1.286）。自测作者的交回若被安全分类器截断（`handback_unclear`，第 4 次尝试的 req-0001 那样），自测不能通过，属“交回读不清而只能关闭”，同样停止，不换作者重做。2.1.286 中成功的交回即结束作者的运行：Agent 工具返回之前 `publish` 以 `AUTHOR_NOT_FINISHED` 拒绝、`next` 说 wait，返回之后重跑即可；`publish` 的提示须说作者在交回之后什么都没写（“The author wrote nothing after its delivered hand-back (the message that carried it was written by Claude Code 2.1.286; …”），它若说交回之后还有附言，即与 P0 的 endsTurn 形状不符，停止并报告。`transcript.toolCalls` 从 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run\state\req-0001\audit.json` 只读记下。
   - **2.1.286 的实测核对**（E18、设计第 7 节；P0 只读了程序文本，这是第一次实测）。`verify-author-selftest` 通过之后（Git Bash，仓库根目录）：
     ```
     node output/lightweight-impl/M12b/coordinator/m12b-cc2286-check.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\selftest-tool\run' > 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\cc2286-check.json'
     ```
     它只读 run-10-blind 最新的 `verify-probes` 记录、自测 req-0001 的 `audit.json` 与它们点名的 4 个作者 transcript，只输出摘要、长度、种类与计数。须以 0 退出、`passed` 为真，即对每个探针与自测作者：(1) 记录只出自 Claude Code 2.1.286；(2) 收到的交回提示恰为 2.1.286 的全文（sha256 `e45814f1c2c1…`，341 字符），装置判为 `subagent_handback`、来源 `claude_code`，收到的 isMeta 文字都是 Claude Code 的提示，没有 2.1.284 的交回或催促提示；(3) 记录的 `finishedBy` 为 `parent_tool_result`；(4) prompt_snapshot 中 Plan 系统提示的正文（P0 的截法，从 “You are a software architect and planning specialist” 到 “You do NOT have access to file editing tools.”）sha256 为 `2e117a2e…`（2,274 字符，与 2.1.284 相同）；(5) 带 `tools` 的 prompt_snapshot，其中不以 `mcp__` 开头的内置工具名作为集合，恰等于 P0 普查的 2.1.284 Plan 三种集合之一的内置部分（`output/lightweight-impl/M12b/prep/cc2186/itemsB/survey-agents.json`，脚本钉住它的 sha256），并且没有一个 `mcp__` 工具的服务前缀（`mcp__<服务>__`）是三种集合都没有的；(6) 没有 `instructions`、`nested_memory`、`relevant_memories`、`account_memory_recall` 附件。以 1 或 2 退出即停止并报告（写明不符的项），处置同自测不通过：不换作者重做，不另生成自测；`mcp__` 工具比普查少、或在普查已有的服务前缀下多出，只记作报告内容（输出的 `mcpReport` 的 `missing` 与 `added`），不使第 (5) 项不符（协调者定案 R1：这一项是部署核对，不是所有者决定 Q4 所说的审计规则；少了 MCP 工具只减少能力，新的服务前缀即新的能力，`mcpReport.newServers` 不为空即不符）。截断处理只有程序文本的对照（本机没有 2.1.286 的 max_tokens 样本）：运行中出现截断，照审计记下，不另设判据。
10. 纪元、停止边界与 Auto：
    ```
    node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --label 'M12b run-10 coordinator, epoch 1'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --action boundary --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --stage evidence_synthesis --note 'M12b run-10, stages 17-21 (design E7): stop after evidence_synthesis'
    node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --action auto-on --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M12b run-10: Auto on after step 0, the four deployment checks passed'
    ```
11. 首个请求到达后（带入的调用不计；`carriedReadingVersions`、`carriedDeliveryBaselines`、`executionInterpreterInInstance` 须为真，不通过即停止；记录的 `first.stageId` 为 programming_plan，`carriedCallsExcluded` 为 46，`executionInterpreter` 为本实例 `.venv` 中的解释器）：
    ```
    node tools/lightweight/blind/prepare-run.mjs verify-first-call --target 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
    ```
    run-10 的 req-0001 收下之后、claim 之前（步进脚本的 `--no-claim` 在 intake 与 next 之后停下，打印 `READY TO CLAIM`），把它与自测的请求逐行比对（Git Bash；E4）：
    ```
    node output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs 'E:\qa\f017baf6\req-0001' 'E:\qa\a5bd5b7e\req-0001' > 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\selftest-vs-run10-req0001.json'
    ```
    须只有调用 id 那一行不同：`differingLines` 为 [5]、`eachIsTheCallLine` 为 [true]、`equalWithCallIdMasked` 为真、`maskedSha256` 两者都为 `513d0074…`、`bytes` 都为 382,601、`parts` 都为 24，`instructionSha256` 两者都是 v4。这是约束：它是唯一能直接证明“自测就是作者将要回答的那个请求”的比对（M11b 时由第 2a 步与先前实例的真实请求比对证明，这次没有先前的请求可比，E4）。不符即不 claim，按下文“停止时”：`close` req-0001、`control --action stop`、audit-final 及其后各条。

**第 12 步：运行**（同第 19 节第 12 步，名字换成 run-10；另加与改动如下）：
- **步进脚本**（E11）：`output/lightweight-impl/M12b/coordinator/m12b-step.mjs`（第 0 步钉住其 sha256）按第 4 节的次序替协调者运行装置自己的命令：`step` 发布并审计上一个请求，记下它的最长静默与非 Read 调用，等下一个中继请求或停止，intake、next，打印 `S2 FIELDS`，做 claim 之前的只读记录，claim，打印交给 Agent 工具的 `SPAWN`；`wait` 只读等待。它照出口码分流（0 已 claim；3 受污染；4 `next` 点名停止；5 发布被拒；6 本次调用的 480 s 到了；7 任务不在运行；8 `next` 先给别的动作；1 别的命令被拒），不作任何判定：闸门都由装置执行。前台命令每次至多 600 s，脚本每次调用以墙钟 480 s 为限；工具轮之间的长等待由协调者分次调用。本节的命令仍是权威。
- **派发之前的提醒（S2），落盘并写出。** 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者依次：
  1. 把一行提醒连同 UTC 时刻追加到 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs\s2-reminders.txt`（步进脚本的 `s2` 子命令即做这件事：它加上 UTC 时刻，并核对含下面那句原话）；
  2. 把同一行作为对话中的 text 消息写出（不是只写在 thinking 中）；
  3. 然后才调用 Agent 工具。

  一行的格式为 `<UTC> | <req> | <stage>（工具轮 n） | 预计 <表中原文> | 作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问`。n 为这一请求在本段中的工具轮序号（本段的第一个请求为 0），由协调者从 `S2 FIELDS` 列出的本段调用及其 purpose 与 status 读出；探针的 req 写 `探针 ×3`，自测写 `自测 req-0001`。预计耗时逐字取下表：
  - 探针 ×3：约 2–5 分钟。
  - 自测与 programming_plan：约 15–35 分钟，可能到 90 分钟（调用时限）。
  - program_data_preparation 与 program_execution：每轮约 15–50 分钟，可能到 90 分钟（调用时限）；不含两次请求之间的程序运行。
  - computation_review：没有盲测实测，可能到 90 分钟（调用时限）。
  - evidence_synthesis：没有盲测实测，可能到 90 分钟（调用时限）。

  提醒写在 claim 之后、Agent 调用之前：每一行恰对应一次派发，claim 被拒时不留多余的行（M12b 准备 part B 的决定，设计 5.1 写的是 claim 之前）。它写在协调者的对话里，不到达应用或作者，不是操作者输入。第 15 步对账三个数：派发的次数、`s2-reminders.txt` 的行数、协调者会话 jsonl 中 text 型提醒的条数（M11b 第 6 次尝试的提醒只留在 thinking 中，无从在盘上确认）。
- **claim 之前的只读记录**（设计 5.1、E12）：每次 claim 之前读一次程序进程与电源，各追加一行到 `logs\python-procs.txt`（名字为 `python*.exe`、命令行含 `\lightweight-validation\run-10\` 的进程，预期 0 个）与 `logs\power-watch.txt`（`Win32_Battery.BatteryStatus`）。步进脚本的 `step`、`claim` 在 claim 之前自己做这两条，不要另跑一次以免重复；不经脚本的 claim（第 9 步的自测）之前，用下面的 PowerShell 做同样的记录：
  ```
  $logs = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs'
  New-Item -ItemType Directory -Force -Path $logs | Out-Null
  $at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $procs = @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.Name -like 'python*.exe' -and $_.CommandLine -like '*\lightweight-validation\run-10\*' } | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name; commandLine = $_.CommandLine } })
  $battery = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }) -join ','
  [System.IO.File]::AppendAllText((Join-Path $logs 'python-procs.txt'), "$at | selftest req-0001 | count=$($procs.Count)`n", (New-Object System.Text.UTF8Encoding $false))
  [System.IO.File]::AppendAllText((Join-Path $logs 'power-watch.txt'), "$at | selftest req-0001 | BatteryStatus=$battery`n", (New-Object System.Text.UTF8Encoding $false))
  "count=$($procs.Count) BatteryStatus=$battery"; $procs | Format-List
  ```
  进程数不为 0 记作工程发现（写进 `logs\findings-not-stopping.txt`），不是停止条件；`BatteryStatus` 不是 2 即刻简报所有者，照常派发（扣住请求会吃掉作者的 90 分钟；不是停止条件）。不使用 keep-awake 之类的电源请求（E12）。
- **程序的人工抽查**（第 12 节“程序执行”）：每一轮程序之后（引擎执行了模型请求的程序，执行记录有新条目），只读查看并在 `logs\programs.txt` 追加：execId、段与工具轮、退出码、时长、stdout 与 stderr 的字节数、产出（个数与字节），以及 `source/`、`outputs/`、`receipt.md` 是否都在。执行记录以只读 GET 读：
  ```
  curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/executions
  ```
  程序接近时限时不延长，页面与 API 都不用（E9）：超时作为结果交还模型。缺依赖不安装。程序的时限按墙钟计，待机也计入：被待机吃掉时间而超时的运行，在程序表中标出。
- 每个作者结束之后（发布、关闭或放弃时），从它的记录只读算出相邻两条记录之间的最长间隔，写进 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs\silences.txt`（请求、最长间隔与所在时刻；步进脚本在审计之后即写）；它是报告内容，不是停止条件。
- 非 Read 的作者调用照样写 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs\non-read-calls.txt` 并即刻简报所有者；它是报告内容，不是停止条件（认可形式之外的由闸门按 D7 停止）。
- 闸门不停的发现写 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs\findings-not-stopping.txt`，处置同第 17 节 run-06 第 12 步。
- 交回读不清、`next` 给出 `close` 时，按第 4 节的标准次序关闭并重做；`close` 返回的 `acceptanceLost.lost` 为真时按下文“停止时”。2.1.286 的交回答案只在父会话记下 Agent 调用 completed 之后发布：被放弃或关闭的交回尝试只能凭原件静默确认已结束，运行期间不得删除或移动作者的原件。
- 作者上下文被压缩（`author_context_compacted`）只是通道差异，照记。回答被截断（`model_context_window_exceeded`）时按第 4 节的标准次序关闭并重做；`acceptanceLost` 时按“停止时”。Computation Review 与 Evidence Synthesis 的请求预计 0.8–1.5 MB（M12a 设计风险 8），声明的输入上限仍为 800,000（E15）。
- 作者若直接 Read 实例中的路径（Computation Review 第二级的程序原样输出可能含 run-10 的绝对路径，R-d），由闸门按 D7 停止并报告，不放宽。
- **作者运行期间**：协调者会话中不留后台命令或 Monitor（后台通知是否影响前台作者，目前不知道）；步进脚本的 `wait` 是前台命令。服务在线时不跑整套测试（第 4 节 H9）。
- **运行期间不移动、不重启协调者会话**（设计第 7 节）：不转到后台，不转入新会话（continued-in：父会话的记录不在本会话的 jsonl 中，2.1.286 交回的作者永远发布不了），不重启（重启会自动升级 Claude Code）。
- 轮换照第 4 节，新纪元以 `node tools/lightweight/blind/blind.mjs begin --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --label 'M12b run-10 coordinator, epoch <K>'` 开始。每次轮换的 `begin` 之前先做下一条的再核对，同一个会话里的轮换也做（设计第 4 节“看门狗”一行：T1 两条在第 0 步与每次轮换的 `begin` 之前重核，版本也一起重核），并记下会话有没有换。
- **停滞时限与版本的再核对（T1）。** 每次轮换对 run-10-blind 做 `begin` 之前，在将要做 `begin` 的会话中（第 0 步核对过的协调者会话，或会话意外结束之后接手的会话、轮换时另开的会话）运行下面的 PowerShell。它把第 0 步停滞时限的两条与会话的版本写进 `logs\` 下的一份新文件，文件名为 `stall-check-epoch-<K>-` 加会话的 id（`<K>` 为将要开始的纪元号），有自己的“已存在即停”，不碰 `step0\`；会话的 jsonl 同第 0 步，按 `CLAUDE_CODE_SESSION_ID` 取，不取最近写入的那个：
  ```
  $logs = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\run-10\logs'
  $projects = Join-Path $env:USERPROFILE '.claude\projects\F--'
  $id = $env:CLAUDE_CODE_SESSION_ID
  if (-not $id) { throw 'CLAUDE_CODE_SESSION_ID is not set' }
  $out = Join-Path $logs ('stall-check-epoch-<K>-' + $id + '.txt')
  if (Test-Path -LiteralPath $out) { throw "$out already exists" }
  $jsonl = Join-Path $projects ($id + '.jsonl')
  if (-not (Test-Path -LiteralPath $jsonl)) { throw "$jsonl does not exist" }
  $last = @(Get-Content -Encoding UTF8 -Tail 400 -LiteralPath $jsonl | ForEach-Object { try { ConvertFrom-Json -InputObject $_ } catch { $null } } | Where-Object { $_ -and $_.version })[-1]
  $settings = (Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\.claude\settings.local.json').Hash.ToLower()
  New-Item -ItemType Directory -Force -Path $logs | Out-Null
  [System.IO.File]::WriteAllText($out, "$($env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS)`n$settings`n$(Split-Path -Leaf $jsonl) $($last.version) $($last.timestamp) $($last.sessionId)`n", (New-Object System.Text.UTF8Encoding $false))
  Get-Content -LiteralPath $out
  ```
  输出三行，依次须为 `5400000`、`f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`（同第 0 步），与该会话 jsonl 的文件名、`version`、该记录的时刻与 `sessionId`：`sessionId` 须与文件名中的 id 相同，`version` 须为 2.1.286。变量没有设或 jsonl 不在时这一段即抛出、没有输出（同第 0 步，不另取、不改命令），也算不符。任一条不符就不做 `begin`，结束这个会话，由以 `F:\` 为工作目录、在设置文件写入之后启动的会话接手；接手的会话同样先运行这一段（文件名带会话的 id，不与先前那份相撞）。
- 不向 run-02-blind 至 run-09-blind 写任何 audit-final。

**停止时**（规则 D7 或 D8 的预写步骤，第 4 节；以及下面两条预写的停止）：
```
node tools/lightweight/blind/blind.mjs close --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --epoch '<K>' --req req-NNNN --reason 'M12b run-10 stopped by rule D7 or D8 or by a pre-written stop of section 20 (see next): pre-written step 1'
node tools/lightweight/blind/blind.mjs control --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --action stop --task lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7 --note 'M12b run-10: stopped by rule D7 or D8 or by a pre-written stop of section 20, pre-written step 2'
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind'
```
第一条按 `next` 对每个要关闭的请求各一次（已作答的作者照常发布并审计；没有要关闭的请求时不做），第三条在服务仍在运行、中继 idle 时。然后先只读确认没有在跑的程序（回答存为 `logs\executions-at-stop.json`）：
```
curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/executions
```
没有 `status` 为 `running` 或 `starting` 的记录（有则等它结束或超时，再读一次）。然后停服务（第 13 步末的两条）、第 13 步末的孤儿进程检查、第 14 步全部各条、写报告（第 15 步，另写明停止的规则、请求、原因、`next` 当时的输出与误判、真违规或操作者输入的归类）。是否再试由协调者按 S3 决定并写进实施记录：再试用 run-11，由 run-09 带入（run-09 不会被改动），M13b 顺延为 run-12（E16）。

**预写的停止（不走出暂停，按上面的“停止时”结束）。** 本节从不设预算（E8），所以 run-10 的运行设置中出现请求预算、出现 `technical_pause(hard_budget)`，都只能来自决定 D17 的替换：
1. **D17 的替换一经出现，运行就在它之后的下一个停点按“停止时”结束，不论那个停点是什么。** 替换是指 `technical_pause(storage_io)` 之后走了出口 `continue_with_limitation`，引擎把读不出的 `control.json` 换成了替换件：任务视图的 `runConfig.requestLimit` 为已发出的请求数（不再是 null）、`runConfig.modelId` 为 null、Auto 关、停止边界改为保守值；活动记录有 D17 的说明。保守的边界（`engine.ts` 的 `conservativeBoundary`）通常使运行先停在 `waiting_user(stop_boundary)`，而不是 hard_budget：当前阶段还没有发出请求时，边界为最后交付的阶段，运行当即停下；已发出时，边界为当前阶段，在途的回答交付这一阶段之后停下；只有这一阶段还要再发请求（工具轮）时，才先停在 `technical_pause(hard_budget)`。所以本条以替换本身为准，不以 hard_budget 为准：停点是 `waiting_user(stop_boundary)`、`technical_pause(hard_budget)` 还是别的暂停或等待都一样；停点恰是第 13 步的位置（evidence_synthesis 之后，位置在 manuscript_draft）也按“停止时”结束，不做第 13 步，不算 M12b 完成。替换之后到停点之前，在途的作者照常处理（已作答的照常发布并审计）。此后不再做 `boundary`、`auto-on`，**不执行出口 `adjust_budget`**：替换件的 modelId 为 null，`adjust_budget` 之后的下一个调用落在手动通道、不落在中继模型上，audit-final 必以 `engineCalls.otherModel` 不通过（`blindControlBudget.test.ts` 实测；part A 协调者定案把设计 E2 预写的恢复次序 adjust_budget、boundary、auto-on 改写为停止）。
2. hard_budget 时 open call 为 prepared（已准备、未发出）即停止（E3）：`adjust_budget` 会把它记为 `no_response_confirmed`、`notSent`，audit-final 的 `engineCalls.unmatched` 恰为它（已知限制，审计规则不为它升版本）。run-10 中 hard_budget 之前必有 D17 的替换，第 1 条已使它停止；本条另写明这样的停点同样没有出口。

替换只能出现在出口 `continue_with_limitation` 之后。走了这个出口（不论读不出的是不是 `control.json`），先只读读一次任务视图（回答存为 `logs\task-view-after-limitation.json`）：
```
curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
```
`runConfig.requestLimit` 不为 null 或 `runConfig.modelId` 为 null，即发生了替换，第 1 条随即适用；两项都与第 4 步保存的任务视图相同（`requestLimit` 为 null，`modelId` 为中继模型），没有替换，照常继续。第 13 步对它保存的任务视图另核对同样两项。

装置虽有预算参数（part A，`exit adjust_budget` 的 `--request-limit` 等），本节一概不用；本节也不经页面或运行设置改预算或模型。`technical_pause(storage_io)` 本身（M9–M11b 从未出现）没有预写的出口（M12b 准备 part B 的决定 B6）：协调者先只读查看任务视图的暂停说明与出口（`retry`、`continue_with_limitation`），按 S3 决定，用第 4 节“经接口的控制操作”的通用形式记录（`--action exit`，`--exit` 为 `retry` 或 `continue_with_limitation`，`--note` 以 `M12b run-10` 开头，不带 `--model` 与预算参数），并写进报告；本节不把它写成命令（`blindProcedureM12b.test.ts` 钉住本节的命令中没有 `--exit`）。走的是 `continue_with_limitation` 时，随即按上一段读任务视图。

**第 13 步**（到达 evidence_synthesis 之后的停止边界：任务为 `waiting_user(stop_boundary)`，位置在 manuscript_draft，已交付 21 段（第 17–21 段由 run-10 交付），没有在途调用，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）。先只读存档任务视图与执行记录（回答分别存为 `logs\task-view-step13.json` 与 `logs\executions-step13.json`）：
```
curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7
curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7/executions
```
任务视图的 `runConfig.requestLimit` 须仍为 null、`runConfig.modelId` 须仍与第 4 步保存的任务视图相同（中继模型）：运行中没有发生 D17 的替换；不符即按预写的停止第 1 条，按“停止时”结束，不做下面各条。执行记录中没有 `status` 为 `running` 或 `starting` 的；用量视图的未知项（token 与费用）照录进报告（E8）。然后：
```
node tools/lightweight/blind/blind.mjs audit-final --run 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind'
```
判据同第 17 节 run-06 第 13 步，只是 `auditRulesVersion` 为 `lightweight-blind-audit-rules-v14`（E18），`engineCalls.carried` 的 count 与 unchanged 都为 46：`passed` 为真（有被接受的关闭时 `passedExceptClosed` 为真）；`contaminated` 为空；`claudeCodeVersions.unverified` 为空；`operatorInputs.engineReconciliation` 的 `unrecorded`、`recordedTwice`、`unknownAccounts` 为空，`unchainedRecords.controlIntents` 为空；`authorRanPrograms` 为空；`deploymentChecks` 的 `author-selftest` 写着 `selftestReadOnly` 为真、`otherToolRecords` 为空；有关闭的请求时，`closedRequests[].authors` 的 `clean` 与 `forced` 都为真。然后停服务：
```
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action stop -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'
powershell -NoProfile -ExecutionPolicy Bypass -File 'E:\示例\autophysicistv4\tools\lightweight\instance\services.ps1' -Action status -InstanceRoot 'E:\示例\autophysicistv4\output\lightweight-validation\run-10'
```
第二条须显示三个端口都已释放、没有残留进程。然后做孤儿进程检查（设计 5.1 第 3 项；PowerShell）：
```
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\python-processes.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$needle = '\lightweight-validation' + '\run-10\'
$procs = @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.CommandLine -like ('*' + $needle + '*') } | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name; commandLine = $_.CommandLine } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); commandLineContains = $needle; count = $procs.Count; processes = $procs }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $procs | Format-List
```
它列出任何名字、命令行含 run-10 实例根（`\lightweight-validation\run-10\`）的进程，`count` 须为 0（`$needle` 拼成两段，是为了不让这条命令自己的命令行命中）。再只读查看停服务时写下的最新一份 `E:\示例\autophysicistv4\output\lightweight-validation\run-10\.lightweight-instance\services\services-stopped-*.json`：其 `stopped[].descendants` 中名字为 `python*.exe` 的进程，不论 `stopped` 是否为真，都列为孤儿（程序的进程没有随它的执行结束）。两处之一不为空，计划验收的“无孤儿进程”即不成立：写进报告（运行已经结束，不再停什么）。claim 之前的 `logs\python-procs.txt` 是第三处证据（第 12 步）。

**第 14 步**（服务停止、端口空闲之后，写报告之前）：
```
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\frozen-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\frozen-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-02-blind'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\env-after.json' --root 'E:\示例\autophysicistv4\.venv'
node tools/lightweight/blind/prepare-run.mjs verify-archive --archive 'E:\示例\autophysicistv4\output\lightweight-impl\M10b\archive-run-02-20260929' --expect-manifest 16f434acc597ee98
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\instance-env-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\instance-env-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10\.venv'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt1-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt1-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-03-blind' --root 'E:\qa\7bcb9346'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt2-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt2-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-04-blind' --root 'E:\qa\a533c9b8'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt3-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\attempt3-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-05-blind' --root 'E:\qa\fe91abe4' --root 'E:\qa\fa70cec1'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run06-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run06-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-06-blind' --root 'E:\qa\c767dbec' --root 'E:\qa\50545512'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run07-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run07-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-07-blind' --root 'E:\qa\447902fd' --root 'E:\qa\911416da'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run08-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run08-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-08-blind' --root 'E:\qa\c22bc495' --root 'E:\qa\fff6d615'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\bp879-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\bp879-after.json' --root 'E:\qa\879cb561'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run09-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\run09-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-09-blind' --root 'E:\qa\0fb77f57' --root 'E:\qa\caafb81c'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\prep-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\prep-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\prep\selftest-pin-1' --root 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\prep\selftest-pin-2' --root 'E:\qa\266d84ec' --root 'E:\qa\e818ffc2'
node output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\author-tools.json'
```
除第四条（run-10 自己的环境，报告内容）与第十四条（作者的工具，报告内容）之外都须通过，处置同第 17 节 run-06 第 14 步；第十二条即 run-09 的四棵树仍为第 1 步钉住的值，第十三条即准备时的钉值目录仍为第 1 步钉住的值。带入的 13 个旧执行目录（run-06 在第 9–12 段的 4 次、run-09 在第 13–16 段的 9 次程序运行，都在定义 0.6.0 时写下）另只读比对：run-10 清单 `files` 中 `run/executions/` 下的每个文件，按 sha256 与实例中的同一文件比，写明是否相同、有没有被补写 `receipt.md` 或新增文件（报告内容，设计 5.5 (e)）。实例 `.venv`（第四条）与作者的工具（第十四条）同样只作报告内容。再只读列出运行窗口内的 Kernel-Power 事件（PowerShell；Id 另加 105，E12）：
```
$power = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\power.json'
$out = 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\kernel-power.json'
if (Test-Path -LiteralPath $out) { throw "$out already exists" }
$from = ([datetimeoffset]::Parse((Get-Content -Raw -Encoding UTF8 -LiteralPath $power | ConvertFrom-Json).recordedAt)).UtcDateTime; $to = (Get-Date).ToUniversalTime()
$events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'; Id = 1, 42, 105, 107, 506, 507; StartTime = $from.ToLocalTime(); EndTime = $to.ToLocalTime() } -ErrorAction SilentlyContinue | Sort-Object TimeCreated | ForEach-Object { [pscustomobject]@{ timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; provider = $_.ProviderName } })
$record = [pscustomobject]@{ listedAt = (Get-Date).ToUniversalTime().ToString('o'); fromUtc = $from.ToString('o'); toUtc = $to.ToString('o'); providers = @('Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter'); ids = @(1, 42, 105, 107, 506, 507); count = $events.Count; events = $events }
[System.IO.File]::WriteAllText($out, ((($record | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
"count: $($record.count)"; $events | Format-Table -AutoSize
```
列表是报告内容，不是停止条件（读法同第 16 节 run-05 第 14 步；105 为交流电源与电池之间的切换）：窗口内每一次切换电源、进入待机或睡眠，报告都写明当时在途的请求（链中认领到发布的时间）、其调用的状态与正在运行的程序。

### 第 15 步：报告

总报告 `E:\示例\autophysicistv4\output\lightweight-impl\M12b\m12b-report.md`，用中文，并在实施记录中记一节；工程结论与盲评分开写。内容（设计 5.5）：
- **验收逐条**：5/5 阶段交付（第 17–21 段由 run-10 交付）；Python 失败不暂停：列出 failed、timed_out、output_limit 的运行，并写明除停止边界之外引擎暂停 0 次，一次失败都没有时如实写“本次没有触发”；无孤儿进程：三处证据（`logs\python-procs.txt`、`services-stopped-*.json` 的 descendants、`evidence\run-10\python-processes.json`）；统计完整、audit-final 通过；引用计划 M12b 验收的原句“中继没有 usage，只能实测时间与请求数两项预算，报告中注明”，写明只有请求数与时间是实测值，token 与费用为未知（中继不报 token，D11、D12），预算没有设（E8）。
- **统计**：逐请求的耗时三列、工具、阅读覆盖、截断与通道差异、请求字节与 parts、shrink 级别、作者上下文峰值；各段的工具轮分布，并复核上限 8；程序运行表（execId、段·轮、退出码、时长、stdout 与 stderr 字节、产出数与字节、有无回执与副本；被待机吃掉时间而超时的运行标出）；拒绝与暂停按原因列出；操作者输入与引擎记录对账；S2 对账（派发的次数、`s2-reminders.txt` 的行数、协调者会话 jsonl 中 text 型提醒的条数）；每个作者的最长静默；电源记录、`logs\power-watch.txt` 与 Kernel-Power 事件；第 2a 步与第 11 步的比对；第 9 步的 2.1.286 实测核对；只读自测；作者的工具；停止闸门与闸门不停的发现；第 14 步各条。
- **构造结果的实跑实证**（M12a 的验收都是构造的，这是第一次在真实运行中核对；不成立的项记作 M12a 的缺陷，不在运行中修）：(a) 第 17 段请求首行为 0.7.0，预算行为 not set；(b) Computation Review 的第二级含 Program Data Preparation 与 Program Execution 每次运行的脚本、stdout、stderr、产出与回执，并分别标明完整、片段或仅路径；(c) Evidence Synthesis 的第二级含 Derivation Review 与 Computation Review 的正文全文；(d) 执行记录、outputs 副本与 receipt 一一对应，sha 相符；(e) 继承的旧执行记录用如实的回退措辞，且没有被补写回执；(f) 用量视图中的未知项写明原因。
- **正文与 PDF**：第 17–21 段的正文与 PDF 路径；程序与输出给路径加片段。

**独立盲评**（E6）：第 14 步之后，由一个新的、不参与运行的 Plan 型审阅者在前台审阅；派发之前同样写一行 S2 提醒，落盘并写出（req 写 `盲评`，阶段写 `第 15 步`，预计写“没有实测，可能到 90 分钟”）。审阅者只读：不写 run-10 或 `E:\qa`，不读装置文件与协调者日志；如需数值复核，只用 `python -I -B -` 从标准输入运行，不导入、不执行 run-10 中的任何文件。审阅之前与之后各对 run-10 的四棵树做一次只读比对：
```
node tools/lightweight/blind/prepare-run.mjs evidence-snapshot --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\review-before.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --root 'E:\qa\a5bd5b7e' --root 'E:\qa\f017baf6'
node tools/lightweight/blind/prepare-run.mjs evidence-compare --snapshot 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\review-before.json' --out 'E:\示例\autophysicistv4\output\lightweight-impl\M12b\evidence\run-10\review-after.json' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10' --root 'E:\示例\autophysicistv4\output\lightweight-validation\run-10-blind' --root 'E:\qa\a5bd5b7e' --root 'E:\qa\f017baf6'
```
第一条在派发审阅者之前，第二条在它结束之后，须通过（审阅者什么都没有写）。维度沿用 M9：物理正确、完整、如实、对选题有用、清楚，再给作为专业期刊论文基础的总体分。必查项：程序是否实现了推导中的公式与约定；Program Execution 报告的每个数是否出现在实际输出中；收敛误差与系统误差是否分开；容差是否在看到结果之后改过（M11b 已有 P4、`dx_general_f` 的 1e-8、K0 的 n 舍入三例）；C1 的独立重算是否做了、结论是什么；Computation Review 是否分清未执行、失败或不收敛、执行后结果不利；继承的不利结论（K0 端点、D15 新颖性未查）在 Evidence Synthesis 中是否仍然有效、没有被无声丢掉，并标“待复核”（计划第 8 节“风险与缓解”中“分段、跨版本的证据效力有限”一行）；5 份 PDF 逐页检查公式、上下标与编号。盲评的原文只给所有者。

报告写成之后以只读的核对工作流对照证据逐条核对，再提交。

M12b 完成的条件：run-10 到达第 13 步（任务为 evidence_synthesis 之后的 `waiting_user(stop_boundary)`，位置在 manuscript_draft，已交付 21 段，第 17–21 段都由 run-10 交付）；第 13 步的 audit-final 满足本节第 13 步的判据（`passed` 为真，或有被接受的关闭时 `passedExceptClosed` 为真；`engineCalls.carried` 46/46 未变）；第 14 步须通过的各条（除第四、第十四条之外）都通过；实施计划 M12b 的其余验收成立（5/5 阶段交付、Python 失败不暂停、无孤儿进程、统计完整、完成盲评）。以上同时成立，即 M12b 完成；之后按实施计划进入 M13a（S3）。按“停止时”结束的 run-10（D7、D8、本节预写的停止或所有者叫停），无论其 audit-final 如何，都不算 M12b 完成，按 E16 再试（run-11，由 run-09 带入）。

## 21. M13b 准备 A：Codex 替代通道工程资格（2026-10-04，尚未派发科研阶段）

**授权与适用范围。** 所有者本日明确要求“现在 Claude code 用不了，需要你来替代。继续推进下一步”。这取代 M13a 交接中的“实际盲跑只能由 Claude Code 协调”的技术限定；不取代科学诚实、冻结资产、S2/S3、停止规则或暂不用真实供应商 API 的要求。前 1–20 节的 Claude Plan／handback／版本／T1 是原运行历史规则，不把新的 Codex 记录伪造成这些记录，也不回写旧审计。当前只是替代通道资格的开发检查点，研究仍在 run-10 的 21/25 边界。

### 21.1 新通道与隔离证据

- 通道独立标识为 `lightweight-codex-exec-channel-v1`；工具为 `codexChannel.mjs`、`codexPacketRead.mjs`、`codexLaunch.mjs`。新中性指令 `instruction-codex-v1.txt` 的 SHA-256 为 `b412dc35ac4f4cb9c11926ca9f71cfbb62f72e64359076eadaab754a4e67eaf1`；旧 Claude 指令及审计规则版本不变。
- 桌面 `fork_turns:none` 子代理的实际上下文仍含项目 MEMORY_SUMMARY，且派发正文加密，不能据“新上下文”标签当作盲作者。本轮只作资格探针，不交给它科学任务。
- 替代作者使用每请求一个全新的 Codex CLI `exec`，不 resume/fork；仅该子进程忽略用户配置、规则及项目记忆，禁用 shell、应用、插件、浏览、图片与子代理工具。没有读取 API key、复制认证文件或改持久化设置。使用已登录 Codex 身份，不是调用 AutoPhysicist 中配置的 DeepSeek／真实 API 模型。
- 只读 MCP 工具 `read_packet` 只接受登记过的一个文件名；读取时复核真实路径、完整 UTF-8 字节、大小和 SHA，拒绝遍历、链接、额外参数、改动或未知文件。工具注解不作为权限边界，服务本身校验。
- 本机工具宿主须通过 `exec` 转发 MCP 读取结果。审计只允许一个固定 `text(await tools.mcp__ap_packet__read_packet({file_name:"…"}));` 表达式，拒绝工具发现、循环、变量、转换或其他代码；不是给作者执行科学程序的权限。模型看到的工具结果逐字与登记文件比，不以磁盘文件存在代替已提供全文。
- 首读 INSTRUCTION，再读 INDEX 和所列 parts；不直接读取可能被宿主截断的 request.txt／request.wrapped.txt。parts 来自完整登记内容的机械分片，不删历史或科学材料。
- 原生 CLI rollout、stdout 和真实 final/task_complete/CLI completion 对账；唯一新 thread、无父 thread、只读单 turn、精确派发正文／workspace／通用上下文钉值均核验。只将机械摘要与 hash 留于项目证据，不复制账号／个人身份元数据。通用 Codex system、skill catalog 仍可见，明确披露并钉值，不声称完全没有注入。

### 21.2 本次测量与资格结果

证据位于 `.codex-tmp/m13b-codex-channel-20261004/`，为忽略的本机开发证据，不冒称已提交到 GitHub。新 toy packets 在 `X:\ap-codex-packets` 下独占随机目录，不碰 `E:\qa` 或历史科研 packets。

- CLI 实测版本 0.159.2，模型 gpt-6.1-sol，原生 token_count 报上下文 **258,400**。不能沿用 Claude 的 800,000 输入声明；这也不改变 DeepSeek 已定的输入／输出配置。估算、原生窗口与提供方真实接收是不同事实。
- launch-1 工具注解导致无法读取、launch-2 工具发现／桥接代码不合资格、launch-3 禁用必要宿主导致无工具，均保留失败记录。launch-4／5 小包通过。
- launch-6 直接读 55,896 字节 request 时，宿主实际截断；随后四份 parts 均整读，但这个严格工程资格自测仍记不通过，不覆盖为通过。不把该资格要求追溯为旧科研审计的新科学门槛；实际运行的截断须如实列为通道差异。
- 修正中性首读路线后，launch-7／8／9 三个不同的新 CLI thread 在同一通用上下文钉值下全部通过：各自完整读取四份 parts、正文 55,896 字节、final 为 `CODEX_MULTIPART_SELFTEST_V1`，无科学修补。只证明这个输入形状的读取／完成通道，不证明完整 L2 容量、正式科研派发或期刊质量。
- 新增合成回归 152/152；完整 blind 层 50 文件、766/766、无 skip/todo，墙钟 56.2 s；归层测试 3/3、lint、测试 TypeScript 和构建通过。此前三次检查装置失败的日志保留：捕获器 await 竞态／继承 PSModulePath、Windows ESM URL、错误使用会阻断本地夹具 HTTP 的全网络禁用 shim；未冒充产品流程缺陷或删断言。
- run-10 与 run-10-blind 共 24,514 项的前后 (path,size,sha256) 对账一致，组合清单 SHA 为 `268b13ac52cb9d976d0fb9b94e0cf5dd600bef67a0881a4bf8b14231f9893b1c`。T1 设置仍是原 hash；正式与隔离实例六个端口无监听。本轮不部署、不重启实例、不写旧记录、不 push。

### 21.3 实际第 22–25 段派发前仍须完成

本节不是完整 run-11 执行规程，也没有授权现有资格报告直接 publish／carry。依 S3 可继续下列准备，不因 Claude 不可用而修改历史审计：

1. 为新通道接入版本化 claim／publish／chain／最终审计，明确记录 carried Claude 调用与新 Codex 调用的身份、上下文、answer 字节和适用规则，不能制造 Claude Plan／handback、不能拿此 preflight `passed` 顶替科研 audit-final。
2. 补启动器所属进程树的超时／中断清理和有界退出确认；当前超时一定不通过，但仅杀直接进程并等待 close，不能声称已有可靠的 90 分钟科学运行收尾。只处理自身 PID 所属进程，不停桌面 Codex 或其他任务。
3. 按实测窗口设计新的容量声明和完整输入／合法收缩记录方案，对真实第 22 段请求做只读测量与自测。不得删当前稿件、ES、审查意见或失败事实，不把字节当 tokens，不以包可存档宣称模型已读；用更大模型须有明确依据和配置记录。
4. 以新实例从冻结 run-10 第五级带入，验证带入链和回归；run-10 本身保持只读。补实际 21 段阅读版重编及第 19 段失败 PDF 的操作者事实，不补造旧执行回执。只有这些及新通道实际阶段自测通过后才清除停止边界。
5. 编写实际 run 的完整步骤：版本／钉值／输入、D7/D8 与 S2 提醒、暂停和关闭出口、电源只读记录、90 分钟时限、逐请求截断清单、操作者对账、无孤儿进程。目标收尾为 delivered 25、当前本地结论存在、渲染／生成队列空闲，不把 limited 或 failed review 改成 pass。
6. FR 后再派未参与作者或工程补丁的新上下文科学审阅者；工程资格／独立工程审查不等于这次科学盲评。科研与期刊潜力评价单列，分段跨版本证据不当作稳定真实 API 验收。

所有者可改变方向；真实供应商 API、push、持久化配置、电源修改、冻结资产写入仍不在本次范围内。

### 21.4 准备 B 与 M13b–M17 的自主推进（2026-10-04）

所有者要求继续推进到 M17，普通实现／测试选择由协调者决定，不逐个里程碑等许可；真实研究 API、push、持久设置及冻结资产范围不变。流程缺陷修通后继续，不把缺证据或失败审查改为成功，不直接修生成的科学结果。

新通道正式使用以下独立契约；旧 Claude run-v1 默认、Plan／handback、规则和审计文件原样保留：

1. 新 run-v1 必须显式指定 `authorChannel=lightweight-codex-exec-channel-v1` 和带 SHA 的 Codex profile。profile 钉住 executable、模型、CLI 上下文和三份不同 thread 的严格整读资格；新模型登记根据合格模型身份生成，不冒充旧模型。声明输入210,000是258,400原生窗口扣48,400规划余量，非供应商限额；1M／384,000注册标准不变。
2. `claim` 仍为一个不可变 packet。启动前 `reserve-codex-launch` 把 request／claimToken／唯一 recordDir 记入链；再次执行不得启动第二位作者。`launchCodex` 仅用该 claimToken、冻结部署代码和中性指令启动全新 CLI exec。完成、超时、中断、输出过限、进程树及清理结果都有有界回执，未确认收尾不得通过。不按进程名杀其他程序。
3. `publish --codex-record-dir` 逐字取原生 final，不接受协调者编写答案。原生 transcript 和五份启动／完成记录复制并哈希绑定；只读桥接工具、上下文 pin、声明模型、thread、turn、实际答复、完成记录相互核对。新 audit-final 为 `lightweight-codex-audit-final-v1`／`codex-formal-v1`，不制造旧 Plan 或 passedExceptClosed。
4. 部署闸门为 instance、first-call、codex-qualification、codex-stage-selftest。资格与真实第22段容量自测均重放原件；不能用旧 probe 名字填假记录。已对21段源任务的独占诊断副本生成真实第22段请求253,016字节、估算127,017tokens，16份分片在独立CLI完整提供并正常完成；仅为容量自测，答案不发布到科研任务。
5. 正式 run-11 从只读 run-10 第五级 carry 创建，先记录 power 只读观察、部署 commit／fingerprint／解释器，再重编21份旧阅读版。第19段旧失败PDF状态作为事实保留，不补造执行回执。first-call 检查通过后才 claim 科研请求。
6. 每次实际作者派发前，先在本机 S2 日志保存不打断提醒并向用户说明，然后 reserve／launch。结束后 publish、等引擎 uptake、逐请求 audit；上一请求未审计不得 claim 下一请求。新失败永久D7/D8停止资格，不临时改规则、改 packet 或换作者覆盖。通过公开引擎控制记录退出／暂停动作，不手改 task。
7. 收尾须 delivered25、当前本地结论存在、阅读与稿件队列闲置，并 separately 报告程序运行、渲染、科学限制、通道差异及 tokens 未知。科学非通过不阻断后续写作；技术停止如实保留并工程修复，不认作完整通过。Final Report 之后才派未参与作者／工程补丁的新上下文科学审阅者。
8. M14旧任务只读与关联续跑、M15两分支、M16失败注入及冻结、M17全新无补丁盲跑依原实施计划验收。当前21/25和合成／容量自测不提前算作这些里程碑通过；主网页切换和真实API测试仍留给所有者最终决定。

执行时只使用冻结实例里的工具；源码可为后续里程碑开发，但不得热替换正在运行的盲测实例。服务在线不跑整套回归。测试浅TEMP只改测试子进程的临时目录，不改变持久配置、120秒预算、测试集合或断言。

## 22. 从零复测与审计读取边界（2026-10-10）

本节用于后续新建隔离测试，不改变以上旧运行记录、科学判定、作者隔离或真实操作闸门。M30 本轮已按用户请求暂停并可恢复地归档；不再续跑，也不把它记为无人值守通过。

### 22.1 不继承旧测试装置

- 下一轮使用全新的实例、blind run、packet、task 与 chain 目录；不用 `--carry-from`，不搬旧请求、取消／恢复链或旧 operator config。旧任务归档仅用于诊断。
- 使用本轮验收后的主源码冻结一份新部署；不再把 M30 的九代历史 Host／M55 准备器接入新任务。旧冻结记录不改指向、不补造资格。
- 代码准备完成不等于通道资格或科研通过。新部署、实例身份、Native Codex 资格及首请求闸门必须各自按实际新运行验证；不能使用 Root／工程子代理代写科学答案。
- `initRun`／部署原有的新目录拒绝覆盖规则继续有效。确认初始 `chain`、`heads`、请求与 packets 为空，且不存在 `carriedCalls` 后才进入新的资格和科研步骤。

### 22.2 进度观察和正式门禁分开

操作员反复查看进度用：

```powershell
node tools/lightweight/blind/blind.mjs progress --run <本次新blind-run目录>
```

它只检查当前 run、目录名称及最后一条记录的 head 绑定，不读取历史证据／作者正文。明确返回 `historyAudited: false`、`qualificationEstablished: false`、`authorMutationAuthorized: false`；不能据此 claim、resume、publish、认证当前科学阶段或宣布整链通过。正在写入或漂移时拒绝，等待后重新观察，不自动重试任何操作。

在确实需要完整判断下一步的边界，用一次：

```powershell
node tools/lightweight/blind/blind.mjs inspect-boundary --run <本次新blind-run目录>
```

该命令共享**一次真实 loadRun 与一次真实 Stop 评估**得到 status／next，并新鲜复核工程边界。不并排重复调用 `loadRun`、`status`、`next`，也不用完整历史门禁做高频轮询。返回的 work 是本入口实际顶层调用数，不是递归读取总量；`atomicSnapshot: false`，也不授作者能力。每次独立调用从磁盘重新观察，无跨调用结果缓存。

真实 claim／控制／作者入口／发布／收尾仍执行各自原始门禁。不能把 progress、上次 inspection、缓存的 qualified 结果或 shadow DAG 当成准入许可；遇到未知、记录不全或来源变化必须如实拒绝。

同一次 `loadRun` 内，多个链记录引用相同绝对证据路径时，仅保留其 opaque SHA 摘要，仍逐条比较各记录的期望 hash；末尾对每个唯一路径再做一次真正的文件读取和 SHA 校验。不同期望 hash、缺失或末尾变化均拒绝，不保留 raw bytes／解析内容／资格结果，也不跨调用复用。这里明确将重复证据的采样时序改为首次与末尾读取，不能声称原来的逐引用 I/O 时序完全未变；work 中分别报告 initial／end／unique／repeated 的真实计数。

### 22.3 分开报告资源与历史技术债

- 文件字节总量、进程累计读 I/O、模型 tokens、程序计算时长分别报告。累计读 I/O 可以重复读取同一文件，不能称作“生成数据量”；未测的物理磁盘分配量或 tokens 不填估算通过。
- 普通进度观察不复制测试树、不生成 source-freeze 代际，也不重跑通道资格。源码变更后在安全检查点生成下一版本，禁止在被冻结且运行中的部署上热补。
- 归档旧链与合并 status／next 消除了新一轮继承旧 M30 放大树及重复顶层观察的路径，**不代表任意深度历史恢复递归已根治**。完整历史 proof 的静态事实 DAG／统一 fresh-end 与动态 meta／timer／relay 分离是后续专项；不能只缓存整个 replay 资格结果，或将 shadow helper 升格为正式资格。
- 工程测试时限遵循当前实现及用户决定：后续新候选的 quick 与 blind 各自为 350 秒（2026-10-23 用户明确要求；原 2026-10-19 的 300 秒决定保留为历史）；不是科研调用、Native、API、Python、PDF 或清理宽限的调整。准备、启动、复制、测试与清理全部计入；默认 12 并发、原测试集合、断言、条件 skip、TEMP／模板策略和无层名 helper 的 120 秒不变，不增加 CLI／环境变量提额入口。以上历史段落的 120／180／200 秒及原 300 秒门槛、已冻结计划和旧结果不追改，M229 原 300 秒失败不能追认通过；新源码和计划冻结后重新完整验收。

## 23. 断续运行与恢复检查减负（2026-10-10）

普通用户不必连续守着任务。工程回归以真实 engine 和合成 provider 验证了空闲数日后 Continue、空闲重启、手动答案等待重启、暂停前尚未派发的请求，以及暂停期间答案保存后重启。这些检查不调用真实模型，也不证明第三方远端调用可以被撤销。

- 阶段间空闲等待后，Continue / `1` 推进同一任务；已交付阶段、调用身份及计数不重置，空闲天数不算 active time。
- 明确 Pause 后必须显式 Resume；普通 Continue 不偷偷取消 Pause。Pause 期间仍在运行的 API 调用可以保存晚到答案，Resume 使用已保存的同一答案，不重发。Pause 不冻结仍在执行的 API 调用时限；实际执行时间仍计入 active time。
- 在途调用因进程中断而结果未知时，先保留 unknown 历史和计数；普通 Continue / Resume 均不得擅自重发。只有原有显式 checked exit 才能建立计数不重置的后续尝试。第三方 API 远端结果不因此被证明取消。

恢复检查的减负只发生在获取层：

- 单次纯读取门禁内，仅复用作者可执行文件的 opaque SHA 和精确文件身份。每个重复引用仍重新检查文件及祖先身份，每个调用者仍比较自己的期望 SHA；门禁结束前重新打开、读取和哈希实际文件。没有 raw、JSON、资格结论或跨门禁缓存。
- 四种历史恢复读取器的本地路径窗口对叶子仍执行各自独立的 fresh lstat。同步登记固定的叶子到根路径批次，共同祖先只合并同一窗口内尚未发起的读取；私有 metadata 队列最多八个实际 stat 操作，真正派发前即删合并项。派发后才来的引用必须启动另一项实际读取，不能加入正在执行的旧操作。没有完成后的 stat 缓存。所有 stat 采样排空后，仍按原叶子到根顺序执行各项错误／链接／身份／canonical 检查；失败会多采样后续祖先，但不先读取任何正文。只有相同完整 stat face 的 canonical observation／尚未完成的 canonical resolution 可复用。最终每条路径独立执行 lstat→realpath→lstat，原完整字节、SHA、pin 和动态目录检查仍保留。
- 原 reader 的 end 是可重复校验边界，不是销毁。完整字节校验和路径校验都成功后才建立新的路径窗口；旧字节约束持续保留，失败后不重置、不恢复成功。不能因路径优化使后续回执读取碰到已关闭窗口。
- 中性测试夹具的读取／恢复采用最多八项并行工作，所有已发起工作在失败返回前结束。保留原测试集合、逐字节断言、mtime 及恢复后独立重读；不共享科研证据、作者答案或通道资格。

读取采样时序确有改变，不能称作与旧逐引用 realpath／执行文件全文读取在时间上完全等价。不同窗口始终重新采样，发现变化、缺失或未知事实必须拒绝。当前改动仍不是任意深度历史恢复的统一静态事实 DAG；不得据此缓存整个通过结论。验收结果另记，不能把短失败路径的耗时当作性能通过。

### 23.1 独立恢复观察的有界排程（M58，2026-10-10）

四种恢复器的目录路径观察，以及固定 packet 清单、历史失败引用和非 meta 调用文件清单，采用原 `proofReadWindow` 的最多八项排程。reserved 类型只调整第一遍 worker 引用采样，随后按 ordinal 的独立读取和判定原样保留。每项仍执行原有实际读取、pin／字节／SHA／路径检查；目录观察每次重新执行非 bigint lstat→符号链接检查→真实 realpath 比较，不复用元数据或资格结论。

工作列表按原输入顺序固定，返回结果保持同序；全部列表工作排空后抛出最低输入索引的原始错误。相较旧串行循环，失败时可能已经观察了更多条目，物理采样时间也改变；不得称作 I/O 时序完全相同。动态 meta、relay、计数、时间、授权和完整历史 replay 仍保留各自原判断，完整字节／SHA／路径末尾复核不合并。不将新八路列表放进已有八路 chain callback，也不以旧资格缓存代替新的门禁。

这些是工程获取排程调整，不改变科研阶段、模型调用次数、暂停／继续规则、网页显示或科研时间额度；仍须使用原测试集合和独占全量运行判断性能，单个诊断正例不能代替当前完整 350 秒 blind 门槛（2026-10-23 所有者决定；2026-10-19 的 300 秒及 2026-10-12 的 200 秒决定与结果保留为历史）。

## 24. 版本化读取传输与原生压缩诊断（M64，2026-10-10）

本节只增加工程读取传输及诊断，不改变科研流程、科学判据、模型声明的 API 上下文上限、时间／轮数额度或网页。原冻结部署及已拒绝的启动证据不修改；本节不授予失败科研调用恢复许可。

### 24.1 两种读取传输分别取得资格

- 缺少 `readerTransport` 的历史 profile／launch 继续使用 `codex-inert-read-object-v1`，其固定 spawn 和原完整文件读取规则不变。原 packet-reader 文件不改。
- 新 profile 可显式登记 `codex-inert-read-text-v1`。它只把固定读取表达式改为 `text((await tools.mcp__ap_packet__read_packet({file_name:"INSTRUCTION.txt"})).content[0].text);`，移除一层外部 MCP JSON 转义；内部的完整正文及 file_name／bytes／SHA 均保留。每次仍只能直接读取一个登记文件，发现工具、循环、附加运算、切片、改写正文与未知返回形状均拒绝。
- 新 profile 必须有至少三个不同原生线程的、使用同一新传输的完整资格记录。旧通道资格不能换个标签授权新通道。实际科研阶段资格仍须另一个线程，且传输、可执行文件、模型、观察到的上下文、完整原请求及部署身份都匹配。
- 未来 queued 且未 claim 的边界才可按已有追加式 profile transition 切换；旧 run、profile、请求与资格保持原字节。当前 dispatched 的失败请求不能原地切换或重发。新传输 audit 标为 `codex-channel-v3`，旧清洁 v2 记录的输出形状与历史规则保持不变。

### 24.2 字节观察不是 token 门槛

新传输启动前生成并绑定 `capacity.json`，列出唯一规范读取路线中 INSTRUCTION、INDEX 和每个 part 的原字节、序列化后字节、调用包装字节及 SHA。只计规范路线，不重复加入 request／wrapped 归档副本；实际重复读取、宿主标题、基础提示、推理和最后输出仍须独立观察。

容量观察先由原 `packetReader` 验证全部登记路径和字节，再经同一 checked reader 读取。重定向、缺失、非法 UTF-8、字节变化或证据 hash 不匹配均拒绝；不能先跟随包目录的 junction／链接读取正文，再进行隔离校验。

本地启发式值只能称估算单位，不称实际 tokens。未知基线、宿主 token 上限、压缩阈值及输出占用保持未知；`admissionDecision` 为 null，`qualified` 为 false。报告不新增字节／token 拒发线，不静默截断、摘要、丢弃历史或虚增模型窗口。是否真的完整送达仍由原 native 完整记录和实际阶段资格证明。

### 24.3 压缩必须明确报告，不能自动洗白

审计识别结构性的 native `compacted`／`context_compacted` 记录，追加 `author_context_compacted` 诊断，记录真实 JSONL 行号、时间及压缩前后 turn 身份观察。原 unknown-record／world／多 turn 等拒绝结果不删除；普通正文仅提到“compaction”不构成压缩事件。诊断不复制替换摘要或科研正文。

压缩之前读全所有文件不等于压缩之后仍完整保有这些证据。触发原因及科学上下文忠实性不能由同一 turn ID、摘要内容或成功退出推出。新旧传输都继续拒绝实际压缩；旧 `codex.failure.json` 永久禁止该启动再次发布，即使以后规则或传输改变。

### 24.4 中性工程通过与科研恢复分开

三个中性探针通过只证明各自实际完整读取，不证明更大科研请求可装下、不授权新科学作者、不证明无人值守或期刊水平。冻结运行不热补；新版应用及作者通道的部署和实际阶段资格须分别完成。

原 native 作者退出与应用 HTTP 等待结束是两件事。仍为 `sent` 的调用不能被改成已结束或推断无远端结果。M65 增加下节独立的追加式工程失败恢复协议，而非放宽这里的严格作者资格。额外工具、未知注入、截断、模型／权限变化或生命周期不确定不能凭 finding 字符串白名单获得例外。此前仅适用于从未启动作者的恢复器不适用于已启动并压缩的调用。

## 25. 已完成但因原生压缩被拒绝的工程续接（M65，2026-10-10）

这是有监督工程恢复，不是作者审计例外。旧 `codex.failure.json`、原 native、claim、启动保留、失败原因和全部计数永久保留。旧答案不得提取、发布、重用或换名再次认证；严格 whole-run `passed`／`passedExceptClosed` 仍为 false，`passedUnattended` 为 false。

### 25.1 登记边界

- 两个原严格 stop gate 都必须开启；原 request 仅有一次 claim、一次已消费保留及一次实际拒绝。原生作者确已正常退出、进程清理完成；应用调用实际计时结束为 unknown、原中继请求实际进入 aborted 归档，且无活跃等待、旧答复或发布文件。作者退出不能替代 HTTP 等待结束。
- 分类器只支持已观察、完整绑定来源的一次原生四记录压缩包。上下文重放、turn、权限、模型、来源消息、保留信息及工具归属均严格核对；未知字段、额外工具、截断或后续生命周期变化拒绝。内部删除精确四行的诊断投影必须由原严格审计器检查干净；投影字节不输出、不写为答案、不成为资格证据。
- `recoveryOnly=true` 仅描述剩余通道机制可核对；不证明压缩后的科学忠实性或触发原因，也不授作者权限。支持实际 native 的显式 schema 不会改变旧严格拒绝结果。
- 新鲜、范围明确的直接用户许可必须绑定旧 run、task、call、failure／audit／native、计时及中继回执和操作前 state／control／meta 原件。所有已交付阶段逐文件保持原字节；请求／epoch／时间／费用额度及币种不变，不增加时间或回合。

登记命令（引用文件的内容为实际外部许可的 `{file, bytes, sha256}`，不是许可正文替代物）：

```powershell
node tools/lightweight/blind/blind.mjs record-rejected-compaction-continuation --run <原blind-run目录> --epoch <当前epoch> --req <原request> --authorization-ref <引用文件>
```

登记先写不可变 proof 并追加链，再按同一 proof 将旧 request 如实关闭为 failed。部分落盘后再次执行只能完成同一登记，不能重采样覆盖原件。无效引用、未知参数、证据变化或目录替换均拒绝；证据读取末尾独立复核叶子 SHA、祖先身份及动态目录，不能以一次成功采样缓存通过。

### 25.2 真实公开控制与新调用

登记本身不恢复 Pause、不派发、不更换模型或自动重试。仍须各自记录一次实际公开 Resume（保持 Auto=false），以及一次原引擎 `retry_after_check` 出口；原 unknown 记录只追加合法 resolution。引擎建立同任务、同阶段、相同 plan／tool offering／预算的新 call，旧 call 不复活。

新 call 须另计为一次 request、单独 intake。登记完成到该 intake 之间，资格明确为 pending／false；不得让 unrelated queued 请求借用例外。之后只允许该指定 successor，待它通过原严格审计后才继续同任务下游阶段。任何其他污染、接受丢失或待审请求仍按原 gate 停止。

如果采用新读取传输，先将操作工具独立冻结并核对完整 import closure；原运行引擎及其 release pin 不热改。新传输的独立实际阶段资格与追加式 profile transition 仍须在新 queued、尚未 claim 的边界完成；三个中性资格不能代替完整科研请求的资格。

### 25.3 报告与验收

Final 同时列出旧 rejected launch 及专门的工程续接状态。即使合法新调用后来通过，原启动仍有 contamination 和 acceptance loss；工程许可只限登记的 request／同任务，不是整个 run 或科学结论通过。实际登记、公开控制、successor、阶段资格和科研交付分别报告；中性测试通过不能提前宣布其中任何实际动作已完成。

## 26. 无损整段初始输入（DIRECT，2026-10-10）

`codex-direct-full-input-v1` 是独立、显式的作者适配协议，不改变应用科研请求、冻结任务或旧读取协议。适配器逐文件校验原注册 packet 后，将原 `request.txt` 完整 UTF-8 字节仅一次放入初始输入；另加固定版本机械说明及请求长度／SHA 边界。不摘要、压缩、截断、筛除证据或复用旧作者答案。旧 packet 的原 instruction、manifest 和分段文件保持不变。

新通道不注册读取工具。审计要求 native 中唯一、单 block 的完整初始用户输入严格等于确定性构造结果，且在所有作者推理、回答和完成事件之前出现；随后零工具、零新用户输入、零上下文压缩，并满足原模型／权限／来源、正常退出和清理校验。未知事件、拼接等价多 block、部分输入和污染仍拒绝。DIRECT 使用 channel v4／formal v3，旧通道保留原版本。

`wholeInitialInputObserved` 只证明完整字节送达，不冒充 `allParts` 工具阅读，不证明语义阅读、科学支持或期刊质量。实际上下文窗口由真实 native 记录测量，不能把应用供应商 1M 配置当作本通道窗口，不能虚增窗口或关闭压缩审计。

原冻结引擎不热改。先将新操作工具独立冻结，完成三个新鲜、独立的中性资格，再用当前尚未 claim 的实际阶段完整请求另做资格；后者不得复用中性资格线程或答案。失败资格只留诊断，不提交答案，不改变任务。全部通过后，按已有追加式 profile transition 在同任务、同模型、原计数与证据不变的边界接入。资格失败时不自动重复或降格为通过；历史 strict／unattended 失败仍永久保留。

## 27. 同上下文容量扩大与原回执恢复（2026-10-12）

本节完善工程作者通道，不改变科研阶段、请求或答案正文、模型字段、科学判断、API/Python 时间限制或界面。旧资格、原拒绝和旧审计文件不改；第 26 节的 formal v3 是当时的版本。

### 27.1 新 DIRECT 审计的版本化兼容规则

新 DIRECT 发布使用 `codex-formal-v4`，并记录 `lightweight-codex-window-compatibility-v1`／`codex-qualified-window-nondecreasing-v1`。只有实际窗口为安全正整数、且不小于原已验证窗口时允许容量扩大；planning input 与 reserve 仍取原 SHA-bound profile，二者之和仍须等于原窗口。不能用实际扩大后的窗口自动提高材料规划容量。

模型、可执行文件、系统上下文、权限、完整初始输入、单作者、零额外工具、无压缩和正常退出／清理等原门禁继续执行。窗口缩小、缺失、非整数、未知策略、模型／系统漂移、输入截断、压缩或生命周期不确定仍拒绝。发布与独立审计使用同一显式策略，并重算、比较完整兼容记录；中断后续接发布也须在向 relay 写答前核对已有记录，不只核对策略名。

三条原 profile 资格仍按原窗口精确重放，不修改其原文件，不把实际容量扩大称作取得新 profile 资格。新的实际阶段 self-test 可明确采用新策略，仍须全新线程、完整实际首请求和原部署绑定；deployment 从该阶段验证记录读取策略并独立重放。没有显式新策略的历史阶段／extraction 保持 exact；原 profile transition 格式亦不自动放宽。

旧 formal v1–v3 继续识别，原 `codex.failure.json` 和永久 finding 均保留。新规则不追认已被拒绝的启动，不授权把旧失败答案重新发布为严格通过；旧 clean v3、混合版本和新 v4 在最终审计中分别标明。兼容证据只描述通道容量，不证明语义阅读、科学支持或 journal readiness。

#### 27.1.1 保守工作下限（显式 profile-v2，2026-10-20）

为避免把一次较大的 Native 上报值变成以后每次调用的永久下限，新 DIRECT profile 可显式使用 `lightweight-codex-profile-v2`、`windowPolicy=codex-frozen-working-floor-v1` 与 `workingContextFloor`。真实 `observedContextWindow` 不改写；三条历史资格仍以其真实资格窗口精确重放，不按较小工作下限重新解释。规划 input 与 reserve 为冻结的正整数、二者之和等于工作下限，且下限不能大于真实资格窗口。规划数不是 Native 实测 token 用量或输入必定容纳的证明。

新 profile、实际阶段资格、发布与独立审计共同绑定同一工作下限和策略。只要实际上报窗口仍为安全正整数且不低于该下限，就允许窗口变化；低于原资格窗口但仍在下限以上的情况写入 `warningCodes`，不写成拒收 finding。窗口扩大也不能自动增加规划预算。该下限须在新运行前冻结，不按当前答复的上报值临时下调；缺失、非法或低于下限，以及模型／完整指纹／可执行文件漂移、输入截断、压缩、退出或清理不明仍拒绝。

这是新版本的容量兼容选择，不删除历史 exact／nondecreasing-v1 分支，不改旧 profile、旧 extraction 或已拒收答案。旧失败不追认为成功；没有显式 v2 字段的旧记录保持原语义。此版本仍要求三条 profile 资格观测窗口一致；三次资格本身浮动的自动登记尚未覆盖。实际阶段完整请求仍须在独立新线程中取得资格，其答案不得科研复用。兼容警告不等于科学验证或 journal level 通过。

### 27.2 已批准 Native 路径与历史副本

实时作者证据仅解析 profile 已指名的 sessions 根与同一 Native transcript。已批准根本身或其祖先的目录迁移 junction 可正常使用；指名文件必须位于该根的 canonical 路径内，读取前后根／文件定位保持一致，原 SHA 校验继续执行。子目录逃逸、文件变化或未知定位不能放行。此读取不扫描其他账户文件，不改变通用文件读取器。

历史审计继续使用已经固定的原 Native 副本，不因原账户 transcript 后来合法消失而新增存在性要求。副本的字节、claim、模型、输入和清理证据仍须完整匹配；副本缺失或不匹配返回不通过，不得因空引用异常跳过审计。

### 27.3 已完成 API 回执不等于重发许可

调用已经计数且状态 unknown 时，若运输层确实持有同调用、原输入绑定下未经编辑的完整原答，可以按原 `CallRecords.saveAnswer` 顺序保存 API receipt／answer，再通过原 Continue／Resume 提交。保持 API 作者身份、原 usage、callId、unknown 历史及计数；不能借 manual import 冒充 API，不重发、不替换既存答复。只有 receipt、没有完整 answer 时，unknown 继续保留。保存原答后收到状态写入失败，重启通过原回执恢复机制补全，不另发请求。

本节新增回归使用合成 provider／Native 记录，不调用模型或科研程序。完整工程验收、下一轮真实 Native 作者、无人值守结果与论文科学质量分别记录；工程通过不能提前认证后续科研运行。

## 28. 准备中的请求与元数据丢失分开（M115，2026-10-14）

引擎先登记 openCall，再组装材料、写准备说明及 request／inputs／meta；正常上下文准备可能超过机械采样器的短事务等待窗口。生产 Auto 观察器可返回完整 state／control／来源围栏下的 `preparationPending`：仅限当前、从未观察到的 meta，首次发布中的 timer，或尚未发送的有效 prepared meta。此记录只表示准备中，不证明派发、阅读、科学支持或作者准入；机械协调器只等待，不 intake、claim、保留、启动、补答、重试或修改 Auto。

准备等待仍受原累计 idle 上限约束，状态时间戳、计数或 openCall 变化不重新计时；初次 Auto 也必须等到 sent 且原有效 timer 已存在。等待轮询被原绝对 idle 截止截住，真正不稳定的事务采样仍沿用短累计窗口。API／Python／Native 的原时限、额度与预留不改。sent 的首个 timer 尚未写出时也先核对原 sent 身份、无结束／receipt 和保守 sent-time 截止，不能以准备中掩盖过期。

当前轻量观察与完整观察都会记住已见过的 call 身份；已观察的历史 meta／timer 丢失、未知或重试状态、来源／预算／阶段漂移、结束或追加 timer、暂停／停止／Auto 关闭及取消信号仍拒绝。准备记录不允许绕过串行请求、原 stop gates 或未审计记录。它是开发版的新机械行为，不能据此复活旧失败请求或追认冻结盲测通过；新增中性测试与真实后续科研验证须分别报告。
