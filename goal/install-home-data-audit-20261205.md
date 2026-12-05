# 安装/首启是否触碰 `~/.dsh` 用户数据：代码审查（2026-12-05）

问题：装一个新版 DSH（安装包 → 首启）有没有任何一步会动到 `~/.dsh` 下的 `sessions` / `profiles` / `workspaces`？

结论：**没有**。这条路径只写 `~/.dsh/profiles/desktop` 的配置文件和派生文件，并在首次使用时**创建** `sessions`、`workspaces`、`storages`；没有任何一步删除或整体替换这三个条目。删除动作在 DSH 生产代码里只存在于：用户主动删文件的工具、测试夹具、以及 home-backup 对自己快照目录的保留清理。

这个结论只覆盖代码路径。现场证据显示窗口内确实发生过条目丢失，结论的边界与未解问题见 §6–§7。

审查范围：Windows NSIS 安装器（`apps/desktop`）、桌面首启（Electron → Host）、home 布局的创建与清理路径。macOS dmg 与 Linux rpm/AppImage 的安装脚本本轮未读。

## 1 安装器：只操作 `$INSTDIR` 及其 `.new` / `.old` 兄弟

- 载荷安装被替换为「先解到暂存目录、再整目录改名」：`apps/desktop/scripts/windows-directory-installer.mjs:20-44` 把上游 `installSection.nsh` 的 `installApplicationFiles` 换成 `Call dshPromoteDirectories`，并在 `setLinkVars` 之后插入 `dshStageApplication`。
- 暂存与收尾的全部删除目标都由 `$INSTDIR` 派生：`apps/desktop/scripts/installer-directories.nsh:100-132`（`$INSTDIR.new-<GUID>` 暂存）、`:170-216`（把 `$INSTDIR` 改名为 `$INSTDIR.old-<GUID>`，再把暂存目录改名为 `$INSTDIR`）、`:218-224`（成功后删 `$INSTDIR.old-<GUID>`）、`:147-168`（失败回滚只删本次创建的 `.new` / `.old` 与刚提升的 `$INSTDIR`）。
- `$INSTDIR` 不会被指向用户主目录：`apps/desktop/scripts/electron-builder-config.mjs:342-353` 固定 `perMachine: false`、`allowToChangeInstallationDirectory: false`；安装目录校验拒绝 `$PROFILE`、`$LOCALAPPDATA`、`$WINDIR`、Program Files 自身与其祖先之外的越界目标（`apps/desktop/installer/path.nsh:93-105`）。
- 升级时的旧卸载器：`windows-directory-installer.mjs:60-64` 只在旧安装位于同一目录时传 `--updated`，位于其他目录时传 `/KEEP_APP_DATA`（`installUtil.nsh` 的两处调用点是 spec 断言的，`apps/desktop/tests/windows-directory-installer.spec.ts:16-17`）。

## 2 卸载/升级的数据删除：目标是 `%APPDATA%`，且 home 是守卫而非目标

- `apps/desktop/installer/uninstall.nsh:117-128`（`un.CleanData`）：`${isUpdated}` 直接 return；命令行含 `/KEEP_APP_DATA` 直接 return；目录级替换（`$UnDirectoryOnly == 1`）直接 return。
- 真正执行删除时只有三个目标（`uninstall.nsh:132-141`）：`$APPDATA\${PRODUCT_FILENAME}`、`$APPDATA\${APP_PACKAGE_NAME}`、`$LOCALAPPDATA\${DSH_UPDATER_CACHE_NAME}`；空父目录清理止于 `$APPDATA`（`:138`）。这三个路径都不是 `~/.dsh`。
- 原生删除器再拦一层：`apps/desktop/installer/uninstall-data.h:128-179`（`Remove`）拒绝与安装目录重叠（`:131`）、拒绝与归一化后的 DSH home 重叠（`:132-137`；home 归一化见 `:50-69`，默认 `~/.dsh`）、拒绝 Program Files / Windows（`:143-164`），并逐级 pin 父目录（`:166-170`）；`UninstallPrepare` 对安装目录做同样的 home 检查（`apps/desktop/installer/uninstall-report.h:172-181`）。
- 上游模板里删除 `%APPDATA%` 的整块已被移除：`windows-directory-installer.mjs:129-135` 删掉 `isDeleteAppData` 到 `DeleteRegKey` 之间的内容，并把 `RMDir /r $INSTDIR` 改成扩展长度路径；`apps/desktop/tests/windows-directory-installer.spec.ts:31` 断言产物不再含 `RMDir /r "$APPDATA`。
- 安装侧没有 home 访问：`apps/desktop/scripts/installer.nsh:96-100`（`customUnInstall` 调 `un.BeginCleanup` / `un.CleanRegistration` / `un.CleanData`）与 `:249-270`（`customInstall` 只做 `dshFinishDirectories`、写卸载注册项）；`apps/desktop/installer/*` 里除卸载数据目标外没有 `APPDATA`/`USERPROFILE` 引用。

## 3 首启：只写 `profiles/desktop`，没有删除步骤

启动顺序是 `apps/desktop/src/main.ts:815-820` → `manager.applyRelease()`（`apps/desktop/src/project-manager.ts:87-100`），作用域由 `apps/desktop/src/paths.ts:17-21` 限定为 `<home>/profiles/desktop`。

- `initProfile` 只补缺失的 `package.json` / `cordis.patch.yml` / `pnpm-workspace.yaml`，已有文件不覆盖（`packages/boot/app-boot/src/profile.ts:317-336`）。
- `migrateProfileSettings` 只重写一个逐字节等于旧版内容的 `pnpm-workspace.yaml`（`project-manager.ts:54-61`）。
- 版本不一致时的组合迁移 `migrateInstallationOwnedBundles` 只改 `dsh.profile.bundles`，且仅当存储列表与安装方退役元组完全一致、且该元组没迁移过（`profile.ts:860-876`，入口 `:890-897`）；删退役 bundle 同理（`profile.ts:903-910`）。
- `removeLinkProjections` 只解除指向 `<profile>/.dsh-module-fallback/node_modules` 的软链，然后删这一个内部目录（`profile.ts:348-356`）。
- 桌面进程其余删除调用只有：profile 锁文件（`project-manager.ts:125,137`）、GPU 回退标记（`main.ts:88`）、用户主动删文件（`apps/desktop/src/file-actions.ts`）、崩溃报告目录清理（`main.ts:466`，在 Electron `userData/logs` 下）。`apps/desktop/src/owned-directory.ts` 的递归删除只被测试脚本使用（`apps/desktop/scripts/test-host-updates.ts:53`、`test-workspace-updates.ts:81`），不在应用启动路径上。

## 4 home 布局：只创建，不删除

- `sessions`：JSONL 后端在第一次物化会话时创建根、项目目录、会话目录（`packages/session/session-persistence-jsonl/src/index.ts:1462-1468`），创建走 `ensureDurableDirectoryWin32`（`packages/session/session-persistence-jsonl/src/win32.ts:183-195`），其唯一删除是清理自己刚建的暂存目录（`win32.ts:197-207`）。
- `workspaces`：分支的 workspace 状态根固定为 `workspaces`（`packages/uitstalie/workspace-tools/src/store.ts:33`），租约文件按 workspace 写在 `workspaces/<id>/` 下（`packages/uitstalie/workspace-tools/src/lease.ts:332-334`）；该包生产代码没有删目录的调用。
- `storages`：由 base 组合的 `dshHomePath('storages')` 行提供（`packages/bundle/base/cordis.patch.yml:190,198`），SQLite 打开时创建。
- 旁路探针不碰真实 home：`apps/desktop/scripts/home-canary.ts` 只在自铸造的 scratch home 写入与清理（`cleanup` 分支 `:302-306`），删除前必须通过 `assertScratchHome`（`apps/desktop/scripts/scratch-home.ts:63-78,114-116`）。
- 唯一会删 home 侧文件的分支插件是 home-backup 的保留清理：`packages/uitstalie/home-backup/src/backup.ts:152-157` 只删目标目录里的 `snapshot-*`，默认目标在 home 之外（`packages/uitstalie/home-backup/src/api.ts:71-73`）。
- `git grep` 复核：`packages/**` 的生产代码里，对 `~/.dsh` 条目的删除只出现在上述 home-backup 快照保留与单文件清理（`packages/uitstalie/memory/src/migration.ts:1028`、`packages/uitstalie/workspace-tools/src/lease.ts:1058,1084` 删的是各自的临时/租约文件）。

## 5 一个真实隐患：未设 `DSH_HOME` 时 home 保护是空的

`uninstall.nsh:130` 用 `ReadEnvStr $UnHome DSH_HOME` 取 home，未设置时得到空串；`uninstall-data.h:132` 的判断是 `if (protectedRoot && *protectedRoot)`，空串直接跳过 home 重叠检查，`NormalizeHome` 里「空串即默认 `~/.dsh`」的分支（`uninstall-data.h:50-52`）因此不会生效。`UninstallPrepare` 有同样的判空（`uninstall-report.h:175`）。

后果：只有当 `DSH_HOME` 是机器/用户级环境变量时，卸载器才真正保护 home；`~/.dsh` 的默认保护依赖「删除目标恰好都在 `%APPDATA%` / `%LOCALAPPDATA%` 下」这一事实，而不是依赖守卫。今天的目标路径确实都在 `%APPDATA%` 下，所以不构成当前的数据丢失原因；但这条守卫在默认配置下等于没有，且 `uninstall.nsh:129` 的注释（"Only a DSH_HOME published as a Windows environment variable is visible here"）说明这是已知限制，不是意外。

影响：同一类「默认 home 依赖」意味着未显式设置 `DSH_HOME` 的无人值守跑会直接写入真实 `~/.dsh`；脚本路径另有 `assertIsolatedHarnessHome` 兜底（`apps/desktop/src/home-isolation.ts:58-84`，需要 `DSH_ALLOW_USER_HOME=1` 才放行），而卸载器这条没有对应的强制性校验。本轮只记录，不改代码。

## 6 与现场证据对照

以下三条是已复核的事实，不是本审查的推论。

- **manifest inventory 对比**：`snapshot-2026-12-05T03-26-46-430Z`（11:26:46）记录 home 顶层 14 项；`snapshot-2026-12-05T05-26-16-482Z`（13:26:16）只剩 9 项。消失的是 `.anonymous-user-id`、`.credentials.yaml.bak-20261124`、`dsh-runtimes`、`liveshare`、`personality`。
- **快照节奏与会话日志**：11:26:46 到 13:26:16 之间没有任何快照（2 小时空档）；同一时刻会话日志停止写入：superAgent `session-2fc48070` 停在 11:26:47，system_img `f36f69e8` 停在 11:27:02。
- **恢复时间**：恢复动作约在 13:21，写入的是 13:04:34 才创建的 `sessions` 目录。

由此，本文件早先「三个时间戳只说明目录当时不存在、随后由正常流程创建」的读法不再成立。`sessions` 在 11:26:46 还有 538 个会话文件（约 1 GB），13:04:34 却是一个全新目录；首启流程只会创建不存在的目录，解释不了一个原本存在、装着 1 GB 数据的目录被重建。再加上 inventory 里另外 5 个顶层条目一起消失，正常安装/首启路径做不出这个结果。

`profiles` 12:07:36 被重写、`workspaces` 12:07:40 被新建仍与正常首启一致，但它们落在同一个窗口内：那是 12:07 的一次桌面启动，在一个已经缺了 `profiles` 内容与 `workspaces` 的 home 上把它们重建出来。`sessions` 不在这次启动的重建里：它到 13:04:34 才被新建，那次启动期间没有会话活动。这些创建时间是缺失之后的结果，不是缺失的原因。那 5 个条目到 13:26 时也已不在，但现有证据没有把它们界到 12:07 之前。

时间界：

- `profiles` 的内容：11:27 之后、12:07:36 之前（目录本身 10/26 就存在，12:07:36 是内容被重写的时间）。
- `workspaces` 目录：11:27 之后、12:07:40 之前。
- `sessions`：11:27 之后、13:04:34 之前。12:07 那次启动只重写 `profiles` 内容、新建 `workspaces`，没有建 `sessions`，启动期间没有会话活动，所以 `sessions` 的缺失上界是 13:04:34，不是 12:07:36。
- inventory 里那 5 个条目：11:26:46 到 13:26:16 之间。

## 7 证据、结论边界与未解问题

**已到手的两条证据**：

1. inventory 对比：窗口内 home 顶层从 14 项掉到 9 项，同时 `sessions` 的内容消失（11:26:46 有 538 个会话文件，13:04:34 是新建目录）。条目消失与目录重建来自两份不同的观察，不是同一份证据的两种读法。
2. 窗口边界：会话日志在 11:26:47 / 11:27:02 停止写入，11:26:46 与 13:26:16 之间没有任何快照，恢复约 13:21 写入 13:04:34 的新目录。这把窗口从「11:27 前后」收窄到 11:27–13:26；分条目是 `profiles` 内容 11:27–12:07:36、`workspaces` 11:27–12:07:40、`sessions` 11:27–13:04:34、那 5 个条目 11:26:46–13:26:16。

**未解问题**：11:27–13:26 这个两小时窗口里，在一个没有快照、也没有会话日志写入的 home 上，是什么删掉了 5 个顶层条目，并让 `sessions`、`profiles`、`workspaces` 变成需要重建的缺失？

**结论边界**：本审查证明的是「安装器、卸载、首启、home 布局这四条代码路径不具备该行为」，不等于「该窗口内没有发生删除」。未覆盖：macOS dmg、Linux rpm/AppImage 的安装脚本没有读；在隔离副本上做一次「装一次 + 首启 + 比对 home 清单」的复现没有做。这两项是缺口，不是排除。

若要给这条路径一条可执行的保证，而不是只靠读代码：在隔离 home 上跑一遍安装器 + 首启，比对 home 清单（复用 `apps/desktop/scripts/home-canary.ts` 的 `readInventory`/`diffInventory`，`:62-69,112-127`）。这需要构建安装包并在隔离副本上执行，本轮未做。
