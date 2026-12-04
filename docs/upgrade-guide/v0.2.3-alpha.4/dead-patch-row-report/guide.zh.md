---
kind: upgrade-guide
description: "启动时逐行报告目标 id 不在组合树中的 profile 补丁行，点名该行、它声明的插件与所在层。"
---

# 目标缺失的补丁行会被报告

[English](guide.md) | 中文

## 变更

`cordis.patch.yml` 中的 `- id:` 行用于补丁已存在的条目。目标不存在时——插件已下线，或该 profile 从未安装对应包——补丁应用过去只逐行告警并继续，于是运行树里悄悄缺少该行，而文件看上去仍是配置好的。桌面 profile 曾带着 `jira-agent`、`jira-service` 两行运行了两天，没人发现它们没有生效。

现在启动会按层顺序组合 profile，并对每个目标 id 不在其之前已组合条目中的行输出一行 stderr，点名该行、它声明的插件与所在层：

```text
dsh: patch row "jira-agent" (@scope/jira) matches no composed entry (layer 2: desktop-app)
```

`plugin_manager` 重载 profile 时也会把同样的行作为告警列出。这些是诊断信息：启动继续，死行仍然不改变任何东西。`insert:` 行不在此列，因为它自己引入新 id。

受影响：profile 与 bundle 的 `cordis.patch.yml` 作者，尤其是为已下线插件保留的行，以及目标行已被其他 bundle 删除的覆盖层。

## 迁移

1. 启动 `dsh` 并查看被报告的行；每行会给出 id、声明的插件与所在层。
2. 插件已下线就删除该行；否则把 `id` 改为仍然存在的条目。想新增条目应改用 `insert:`——`insert:` 创建行，`- id:` 补丁已有行。
3. 再次启动 `dsh`，确认该层不再出现 `matches no composed entry`。
