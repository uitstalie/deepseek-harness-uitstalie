---
description: "面向 harness 主目录的定时与按需校验快照：安全目标目录、仅清理归属快照，以及会话、存储与 profile 配置的离线恢复计划与执行。"
kind: "package-reference"
---

# @deepseek-ai/dsh-home-backup

[English](README.md) | 中文

## 概述

`dsh-home-backup` 按固定间隔或按需把 harness 主目录的持久数据复制到 `$DSH_HOME` 之外的目录，并保留有限份快照。格式 2 新快照记录所选条目、profile 配置、可选凭据，以及逐文件大小、`SHA-256`、角色与目录完整性元数据。每个写入都校验目标目录；保留清理与卸载清理共用同一套归属判定。`home_backup` agent 工具与包根原子覆盖立即快照、列表、校验、恢复计划与离线恢复执行。

## 目录

- [使用本包](#use-this-package)
- [home 清单](#home-inventory)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 快照内容

快照递归复制每个配置的主目录条目，然后复制每个 `profiles/<name>` 目录的已知配置文件：`package.json`、`pnpm-workspace.yaml`、`cordis.yml` 和 `cordis.patch.yml`。profile 的依赖与构建产物被排除在外，因为它们可以重新安装。`manifest.json` 记录快照名、创建时间、来源主目录、已复制条目及其文件数与字节数、是否包含凭据、顶层主目录清单以及完整性元数据：每个普通文件的字节数、小写 `SHA-256` 与角色（`entry`、`profile-config` 或 `credentials`），以及每个目录。manifest 与完整性元数据在暂存目录重命名到最终位置前最后写入。所选源目录树若包含符号链接、junction 或特殊文件，会显式拒绝，而不是复制可能逃出快照或恢复目标的链接。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `destination` | `<用户主目录>/dsh-backups` | 存放快照的目录，必须位于 `$DSH_HOME` 之外 |
| `intervalMs` | `1800000` | 快照间隔（至少一分钟） |
| `initialDelayMs` | `30000` | 第一份快照前的延迟；`0` 表示挂载即快照 |
| `retain` | `24` | 保留的归属快照份数（含最新一份） |
| `paths` | `["sessions", "storages"]` | 完整复制的主目录相对条目 |
| `profileConfig` | `true` | 复制每个 profile 的配置文件 |
| `credentials` | `false` | 复制 `.credentials.yaml`；仅当目标目录受保护时开启 |

目标目录在挂载时和每个公开原子内部都被强制校验。它必须是绝对路径且不含 `..` 段或 NUL；它解析后的拼写以及经最近存在祖先 `realpath` 规范化后的拼写，都既不能等于、位于或包含 Harness 主目录。经符号链接、Windows junction、盘符或分隔符、大小写别名解析进主目录的路径，都会在创建任何目录、复制文件、重命名目录或删除条目之前被拒绝。主目录外的合法同级目录（包括经目录链接指向主目录外规范路径的目录）与默认目标目录仍可使用。挂载时目标目录不安全会显式失败，不会创建定时器或租约。

每次运行先把快照写入唯一的同级暂存目录，再重命名到最终位置，因此目标目录不会暴露写了一半的快照。定时与手工运行在进程内共享同一个目标目录队列：并发运行串行执行，失败的运行只清理自己的暂存目录，时钟映射到已存在快照名的运行以 `HOME_BACKUP_SNAPSHOT_EXISTS` 失败，且不会替换已有快照。手工 `backupNow` 排在在途定时或手工运行之后；定时触发若在运行期间到达，则跳过而不重叠。新快照落盘后执行保留策略，只删除超过份数的最旧快照，且这些快照必须经共享归属判定确认属于本插件与当前 Harness 主目录：真实、非链接的 `snapshot-*` 目录，带普通、可解析的 manifest，格式为 1 或 2，名称与目录一致，记录的 home 规范化后等于当前 home。异属主目录的快照、损坏或缺失的 manifest、没有有效 manifest 的同名目录、暂存目录、无关文件，以及符号链接或 junction 目录永远不会被删除，也不计入可保留的归属快照。格式 1 快照在清理与保留上仍属本插件，但内容无法校验：列表报告 `legacy-unverified`，校验报告 `unverified-legacy`，恢复拒绝执行。

主目录与默认目标目录在挂载时解析：挂载了环境原子时取 `ctx.systemEnvironment.dshHome()` / `homeDir()`，否则回退宿主原生的 `resolveDshHome()` / `os.homedir()`。因此固定的环境原子能在测试里同时固定两条路径，而裸挂载在没有分支层时也照常工作。

本包保留为 `@deepseek-ai/dsh-uitstalie-home-backup` 自研内置插件 bundle 的内部包。Web 与 Desktop profile 默认安装并选中该 bundle；Headless、ACP 与 SDK profile 不默认安装。本包没有设置表单，因此配置保持仅 YAML，位于 profile `cordis.patch.yml` 的 `home-backup` 行；bundle 的插件页是带开关与 Remove 的标准详情页。该 bundle 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]` 依赖边：FWK core 提供 `systemEnvironment` 时复用它，服务不存在时保持上述宿主原生兜底。停用或移除 bundle 会卸载该行并清除定时器；重新开启或重新安装会恢复定时快照。

卸载清理默认保留备份目标。bundle 的 `dsh.bundle.externalCleanup` 声明解析 `home-backup` 行的 `destination` 字段，把经校验的快照作为独立的外部清理项提供；只有显式选择才会删除经与保留清理相同的共享归属扫描确认的条目。该扫描接受真实 `snapshot-*` 目录，其普通 `manifest.json` 记录 `format` 为 1 或 2、相同目录名，以及规范化后等于本 Harness 主目录的 home；格式 1 快照仍可移除，本版本创建的格式 2 快照也符合条件。目标目录本身、其他主目录的快照、损坏的 manifest、暂存目录、无关文件、符号链接或 junction 目录、用户主目录、会话、存储、工作区记录、`.dsh` 数据与 profile 配置都不会被删除。`plugin-packages/` 下 profile 自有的 tarball 副本是另一个可选清理项。

### 工具与代码入口

宿主存在 `tools` 注册表时，插件注册一个面向模型的工具 `home_backup`。其动作包括 `snapshot`（按配置的选择集与保留份数立即备份）、`list`、`verify`、`restore_plan` 与 `restore_execute`。工具使用已挂载插件解析出的主目录、目标目录、选择集与保留份数创建快照；列表、校验与恢复针对同一主目录和目标目录运行。`restore_plan` 只读，返回精确操作、待创建目录、冲突和 `planDigest`；`restore_execute` 必须提供该已审阅的 `planDigest` 以及相同的快照与选择集，重新校验快照与目标，并拒绝恢复当前运行中 harness 占用的主目录，错误会指向离线入口。结果是 JSON 文本，包含名称、状态、路径、计数、哈希与摘要，从不包含文件字节或凭据内容。

每个操作也都是稳定的 `@deepseek-ai/dsh-home-backup/operations` 子路径导出，其他壳无需工具注册表即可调用：`snapshot`、`backupNow`、`runBackup`、`listSnapshots`、`verifySnapshot`、`planRestore`、`executeRestore`、`executeRestoreWithDigest`、`executeOfflineRestore`、`pruneSnapshots`、`scanOwnedSnapshots`、`inspectSnapshotDirectory`、`isOwnedSnapshotDirectory`、`assertSafeBackupDestination`、`isUnsafeBackupDestination`、`canonicalizeBackupPath`、`probeHomeUsage`，以及带稳定错误码的 `HomeBackupError` 类。底层原子仍可单独调用：`runBackup`、`snapshot`、`backupNow` 创建一份快照；`pruneSnapshots` 单独执行保留清理；`listSnapshots` 与 `verifySnapshot` 只读；`planRestore` 只读；`executeRestore` 执行返回的计划；`executeRestoreWithDigest` 与 `executeOfflineRestore` 从请求重新计算计划，只有摘要匹配时才执行。共享归属类型以及 manifest、完整性与计划类型也从同一包根导出；目标安全与快照归属原子位于 [`@deepseek-ai/dsh-bundled-plugins`](../../util/bundled-plugins/README.zh.md)，并在这里重导出，使原生宿主清理与保留策略不会漂移。

<a id="restoring"></a>
### 恢复计划与执行

`planRestore` 先做完整校验：归属、manifest 字段、条目计数、逐文件大小与 `SHA-256`、目录成员关系、额外文件或目录、链接，以及完整性记录中的路径穿越或盘符别名。随后只规划所选条目与已快照的 profile 配置；仅当快照确实包含凭据文件且显式传入 `credentials: true` 时才包含凭据。它从不恢复 `manifest.json`，也不删除或安排删除未选中的目标数据。计划是确定性的只读结果：列出每个带快照哈希的 `overwrite` 或 `add` 操作（覆盖操作附带现有目标哈希）、每个将创建的目录与每个冲突（目标或父级上的符号链接或 junction、文件位置已有目录、目录位置已有文件）。`planDigest` 绑定请求、已校验快照摘要、目标状态哈希、操作、目录与冲突。

`executeRestore` 重新校验快照与目标状态；任一变化都拒绝过期计划，拒绝带冲突的计划，并在触碰目标前获取 `<home>/state/home-backup` 下的独占离线锁。每个已挂载的 home-backup 插件实例在运行期间都在此持有活动租约；只要存在活动实例租约、活动离线锁或不可读租约，恢复就以 `HOME_BACKUP_HOME_ACTIVE` 拒绝，包括当前运行中 harness 自己的主目录。覆盖只在现有目标文件已复制进回滚目录且哈希与计划一致后才开始；每次替换都重新核对目标当前哈希，把快照文件暂存到唯一的同级临时文件，校验副本后再条件重命名。新增文件通过原子的不替换硬链接发布，因此在规划后出现的新对象永远不会被覆盖。复制、替换或取消中途失败时，会从回滚副本恢复原文件、移除本次新增的文件与目录、清理临时文件，并连同已完成的回滚报告原失败。若回滚无法确认，`HOME_BACKUP_ROLLBACK_FAILED` 会报告保留的回滚目录、已恢复路径、失败路径与原失败原因以供人工恢复，而不是报告成功。成功的运行会删除回滚目录；应用成功后的清理失败会单独报告并保留该目录。

快照 manifest 记录的主目录必须就是正在恢复的主目录；异属主目录的快照会被拒绝。已停止的主目录应在所有使用它的 `dsh` 进程停止后，从单独的 Node 进程使用离线入口：

```js
// Run with plain Node after stopping every dsh process that uses `home`.
import { planRestore, executeOfflineRestore } from './packages/uitstalie/home-backup/lib/types/operations.js'
const request = { home, destination, snapshot, paths: ['sessions', 'storages'], profileConfig: true, credentials: false }
const plan = await planRestore(request)
if (plan.conflicts.length > 0) throw new Error('resolve restore conflicts before executing')
const result = await executeOfflineRestore(request, plan.planDigest)
console.log(JSON.stringify(result))
```

这两个函数从 `operations` 子路径导出；离线入口是一个库原子，没有新增可执行文件或包 bin，因为受支持的 Node 应用只通过 `dsh` profile 启动。`credentials: true` 仅在快照包含凭据文件时恢复，且凭据内容只写入目标文件；计划、结果、错误与日志从不包含凭据文本，但 manifest 会记录其大小与哈希。

-----

<a id="home-inventory"></a>
## home 清单

每个 manifest 都会记录 Harness home 的每个顶层条目及 `covered` 标志：选择集复制了该条目时为 `true`，仅记录其存在时为 `false`。插件挂载时会拿最新快照的清单与当前 home 对比，把消失的条目名写进告警。出现告警意味着数据丢失而不是可恢复机会：`covered: false` 的条目从未被复制，无法从该快照恢复。

<a id="model-experience"></a>
## Model Experience

### The `home_backup` tool

#### What the model sees

宿主存在工具注册表时，插件注册一个 `home_backup` 工具，动作是 `snapshot`、`list`、`verify`、`restore_plan` 与 `restore_execute`。其描述说明已配置的备份目标目录、显式快照状态、只读 `planDigest` 审阅步骤、拒绝恢复活动主目录以及离线入口；结果是 JSON 文本，报告名称、状态、路径、计数、哈希、摘要与失败，不含文件内容。插件不添加提示词段或 Session 事件。

#### Token effect

该会话的工具目录中存在一个固定工具定义；其描述与参数集不随快照、主目录大小或会话历史变化。工具结果随列出的条目或恢复操作数量增长。

#### KV Cache effect

前缀稳定：`home_backup` 工具定义与描述都是常量，因此挂载或定时快照不改变模型输入，工具结果追加在已缓存前缀之后。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **完整复制，不做增量** — 每份快照都完整复制所选目录，磁盘占用随快照数 × 数据量增长，靠保留策略约束，不做增量存储。
- **不做加密** — 快照就是普通文件副本。把目标目录放在受保护的卷上，并保持 `credentials` 关闭，除非该卷满足要求；包含凭据会把其哈希记入快照 manifest。
- **不是一致性快照** — 复制时正在写入的文件（例如活跃的会话日志）按读取到的内容落盘。快照是恢复材料，不是事务日志。
- **格式兼容性** — 新快照是带完整性元数据的格式 2。格式 1 快照仍可用于清单、列表、归属保留清理与卸载清理，但校验标为 `unverified-legacy`，恢复拒绝执行。只识别格式 1 的旧代码不会校验或清理格式 2 快照。
- **链接与特殊文件被拒绝** — 所选源目录树包含符号链接或 junction 会让快照显式失败；快照只恢复真实目录与普通文件。
- **恢复针对记录的主目录** — manifest 记录的 home 必须规范化后等于目标主目录；来自其他主目录的快照列为 `foreign-home`，这些原子不会恢复它。
- **占用证明限于本插件** — 只要存在活动的 home-backup 实例租约或离线锁，或租约不可读，恢复就拒绝；这覆盖每个已挂载的 home-backup 插件，包括当前运行中的 harness。不挂载 home-backup 的 harness profile 不持有这种租约；离线入口运行前应停止所有使用目标主目录的 `dsh` 进程。通用的 Harness 级主目录锁属核心职责，不由本包负责。
- **离线入口是库函数** — `executeOfflineRestore` 在主目录停止后从单独的 Node 进程运行；插件不添加包 bin 或独立应用，以遵循 `dsh` 应用启动规则。
- **只在宿主进程运行时快照** — 定时器属于提供服务的进程，从不启动 `dsh` 的机器不会产生快照；若要求无人值守也持续备份，应改用操作系统级调度器。
- **定时重叠被跳过，手工运行排队** — 运行期间的定时触发直接返回而不启动另一次快照，手工立即备份通过同一目标队列排在在途工作之后；同一时钟的命名冲突会显式失败。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文：点击展开</summary>

本开发备注是非权威的工作上下文：尚未决定的问题与方向。已交付行为与已接受的依据见上文与包代码。

- **增量快照仍是待定想法，不是决定。**
- **目标目录是用户配置，不是派生路径；把该行挂到网络共享的部署自行负责该共享的保留策略。**

</details>
