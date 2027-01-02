---
description: "大肥鱼 personality 自研内置插件 bundle：全局人格提供者、输出风格/写作规则/角色卡插件页，依赖 FWK core bundle。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-personality

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-personality` 是大肥鱼 personality 自研内置插件 bundle。它的补丁把保留的内部 `personality` 提供者、`ui-personality` 插件页与 `persona-card` 提供者作为同一个可移除 bundle 插入，并通过 `dsh.bundle.requires` 声明依赖 `@deepseek-ai/dsh-uitstalie-fwk-core`。角色卡能力保持默认关闭，不再有独立插件页或卸载入口。Web 与 Desktop profile 在 memory 之后默认安装并选中本 bundle；Headless、ACP 与 SDK profile 不默认安装。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

本 bundle 声明 `dsh.bundle.patch`、`dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，以及两条 `dsh.bundle.cleanup`：Harness home 下 bundle 自有的 `personality` 与 `persona` 目录。安装或启用它时先解析 FWK core，从当前安装的本地产物安装缺失的 core，复用已安装的 core 而不重复依赖或选中行，并把 FWK core 排在它前面。FWK core 提供 `dafeiyu` 和 `systemEnvironment`。人格插件通过共享文档函数调用宿主的 `fs` 服务读写全局文件。依赖安装失败时在保存任何选择前恢复 `package.json` 与 `pnpm-lock.yaml`。本 bundle 仍启用时停用或移除 FWK core 会被拒绝并把本 bundle 列为依赖方，除非调用方明确要求先级联停用依赖方；移除 personality 不会自动移除仍被其他 bundle 需要的 FWK core。

`personality` 行在插件行启用期间向 `ctx.dafeiyu` 注册一个通用贡献，保留全局 `PERSONALITY.md` 档案、两个输出风格槽位、写作规则、提示词段与 `personality_analyze`/`personality_apply` 工具；组织者能力门已移除。`ui-personality` 以本 bundle 包名为键注册一个 `plugins.bundle.config` 页面，不再注册 `settings.section`，所以 Settings 不保留自研输出风格或写作规则入口。页面有三个标签面板，各自持有独立草稿与保存控件：输出风格（经既有带版本守卫的 `remote.personality` 命名空间编辑普通与 super 槽位）、写作规则（经 `remote.personality` 保留列表、新增、编辑、启用/停用、预览与删除控件）、角色卡（经 `configForms` 编辑 `persona-card` 行的 volatile 字段 `enabled`、`active` 与 `maxBytes`，保存为一次带修订号的变更，空文本清除覆盖值）。personality 行的 `name` 与 `outputStyleLinks` 保持既有仅 YAML 配置。切换标签保留各面板暂存编辑；离开页面丢弃暂存的输出风格草稿与角色卡编辑。关闭 bundle 会撤下提供者贡献、角色卡行与页面，重新开启恢复它们。Plugins 页的 bundle 行是唯一主开关。

角色卡行读取 `$DSH_HOME/persona/*.md`，提供 `/persona` 与 `/director`，其自己的 volatile `enabled` 选项保持出厂默认 `false`；只有在该行自己的设置页启用后，persona 提示词段与 `persona_state` 工具才注册。director 注贡献随插件行保持默认启用。角色卡文件是本 bundle 的自有数据，`/persona` 仍是按会话选择的入口。`personality` 拥有 `$DSH_HOME/personality/` 下的 `PERSONALITY.md`、`OUTPUT_STYLE.yaml`、`SUPERAGENT_OUTPUT_STYLE.yaml`、`WRITING_RULES.yaml` 与 `legacy/` 备份。卸载默认保留这两个目录；只有可见地勾选 `personality-data` 或 `persona-cards` 才删除对应目录。当 profile 的 `cordis.patch.yml` 含有指向本 bundle 自有行的覆盖时，宿主卸载方案还会单独提供一个默认保留的 `profile-overrides` 项；勾选后只移除 `persona-card`、`personality` 与 `ui-personality` 的覆盖，保留无关用户覆盖。`plugin-packages/` 下的 profile 自有 tarball 副本是另一条可选清理项，同样默认保留。共享会话、storages、工作区记录、项目文档、工作区 `.dsh` 数据、用户文件、官方部署 persona 预设、FWK core 与其他 bundle 数据从不提供删除。删除后重装从干净初始状态开始；保留后重装复用原有数据。

源码构建把本 bundle 的 tarball 与记录写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为工作区 `link:` 目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 迁移在 models、FWK core、token-calculator、home-backup 与 memory 之后安装 personality，不重复已有依赖或选中行。

<a id="model-experience"></a>
## 模型体验

间接经由内部 `personality` 与 `persona-card` 包：它们拥有各自提示词段以及 `personality_analyze`、`personality_apply`、`persona_state` 与 `/persona`、`/director` 入口；本 bundle 自身不新增模型可见内容。

#### KV Cache 影响

底层提示词段与工具定义不变时前缀稳定，行为与内部包文档一致；插件页只编辑存储的配置，不发送 provider 请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **依赖 FWK core bundle**：`dafeiyu` 和 `systemEnvironment` 来自 `@deepseek-ai/dsh-uitstalie-fwk-core`；没有选中该 bundle 时 personality 行无法加载。
- **只有 volatile 的角色卡字段有表单**：`active` 与 `maxBytes` 经 `configForms` 编辑；personality 行的 `name` 与 `outputStyleLinks` 保持仅 profile YAML。
- **bundle 数据默认保留**：卸载默认不删除 personality 或 persona 目录、profile 覆盖或 tarball 副本；只有显式勾选的清理项会移除它们。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
