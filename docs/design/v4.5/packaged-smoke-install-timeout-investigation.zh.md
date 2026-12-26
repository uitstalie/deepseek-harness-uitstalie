# 打包 smoke `/desktop-smoke-install` 120 秒超时插桩调研

[English](packaged-smoke-install-timeout-investigation.md) | 中文

状态：调研/诊断已完成，仅取证；无代码、超时阈值或交付产物改动；待决定事项未批准；附带缺陷待用户决定｜2026-12-26｜任务 `task-fa10a0038979202c`。调查完成不表示产品修复或验收通过；文中候选方向均未批准、未实施。

## 背景与交付产物

首次正式打包整链中，NSIS 与 Office 等前置阶段通过，`smoke-packaged-runtime` 在 `/desktop-smoke-install` 触发 120 秒客户端超时（`TimeoutError`），整条命令 exit 1；此前对同一交付产物单独重跑曾 exit 0（该次未加载 `.env.windows` 包装环境）。为定位超时，2026-12-26 10:15:50Z–10:58:49Z（Asia/Shanghai 18:15–18:58）在不改产品源码、120 秒超时、断言与交付产物的前提下做了只写日志的临时插桩复现；本次样本不足以区分环境差异与运行方差，只记录加载正式包装环境后基线 run-01 直接复现超时这一事实。

交付产物是 `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/deepseek-harness-0.4.0-alpha.2-win-x64-unsigned.exe`（0.4.0-alpha.2，unsigned，366,137,268 B，校验和 `de3271d3525fbe3df3e91549dacf0102c5cc988bb4a60b2857b12fbe5d2282ed`，构建源为合并 upstream `master` 后的 `cli-desktop` 提交）。实验后复核该 exe 的大小与校验和不变。

基线 run-01 直接执行未修改的 `apps/desktop/scripts/smoke-packaged-runtime.ts --unsigned`，只在外层 `fetch` 预加载计时。插桩样本把原 `win-unpacked/resources/app.asar` 解包到 `.dsh/scratch/smoke-diag/runtime-extract` 的临时副本（原文件只读），只在副本的四个已编译 `lib/index.js` 中加入只写日志的探针：`@deepseek-ai/dsh-plugin-manager`、`@deepseek-ai/dsh-hmr`、`@deepseek-ai/dsh-app-boot`、`@deepseek-ai/dsh-bundled-plugins`；诊断驱动仍调用未改动的 `smokePreparedRuntime()` 与原始未修改的 `DeepSeek Harness.exe`，只补出临时副本的 `runtime` 布局目录。原始 `app.asar`、已交付 `dsh` 运行时与产品源码均未写入。

环境构造复用 `loadDesktopPackageEnvironment('win32', process.env, APP_ROOT, { unsigned: true })` → `desktopElectronBuilderEnvironment(env, true)` → `withoutWindowsSigningEnvironment` → `withoutDesktopUploadCredentials`，与 `package-target.ts` 的 win-x64 `--unsigned` 一致，并加载正式 `.env.windows` 包装环境。实际进入 smoke 环境的 `.env.windows` 键为 5 个：`DSH_DESKTOP_AUTO_UPDATE_ENV`、`DOWNLOAD_TEST_ORIGIN`、`DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN`、`DSH_DESKTOP_MANDATORY_UPDATE_CONFIG`、`DOWNLOAD_TEST_RELEASE_ID`；`DSH_DESKTOP_WINDOWS_COMPRESSION_LEVEL` 被 `withoutWindowsSigningEnvironment` 在正式路径同样剔除，不是加载遗漏。每次 run 使用 smoke 自身新 mint 的临时 `dsh-scratch-home-*` 与临时 native cache，未安装到真实 profile，未改系统或杀软设置、未杀无关进程。

## 有效整链样本

本记录把到达 `/desktop-smoke-install` 且未遇到诊断驱动错误或 rename EPERM 等其他失败的 run 计为有效整链样本；在加载正式 `.env.windows` 包装环境的同一环境下共 6 次：

| run | 模式 | 整命令 exit | 整进程 wall | `/desktop-smoke-install` fetch | 安装结果 |
|---|---|---:|---:|---:|---|
| run-01-baseline | 基线，未修改交付产物 | 1 | 257.95 s | 120,004.5 ms，`TimeoutError` | 120 秒超时 |
| run-04-instrumented | 插桩 | 1 | 293.23 s | 120,014.7 ms，`TimeoutError` | 120 秒超时；pnpm 已 exit 0，最后主机事件为 `reload.begin` |
| run-07-instrumented | 插桩 | 0 | 229.28 s | 102,140.8 ms，HTTP 200 | `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"` |
| run-08-instrumented | 插桩 | 0 | 237.56 s | 83,502.2 ms，HTTP 200 | `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"` |
| run-09-instrumented | 插桩 | 0 | 200.52 s | 69,123.2 ms，HTTP 200 | `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"` |
| run-13-instrumented | 插桩 | 0 | 245.63 s | 75,523.0 ms，HTTP 200 | `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"` |

6 次中 2 次被 120 秒客户端超时截断（`AbortSignal.timeout(120_000)`），4 次返回 HTTP 200 且 smoke 整命令 exit 0，install fetch 为 69,123–102,141 ms（中位数 79,512.5 ms）。这 4 次返回的 installBundle JSON 均为 `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"`，因此只记为“4 次返回/exit 0、其中安装结果 reported failed”，不能记为 4 次安装成功或全绿。通过样本最大 102.1 s，距 120 s 只余 17.9 s。

## 超时样本的定位与边界

run-04 的精确时间线（相对 `/desktop-smoke-install` 的 fetch 起点）：

| 相对时间 | 事件 |
|---:|---|
| +0 | `fetch.start` 在 10:27:11.935Z；`install.enter` 在其后约 5 ms |
| +1.064 s | `registry.end`（1,017.75 ms） |
| +17.897 s | `pnpm.child.exit`（子进程 16,829.4 ms，exit 0）；`install.runPnpm.end` 在 +17.957 s |
| +18.010 s | `publishAndReload.begin` |
| +18.011 s | `reload.begin` |
| +18.011 s 至 +120.015 s | 没有 `reload.end`、`hmrReconcile.end` 或 `install.settled`；10:29:11.950Z 由客户端 `TimeoutError` 中断，fetch 总计 120,014.7 ms |

因此 pnpm 在 install 开始后约 18 秒已 exit 0，之后约 102 秒全部落在 `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` 的激活重算调用链内，直到 120 秒客户端超时。基线 run-01（交付产物原样，仅外层 fetch 计时）也在 `fetch.start` 后 120,004.5 ms 被 `TimeoutError` 中断（10:17:53→10:19:53），说明超时不是插桩造成。

边界：run-04 运行时 app-boot/bundled 探针尚未加入，超时当次不能把耗时细分到 `readProfilePatchLayers` 与 `hmr.reconcileProfile` 内部各子阶段的毫秒归属；超时样本只能证到 `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` 调用链这一层。下文通过样本的细分显示这条链内约 71%–74% 是 `ensureDefaultBundledPlugins` 的重复校验/重物化，超时那次极可能是该慢步骤进一步放大，但超时当次没有直接捕获该子阶段的时间戳，不能把通过样本的占比当作超时样本的实测占比。

## 通过样本的阶段耗时

`/desktop-smoke-install` 一次完整 fetch 的阶段拆解（毫秒）如下。run-07 在 app-boot 的 `haVerified`/bundled 细分探针生效前运行，部分小项为“—”，主阶段齐全。

| 阶段（真实 await/同步调用边界） | run-07 | run-08 | run-09 | run-13 |
|---|---:|---:|---:|---:|
| **install fetch 总耗时** | **102,140.8** | **83,502.2** | **69,123.2** | **75,523.0** |
| `installBundle` → `change` 取 profile 写锁 | 约 10–30 | 约 10–30 | 约 10–30 | 约 10–30 |
| `readRestoredFiles`（package.json/pnpm-lock.yaml） | 20.6 | 22.4 | 18.3 | 22.9 |
| `registryPlan` ← `readProfileRegistry`（`pnpm config get registry` 子进程） | 859.7 | 1,232.1 | 641.2 | 674.9 |
| `runPnpm(['add', <local plugin>])` 子进程 exit（全部 exit 0） | 15,699.7 | 14,391.7 | 13,182.9 | 16,097.3 |
| `resolveAndInstallRequirements`（missing=0） | 6.5 | 5.0 | 7.4 | 5.7 |
| `selectBundle`（写 profile manifest） | 43.8 | 33.8 | 33.9 | 35.9 |
| `reload.begin` → `readProfilePatchLayers` 返回 | 52,834.8 | 49,522.5 | 40,952.6 | 41,696.1 |
| 其中 `loadProfileDirectory → ensureDefaultBundledPlugins`（pnpm add 后第一次） | —（未细分） | 49,429.7 | 40,884.5 | 41,604.6 |
| `hmr.reconcileProfile` 总（含 readProfilePatches、compare、planReplacement、recompose） | 16,324.3 | 18,146.6 | 14,123.7 | 16,833.3 |
| 其中 `recompose.computeLatestResolution`（内部再调 `loadProfileDirectory`） | 5,739（同期后台 reconcile 另有一次 5,466） | 6,855 | 4,924 | 6,649 |
| `recompose.entryUpdate`（应用新 generation） | 1,387.2 | 1,612.2 | 1,758.6 | 1,563.2 |
| install fetch 内 `ensureBundled` 调用次数 / 合计 | —（探针未含） | 3 次 / 61,591 | 3 次 / 50,260 | 3 次 / 53,631 |

通过样本的绝对大头是 `ensureBundled` 的累计耗时：install fetch 内共 3 次（pnpm add 后首次激活 1 次，`hmr.reconcileProfile()` 内 2 次）。run-08 为 61,591 ms / 83,502 ms（74%），run-09 为 50,260 ms / 69,123 ms（73%），run-13 为 53,631 ms / 75,523 ms（71%）；run-07 的探针未包含该合计。其余可复核事实：`registryPlan`/`readProfileRegistry` 0.64–1.23 s，`runPnpm(['add', local plugin])` 13.18–16.10 s 且全部 exit 0，`resolveAndInstallRequirements`（missing=0）约 5–7 ms，`selectBundle` 34–44 ms，`hmr.reconcileProfile` 总计 14.12–18.15 s，`recompose.entryUpdate` 1.39–1.76 s；registry 与 pnpm 都不是超时来源。

### 重复整树校验与重物化

源码与实测一致表明：`loadProfileDirectory()` 每次都会调用 `ensureDefaultBundledPlugins()`；后者对 8 个内置插件逐个 `verifyBundledPluginTarball`（8 个 tarball 合计约 27 MB）与 `hasVerifiedMaterialization`，后者再次 verify tarball 并对 profile 下已物化树调用 `digestMaterializedTree` 做全量 SHA-512 摘要。每次调用都会遍历并读取约 1.77 万个文件/目录条目、约 110 MB 的已物化树；run-08/09/13 的首次 8 个树摘要中，探针在文件分支实测 15,690 个普通文件、合计 109,812,274 B（约 110 MB）。

以 run-08 激活期第一次 `ensureDefaultBundledPlugins` 为例（10:45:04→10:45:53，49,429.7 ms）：`changed=0`（marker 无变化）仍对 8 个插件重新 `tar.exe` 解包并放置，然后第二次做全树摘要。源码中 `verifiedMaterializations` 是进程内记录；`pnpm add` 会改写/重链 profile 下这些内置插件的目录，随后第一次 `hasVerifiedMaterialization` 读到的树摘要与记录不一致，于是即使 `changed=0` 也重新物化。事件顺序与缓存实现支持这一解释；本次没有对每个目录做前后逐文件 diff。

首次重读/重物化（`reload.begin` → `readProfilePatchLayers` 返回）实测 40.95–52.83 s，其中首次 `ensureDefaultBundledPlugins` 自身 40.88–49.43 s（run-08/09/13）；`hmr.reconcileProfile()` 内又调用两次 `loadProfileDirectory → ensureDefaultBundledPlugins`，每次 4.3–6.1 s（受 OS 文件缓存加速），加上 `recompose` 与 `entryUpdate` 后 `hmr.reconcileProfile` 总计 14.12–18.15 s。这些是结构性开销与慢路径的实测证据，不等同于证明 120 秒阈值不够；超时样本未细分到该子阶段。

## 附带发现与其他失败模式

### 未计入 6 次分布的样本

以下 run 没有进入 6 次有效整链分布：

| run | exit | wall | 情况 |
|---|---:|---:|---|
| run-02-instrumented-setup-fail | 1 | 17.6 s | 诊断驱动布局缺少 `runtime-extract/runtime` 兄弟目录导致人工 setup 失败；补 junction 后修正，非产品失败 |
| run-03-instrumented | 1 | 166.2 s | 已到 install，pnpm add 在约 7.15 s 改写 `package.json` 时遇 `EPERM: rename package.json.<n> -> package.json`，install 结果 `failed/install`；非 120 秒超时 |
| run-05/run-10/run-11-instrumented | 1 | 35.6 / 33.4 / 21.1 s | 启动期 `materializeTarball` 遇 `EPERM rename`（token-calculator 或 models），未到 install |
| run-06-instrumented | 0 | 227.9 s | app-boot `entryUpdate` 探针变量作用域写错，人为把 install 结果变成 failed；修正后 run-07 起正常，该次计时仅作参考 |
| run-12-instrumented | 1 | 149.9 s | 已到 install（fetch 37.06 s 返回 HTTP 200、`application:"failed"`），随后激活期 `ensureDefaultBundledPlugins → materializeTarball` 遇 `EPERM rename`；未超时 |

实验期间在这台机器的 `%TEMP%` 下共观察到 4 次 `materializeTarball` 的 rename EPERM（run-05/10/11 启动期、run-12 激活期）与 1 次 pnpm 的 rename EPERM（run-03）；可能来自外部扫描或索引一类的文件占用，但未证实具体来源，本次未改杀软或系统设置。它会在启动期或激活期快速失败（启动期 host fatal，或 HTTP 200 + `application:"failed"`），与“卡满 120 秒”是不同的另一失败模式，不归因于 120 秒超时；是否评估有界重试、延迟或错误诊断属于待决定事项，未实施。

### smoke 只检查 HTTP 与路由造成的假阳

run-07/08/09/13 的 `/desktop-smoke-install` 返回 HTTP 200，但 JSON 为 `application:"failed"`、`stage:"enable"`、`error.code:"operation-error"`，诊断文本为 `dsh: warning: 1 entry did not activate` 与 `home-backup (@deepseek-ai/dsh-home-backup): HomeBackupError: home-backup: refusing destination "<scratch-home>\dsh-backups": it must be an absolute directory outside the harness home and must not contain it`。`apps/desktop/scripts/smoke-runtime.ts` 只检查 `installation.ok`、随后 `/desktop-smoke-installed` 的 HTTP 200 与文本 `installed plugin ready`，不检查返回 JSON 的 `application` 或状态；新插件实际已启动，所以该路由仍 200，整条 smoke 仍 exit 0。这里是测试断言的假阳与 smoke 环境的 home-backup 目标配置问题，不是本次插桩造成；本次未修改断言、环境配置或 home-backup 校验。

### home-backup 拒绝临时 scratch 目标

`home-backup` 要求备份目标必须是 harness home 之外的绝对目录且不能包含 harness home。smoke 每次 mint 的临时 `dsh-scratch-home-*` 内传入 `<scratch-home>\dsh-backups` 作为目标，于是被拒绝，导致上节的 installBundle `application:"failed"` 与 `stage:"enable"`。这是环境配置问题，不是安装成功；是否修改 smoke 目标配置或断言由待决定事项记录。

## 结论边界与待决定事项

- 实测结论：同环境有效整链 6 次中 2 次被 120 秒客户端超时截断，4 次在 69.1–102.1 s 返回 HTTP 200 且整命令 exit 0，但这 4 次的安装结果均为 `failed/enable`；通过样本最大 102.1 s，距 120 s 余 17.9 s。
- 定位边界：超时样本在 pnpm exit 0 之后卡在 `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` 调用链，约 102 s 后在 120 秒被客户端 abort；超时当次未细分到 `readProfilePatchLayers` 或 `hmr.reconcileProfile` 内部子阶段，不能把通过样本的耗时占比直接当作超时样本的实测归属。
- 结构性发现：registry 与 pnpm 耗时正常；通过样本中 `ensureDefaultBundledPlugins` 在 install fetch 内 3 次累计 50.3–61.6 s（约占 70%–74%），首次重读/重物化 40.9–52.8 s，每次对约 1.77 万个文件/目录条目、约 110 MB 已物化树重新全量校验。这是慢路径的实测证据；它是否足以说明 120 秒阈值“不够”尚无定论，不能只凭这些样本断言阈值不足或根因已修。
- 附带缺陷：smoke 只检查 HTTP 200 与 `/desktop-smoke-installed` 路由导致 `application:"failed"` 仍 exit 0；home-backup 拒绝临时 scratch home 内的备份目标；rename EPERM 是另一失败模式。
- 状态：本次仅取证，保持 120 秒阈值不改，未修改产品源码、断言、配置、交付 exe 或 profile，未提交产品改动；调查完成不等于产品修复或验收通过。待用户决定且均未批准、未实施：(1) 优先考虑修复 smoke 假阳断言（检查返回的 `application`/状态并按失败处理，或修正 smoke 环境的 home-backup 目标配置）；(2) 评估减少每次 profile reload/recompose 的重复全量校验与重物化（含 `pnpm add` 改写的目录、缓存或调用次数）；(3) 单独评估 rename EPERM 的稳定性与诊断，例如有界重试或延迟；(4) 是否调整 120 秒阈值：现有证据不支持直接放松阈值，也不支持在未定位前调整。
- 本记录不改变此前已实施条目的状态，也不改变[插件原子动作审查报告](plugin-atomic-action-audit.zh.md) 的 P2/P3 计数或结论。

## 取证与复核

- 原始证据（未跟踪、未提交）：`.dsh/scratch/smoke-diag/REPORT.md`、`summary.json`、`pass-metrics.json` 与各 `run-*/` 的 `diag.jsonl`、`console.log`、`meta.json`、`env-check.json`；探针脚本与诊断驱动也仅在 `.dsh/scratch/smoke-diag/`。本文只登记可复核的时间、样本与边界，不提交原始日志、脚本或运行机器的绝对路径。
- 调查后复核：`HEAD` 与 `origin/cli-desktop` 同为任务起点提交；`git status --short` 仅 `?? packages/experimental/cua-windows/`，`git diff --stat` 为空；交付 exe 的 366,137,268 B 与校验和不变；原始 `win-unpacked/resources/app.asar` 的修改时间未变，源 `dsh` 中 `dsh-plugin-manager/lib/index.js` 哈希未变。
- 清理：临时 `.dsh/scratch/smoke-diag/runtime-extract`（含解包运行时与 junction）、`inspect` 等临时提取物已删除；`%TEMP%` 下本次运行的 `dsh-scratch-home-*` 与 `desktop-native-smoke-*` 临时目录及本次残留进程已清理（存在历史日期的旧目录未动）。原始 `resources/runtime` 经 junction 只读，删除 junction 后完好。
- 记录范围：本次只写文档；未改产品源码、测试、120 秒阈值、断言、构建产物、profile 或 `packages/experimental/cua-windows/`；未重打包、未覆盖 exe、未提交诊断日志。
