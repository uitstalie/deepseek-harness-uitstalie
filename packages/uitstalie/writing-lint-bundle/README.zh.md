---
description: "FWK writing lint 自研内置插件 bundle：writing_lint 工具及其随包规则读取器，依赖 FWK core 且不依赖 personality。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-writing-lint

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-writing-lint` 是 FWK writing lint 自研内置插件 bundle。它的补丁把保留的内部 `tool-writing-lint` 包作为一个可移除插件插入，并在 manifest 中声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`。内部包注册 `writing_lint` 工具，用随包检查器和 `rules.yaml` 检查指定文档，在每次结果中完整交付当前生效规则文件的 `prompt_only` 规则供模型自检，并通过自己的随包读取器读取用户的 `WRITING_RULES.yaml`，不要求 personality 插件。Web 与 Desktop profile 默认安装并选中该 bundle；Headless、ACP 与 SDK profile 不默认安装。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch` 与 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，因此需要 FWK core，而工具本身仍不需要 personality 或任何其他自研 bundle。唯一的内置依赖是内部 `@deepseek-ai/dsh-tool-writing-lint` 包，它保留现有的 `writing_lint` 工具及其 extract、lint、tool 模块。可读规则集 `assets/rules.yaml` 与零依赖检查器 `assets/lint-text.mjs` 随该内部包携带，是只读的包内资产。

每次调用都通过 `tool-writing-lint` 内自带的读取器读取用户的 `$DSH_HOME/personality/WRITING_RULES.yaml`。该读取器负责文件位置、YAML 校验、排序、20 条常驻上限与按需余量；工具不导入 personality 包，也不要求其插件存在。文件缺失表示没有额外规则；格式错误或超限的文件会在工具结果中报告 `writingRules.status = "unavailable"`。

同一结果还带有 `promptOnly`：当前生效规则文件 `prompt_only` 段的全部原文，由检查器从它实际检查所用的同一文件解析，并在模型可见摘要里渲染为独立的 `prompt_only` 区块。包内 `assets/rules.yaml` 声明 17 条；自定义 `rules` 路径交付该文件的条目，文件没有该段则为空列表；`prompt_only` 字段非法会显式拒绝。这些规则只是供模型自检的判断性提示：不计入 error、warning 或 info 计数，无论有 error、零命中、`noInfo`、触发每文件 20 条命中摘要上限还是用户写作规则状态如何，都完整交付；不由宿主交付钩子或文件写拦截强制执行。用户写作规则与包内纯提示规则相互独立：用户文件缺失或不可用不会让 `promptOnly` 丢失，包内规则不会进入 `onDemand`，包内规则文件失败也不会被报告成用户规则不可用。

工具没有表单或 UI 数据通道，因此该 bundle 不注册 `plugins.bundle.config` 页面，也不注册 `settings.section` 条目。它的插件页是带启用开关与 Remove 的标准详情页；Settings 不保留指向 writing-lint 的自研条目。能力提供方映射已经把 `writing-lint` 与 `tool-writing-lint` 解析到该 bundle 页面。关闭 bundle 会移除 `tool-writing-lint` 行及其工具，重新开启时恢复两者。

该 bundle 不声明 `$DSH_HOME` 下的清理条目；包内规则资产永远不是删除候选，用户的写作材料、`WRITING_RULES.yaml`、人格数据、memory、会话、工作区记录、项目文档及其他 bundle 的数据均由别处共享或拥有，从不提供删除。Host 只列出该 bundle 自有行在 profile patch 中的覆盖，以及 `plugin-packages/` 下 profile 自有的 tarball 副本作为可选清理项，两者默认保留。只选中 tarball 副本时只删除该副本；从目录重装会恢复工具。

源码构建会把该 bundle 的 tarball 与记录写入 `plugin-packages/bundled-plugins.json`；源码检出把同一个 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在迁移中获得 writing-lint 时会把所需的 FWK core 排在前面，不重复既有依赖或选中行。

<a id="model-experience"></a>
## 模型体验

通过内部 `tool-writing-lint` 包间接生效：它注册 `writing_lint` 工具，并拥有其 schema、报告渲染、随包纯提示规则交付与随包规则读取器。完整的模型可见报告与交付规则见该包 README。

#### KV Cache 影响

该 bundle 本身没有影响：内部工具在 `tool-writing-lint` 行启用时贡献其固定 schema；工具结果追加在可复用前缀之后。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **没有设置表单或专用配置页** — 工具没有 UI 数据通道，因此该 bundle 的插件页是标准详情页；写作规则仍位于用户的 `WRITING_RULES.yaml`。
- **不依赖 personality** — 该 bundle 需要 FWK core，但在 personality 停用或缺失时仍可工作；用户的写作规则文件存在时读取，从不要求必须存在。
- **规则资产只读** — 检查器与 `rules.yaml` 随内部包携带；用户写作材料与 `$DSH_HOME/personality/WRITING_RULES.yaml` 不是 bundle 自有清理数据。
- **写作规范优化仍待设计** — `prompt_only` 规则内容改造、检索与写作方法重设计属于 v4.5 待设计项；本 bundle 只原样交付当前生效规则文件的 `prompt_only` 列表，不加交付硬门禁。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
