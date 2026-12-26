---
description: "FWK home backup 自研内置插件 bundle：把 sessions、storages 与 profile 配置定时快照到 harness 主目录之外，依赖 FWK core。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-home-backup

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-home-backup` 是 FWK home backup 自研内置插件 bundle。它的补丁把保留的内部 `home-backup` 包作为一个可移除 bundle 插入，manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`：内部包在环境服务挂载时使用 `ctx.get('systemEnvironment')`，服务缺失时保持宿主原生兜底。Web 与 Desktop profile 默认在所需 FWK core 与既有默认 bundle 之后安装并选中该 bundle；Headless、ACP 与 SDK profile 不默认安装。内部包按固定间隔把配置的 harness 主目录条目与每个 profile 的配置文件复制到 `$DSH_HOME` 之外的目标目录，并只保留有限份快照。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch` 与 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，唯一内置依赖是内部 `home-backup` 包。FWK core 启用时，`home-backup` 通过 `ctx.systemEnvironment` 获取 harness 主目录、用户主目录与默认目标目录；该服务不存在时，保持宿主原生的 `resolveDshHome()` 与 `os.homedir()` 兜底。插件管理器会在停用或移除已启用的 FWK core 时给出依赖方列表并要求显式级联；停用或移除本 bundle 也不会影响其他 bundle。

本 bundle 没有设置表单，也不注册 `plugins.bundle.config` 或 `settings.section` 页面。配置保持仅 YAML，位于 profile `cordis.patch.yml` 的 `home-backup` 行；内部包 README 记录了 `destination`、`intervalMs`、`initialDelayMs`、`retain`、`paths`、`profileConfig` 与 `credentials`。bundle 的插件页是带开关与 Remove 的标准详情页。关闭 bundle 会卸载该行并停止定时器，相关定时备份能力随之隐藏；重新开启会再次挂载该行并恢复快照。

该 bundle 不在 `$DSH_HOME` 下声明插件自有清理路径。它唯一的插件自有数据是写入 `$DSH_HOME` 之外配置目标目录的快照；`dsh.bundle.externalCleanup` 指向 `home-backup` 行的 `destination` 字段、用户主目录下的 `dsh-backups` 默认值，以及带有匹配 `manifest.json` 的 `snapshot-` 条目。Host 从 profile 的有效配置解析目标目录，在卸载确认中把它作为独立的外部清理项单独显示，默认不勾选。只有显式选择才会删除经校验的 `snapshot-*` 目录：其 manifest 必须记录 `format: 1`、相同的目录名与本 Harness 主目录；目标目录本身、其他主目录的快照、暂存目录、无关文件、用户主目录、会话、存储、工作区记录、`.dsh` 数据与 profile 配置都会保留。没有 UI 或调用方确认时不会删除任何快照。`plugin-packages/` 下 profile 自有的 tarball 副本是另一个可选清理项；移除 bundle 本身会保留该副本，直到它被选中。

源码构建把该 bundle 的 tarball 与条目写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在迁移中获得 home-backup 时会把所需的 FWK core 排在前面，不会重复已有的依赖或选中行。从目录重新安装会恢复对应行与调度，同时保留已有快照和配置。

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `home-backup` package：组合的包注册 `home_backup` 工具以创建快照、列表、校验、规划与执行恢复，其 README 说明模型可见定义与结果。

#### KV Cache effect

无：挂载该 bundle 或定时快照不改变任何模型输入；组合的 `home_backup` 工具定义由该包固定。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **没有设置表单或专属配置页** — 所有配置字段保持仅 YAML，位于 `home-backup` 行；插件页是标准详情页。
- **需要 FWK core** — 该 bundle 声明 `dsh.bundle.requires` 依赖边；内部包仍在服务提供时复用 `systemEnvironment`，服务缺失时保持宿主原生兜底。
- **外部备份默认不删除** — 卸载默认保留配置的备份目标；只有单独选中时才删除经校验的本 Harness 主目录快照。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文（点击展开）</summary>

无。

</details>
