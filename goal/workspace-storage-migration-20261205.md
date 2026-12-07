# G5 搬家：本轮落地与剩余（2026-12-05）

决定（已定）：归档集合走 L0 独立文件 `workspace/archived.json`；`storages/workspace.json` v2 与 `workspace/registry.json` v1 是两个单元、双写一个周期，回滚是停写新单元并按 `archived.json` 重建 v2；工作区档位词表仍是 `super|agent`，缺 role 按 agent 读、原值不写回；`pinnedSessionIds` 本轮不动（记进 08 待决）。

## 已落地

| 入口 | 文件:行 | 作用 |
|---|---|---|
| 迁移 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:369`（`workspace-storage-migrate.ts migrate`） | 读 v2 单元，写 `workspace/registry.json` v1 与 `workspace/archived.json` v1，把 `workspaces/<id>/` 复制到 `workspace/<id>/`，写 `workspace/migration.json` |
| 回滚 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:412`（`… rollback`） | 按 `archived.json` 重写 v2 单元的归档集合，删除三个新文件；旧单元与旧记录目录不动 |
| 校验 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:270`（`… verify`） | 逐条比对 id/标题/路径/role/会话计数、顺序、默认工作区与归档集合，有差异时 exit 1 |
| CLI | `packages/uitstalie/workspace-tools/scripts/workspace-storage-migrate.ts` | `migrate\|rollback\|verify [--home <dir>]`，`--home` 缺省 `$DSH_HOME` |
| 索引构造 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:172`（`makeRegistryIndex`） | 迁移与（后续）运行期写端共用同一个构造，避免两份索引漂移 |
| 测试 | `packages/uitstalie/workspace-tools/tests/workspace-storage.spec.ts` | 7 例：等价、幂等、半迁移、旧 role、回滚、未迁移回滚、差异报告 |

## 验收实测

用真实注册表的副本 `tmp/g5-home`（`storages/workspace.json` + `workspaces/` 全量拷入，未动真实 home）：

- **等价**：`verify` 输出 `workspaces: 10`、`archivedSessionIds: 199`、`differences: []`。
- **幂等**：第二次 `migrate` 返回 `already-migrated`，`migration.json` 与 `registry.json` 字节未变。
- **半迁移**：预置 `workspace/ws-a` 后跑 `migrate` 得 `copied: 1, present: 1`，预置目录未被覆盖，另一个工作区的记录照常复制。
- **回滚**：返回 `rolled-back`；v2 单元回到 `{ name: workspace, version: 2 }`，归档集合按 `archived.json` 重写（测试里追加的 `s-9` 生效），`registry.json` / `archived.json` / `migration.json` 均已删除，旧记录目录仍在。
- **记录复制**：真实 home 的 `workspaces/` 下 4 个目录复制到 `workspace/`，旧目录保留（只复制不移动）。

## 第二轮：双写写端、读端、开关（2026-12-05）

| 落点 | 文件:行 | 作用 |
|---|---|---|
| seam | `packages/storage/storage-domain/src/domain.ts`（`DomainMirror`、`mirrorCommitted`）、`src/index.ts`（`registerMirror`） | 按域注册的 mirror，在 `set()`／`put`／`delete`／`deleteMany`／`update` 落盘并置内存之后运行；失败只记日志，不改写入的错误语义 |
| 镜像 | `packages/uitstalie/workspace-tools/src/workspace-storage-mirror.ts` | 每次提交后投影成 `workspace/registry.json` + `workspace/archived.json`；写前先与 v2 单元比对，不一致则拒写并抛 `WORKSPACE_STORAGE_DIVERGED` |
| 读端 | `src/workspace-storage-dual.ts`（`readWorkspaceIndexes`） | registry 优先；缺了读 v2 并计数；两者都在且不一致抛 `WORKSPACE_STORAGE_DIVERGED`；`unified` 不回落 v2 |
| 计数 | 同上（`updateDualWriteCounters`）+ `workspace/.dual-write.json` | `legacyReadHits`、`lastVerify{at,ok,differences}`、`lastMirror{at,ok,error}` |
| 开关 | 同上（`resolveWorkspaceStorageMode`） | `DSH_WORKSPACE_STORAGE=legacy|dual|unified`，缺省 `legacy`；未知值以 `WORKSPACE_STORAGE_MODE_INVALID` 失败 |
| CLI | `scripts/workspace-storage-migrate.ts` | 新增 `status`；`verify` 落 `lastVerify`；`rollback` 连计数一起删 |
| 装配 | `src/api.ts` | `mountWorkspaceStorageMirror(ctx, { home: resolveDshHome(), mode })`；`legacy` 分支什么都不做 |
| 测试 | `tests/workspace-storage-dual.spec.ts`（27 例）、`tests/workspace-storage.spec.ts`（14 例）、`packages/storage/storage-domain/tests/domain.spec.ts`（6 例 seam） | 三态、双写一致、不一致拒写、旧路径命中计数、迁移与采纳同字节、无 mirror 时调用序与文档逐字节一致 |

## 仍未做

- **停写 v2**：要新单元（v3 或独立 `registry` 单元）加后端路由，且必须先过四条窗口条件；`unified` 本轮只停用读取面。
- **工具记录根**：`packages/uitstalie/workspace-tools/src/store.ts:33` 仍写 `workspaces`；迁移只复制了一份记录目录，迁移后的新记录仍落旧根。
- **`pinnedSessionIds`**：仍只在 v2 单元里，索引条目只有 `sessionCount`。

## 决定：索引里的 `role` 是必填值，不是迁移保真（2026-12-05）

`RegistryEntry.role` 的类型是必填的 `'agent' | 'super'`，所以真机上 9 个在 v2 单元里没有 `role` 字段的工作区，在 `workspace/registry.json` 里写成 `agent`（唯一的 `super` 是 `cad033ff…`）。这是决定，不是迁移副作用：

- 读规则本来就是「缺省按 `agent` 读」；索引把这条读规则固化成值，消费方不必各自复制一份默认。
- v2 单元的原值不动、不写回（真机上 10 条记录里 9 条的 `role` 依然缺失），回滚后字段的去留完全由 v2 决定。
- `compareIndexes` 两侧走同一个投影函数，所以「索引写 `agent`、v2 缺字段」不报差异；索引与单元的保真度是**同一投影**，不是逐字段相同。

后来人不要把它当作保真迁移的反例，也不要为了「看起来一致」把 `role` 改成可选。

## 发现：默认备份不含记录根，不能当灾难恢复用（2026-12-05）

`home-backup` 的 `DEFAULT_HOME_PATHS` 是 `['sessions', 'storages']`，不含 `workspaces/`。定时任务按默认拍，所以那批快照从来没有带走工作区记录根（tasks／decisions／state 共 153 个文件）。

- 09:26 的定时快照：`entries` = sessions(542 文件) + storages(13 文件)，共 556；`inventory` 里 `workspaces=false`。
- 09:38 手动那份：显式加了 `workspaces`，`entries` 三项、709 文件，`inventory` 里 `workspaces=true`。

清单没有说谎——`covered=false` 的 JSDoc 原文就是「记下这次快照无法恢复的数据」。问题在于这个缺口只落在一个布尔里，任务本身照常报成功：除了专门去读 `inventory`，没有任何信号提示「这份备份少了 153 个文件」。

结论：**在这批快照上做灾难恢复会丢记录根**；能恢复的是带 `workspaces` 的快照（例如 09:38 那份）。

## 建议：备份默认值与缺口可见性（未采纳，默认值未改）

1. 默认 `paths` 改成 `['sessions', 'storages', 'workspaces']`——记录根和会话一样是用户数据，且现在正是迁移要读的那份。
2. 让「备份成功」不再掩盖缺口：`inventory` 有条目而 `entries` 里没有时，把这份快照显式标成不完整（`covered:false` 已经是事实，缺的是在结果与日志里说出来），定时任务至少记一条 warning。

两条都会改变用户的备份行为，由用户决定。本次只记录：`DEFAULT_HOME_PATHS` 与 manifest 读取逻辑都没动。

## 决定：计数文件的 `mode` 属于写者，不属于诊断者（2026-12-05）

真机切 dual 后立刻踩到：应用在 dual 跑（18:22:54 索引被重写），但人跑的 CLI `verify` 用自己的空环境把它盖成了 `mode=legacy`，`status` 从此不可信。原因是我上一版让 `verify` 记录「当前生效的模式」，而诊断 shell 的 `DSH_WORKSPACE_STORAGE` 与运行中的应用无关。

决定：

- `mode` 只由镜像写入设置——它指「真正投影索引的那个进程」，缺省表示还没有任何镜像写入。
- `verify` 不碰 `mode`，把自己的环境记进 `lastVerify.mode`，两者在文档里分开放。
- `status` 报 `mirrorMode`（写者的模式，缺省为 `null` 并给一句说明），不再有「谁跑诊断就留谁的模式」。

因此 `mode` 与 `lastVerify.mode` 不一致不是异常，而是正常信息：一个说明应用在 dual，一个说明诊断在 legacy 的 shell 里跑。要让 `lastMirror` 出现、把 `mode` 写回 `dual`，需要一次真实的注册表写入（建/改/删工作区），不能靠诊断工具伪造。

## 基线事实：`9e66721c9a`（2026-12-07）

从 `be2176a0e3` 快进到上游头 `9e66721c9a`，中间 764 个提交；本 checkout 用 `git -c http.version=HTTP/1.1 pull --ff-only` 拉平（SSH 不可用、HTTPS 会被 reset 时加该参数）。

依赖与构建：

- 离线装会报 `@tsrs/win32-x64`、`@fuman/utils` 缺失——那是本地 pnpm store 过期，不是缺件：前者来自 root devDep `tsrs`，后者来自 vendored telegram 适配器的 `@mtcute/*`。在线 `pnpm install` 后两者都在。
- `pnpm rebuild` 真跑了安装脚本：esbuild×3、node-pty（conpty）、lefthook，全部成功。
- `pnpm run build:artifacts` 8 门全过。

**桌面包在本机不可构建**：新基线给 Windows CUA helper 加了 `dotnet publish native/entry/CuaWindows.csproj`，本机没有 .NET SDK（`PATH` 与 `Program Files` 都没有）。决定：不为此装 SDK（1 GB 机器级安装），v3 用 vitest 验证；真要打包时再装。

预检假绿已修：`package:desktop:win:x64:unsigned --check` 过去只探 `pwsh` 与 `vswhere`，报 “toolchain valid” 后在建 helper 时才失败。`desktop-toolchain-preflight.ts` 现在探 `dotnet --list-sdks`，缺 SDK 与缺 pwsh 一样报缺；回归 `apps/desktop/tests/desktop-toolchain-preflight.spec.ts` 用注入的 runner 覆盖「可执行缺失 / 只有 runtime 没 SDK / SDK 已装」三种情形，并断言 `requireDesktopToolchain` 报错点名 dotnet。

会话持久化的上游改动：47 个提交把 Session 换成 data-backed 并加 `readonlyView()`，分数测试的假 Session 因此失效。`lease.spec` 的替身只服务 `seq 0` 之前的空前缀、越界即抛，所以「没测到」不会再装成「测过了」。

## 决定：`--check` 保持「先报第一个缺件」（2026-12-07）

`package-target.ts:421` 先 `validateDesktopPackageEnvironment`（签名 env 缺失在此抛出），`:422` 才 `requireDesktopToolchain`，所以缺签名配置的机器走不到 dotnet 探针，两个缺口只能分两次报。有人提出把前置校验改成「收集全部缺失再一起报」。决定：**不做**。

理由：

- 先报第一个缺件本身就是最早可解点（最早能确定、也最早能修的那个），不是掩盖失败；两条报错各自可执行（设签名 env / 装 .NET SDK），逐次修即可收敛。
- 要「一次报全」得把 `validateDesktopPackageEnvironment` 的抛错契约拆成收集器，并改 `package-target.ts` 的校验流程；收益只是少跑一轮，而这台机器无论如何出不了包。
- 收集期间若顺手改进程 env（签名 stage 会做），「先校验后探测」的顺序前提就被破坏，改动面比收益大。

重议条件：桌面打包变成常态预检，或 CI 里每轮多跑一轮的代价变高时再做。届时的形状是：两处校验各自返回失败清单、由一处统一抛出，且收集期间不修改进程 env。

排查入口：`apps/desktop/scripts/desktop-toolchain-probe.ts`（`pnpm exec tsx … --platform win32`）只跑工具探针、打印全部失败并以非零退出，绕开配置校验；本机现输出单条 `dotnet … spawn dotnet ENOENT`，`tar`/`pwsh`/`vswhere` 均通过。packaging README 的排查段已记这条命令。

## 门禁

真实 home 未迁移，也未切 `dual`：本轮只在副本上跑。写端与读端已就位，但真机开 `dual` 仍要先做一次迁移（`workspace/registry.json` 是镜像的落点），并由人点头。

副本实测（2026-12-05，`tmp/g5-dual-a`／`tmp/g5-dual-b`，均从 `C:\Users\TS\.dsh` 复制 `storages/workspace.json` 与 `workspaces/`）：

- `migrate` → `migratedRecords: 5`、`presentRecords: 0`；`verify` → `workspaces: 10`、`archivedSessionIds: 199`、`differences: []`，exit 0；`status` 记 `lastVerify.ok: true`。
- 运行期双写（真组合：storage-domain + json 后端 + 打开的 workspace 域 + `mountWorkspaceStorageMirror`）：一次真实注册表写入后，索引条目的 `updatedAt` 跟随，`verify` 仍 `differences: []`，计数 `lastMirror.ok: true`、`legacyReadHits: 0`。
- 回滚演练：`rollback` → `rolled-back`，v2 单元回到 `{ name: workspace, version: 2 }`、归档集合 199 条，三个新文件与 `.dual-write.json` 均已删除。

迁移前快照：`C:\Users\TS\dsh-backups\snapshot-2026-12-05T07-55-53-243Z`（550 文件 / 1,105,452,147 B）。

## 双写与读路径的落点（2026-12-05 第二次决定后核实）

- 规格：`DSH_WORKSPACE_STORAGE=legacy|dual|unified`，默认 legacy；读端 `registry.json` 优先、缺了读 v2、两者不一致抛 `WORKSPACE_STORAGE_DIVERGED` 并拒写；双写后立即用 workingIds 与 archived 集合比对；计数器落 `workspace/.dual-write.json`；窗口条件四条（开关满 7 天、每天 verify 为空、旧路径读命中连续 7 天为 0、副本回滚演练成功一次）。
- 方案 (b)（消费侧包一层 `set()`）不成立：唯一的写者是核心注册表，它直接持有域对象——`packages/workspace/workspace/src/index.ts:225-229` 打开域后保存 `domain.table(…)` 与 `domain.global`，没有可供分支包裹的消费者。按「出现任何调用方持有原域对象就停手改走 (a)」的停止条件，应走 (a)。
- (a) 的范围：在 `packages/storage/storage-domain/src/domain.ts` 的单元写入处（`set()` 与表的 `put`/`delete`，`domain.ts:235` 起）加按域注册的 mirror 钩子，标 `uitstalie-…` 注释并同步 `api-catalog`；分支侧实现 mirror（写 `workspace/registry.json` 与 `workspace/archived.json`、读端 registry 优先与 `WORKSPACE_STORAGE_DIVERGED`）、`.dual-write.json` 计数、模式开关；补测试：不一致抛错、dual 自检、mode 三态、旧路径命中计数。
