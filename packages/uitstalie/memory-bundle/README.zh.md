---
description: "大肥鱼 memory 自研内置插件 bundle：组合全局记忆能力提供者与记忆设置插件页，并依赖 FWK core bundle。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-memory

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-memory` 是大肥鱼 memory 自研内置插件 bundle。它的补丁把保留的内部 `memory` 提供者与 `ui-memory` 设置页作为一层可拆装插件插入，bundle manifest 的 `dsh.bundle.requires` 声明依赖 `@deepseek-ai/dsh-uitstalie-fwk-core`。内部提供者持有 `$DSH_HOME/memory/GLOBAL.md` 的全局记忆存储、归档、`memory_write`/`memory_forget`/`memory_search` 工具、`memory` 系统提示词段以及 `/memory` 命令。Web 与 Desktop profile 按默认安装在既有默认 bundle 之后选中本 bundle；Headless、ACP 与 SDK profile 不默认安装。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch`、`dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，并为 Harness 主目录下 bundle 自有的 `memory` 目录声明一条 `dsh.bundle.cleanup` 项。安装或启用它时先解析 FWK core bundle：从当前安装的本地产物安装缺失的 core，复用已安装的 core 且不重复依赖或选中行，并让 FWK core 在 profile 选择中排在它前面。任一必需依赖安装失败时在保存任何选择前恢复 `package.json` 与 `pnpm-lock.yaml`。本 bundle 启用时停用或移除 FWK core 会以本 bundle 为依赖方被拒绝，除非调用方显式请求先级联处理依赖方；移除 memory 会保留 FWK core 供其他 bundle 使用。

`memory` 行注册到 `ctx.dafeiyu`，能力 id 为 `memory`，旧设置分区 id 为 `memory`。`ui-memory` 页面以本 bundle 的包名为键注册 `plugins.bundle.config`，不再注册 `settings.section`，因此 Settings 不包含自研记忆分区。表单经 `configForms` 编辑 `memory` 行的 volatile 字段（detail、brief、forget 的轮次年龄，`MEMORY.md` 保留的会话数，正文预算，以及摘要 provider 与模型），并把改动作为一次带修订号的变更保存；离开页面时丢弃未保存的草稿，其余字段仍只存在于 profile YAML。FWK core 页的能力列表通过 `pluginNavigation.openBundle` 把旧分区 id 映射到本 bundle 页面。关闭 bundle 会撤下提供者与表单页，重新开启时恢复两者。

`$DSH_HOME` 下唯一的插件自有清理项是持有 `GLOBAL.md`、`GLOBAL.archive.md` 与迁移记录的 `memory` 目录。卸载默认保留它，只有可见地选中该清理项才删除。会话、storages、工作区记录、项目文档、工作区 `.dsh` 数据、用户文件、其他 bundle 的数据以及 `plugin-packages/` 下 profile 自有的 tarball 副本都不在该目录内；tarball 副本单独列出且默认同样保留。带清理移除 memory 后重装从干净的初始状态开始；保留后重装复用已有存储。

源码构建会把该 bundle 的 tarball 与记录写入 `plugin-packages/bundled-plugins.json`；源码检出把同一个 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在迁移时于 models、FWK core、token-calculator 与 home-backup bundle 之后获得 memory，不重复既有依赖或选中行。

<a id="model-experience"></a>
## 模型体验

通过内部 `memory` 包间接生效：它拥有固定的 `memory` 系统提示词段，以及 `memory_write`、`memory_forget` 与 `memory_search` 工具的 schema 和结果。

#### KV Cache 影响

固定提示词段与工具定义不变时前缀稳定，与内部 `memory` 包的约定一致；工具结果追加在可复用前缀之后。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **依赖 FWK core bundle** — 能力组织者与 `.dsh` 存储来自 `@deepseek-ai/dsh-uitstalie-fwk-core`；未选中该 bundle 时 memory 行无法加载。
- **只有七个字段有表单** — 页面通过 `configForms` 编辑 `memory` 行的 volatile 字段；保留、清理与摘要频率字段仍只存在于 profile YAML。
- **默认保留记忆数据** — 卸载默认不删除全局存储、归档或迁移记录；只有显式勾选的 `memory-data` 清理项会删除 bundle 自有目录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
