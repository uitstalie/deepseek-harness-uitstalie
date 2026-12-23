---
description: "FWK core bundle 页上的 .dsh 存储设置与规则浏览器，以及 Web 侧边栏会话菜单中读取工作区 .dsh 规则的入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-tool-dsh-store

[English](README.md) | 中文

## 概述

`dsh-client-ui-tool-dsh-store` 贡献 FWK core bundle 页上的 `.dsh` 分区，并给 Web 侧边栏每个属于工作区的 Session 的行菜单加一个**规则**入口。在插件页上，它经共享配置表单编辑 `store-atom` 的 `ensureRoot` 与 `tool-dsh-store` 的 `indexRoot` 字段，并读取所选工作区的规则；侧栏入口把该工作区的 `.dsh` 规则作为**共用 `Modal`** 里的按钮列出。数据来自存储层的 Remote 命名空间（`remote.dshStore`），因此列表就是宿主自己加载的那一组，两个界面都不写规则文件。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 入口出现在哪里

插件占用 `sidebar.workspaces.session.menu.item`——Session 行菜单里那个旧的 React list。入口只在 Session 属于某个工作区时渲染：占用方从工作区列表解析出所属工作区，其无障碍名称带上 Session 的显示标题。不属于任何工作区的 Session 没有入口；Session 改属工作区时入口随之移动。

同一个客户端插件还向 `ui-dafeiyu` 为 `@deepseek-ai/dsh-uitstalie-fwk-core` 注册的 `plugins.bundle.config` 页面所拥有的 `fwkCore.dsh` 子 slot 注册 `.dsh` 分区。该分区显示带保存与放弃按钮的 `store-atom` 与 `tool-dsh-store` 设置行，使用 `configForms` 的 revision 栅栏变更；它还列出一个工作区的规则并显示所选规则的正文。关闭 core bundle 时分区与侧边栏入口一并消失，重新开启后恢复。

### 入口与对话框展示什么

入口是一个带标签的菜单行；选中它会关闭菜单，并在共用对话框里把该工作区的规则路径列为按钮。选中某条路径即在同一个对话框里经共用代码块读出该规则正文。列表就是指令加载器自己的保留集合——同样的扫描、同样的跨文件内容去重——因此对话框提供的正是进入模型的那组规则。工作区没有规则、或列表读取失败时，都在同一个对话框里作答，而不是给一个空列表。

### 数据与失败

入口经 `remote.dshStore.listRules` 与 `readRule` 读取；插件在 `apply` 里先自己挂载该 Remote，再在内层作用域等待它。Remote 调用解析为判别式结果，因此"工作区被拒"或"规则读不出来"都以对话框文案呈现，而不是抛异常。本包不写任何东西，工作区身份由宿主拿自己的注册表核对。

-----

<a id="model-experience"></a>
## 模型体验

无：浏览器侧边栏入口只经存储层的 Remote 命名空间读取规则，不贡献任何请求内容、也不写入。

#### KV Cache 影响

无：入口不改变任何模型输入。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明入口当前的范围。

- **只读**——入口只展示规则；创建、编辑、删除走模型可见的存储工具。
- **不主动刷新**——列表在对话框打开时加载；同一会话里新建的规则要重开对话框才出现。
- **平铺列表**——规则路径不按目录分组；在 `.dsh/rules` 保持浅层时够用。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

本开发备注是非权威的工作上下文：尚未决定的问题与方向。已发布行为与已确认的理由在上文各节与包内代码里。

- **挂载路径**——本包目前与其它分支自有 client 插件一样，经本机 profile patch 挂载，而不是进入出厂的 Web bundle。

</details>
