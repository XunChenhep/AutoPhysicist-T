# 人工 API 驱动的固定请求保护

`tools/manual-driver-guard.mjs` 为 Windows 标准 Node.js 工具，不依赖 Bash，也不运行模型或研究程序。它只处理操作者明确选定的一个现有 relay 请求：准备本地绑定、核对后投递一份完整答复、显式释放本地驱动锁。没有“最新请求”猜测、常驻循环、自动继续、启动 Auto、加时或重试入口。

此工具不修改 `live-api-relay.mjs`，不代替后端科学验证、不修正科学内容，也不改变阶段、调用额度及历史请求。直接绕过工具写 outbox 的旧驱动不受此协作锁保护；使用前应停止原有并行消费者。不要同时运行旧的轮询投递脚本。

## 每个请求的操作顺序

先选定一份仍在 relay `inbox` 的 `req-数字.json`，并从这个任务当前已保存的 manual-request 导出核对 session、attempt 与完整 fingerprint。读取 `/api/v4/sessions/<sessionId>/manual-request` 是只读导出，不创建请求。正常 Source Ledger 使用普通 JSON 上下文，不能要求它具有 lossless 包装才能识别阶段。

在生成答案前，固定 builder 及其全部输入/导入依赖。下面是 PowerShell 单行示例；将尖括号占位符替换成已核对的实际值，不能原样使用：

```powershell
node .\tools\manual-driver-guard.mjs prepare --request "<完整的 inbox 请求路径>" --session "<v4-session-id>" --attempt "<attempt-id>" --fingerprint "<64位 inputFingerprint>" --builder "<答案 builder 的完整路径>" --source-version "<当前人工驱动版本说明>" --source "<builder 的一个输入或导入文件>"
```

`--source` 可重复，列出每个影响输出的本地依赖；工具不会扫描 Claude 私有目录，也不会隐式扫描或执行 builder 的导入。builder 入口、本工具和项目 `workflow-definition.json` 自动纳入完整字节哈希。运行中后端的 release/source fingerprint 另外绑定并复核；`--source-version` 是操作记录标签，不替代这些实际身份。

准备成功会给出 `ticketPath`、stage、session、attempt、fingerprint 及 builder 哈希，同时在项目固定的 `.runtime/manual-driver-guard/` 建立该 session 的排他 lease。不同输出目录或不同 builder 不能为同一个 session 获得第二把锁。锁不会因时间到达、进程退出或恢复而自动抢占；这不延长研究请求的原有截止时间。

随后用该固定版本 builder 生成独立 draft 文件。工具本身不执行 builder，不为人工 API 生成或修复科学答复。一次调用只投递一次：

```powershell
node .\tools\manual-driver-guard.mjs submit --ticket "<准备结果中的 ticketPath>" --response "<完整 draft JSON 路径>"
```

提交复核完整原请求、结构化 metadata 和 `REQUEST_BINDING`、当前后端活跃 attempt、用户暂停/取消状态、relay 活跃等待、截止时间、已冻结源码以及现有答复。结构化 stage 优先读取，但任何来源冲突都拒绝；不从答案正文、lossless payload 或文件名推测 stage。响应中声明的 stage/session/attempt/fingerprint 也必须一致，原始答复字节保持不变。

投递前先写持久的单次提交 claim，再把完整答复暂存于同卷 outbox 的隐藏文件，最终以不可覆盖的原子 hard link 发布为 relay 期待的 `resp-数字.txt`。相同 ticket 的并行消费者只允许一个获得提交 claim。已有 outbox 或 done 答复均拒绝覆盖。无论成功、失败还是结果未知，都不会自动再发一次。

成功返回 `deliveredToRelay: true` 只表示本地投递成功，`scientificAcceptance` 永远是 `false`。需查看后端原有记录确认后端是否接受，不可把投递、代码运行成功或格式通过当作科学通过。

## 安全停止与锁释放

身份、请求、builder、依赖或后端版本变化时，工具立即停止投递并保留 draft、ticket、claim 及原请求。先停止持有旧版本代码的消费者，检查变化原因；不得通过删除 claim、续额度或继续旧循环绕过拒绝。

仅在确认旧消费者已停止后，显式释放本地 lease：

```powershell
node .\tools\manual-driver-guard.mjs release --ticket "<ticketPath>" --reason "旧消费者已停止；已核对原请求和源码变化，保留原答复与提交记录。"
```

释放只删除这一把本地协作锁，并追加原因记录；不删除答复、ticket、claim、研究证据，不暂停或继续后端任务。release 与 submit 竞争同一个不可覆盖 claim 文件；尚未开始投递时，释放动作写入 `release_without_publication`，阻止仍在旧预检中的消费者稍后投递，这不表示发生过研究调用。已有提交 claim 且没有消费者结束记录、所属进程仍存活时，工具拒绝释放。进程异常退出后也只在显式释放动作中检查，不自动抢占。新准备仍须针对明确的当前请求，不复活已过期或已消费请求。完整 ticket 先保存再建立 lease，创建竞争或崩溃可能留下未取得锁的 ticket；它不能用于提交。

此工具不会创建、暂停或取消研究任务。“安全停止”指本工具停止投递；若另有已获授权运行的后端任务，仍应使用原有用户停止动作控制它。

## 保护边界与离线验证

现有 relay 通过文件等待答复，不能把“最后一次只读核对”与后端状态提交做成同一事务。核对后极短时间内发生的用户取消、HTTP 断开或源码修改，仍以应用后端不可变 attempt、deadline 与科学验收规则为最终依据。工具不宣称消除此边界；明确未知结果并不重试。文件哈希验证也不等于证明 builder 按指定源码生成了科学正确答复。

未修改的旧消费者可绕过 lease；这是本机合作工具，不是对同一用户进程的安全沙箱。所有影响 builder 的本地依赖都应显式列入 `--source`，动态外部输入不能由这个工具自动证明被冻结。

离线测试只在系统临时目录使用合成请求，不启动真实应用服务，不调用模型，不操作已有研究：

```powershell
node --test .\tools\tests\manual-driver-guard.test.mjs
```

夹具覆盖普通 Ledger、meta 冲突、错 session、过期 fingerprint/attempt、用户暂停、孤儿 inbox、并发 prepare/submit、builder/依赖/后端版本变化、最终核对期间变化、原字节发布、重复投递以及 CLI 拒绝未知动作。只读状态适配器也验证仅使用 GET。
