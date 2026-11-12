# 隔离实例工具（M1）

`deploy.mjs` 与 `services.ps1` 由 `.codex-tmp/adverse-synthesis-deployment-20260923/` 下的同名脚本参数化而来。旧脚本在一个已存在的运行根上逐文件覆盖，并写死了端口、中文路径和旧指纹；这里改为每次部署一个**新的**实例目录，所有位置与端口都经参数传入。

## deploy.mjs

```
node tools/lightweight/instance/deploy.mjs deploy --target=<实例目录> [--commit=<rev>]
     --frontend-port=5177 --backend-port=8791 --relay-port=9806
     [--app-data=<源目录>|none] [--exclude=<相对路径>]... [--models=relay|empty|none]
     [--workspace=rebase|keep] [--skip-build]
node tools/lightweight/instance/deploy.mjs verify --target=<实例目录>
```

- `--commit` 缺省为 `refs/heads/lightweight-flow` 的 HEAD。实例目录必须位于 `<repo>/output/` 内，且不存在或为空；`app-data/` 与 `output/readability-validation-20260921/` 一律拒绝。端口 5174–5176、8788–8790、9803–9805 一律拒绝。
- 源码：`git -c core.autocrlf=false -c core.eol=lf archive --format=tar <commit>`，由脚本内置的 tar 解析器解出（拒绝链接、绝对路径、`..`）。解出后逐文件按 git blob sha1 与 `git ls-tree -r -l` 核对，并核对 tar 全局头中的提交号。
- 依赖：`node_modules`、`server/node_modules` 建为指向源仓库同名目录的 junction，与 2026-09-21 的隔离实例 `output/readability-validation-20260921` 做法相同（该实例两处均为 junction，已核实）。
- 唯一的源码改动：`shared/local-runtime.json` 只改三个端口，其余键原样保留，并用实例自带的 `validateLocalRuntimeProfile` 校验。差异写入 `.lightweight-instance/local-runtime.override.diff`。
- 模型登记：`--models=relay`（缺省）写一条 `codex-live`，`baseUrl` 指向本实例中继端口，**不含任何密钥**；`empty` 写 `[]`；`none` 不写（`release-browser-smoke.mjs` 要求无 `data/models.json`）。注意：无 `data/models.json` 时后端回退到 `data/models.example.json`，其中 `codex-live` 指向 9803，仅作显示，冒烟脚本的浏览器守卫会拦下一切非白名单写入。
- app-data：`--app-data=<源>` 为逐文件**复制**（`copyFile`，不建链接），缺省排除顶层 `model-key.bin`，另按文件名模式排除疑似密钥文件；复制后对源与副本各自重算 sha256 逐一比对，并对文本类文件扫描凭据特征（命中即删除该副本文件并失败）。清单格式与 M0 `data-manifest-*.tsv` 相同（`<路径>\t<字节>\t<sha256>`，JS 默认排序），另按顶层目录给出子清单 sha，便于与 M0 登记直接比对。
- `--workspace=rebase`（缺省）：把副本中 `settings.json`、`settings.json.bak` 的 `workspacePath` 改为 `<实例>/research-workspace`，避免实例向源仓库的 `research-workspace` 写入；前后 sha 与原值记入部署记录。这是复制后唯一的数据改动。
- 构建：在实例内以 `node <npm-cli.js> run build` 执行（环境中去掉 `PORT`、`NODE_TEST_CONTEXT`），日志 `build.log`。
- 指纹：记录三个值——导出树原样（pristine）、改端口后（expectedAfterOverride）、构建后（built），并把同一提交再导出一次到 `.lightweight-instance/expected-tree`、只替换 `local-runtime.json` 后重算（rederived），要求 built = rederived，然后删除该临时树。另跑实例自带的 `release-contract.mjs --check-build`。
- 记录：`<实例>/.lightweight-instance/deploy-record.json`（以 `wx` 写入，不覆盖）。

### local-runtime.json 覆盖为何改变指纹

`tools/release-contract.mjs` 的 `RELEASE_SOURCE_ROOTS` 含 `shared`，`.json` 属于源扩展名，因此 `shared/local-runtime.json` 计入 `sourceFingerprint`，进而改变 release `fingerprint`。实例指纹因此必然不同于提交本身的指纹；`workflowFingerprint`、`capacityFingerprint`、`sourceFileCount` 不变。生成物（`shared/release-contract.generated.*`、`server/src/generated/releaseContract.generated.ts`）不计入指纹，由构建按改后的树重新生成。

M1 实测（C2 = b694284）：

| 项 | 值 |
| --- | --- |
| C2 提交内生成物记载的指纹 = 导出树原样重算 | `0b3fdb20c60b38c71738eadbed7d5aff8d6a81ce02419183d65b406063233849` |
| 端口 5177/8791/9806 覆盖后重算 = 构建后 = 二次导出加覆盖重算 | `e47c2231dbff7545ba21bf5d917a7277be9318cc4f9aab1513dc8cc1fe59405d` |
| sourceFingerprint 原样 → 覆盖后 | `3444fe2e…` → `8a12eda2…`（357 个源文件不变） |
| local-runtime.json sha256 原样 → 覆盖后 | `4e6ad8b7…` → `be7a91e0…` |

### 已知副作用

依赖目录是 junction，`vite build` 打包 `vite.config.ts` 时会在 `node_modules/.vite-temp/` 写入并随即删除一个临时文件，因此**源仓库** `node_modules/.vite-temp` 的目录时间会变（M1 实测：目录为空，只有 mtime 变化）。部署记录中的 `sharedDependencyProbe` 如实记录这一变化（`unchanged: false`）。

## services.ps1

```
powershell -NoProfile -ExecutionPolicy Bypass -File tools\lightweight\instance\services.ps1 -Action start|status|stop|config -InstanceRoot <实例目录>
```

- Windows PowerShell 5.1；文件为带 BOM 的 UTF-8，正文只含 ASCII，中文路径只经 `-InstanceRoot` 传入。不使用 `start_autophysicist.bat`。
- 端口取自实例自己的 `shared/local-runtime.json`，并与部署记录核对；受保护端口直接拒绝。
- start：三个端口均未监听、无命令行含实例根的 node 进程、`--check-build` 通过且指纹等于部署记录，才依次启动 backend（cwd=`server`）、relay（`--runtime=<实例>\app-data\live-api\codex`）、frontend（`stable-frontend.mjs --expected-release`）；每个角色等待健康端点就绪，核对 projectRoot、指纹（backend 另核 PID），再核对该 PID 就是端口监听者。PID 写入 `.lightweight-instance/services/started-processes.json`。
- stop：只停止启动记录中三个角色所绑定的同一原生进程句柄；先核对 PID、创建时间、命令哈希、入口和监听者，全部角色通过后才停止。子进程仅观察，不按 PPID 终止。报告分别列出 `topRolesExitConfirmed` 和 `portsClear`；命令行含实例根的 node 仅是 `rootReferenceNodeCandidatesAfter` 观察候选，不证明它是本实例服务，也不授予终止权限。旧 `instanceNodeProcessesAfter` 保留兼容，并有非 ownership 说明。未知候选或未清除的子进程观察仍使保守的 `clean=false`；不保证整个进程树已清理。最后写 `services-stopped-<时间>.json`，并把启动记录改名归档。
- status：只读，列出监听者、健康端点摘要及命令行提到实例根的 node 观察候选；候选不是已确认的残留服务。

### -ServiceConfig（M8，盲测实例）

```
powershell -NoProfile -ExecutionPolicy Bypass -File tools\lightweight\instance\services.ps1 -Action start -InstanceRoot <实例目录> -ServiceConfig <实例目录>\.lightweight-instance\blind-services.json
```

- 配置文件由 `tools/lightweight/blind/prepare-run.mjs prepare` 写出：`environment` 为三个服务进程设置的环境变量（名称须为 `AP_` 开头的大写形式，拒绝 `AP_LIVE_RELAY_RETENTION_*`；run-01 为 `AP_LIGHTWEIGHT_FLOW=1`、超时链 90/95/100 min 与中继密钥变量 `AP_BLIND_RELAY_API_KEY=local-human-relay`；2026-09-27 起新准备的实例另有中继结束原因旁路的开关 `AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1`，见 `docs/lightweight/blind-procedure.md` 第 5 节），`relay` 为中继的 `--model`、`--name`、`--runtime`（runtime 须在实例根之内）。
- 给出配置时，启动前从进程环境中删除全部 `AP_LIVE_RELAY_RETENTION_*`（盲测不设保留期，中继归档全部保留）。启动记录 `started-processes.json` 增加 `serviceConfig`（文件、sha256、环境变量与取值、被删除的变量、中继参数）。
- 不给配置时与 M1 完全相同（中继 `--model=codex-live`、runtime `app-data\live-api\codex`，环境不变）。
- 校验只在 start 时进行；stop 与 status 不读配置。M8 未启动任何服务：解析逻辑经语法树抽出 `Get-ServiceConfig` 单独核对（默认值、合法配置、保留期变量、小写变量、实例外 runtime、带引号的模型名各一例）。
- `-Action config`（M8 审查第 2 批）：不启动任何进程。按 start 的同一套规则解析端口与配置，在本 PowerShell 进程内设好环境（start 在启动服务前做的同一步，`Set-ServiceEnvironment`），然后打印服务将继承的各变量取值、被删除的保留期变量、剩下的保留期变量（应为空）、`PORT` 是否仍在，以及中继命令行（`Get-RelayArguments`，与 start 共用）。`server/tests/lightweight/blindDeployment.test.ts` 在假实例上运行它：run-01 配置的正例，配置中的保留期变量、非 `AP_*` 变量与实例外 runtime 的反例。

### M1 中发现并修正的问题

`Start-Process` 带重定向时以 `bInheritHandles=TRUE` 调用 CreateProcess，服务进程会继承调用方的全部可继承句柄；调用方若捕获输出（例如 `$out = & powershell.exe -File services.ps1 ...`），要等服务退出才读到 EOF，表现为 start 挂起（首次实测挂起 364 s，直至 stop）。只清除 std 句柄的继承标志经实验无效；现做法是在启动前清除本进程除 stdin 外所有句柄的继承标志（`inheritableHandlesCleared` 记入启动记录），实测 start 在 4–7 s 内返回。

## 与浏览器 QA 的关系

- `tools/release-browser-smoke.mjs` 只接受全新克隆（无会话、无 `data/models.json`、app-data 为空）。带 app-data 副本的实例上它会在任何写入之前拒绝；要得到真实结果，另用 `--app-data=none --models=none` 部署一个空实例。
- `tools/v4-original-ui-qa.mjs` 写死 5173/5174 与会话，只能复制后参数化使用（M1 的副本在 `output/lightweight-impl/M1/qa/scripts/`）。
- `tools/v4-request-controls-browser.mjs`、`tools/v4-restoration-pdf-qa.ts` 不连端口，从实例目录内运行即针对该实例的构建与源码。
