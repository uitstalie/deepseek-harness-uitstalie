---
description: "FWK core bundle 插件页外壳：承载 .dsh 规则与存储配置段；不渲染能力列表、状态列表或组织者开关。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-dafeiyu

[English](README.md) | 中文

## 概述

`dsh-client-ui-dafeiyu` 向 `plugins.bundle.config` 贡献 FWK core bundle 页，并声明其 `fwkCore.dsh` 子 slot。页面只渲染该子 slot，由 `ui-tool-dsh-store` 贡献 `.dsh` 规则浏览器与存储配置。它不渲染能力列表、状态列表、启用开关、组织者表单或提供方设置链接：每个插件在 Plugins 页启用或停用，各插件自己的选项放在各自插件页。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用本包

浏览器插件需要 `slots`，以 `@deepseek-ai/dsh-uitstalie-fwk-core` 为键、带 `fwkCore.dsh` 子 slot 贡献 `CoreBundlePage`。`ui-tool-dsh-store` 独立注册到该 slot；页面不运行时导入它，也没有提供方导航。停用或移除插件行时，页面注册随 fiber 撤下。

<a id="understand-the-implementation"></a>
## 理解实现

`src/client/index.ts` 通过 slot 注册表注册 `plugins.bundle.config` 页面并声明 `fwkCore.dsh` 子 slot。`src/client/CoreBundlePage.tsx` 渲染页面容器与 `renderSlot('fwkCore.dsh', {})`。`src/section.ts` 保存共享的 bundle 与 slot 名称。该包没有 Remote 命名空间、配置表单、文案字典或能力状态 store。

<a id="model-experience"></a>
## 模型体验

### 无模型面

#### 模型看到什么

没有内容。`CoreBundlePage` 设置页外壳不注册工具、提示词段、上下文源或会话消息，也从不写会话。

#### Token 影响

无 token 影响。

#### KV Cache 影响

无 KV 缓存前缀影响。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- **只承载 `.dsh` 段** — 页面只为 `.dsh` 规则与存储配置存在；其他功能设置在各 bundle 自己的页面，插件启用入口在 Plugins 页。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文：点击展开</summary>

页面只拥有基于 slot 的外壳。`.dsh` 段与各功能设置留在各自的包里。

</details>
