---
description: "FWK 和大肥鱼插件目录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-dafeiyu

[English](README.md) | 中文

## 概述

`ui-dafeiyu` 在插件页列出 FWK 和大肥鱼两组内置插件包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用本包

选择已安装的插件包可打开标准详情页。选择未安装的插件包可查看说明，并通过“安装插件”打开安装对话框。

<a id="understand-the-implementation"></a>
## 理解实现

`src/client/index.ts` 通过 `pluginSections` 注册两个目录，通过 `plugins.section.detail` 注册安装视图。停用插件时，Cordis 撤销这些注册。

<a id="model-experience"></a>
## 模型体验

### 无模型面

#### 模型看到什么

通过 `pluginSections` 注册的插件目录不添加工具、提示词段或会话消息。

#### Token 影响

无 token 影响。

#### KV Cache 影响

无 KV 缓存前缀影响。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 安装入口使用当前宿主提供的本地安装包。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文：点击展开</summary>

`src/client/bundled-plugin-catalog.tsx` 定义每组的成员及顺序。

</details>
