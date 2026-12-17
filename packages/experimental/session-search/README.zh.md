---
description: "为智能体提供搜索和读取当前工作区历史会话的工具。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-session-search

[English](README.md) | 中文

## 概述

为所有智能体提供五个实验性只读全局工具，用于搜索历史会话。落盘的内容索引在首次搜索时构建一次、跨重启复用，由所有智能体共享。Web 和 Desktop 随附此配置包，默认关闭，且不在默认插件列表中展示。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 落盘索引与后台建库 -->

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在**插件 → 添加插件**中输入 `@deepseek-ai/dsh-experimental-session-search`，选择**安装**，再选择**立即启用**。DSH 使用随包提供的版本，无需再次下载。也可在目标 [profile](../../boot/app-boot/README.zh.md#profiles) 的 `package.json` 中，将包名加入 `dsh.profile.bundles`。开启 HMR 时选择即时生效；否则需重启应用。启用后的组合包会出现在插件页；关闭时移除其配置层，并再次隐藏卡片。另行安装到 profile 的依赖在关闭后仍会列出。

开启 HMR 后，启用或关闭组合包会在运行中的 Host 注册或移除五个历史会话搜索工具。内置 `chat` 预设不提供这些工具。在 `minimal` 等其他内置预设中，变更从下一次模型请求起生效。

此配置包启用智能体的搜索工具。侧边栏搜索保留现有行为。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[`cordis.patch.yml`](cordis.patch.yml) 插入 Host 组 `optional-session-search`，在全局工具层注册这些工具。后续配置补丁可以按 id 覆盖其条目。[配置组合器](../../boot/app-boot/README.zh.md) 负责补丁顺序和错误处理。

该组拥有独立的 `sessionQuery` 提供方，派生索引位于 DSH home 下的 `cache/session-search.sqlite`，关闭组合包时释放。存储在首次搜索时打开，首次对账在该调用内运行并受其取消信号约束；该次对账提交前，两个搜索工具返回当前进度与索引路径，而不是阻塞或报告「无匹配」。之后的运行只读取新增或已更改的会话，每个变更会话单独提交，因此首次构建期间重启会从断点继续。Host 的元数据服务仍使用 `openAt: never`。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 索引路径、后台建库与逐会话续建 -->

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

[能力实现](../../session/tool-session-query/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

间接影响，通过[能力实现](../../session/tool-session-query/README.zh.md) 贡献模型上下文和结果。

#### KV Cache 影响

此配置层不直接添加请求内容；能力实现负责工具目录、提示和结果的缓存影响。如果切换组合包改变了运行中会话的工具列表，该会话已缓存的请求前缀会失效一次。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 索引是落盘的，关闭组合包会保留 `cache/session-search.sqlite`；再次启用时复用，删除它可强制重建。放在 `cache/` 是因为它可重建：home-backup 的默认选择复制 `sessions` 与 `storages`，快照不会带上它。搜索仍仅限获授权的工作区。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 落盘索引的保留与重建 -->
- 启用后的首次搜索会构建整个索引。本机 441 个会话 / 602 MiB 的语料库约需 6.5 分钟，产出 522 MiB 索引（326,351 条文档）；完成前搜索返回进度而不是结果。该体积是保留一份未压缩 FTS5 可搜索文本副本的代价，并受语料库约束；[后端 README](../../session-query/session-query-sqlite/README.zh.md#known-limitations-and-deferred-work)记录了接受理由与可缩小它的实测方向。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 首次建库耗时与索引体积 -->

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者上下文 — 点击展开</summary>

无。

</details>
