---
description: "在普通 Cordis YAML 中定义 Agent 的子插件列表。可同时声明多个 preset，由会话选择。声明会提前加载，修改只影响之后创建的 Agent。"
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-preset

[English](README.md) | 中文

## 概述

在普通 Cordis YAML 中定义 Agent 的子插件列表。可同时声明多个 preset，由会话选择。声明会提前加载，修改只影响之后创建的 Agent。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

```yaml
- id: agent-preset-registry
  name: '@deepseek-ai/dsh-agent-preset-registry'
  config:
    default: standard
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    plugins: []
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `id` | 必填 | 稳定的 preset 标识符 |
| `plugins` | 未用 `extends` 时必填 | 子插件行列表 |
| `extends` | 未设置 | 复用其子插件行列表的 preset |
| `remove` | 未设置 | 在 override 与 add 之前删除的继承行 id |
| `override` | 未设置 | 按行 id 替换继承行的 `{ id, config }` |
| `add` | 未设置 | 追加在 base 行之后的行，按声明顺序 |
| `name` | 未设置 | 展示名称 |
| `description` | 未设置 | 展示说明 |
| `copy` | 未设置 | 展示文案的语言字典键，形如 `{ name, description }`；声明后按语言字典展示，并归入内置分组 |
| `role` | 未设置 | 档位角色：`super`、`actor`、`reviewer` 或 `subagent-slim`；注册表据此解析 Agent 的角色 |
| `order` | 未设置 | 列表排序 |
| `availability` | 未设置 | 默认显示该预设。`legacy` 需在设置中启用传统模式才显示，`hidden` 从选择器隐藏。两者仍可按 ID 使用。 |

声明行的 `id` 是 Loader 编辑地址；`config.id` 是会话保存的 preset 标识符。子插件可省略行 ID，由 Loader 分配。

声明 `extends: <preset-id>` 的 preset 复用 base 的子插件行列表，不声明自己的 `plugins`；两者同时声明会被拒绝。每层派生按固定顺序打补丁：`remove` 按 id 删除继承行，然后每条 `override` 按 id 替换一条继承行的 `config` 并保持其位置，最后由 `add` 按声明顺序追加行。派生 preset 首次被读取时才解析 base，可跨多层，因此同一组合中稍后才声明的 base 仍然生效。找不到 base 时报 `agent-preset/extends-missing`；继承链回到已出现的 preset 时报 `agent-preset/extends-cycle` 并给出整条链；没有 `extends` 却写 `remove`/`add`/`override`、`remove` 或 `override` 指向不存在的继承行、`remove` 指向本档 `add` 的行、同一 id 同时被 `remove` 与 `override` 命中、追加行 id 与已有行重复，都按 `agent-preset/invalid` 拒绝；`remove` 找不到 id 时会列出可用的继承行 id。

本包还导出 `@deepseek-ai/dsh-agent-preset/tool-face`：一个把 preset 的模型可见工具收窄到声明式 `allow` 列表的子插件。把它挂在 `plugins` 最后，并列出要保留的工具；`allow` 列表就是完整工具面：preset 自己的行注册的工具不在名单里时同样被隐藏，因为 preset 的行注册在 preset 作用域上，其 Agent 把它们视为继承工具。`ALWAYS_VISIBLE` 列表（`writing_lint`、`refresh`、`workspace_message_send`、`workspace_message_edit`、`workspace_message_retract`）在启用 `feature.alwaysVisibleTools` 时追加，关闭时省略；该特性绝不改写预设的 `allow` 列表；声明工具面上的每个工具都会在 preset 作用域激活，因此定义里请求 `deferLoading` 的投影会在该工具面立即加载；显式的 `tool-defer` 条目仍会延后它。`run_code` 是注册表根入口，不参与收敛。`OPTIONAL_TOOL_BUNDLES` 归属某个可选 bundle 的名字，在 preset 的行全部就绪后仍解析不到工具时会记录警告，点名该工具与应启用的 bundle，工具面省略它而不拒绝预设；不属于任何可选 bundle 的名字属于部署选择：缺少 web 提供方或能力工具时工具面只是小一些，不会拒绝挂载。只有 `allow` 是必需的：始终可见的基线在未随包提供这些行的部署上同样只是缺失。

`@deepseek-ai/dsh-agent-preset/tool-defer` 是它在上下文成本上的姊妹插件：用 `defer` 列出低频工具名挂载后，preset 的 schema 投影会为提供方标记这些工具延迟加载，不改变可见性、权限或派发。延迟沿作用域链叠加；接受尚无来源提供的名称，因此 preset 可以延迟另一个部署的宿主面提供的工具。

本包还随附 `skills/` 目录，智能体模式和传统模式通过 `skill-filesystem` 挂载该目录。该目录只包含一个 skill，即 `dsh-doc`：一份简短的 `SKILL.md`，规定查找 DSH 事实的顺序（运行时检查工具可用时先做运行时检查，再查阅已安装的文档与包源码），并说明加载该 skill 不授权任何文件或 profile 修改；另有按需读取的 `references/` 与可复制的 `templates/` 组合包。参考文件涵盖定位文档、插件开发、组合包展示元数据与详情文档、Web UI 插件、MCP 组合包、扩展实践、用户操作、验证与用户体验评审、图标与功能配图绘制、Agent preset、Loader 补丁方言、工具设计、跨 DSH 版本升级，以及 `references/packages.md`；后者由 `scripts/gen-plugin-packages.ts` 生成，并在 `doc-sync` 中做新鲜度门禁。渲染后的 `SKILL.md` 与除 `packages.md` 外的每个参考文件在带行号读取时都保持在 8192 字符阈值之下；这两种模式的工具结果修剪器会裁剪超过该阈值的结果。

工具设计规则在 [skills/dsh-doc/references/tool-design.md](skills/dsh-doc/references/tool-design.md) 中编辑。仓库 skill `.agents/skills/agent-experience/SKILL.md` 只包含指向该文件的链接。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[index.ts](src/index.ts) 注册定义并把清理函数交给 Cordis。插件的 group 标记保留子配置中的 `!!js`，直到对应子插件加载时才求值。代际持有与释放由 [注册表](../agent-preset-registry/README.zh.md) 管理。

</details>

<a id="further-exploration"></a>
## 延伸阅读

- [Scope](../../core/scope/README.zh.md) — 注册隔离。
- [Agent](../../core/agent/README.zh.md) — 会话运行时。
- [Cordis](../../../docs/cordis-primer.zh.md) — 插件配置与生命周期。

<a id="model-experience"></a>
## 模型体验

通过声明的插件间接影响模型，这些插件拥有模型可见工具和提示词。

#### KV Cache effect

同一 Agent 的组合保持稳定；新 Agent 可使用更新后的定义。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- 需要 `agentPresets` 服务。重复的 preset ID 会导致声明加载失败。声明不提供目录、文件复制或文件删除操作。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
