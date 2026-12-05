# Windows 安装包打包记录（2026-12-04，含 fuses 修复）

## 1. 结论

仓库 HEAD [commit] 无法打包：`apps/desktop/scripts/fuses-retry.mjs` 从 `@electron/fuses@1.8.0` 具名导入 `FuseState`，而 1.8.0 入口不导出它，electron-builder 载入打包配置即抛 SyntaxError。

经批准已修复并提交 `[commit]`，重新打包通过：**不带 build stamp 的产物已完整产出并通过全部校验**；带 stamp 的产物（`DSH_DESKTOP_BUILD_VERSION=0.2.3-alpha.4.20261204.1`）正在跑最后一次构建，结果另行回报。

## 2. 修复

| 项 | 内容 |
| --- | --- |
| 依赖 | `apps/desktop/package.json`：`@electron/fuses` 1.8.0 → **2.1.3**（精确锁版本） |
| 锁文件 | `pnpm-lock.yaml` 用仓库钉住的 pnpm **12.21.0** 重新生成，diff 只有 fuses 三处（importers / packages / snapshots），无其他漂移 |
| 提交 | `[commit]` "fix(desktop): read FuseState from a fuses release that exports it"，3 文件 +30/−3，pre-commit lint/whitespace 通过 |

为什么升版本而不是摸 dist：按批准的顺序先查入口。

- 1.8.0 入口 `dist/index.js` 只 `__exportStar(require('./config'))`，运行时导出 `FuseVersion`、`FuseV1Options`、`flipFuses`、`getCurrentFuseWire`；`FuseState` 只在 `dist/constants.js`，入口不导出。
- 2.1.3 入口 `export { FuseState } from './constants.js'`，实测 `Object.keys` = `FuseState, FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire, pathToFuseFile`。
- 2.1.3 的 `FuseVersion.V1`、`FuseV1Options.RunAsNode = 0` 与 1.8.0 一致，`HARNESS_FUSES` 形态不变。
- electron-builder 26.17 自己的 1.8.0 仍然留着（app-builder-lib 独立依赖边），互不影响。

## 3. 新测试（防同类）

`apps/desktop/tests/fuses-retry.spec.ts` 新增 `Electron fuse module linkage`：用 `process.execPath --input-type=module -e` 起**原生 Node 子进程**直接 import `scripts/fuses-retry.mjs`，断言 `HARNESS_FUSES` 可构造为 `{version:'1', 0:true}`。

原来的 spec 拦不住，是因为 vitest 走 Vite 的 CJS interop，缺失的具名导出会变成 `undefined` 而不是报错，模块照样加载、策略断言照样通过。

证明这条测试真的挡得住：拿 1.8.0 的入口做静态具名导入，原生 Node 抛
`SyntaxError: Named export 'FuseState' not found. The requested module ... is a CommonJS module, ...`
——新测试失败路径与此一致。

`pnpm exec vitest run apps/desktop/tests/fuses-retry.spec.ts`：4 passed。

## 4. 不带 stamp 的成功构建（已完成校验）

命令 `pnpm --dir apps/desktop run package:win:x64:unsigned`，**724 s（12 分 04 秒）**，exit 0。

- 路径：`apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/deepseek-harness-0.2.3-alpha.4-win-x64-unsigned.exe`
- 大小：332,935,862 字节（317.50 MB）
- sha256：`6B01CCE1E8E4274EA4E6DE5A04E82DB0B8581EC79F98AD3A4EB997A5FCE15445`
- blockmap：同目录 `.exe.blockmap`，344,029 字节

版本：

- `apps/desktop/package.json` = `0.2.3-alpha.4`（未改）
- 打包入口打印 `desktop package: win-x64 publishes 0.2.3-alpha.4`
- app.asar 内 `package.json` = `0.2.3-alpha.4`
- `dshBuildCommit` = `[commit]`，`dshBuildDirty` = `false`
- `dshDesktopAppId` = `com.deepseek.dsh`——来自本机未跟踪的 `apps/desktop/.env.windows`（`DSH_DESKTOP_APP_ID=com.deepseek.dsh`），不是仓库默认的 `com.deepseek.harness.desktop`；验收 §3 的 AUMID 断言要按前者。

Fuses（真实读取，不是 flip 的返回值）：

- 打包内部 `windows-fuses` 事件：`ok:true, attemptsTaken:1, failures:[]`（一次成功，无需重试）
- 对 `unsigned-artifacts/win-unpacked/DeepSeek Harness.exe` 直接 `getCurrentFuseWire`：`RunAsNode=49`（`ENABLE`）、`EnableNodeOptionsEnvironmentVariable=49`、`EnableNodeCliInspectArguments=49`、`OnlyLoadAppFromAsar=48`、`version='1'`

app.asar 三处字符串抽检（原始字节搜索 + 文件表）：

| 字符串 | 命中 | 位置 |
| --- | ---: | --- |
| `declares no lease class` | 4 | workspace-tools 租约告警文案 |
| `session-search` | 6 | 文件表含 `dsh-experimental-session-search`（bundle 默认启用） |
| `docs/upgrade-guide/v0.2.3-alpha.4/lease-nested-subagent-writes` | 2 | 文件表含 `node_modules/@deepseek-ai/dsh/docs/upgrade-guide/v0.2.3-alpha.4/lease-nested-subagent-writes/guide.md`（1746 字节） |

## 5. 带 stamp 的构建

task 要求“只出新 build stamp”。stamp 不是自动的：`resolveDesktopBuildVersion` 只在 `DSH_DESKTOP_BUILD_VERSION` 存在时采用，否则用产品版本（所以第一次产物名没有 stamp）。按 12-01 的 `0.2.3-alpha.4.20261201.N` 形态，今天应为 `0.2.3-alpha.4.20261204.1`。

第一次带 stamp 构建（682 s）失败，与 fuses 无关：

```
Error: EPERM, Permission denied: '...\targets\win-x64\dsh'   (prepare-dsh.ts rmSync)
runtime payload: pnpm … Command failed with exit code 3221225786   (0xC000013A，子进程被终止)
```

两处指向同一原因：`prepare:runtime` 的负载 smoke 正在用 `targets\win-x64\dsh`，同时 `prepare:dsh` 删除并重写同一棵树，Windows 文件锁导致 EPERM；smoke 的 electron 子进程也因此被杀。两次失败的检查都已留下 events.jsonl。属于既有竞态，未改脚本，直接重跑（此前 4 次运行该阶段都过了）。

重跑正在进行，完成后回报：stamp 产物名/大小/sha256、同样的 fuses 实读、asar 三处字符串、版本字符串。

## 6. 环境偏离（未修，仅记录）

- 宿主 pnpm `12.18.0`，仓库 `packageManager` 钉 `12.21.0`（验收文档 §1 要求 12.21.0）。锁文件已用 12.21.0 生成，但打包内部子步骤仍走 PATH 上的 12.18.0。
- 本机 `apps/desktop/.env.windows` 设了 `DSH_DESKTOP_APP_ID`、更新测试 origin 策略、`DSH_DESKTOP_WINDOWS_COMPRESSION_LEVEL=3`，会进入产物元数据。

## 7. 交付前未做的事

- 没有安装、没有启动安装包（按要求）。
- 没有 push；`[commit]` 只在本地 `cli-desktop`。
