---
description: "只读查看已注册工作区、项目记录并校验项目索引。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-file

[English](README.md) | 中文

## 概述

查看工作区成员和项目记录，不改写文件。用 `refresh` 的 `item: "project_index"` 检查索引、结构文件和指引标记。

## 目录

- [使用本包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

FWK Core 在 `refresh` 与存储服务之后加载本插件。缺少校验服务会导致注册失败。`project_index` 不接受参数，返回 `ok` 或 `needs_changes` 及诊断。

<a id="understand-the-implementation"></a>
## 实现说明

`ctx.workspaceFile` 提供 `overview`、`layout`、`read` 和 `check`。读取项目文档时校验术语和投影。索引检查使用全局存储和当前项目。卸载会撤销校验项。

<a id="model-experience"></a>
## 模型体验

### `read_inputs`

#### 模型看到什么

只有超级代理看到 `read_inputs`，结果列出缺失和无效证据。不注册写工具或提醒。

#### Token 影响

一个工具定义和按需返回的结果。

#### KV 缓存影响

挂载期间工具集保持稳定。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **不自动修复。** 文档由代理另行编辑。共存时在 `workspace-tools` 行设置 `provideReadInputs: false`，避免重复注册。

<a id="dev-note"></a>
### 开发备注

无。
