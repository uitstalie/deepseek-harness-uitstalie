---
description: "自研内置插件 bundle 的源码构建 tarball 产物：描述符校验、本地安装目标、Web/Desktop 默认 profile 安装与 bundle 自有清理路径。"
kind: "package-reference"
---

# @deepseek-ai/dsh-bundled-plugins

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-bundled-plugins` 读取 DSH 源码构建放入 `plugin-packages/` 的自研内置插件 tarball 集。它校验 `name`、`version`、`file`、`bytes` 与 `integrity` 描述符，解析插件目录使用的本地 `file:` tarball 或源码检出 `link:` 目标，把 Web 与 Desktop 默认 bundle 安装为 profile 依赖并按当前 DSH 版本升级 profile 副本，同时校验 Harness home 下 bundle 声明的清理路径。tarball 不进入 DSH 依赖闭包或运行时 `node_modules` 包集合；插件管理器、app-boot 与 Desktop 打包共享这一机制。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

`readBundledPluginArtifacts(installAnchor)` 返回打包 DSH 安装携带的 tarball 产物，或源码检出的工作区链接目标。`bundledPluginTarget(installAnchor, name)` 校验 tarball 字节与完整性并返回本地安装 spec。`ensureDefaultBundledPlugins({ profileName, profileDir, installAnchor })` 在首次使用时安装 Web/Desktop 默认 bundle，记录到 `.dsh-bundled-plugins.json`，把已安装依赖升级到当前 DSH 版本，并保留用户显式移除。同一 Node 进程内的重复加载只有在重新核对源 tarball、profile 中的 tarball 副本与解包目录树的哈希后，才复用已校验的 tarball 物化结果；未变化的目录树跳过复制与解包，缺失、被改动或版本不符的副本或目录树则从已校验源重建。在新进程或其他 profile 上，已校验的 tarball 会解包到暂存目录，并与已安装目录树的摘要比较：完全一致的目录树原地复用，不重命名也不替换；缺失或不同的目录树才通过备份交换替换。生成文件与副本的重命名会对 Windows 瞬时占用或权限失败做有界退避重试；重试耗尽后的失败原样抛出。已选中但缺少依赖的 bundle 以 `BundledPluginError` 显式失败。

`parseBundleCleanupEntries`、`resolveCleanupPaths` 与 `measureCleanupPath` 实现与插件管理器卸载方案共享的受限清理元数据。路径相对 Harness home；绝对路径、`..` 片段以及 home 之外的路径都会被拒绝。`parseBundleExternalCleanupEntries` 校验 `dsh.bundle.externalCleanup` 声明，用于位于 Harness home 之外、由配置命名的目录；插件管理器解析声明的行字段，拒绝位于 Harness home 内或高于用户主目录的目标，并只提供经校验的插件条目供单独勾选删除。`pathKey`、`canonicalizeSnapshotPath`、`isUnsafeSnapshotDestination`、`inspectSnapshotDirectory`、`scanSnapshotCandidates`、`scanOwnedSnapshots` 与 `isOwnedSnapshotDirectory` 是插件管理器清理与 home-backup 保留策略共用的快照安全与归属原子；路径与扫描失败抛出 `SnapshotPathError`。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

打包安装通过 `node_modules/@deepseek-ai/dsh` 布局识别。描述符从运行时旁边或 DSH 包内部的 `plugin-packages/bundled-plugins.json` 读取。源码检出通过真实的 `apps/cli/package.json` 锚点与 `@deepseek-ai/dsh-root` 工作区清单识别；默认 bundle 在那里解析为 `link:<工作区包目录>`。tarball 物化把已校验的 tarball 解压到 `profile/node_modules/<name>`，并将 tarball 复制到 `profile/plugin-packages/`；profile 清单记录 `file:` 依赖。归档检查通过运行时 Node fs（包含 Electron 的 ASAR 虚拟路径）读取 tarball 字节，在进程内解析 gzip 与 tar 头以读取 `package/package.json`，并在解包前校验每个条目路径、链接目标以及包名/版本；外部 `tar` 只接收已校验、位于 `profile/plugin-packages/` 的真实副本。校验记录仅限当前进程，并绑定产物名称、版本、文件、字节数、完整性与源路径；新进程或新 profile 执行冷复制与解包。只有当已安装目录树的摘要等于新解包目录树的摘要时才原地复用；否则先把旧目录树移到备份，对 Windows 瞬时重命名失败重试替换，替换仍失败时恢复备份。生成目录树清理也会对瞬时句柄失败重试；替换成功后仍有备份清理不掉时报告警告，不中止启动。profile marker 的版本号不能单独授权跳过物化。

</details>

-----

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **当前有八个默认 bundle** — Web 与 Desktop 默认列表以 FWK core 开头，随后是 models、token-calculator、home-backup、memory、personality、writing-lint 与 workspace；其余七个 bundle 都声明对 FWK core 的 `dsh.bundle.requires` 依赖，其他自研 bundle 在拆出时加入同一列表。
- **默认安装按声明需求排序** — 默认安装器从随附产物读取 `dsh.bundle.requires`，先安装被依赖的默认 bundle，复用已有依赖且不重复，并在新默认 bundle 需要安装未提供的产物时显式失败。目录安装、启用、停用、移除与需求闭包安装失败回滚属于插件管理器，它解析同一组依赖边。
- **不持久化跨进程校验凭据** — 同一 Node 进程内的重复加载会在重新核对源 tarball、profile 中的 tarball 副本与解包目录树摘要后复用已校验目录树。新进程或新 profile 仍会把每个默认 tarball 校验并解包到暂存目录，但已安装目录树的摘要与新解包树一致时原地复用，不交换目录。不会只凭持久化凭据信任校验结果。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
