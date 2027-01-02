---
kind: upgrade-guide
description: "FWK core 移除工作区规则视图及其只读远程方法。"
---

# 移除工作区规则视图

[English](guide.md) | 中文

## 变更

FWK core 移除 `ui-tool-dsh-store` 插件行、侧栏的“规则”菜单项和插件包页面的 `.dsh` 表单。客户端不能再使用 `fwkCore.dsh` 插槽、`remote.dshStore.listRules` 和 `remote.dshStore.readRule` 方法。指令加载器仍会读取工作区规则。

## 迁移

1. 从自定义配置和补丁中移除对 `@deepseek-ai/dsh-client-ui-tool-dsh-store` 及其插件行的引用。删除客户端对该插槽的注册和对这两个方法的调用。
2. 打开 `.dsh/rules/` 查看规则文件。如需控制是否自动创建目录，请在 `store-atom` 上配置 `ensureRoot`。
3. 启动更新后的配置。确认插件页仍列出 FWK core，但不再显示规则视图，并确认 `manage_rules` 能列出工作区规则。
